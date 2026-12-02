import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleGoogleSendRequest} from '../cloud/google-send.mjs';
import {encryptGoogleSecret} from '../cloud/google-oauth.mjs';
import {normalizeMessage} from '../cloud/google-mail.mjs';
const origin='https://immi-arash-amir.dr-gerami-md.workers.dev';
const clinic=i=>'cl_'+i.toString(16).padStart(20,'0');
const ownCV='11111111-1111-4111-8111-111111111111';
const foreignCV='22222222-2222-4222-8222-222222222222';
function sqlDb(db){
 function wrap(sql,args=[]){return {bind(...params){return wrap(sql,params);},async first(){return db.prepare(sql).get(...args)||null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return {success:true,meta:db.prepare(sql).run(...args)};}};}
 return {prepare:sql=>wrap(sql),async batch(statements){db.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.run());db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
async function fixture(count=3){
 const db=new DatabaseSync(':memory:');
 for(const file of ['google-schema.sql','google-send-schema.sql','mail-automation-schema.sql','google-mail-schema.sql','clinic-correspondence-stops-schema.sql'])db.exec(readFileSync(new URL('../cloud/'+file,import.meta.url),'utf8'));
 const env={GOOGLE_DB:sqlDb(db),GOOGLE_CLIENT_ID:'synthetic-client',GOOGLE_CLIENT_SECRET:'synthetic-secret',GOOGLE_TOKEN_KEY:Buffer.alloc(32,23).toString('base64'),GOOGLE_REDIRECT_URI:origin+'/api/google/callback'};
 const data=Array.from({length:count},(_,i)=>({id:clinic(i+1),data:{email:'clinic'+i+'@example.invalid'}}));
 const calls=[];let sequence=0;
 const fetcher=async(url,options)=>{calls.push({url,options});return Response.json({id:'gmail-ack-'+(++sequence)});};
 async function context(profileId){const userId=profileId+'-user';const cipher=await encryptGoogleSecret(env,userId,{access_token:'synthetic-'+profileId,refresh_token:'synthetic-refresh'});db.prepare('INSERT INTO google_accounts VALUES(?,?,?,?,?,?,?,?,?)').run(userId,profileId,'google-'+profileId,profileId+'@example.invalid',JSON.stringify(['https://www.googleapis.com/auth/gmail.send','https://www.googleapis.com/auth/gmail.readonly']),cipher,Date.now()+3600000,'connected',Date.now());return {userId,profileId,rest:async(table,query)=>{
  if(table==='immi_clinics')return data.filter(row=>query.includes(row.id));
  if(table==='immi_cv_versions')return query.includes('profile_id=eq.'+profileId)&&query.includes('id=eq.'+ownCV)&&profileId==='arash'?[{text:'Synthetic CV & no fabricated achievement',version:1}]:[];
  if(table==='immi_presets')return query.includes('profile_id=eq.'+profileId)&&query.includes('id=eq.'+ownCV)&&profileId==='arash'?[{data:{subject:'Preset subject',body:'Preset body'}}]:[];
  throw Error('Unexpected table');
 }};}
 const arash=await context('arash'),amir=await context('amir');
 const request=(path,body,method=body?'POST':'GET')=>new Request(origin+'/api/google/mail/'+path,{method,headers:{Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
 const call=async(path,body,owner=arash,transport=fetcher)=>handleGoogleSendRequest(request(path,body),env,owner,transport);
 return {db,env,data,calls,arash,amir,call};
}
const payload=(ids=[clinic(1)])=>({clinicIds:ids,subject:'Expression of interest',body:'Synthetic application. This test sends no real mail.'});
function sentApplication(f){
 const raw={id:'sent-application',threadId:'clinic-follow-up-thread',labelIds:['SENT'],internalDate:String(Date.now()-9*86400000),payload:{mimeType:'text/plain',headers:[{name:'From',value:'arash@example.invalid'},{name:'To',value:'Practice Manager <manager@clinic.example.invalid>'},{name:'Subject',value:'GP application requiring Level 1 supervision'},{name:'Message-ID',value:'<application.original@example.invalid>'}],body:{data:Buffer.from('I am applying for a general practitioner position with appropriate Level 1 supervision.').toString('base64url')}}};
 const message=normalizeMessage(raw);f.db.prepare('INSERT INTO google_mail_messages VALUES(?,?,?,?,?,?,?,?)').run(f.arash.userId,'google-arash',message.id,message.threadId,message.dateTimestamp,message.priority,JSON.stringify(message),Date.now());
 return {raw,context:{messageId:raw.id,threadId:raw.threadId,to:'manager@clinic.example.invalid'}};
}
test('explicit clinic follow-up remains threaded and rechecks Gmail at preview, enqueue and dispatch',async()=>{
 const f=await fixture(),application=sentApplication(f);let reads=0,sends=0,delivered;
 const provider=async(url,options)=>{if(url.includes('/messages?'))return Response.json({messages:[]});if(url.includes('/threads/')){reads++;return Response.json({id:application.raw.threadId,messages:[application.raw]});}sends++;delivered=JSON.parse(options.body);return Response.json({id:'ack-explicit-follow-up'});};
 const input={followUpContext:application.context,subject:'Re: GP application requiring Level 1 supervision',body:'A synthetic reviewed follow-up; no actual mail is sent by this test.'};
 assert.equal((await f.call('preview',input,f.arash,provider)).status,200);assert.equal(sends,0);
 const queued=await(await f.call('queue',input,f.arash,provider)).json();assert.equal(queued.items.length,1);assert.equal(sends,0);assert(f.db.prepare('SELECT follow_up_context FROM google_send_queue').get().follow_up_context);
 const result=await(await f.call('dispatch',{ids:[queued.items[0].id]},f.arash,provider)).json();assert.equal(result.items[0].status,'sent');assert.equal(reads,3);assert.equal(sends,1);assert.equal(delivered.threadId,application.raw.threadId);assert.match(Buffer.from(delivered.raw,'base64url').toString('utf8'),/In-Reply-To: <application.original@example.invalid>/);
 await f.call('dispatch',{ids:[queued.items[0].id]},f.arash,provider);assert.equal(sends,1);
});
test('an employer response arriving after review stops the queued reminder before transport',async()=>{
 const f=await fixture(),application=sentApplication(f);let reply=false,sends=0;
 const provider=async(url)=>{if(url.includes('/messages?'))return Response.json({messages:[]});if(!url.includes('/threads/')){sends++;return Response.json({id:'must-not-send'});}const messages=[application.raw];if(reply)messages.push({id:'employer-reply',threadId:application.raw.threadId,labelIds:['INBOX'],internalDate:String(Date.now()-1000),payload:{mimeType:'text/plain',headers:[{name:'From',value:'manager@clinic.example.invalid'},{name:'To',value:'arash@example.invalid'},{name:'Subject',value:'Re: GP application requiring Level 1 supervision'}],body:{data:Buffer.from('Please send your CV and registration documents.').toString('base64url')}}});return Response.json({id:application.raw.threadId,messages});};
 const queued=await(await f.call('queue',{followUpContext:application.context,subject:'Re: GP application requiring Level 1 supervision',body:'Synthetic follow-up'},f.arash,provider)).json();reply=true;
 const result=await(await f.call('dispatch',{ids:[queued.items[0].id]},f.arash,provider)).json();assert.equal(result.items[0].status,'blocked_follow_up');assert.equal(sends,0);assert.equal(f.db.prepare('SELECT status FROM google_send_queue').get().status,'suppressed');
});
test('different follow-up templates for the same thread can submit only one private PDF CV',async()=>{
 const f=await fixture(),application=sentApplication(f),deliveries=[];
 const provider=async(url,options)=>{
  if(url.includes('/messages?'))return Response.json({messages:[]});
  if(url.includes('/threads/'))return Response.json({id:application.raw.threadId,messages:[application.raw]});
  deliveries.push(JSON.parse(options.body));return Response.json({id:'follow-up-accepted'});
 };
 const input={followUpContext:application.context,subject:'Re: GP application requiring Level 1 supervision',body:'A synthetic brief follow-up.',cvVersionId:ownCV};
 const preview=await (await f.call('preview',input,f.arash,provider)).json();
 assert.equal(preview.recipients[0].attachmentName,'Dr Arash Entezar – CV.pdf');
 const one=(await(await f.call('queue',input,f.arash,provider)).json()).items[0];
 const two=(await(await f.call('queue',{...input,body:'A different reviewed follow-up.'},f.arash,provider)).json()).items[0];
 assert.notEqual(one.id,two.id);
 assert(f.db.prepare('SELECT raw_mime FROM google_send_queue').all().every(row=>row.raw_mime.startsWith('drive-v1.')));
 const results=await Promise.all([one,two].map(async item=>(await(await f.call('dispatch',{ids:[item.id]},f.arash,provider)).json()).items[0]));
 assert.deepEqual(results.map(item=>item.status).sort(),['blocked_follow_up','sent']);
 assert.equal(deliveries.length,1);
 const mime=Buffer.from(deliveries[0].raw,'base64url').toString('utf8');
 assert.match(mime,/Content-Type: application\/pdf/);
 assert.match(mime,/In-Reply-To: <application.original@example.invalid>/);
 const subsequent=await f.call('queue',{...input,body:'Another synthetic follow-up.'},f.arash,provider);
 assert.equal(subsequent.status,409);
 assert.equal((await subsequent.json()).error,'follow_up_already_attempted');
});
test('follow-up routing rejects mixed, forged and other-owner contexts without sending',async()=>{
 const f=await fixture(),application=sentApplication(f),base={followUpContext:application.context,subject:'Re: GP application requiring Level 1 supervision',body:'Synthetic follow-up'};
 assert.equal((await f.call('queue',{...base,clinicIds:[clinic(1)]})).status,400);
 assert.equal((await f.call('queue',{...base,replyContext:application.context})).status,400);
 assert.equal((await f.call('queue',{...base,followUpContext:{...application.context,to:'other@example.invalid'}})).status,403);
 assert.equal((await f.call('queue',base,f.amir)).status,404);assert.equal(f.calls.length,0);
});
test('queue resolves recipients and attachments server-side; no send during prepare; repeated enqueue idempotent',async()=>{
 const f=await fixture();let response=await f.call('preview',{...payload(),cvVersionId:ownCV});assert.equal(response.status,200);const preview=await response.json();assert.equal(preview.sender,'arash@example.invalid');assert.equal(preview.recipients[0].attachmentName,'cv-arash-v1.docx');assert.equal(f.db.prepare('select count(*) n from google_send_queue').get().n,0);
 const first=await(await f.call('queue',{...payload(),cvVersionId:ownCV})).json();const again=await(await f.call('queue',{...payload(),cvVersionId:ownCV})).json();assert.equal(first.items[0].id,again.items[0].id);assert.equal(again.items[0].reused,true);assert.equal(f.db.prepare('select count(*) n from google_send_queue').get().n,1);assert.equal(f.calls.length,0);
 const mime=f.db.prepare('select raw_mime from google_send_queue').get().raw_mime;assert.match(mime,/From: arash@example.invalid/);assert.match(mime,/To: clinic0@example.invalid/);assert.match(mime,/cv-arash-v1.docx/);assert(!JSON.stringify(first).includes('raw_mime'));assert(!JSON.stringify(first).includes('synthetic-arash'));
});
test('owner queue isolation and foreign queue IDs cannot dispatch even alongside a valid ID',async()=>{
 const f=await fixture();const arash=(await(await f.call('queue',payload())).json()).items[0];const amir=(await(await f.call('queue',payload(),f.amir)).json()).items[0];const listed=await(await f.call('queue',undefined,f.amir)).json();assert.equal(listed.items.length,1);assert.equal(listed.items[0].id,amir.id);
 assert.equal((await f.call('dispatch',{ids:[arash.id,amir.id]})).status,404);assert.equal(f.calls.length,0);
 const sent=await(await f.call('dispatch',{ids:[arash.id]})).json();assert.equal(sent.items[0].status,'sent');assert.equal(f.calls[0].options.headers.Authorization,'Bearer synthetic-arash');await f.call('dispatch',{ids:[arash.id]});assert.equal(f.calls.length,1);
});
test('caller cannot inject owner, sender, recipient, foreign preset or CV',async()=>{
 const f=await fixture();for(const field of ['userId','profileId','sender','to','recipient','status'])assert.equal((await f.call('queue',{...payload(),[field]:'attacker@example.invalid'})).status,400);
 assert.equal((await f.call('queue',{...payload(),cvVersionId:foreignCV})).status,404);
 assert.equal((await f.call('queue',{clinicIds:[clinic(1)],presetId:foreignCV})).status,404);
 assert.equal((await f.call('queue',{...payload(),subject:'Hello\r\nBcc: attacker@example.invalid'})).status,400);
 assert.equal(f.db.prepare('select count(*) n from google_send_queue').get().n,0);
});
test('normalized mailbox deduplication, suppression and atomic daily reservations cap twenty',async()=>{
 const f=await fixture(23);f.data[1].data.email=f.data[0].data.email.toUpperCase();f.data[2].data.email='-';
 let prepared=await(await f.call('queue',payload(f.data.map(row=>row.id)))).json();assert.equal(prepared.items.length,20);assert.equal(prepared.excluded.some(v=>v.reason==='missing_or_invalid_email'),true);assert.equal(f.db.prepare('select count(*) n from google_send_queue').get().n,20);
 const limit=await(await f.call('queue',{...payload([clinic(1)]),body:'A different prepared message'})).json();assert.equal(limit.items.length,0);assert.equal(limit.excluded[0].reason,'daily_quota_reached');
 await f.call('suppress',{email:f.data[0].data.email});const row=f.db.prepare('select * from google_send_queue where recipient=?').get(f.data[0].data.email);assert.equal(row.status,'suppressed');await f.call('dispatch',{ids:[row.id]});assert.equal(f.calls.length,0);
});
test('ambiguous Gmail failure is terminal delivery_unknown and never retried; provider details sanitized',async()=>{
 const f=await fixture();const item=(await(await f.call('queue',payload())).json()).items[0];let sends=0;
 const failure=async()=>{sends++;throw Error('synthetic secret provider failure');};
 const result=await(await f.call('dispatch',{ids:[item.id]},f.arash,failure)).json();assert.equal(result.items[0].status,'delivery_unknown');assert(!JSON.stringify(result).includes('secret'));await f.call('dispatch',{ids:[item.id]},f.arash,failure);assert.equal(sends,1);
});
test('partial batch preserves individual Gmail acknowledgments and terminal rejection status',async()=>{
 const f=await fixture();const items=(await(await f.call('queue',payload([clinic(1),clinic(2),clinic(3)]))).json()).items;let n=0;
 const transport=async()=>{n++;return n===2?Response.json({error:{message:'private-provider-details'}},{status:403}):Response.json({id:'ack-'+n});};
 const result=await(await f.call('dispatch',{ids:items.map(x=>x.id)},f.arash,transport)).json();assert.deepEqual(result.items.map(x=>x.status),['sent','failed','sent']);assert(!JSON.stringify(result).includes('private-provider-details'));await f.call('dispatch',{ids:items.map(x=>x.id)},f.arash,transport);assert.equal(n,3);
});
test('disconnect/reconnect never switches a prepared queue to a different Google identity',async()=>{
 const f=await fixture();const item=(await(await f.call('queue',payload())).json()).items[0];f.db.prepare("update google_accounts set status='reconnect_required' where owner_id=?").run(f.arash.userId);assert.equal((await f.call('dispatch',{ids:[item.id]})).status,409);assert.equal(f.calls.length,0);
 f.db.prepare("update google_accounts set status='connected',google_sub='new-google-account' where owner_id=?").run(f.arash.userId);const result=await(await f.call('dispatch',{ids:[item.id]})).json();assert.equal(result.items[0].status,'blocked_account_changed');assert.equal(f.calls.length,0);
});
test('concurrent explicit dispatch claims only once and validates batch size',async()=>{
 const f=await fixture();const item=(await(await f.call('queue',payload())).json()).items[0];await Promise.all([f.call('dispatch',{ids:[item.id]}),f.call('dispatch',{ids:[item.id]})]);assert.equal(f.calls.length,1);assert.equal((await f.call('dispatch',{ids:Array(6).fill(item.id)})).status,400);
});
test('sender email is pinned even when Google subject remains the same',async()=>{
 const f=await fixture();const item=(await(await f.call('queue',payload())).json()).items[0];assert.equal(item.sender,'arash@example.invalid');f.db.prepare('update google_accounts set email=? where owner_id=?').run('changed@example.invalid',f.arash.userId);const result=await(await f.call('dispatch',{ids:[item.id]})).json();assert.equal(result.items[0].status,'blocked_account_changed');assert.equal(f.calls.length,0);
});
test('disconnect during dispatch blocks remaining items instead of using cached account token',async()=>{
 const f=await fixture();const items=(await(await f.call('queue',payload([clinic(1),clinic(2),clinic(3)]))).json()).items;let sends=0;
 const transport=async()=>{sends++;f.db.prepare("update google_accounts set status='reconnect_required' where owner_id=?").run(f.arash.userId);return Response.json({id:'only-first-ack'});};
 const result=await(await f.call('dispatch',{ids:items.map(item=>item.id)},f.arash,transport)).json();assert.equal(sends,1);assert.deepEqual(result.items.map(item=>item.status),['sent','blocked_google_connection','blocked_google_connection']);
});
test('Unicode mail subject encoded words are folded safely and raw MIME has only one recipient',async()=>{
 const f=await fixture();await f.call('queue',{...payload(),subject:'معرفی پزشک '.repeat(30)});const raw=f.db.prepare('select raw_mime from google_send_queue').get().raw_mime;const words=raw.match(/=\?UTF-8\?B\?[^?]+\?=/g);assert(words.length>1);assert(words.every(word=>word.length<=75));assert.equal((raw.match(/^To:/gm)||[]).length,1);assert.equal((raw.match(/^Bcc:/gm)||[]).length,0);
});
function seedReply(f,owner=f.arash,overrides={}){
 const message={id:'original-inbox-id',threadId:'original-thread-id',from:'Clinic <clinic-replies@example.invalid>',replyTo:'Practice Team <recruiter@example.invalid>',subject:'Your application',rfcMessageId:'<original.123@clinic.example.invalid>',direction:'received',...overrides};
 f.db.prepare('INSERT INTO google_mail_messages(owner_id,google_sub,gmail_id,thread_id,message_date,priority,data,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(owner.userId,'google-'+owner.profileId,message.id,message.threadId,Date.now(),'strong',JSON.stringify(message),Date.now());return message;
}
const replyPayload=(message,extra={})=>({replyContext:{messageId:message.id},subject:'Re: '+message.subject,body:'Synthetic reply; no real email.',...extra});
test('reply recipient, references and Gmail thread are derived from the active owner original',async()=>{
 const f=await fixture(),message=seedReply(f);
 const preview=await(await f.call('preview',replyPayload(message))).json();assert.equal(preview.recipients[0].recipient,'recruiter@example.invalid');assert.equal(preview.recipients[0].replyThreadId,message.threadId);assert.equal(f.calls.length,0);
 const first=await(await f.call('queue',replyPayload(message))).json(),again=await(await f.call('queue',replyPayload(message))).json();assert.equal(first.items[0].id,again.items[0].id);assert.equal(first.items[0].replyThreadId,message.threadId);assert.equal(f.calls.length,0);
 const raw=f.db.prepare('SELECT raw_mime FROM google_send_queue').get().raw_mime;assert.match(raw,/^In-Reply-To: <original\.123@clinic\.example\.invalid>$/m);assert.match(raw,/^References: <original\.123@clinic\.example\.invalid>$/m);assert.match(raw,/^To: recruiter@example.invalid$/m);
 const result=await(await f.call('dispatch',{ids:[first.items[0].id]})).json();assert.equal(result.items[0].status,'sent');const gmailBody=JSON.parse(f.calls[0].options.body);assert.equal(gmailBody.threadId,message.threadId);const delivered=Buffer.from(gmailBody.raw,'base64url').toString('utf8');assert.match(delivered,/^In-Reply-To: <original\.123@clinic\.example\.invalid>$/m);await f.call('dispatch',{ids:[first.items[0].id]});assert.equal(f.calls.length,1);
});
test('forged reply thread, recipient, other owner message and mixed clinic/reply fields are rejected',async()=>{
 const f=await fixture(),message=seedReply(f);
 assert.equal((await f.call('queue',replyPayload(message),f.amir)).status,404);
 for(const context of [{messageId:message.id,threadId:'forged-thread'},{messageId:message.id,to:'attacker@example.invalid'},{messageId:message.id,googleSubject:'google-amir'}]){
  const response=await f.call('queue',replyPayload(message,{replyContext:context}));assert([400,403].includes(response.status));
 }
 assert.equal((await f.call('queue',replyPayload(message,{clinicIds:[clinic(1)]}))).status,400);
 assert.equal((await f.call('queue',replyPayload(message,{presetId:ownCV}))).status,400);
 assert.equal((await f.call('queue',replyPayload(message,{subject:'Different thread subject'}))).status,400);
 assert.equal(f.db.prepare('select count(*) n from google_send_queue').get().n,0);assert.equal(f.calls.length,0);
});
test('missing or injectable original RFC headers and outbound messages cannot be threaded',async()=>{
 for(const overrides of [{rfcMessageId:null},{rfcMessageId:'<x@example.invalid>\r\nBcc: attacker@example.invalid'},{rfcMessageId:'not-an-rfc-id'},{direction:'sent'}]){
  const f=await fixture(),message=seedReply(f,f.arash,overrides);assert.equal((await f.call('queue',replyPayload(message))).status,400);assert.equal(f.calls.length,0);
 }
});
test('reconnecting to another Google identity does not expose old reply cache or dispatch old thread',async()=>{
 const f=await fixture(),message=seedReply(f);const first=await(await f.call('queue',replyPayload(message))).json();f.db.prepare('update google_accounts set google_sub=? where owner_id=?').run('replacement-google',f.arash.userId);
 assert.equal((await f.call('queue',replyPayload(message))).status,404);const result=await(await f.call('dispatch',{ids:[first.items[0].id]})).json();assert.equal(result.items[0].status,'blocked_account_changed');assert.equal(f.calls.length,0);
});
test('normal clinic messages do not acquire reply headers or Gmail thread routing',async()=>{
 const f=await fixture();const queued=await(await f.call('queue',payload())).json();assert.equal(queued.items[0].replyThreadId,null);const raw=f.db.prepare('select raw_mime from google_send_queue').get().raw_mime;assert(!raw.includes('In-Reply-To:'));assert(!raw.includes('References:'));await f.call('dispatch',{ids:[queued.items[0].id]});assert.equal(JSON.parse(f.calls[0].options.body).threadId,undefined);
});
test('reply-column upgrade preserves an existing pre-reply queue schema',()=>{
 const db=new DatabaseSync(':memory:');const schema=readFileSync(new URL('../cloud/google-send-schema.sql',import.meta.url),'utf8').replace('  reply_thread_id TEXT,\n','');db.exec(schema);db.exec(readFileSync(new URL('../cloud/google-send-replies.sql',import.meta.url),'utf8'));assert.equal(db.prepare('pragma table_info(google_send_queue)').all().filter(column=>column.name==='reply_thread_id').length,1);
});
test('trusted opportunity review identity pin rejects a changed subject before queue creation',async()=>{
 const f=await fixture();
 const scoped={...f.arash,expectedGoogleIdentity:{subject:'previously-reviewed-subject',email:'arash@example.invalid'}};
 const response=await f.call('queue',payload(),scoped);assert.equal(response.status,409);assert.equal((await response.json()).error,'google_account_changed');
 assert.equal(f.db.prepare('SELECT count(*) n FROM google_send_queue').get().n,0);assert.equal(f.calls.length,0);
});

function scheduleTable(f){f.db.exec(readFileSync(new URL('../cloud/mail-automation-scheduler-schema.sql',import.meta.url),'utf8'));f.env.MAIL_SCHEDULER_ENABLED='true';}
function approvalFor(f,item,overrides={}){
 const at=Date.now(),row=f.db.prepare('SELECT * FROM google_send_queue WHERE id=?').get(item.id);
 const record={id:crypto.randomUUID(),owner_id:f.arash.userId,profile_id:'arash',job_id:crypto.randomUUID(),queue_id:item.id,queue_digest:'synthetic-digest',mailbox:'primary',google_subject:row.google_subject,sender:row.google_email,recipient:row.recipient,cv_version_id:row.cv_version_id,consent_version:'frozen_mail_v1',send_after:at-1000,expires_at:at+300000,status:'approved',created_at:at,updated_at:at,...overrides};
 f.db.prepare(`INSERT INTO mail_scheduled_approvals(${Object.keys(record).join(',')}) VALUES(${Object.keys(record).map(()=>'?').join(',')})`).run(...Object.values(record));return record;
}
const trusted=(f,approval)=>({...f.arash,rootUserId:f.arash.userId,mailbox:'primary',scheduledApprovalId:approval.id});
test('manual dispatch cannot consume a scheduled queue, including mixed manual/scheduled batches',async()=>{
 const f=await fixture(),items=(await(await f.call('queue',{...payload([clinic(1),clinic(2)]),cvVersionId:ownCV})).json()).items;scheduleTable(f);approvalFor(f,items[1],{send_after:Date.now()+60000});
 const response=await f.call('dispatch',{ids:items.map(i=>i.id)});assert.equal(response.status,409);assert.equal((await response.json()).error,'scheduled_queue_requires_scheduler');assert.equal(f.calls.length,0);assert.equal(f.db.prepare("SELECT count(*) n FROM google_send_queue WHERE status='queued'").get().n,2);
});
test('trusted scheduled dispatch requires the exact due sending approval and its owner, mailbox and identity',async()=>{
 for(const override of [{status:'approved'},{send_after:Date.now()+60000},{expires_at:Date.now()-1000},{owner_id:'other-owner'},{profile_id:'amir'},{mailbox:'secondary'},{google_subject:'another-google-subject'},{recipient:'other@example.invalid'},{cv_version_id:foreignCV},{consent_version:'unreviewed'}]){
  const f=await fixture(),item=(await(await f.call('queue',{...payload(),cvVersionId:ownCV})).json()).items[0];scheduleTable(f);const approval=approvalFor(f,item,{status:'sending',...override});
  const response=await f.call('dispatch',{ids:[item.id]},trusted(f,approval));assert.equal(response.status,409);assert.equal(f.calls.length,0);assert.equal(f.db.prepare('SELECT status FROM google_send_queue WHERE id=?').get(item.id).status,'queued');
 }
 const f=await fixture(),item=(await(await f.call('queue',{...payload(),cvVersionId:ownCV})).json()).items[0];scheduleTable(f);const approval=approvalFor(f,item,{status:'sending'});
 const first=await(await f.call('dispatch',{ids:[item.id]},trusted(f,approval))).json();assert.equal(first.items[0].status,'sent');await f.call('dispatch',{ids:[item.id]},trusted(f,approval));assert.equal(f.calls.length,1);
});
test('missing approval or disabled scheduler cannot be bypassed with a forged trusted context or payload field',async()=>{
 const f=await fixture(),item=(await(await f.call('queue',{...payload(),cvVersionId:ownCV})).json()).items[0],fake={id:crypto.randomUUID()};
 assert.equal((await f.call('dispatch',{ids:[item.id]},trusted(f,fake))).status,503);
 f.env.MAIL_SCHEDULER_ENABLED='true';assert.equal((await f.call('dispatch',{ids:[item.id]})).status,503);
 scheduleTable(f);assert.equal((await f.call('dispatch',{ids:[item.id]},trusted(f,fake))).status,409);
 assert.equal((await f.call('dispatch',{ids:[item.id],scheduledApprovalId:fake.id})).status,400);
 const approval=approvalFor(f,item,{status:'sending'});f.env.MAIL_SCHEDULER_ENABLED='false';assert.equal((await f.call('dispatch',{ids:[item.id]},trusted(f,approval))).status,409);assert.equal(f.calls.length,0);
});
test('the atomic Gmail claim rejects an approval created after manual preflight',async()=>{
 const f=await fixture(),item=(await(await f.call('queue',{...payload(),cvVersionId:ownCV})).json()).items[0];scheduleTable(f);const original=f.env.GOOGLE_DB;let injected=false;
 f.env.GOOGLE_DB={...original,prepare(sql){if(!injected&&sql.startsWith("UPDATE google_send_queue SET status='sending'")){injected=true;approvalFor(f,item,{send_after:Date.now()+60000});}return original.prepare(sql);}};
 const response=await(await f.call('dispatch',{ids:[item.id]})).json();assert.equal(injected,true);assert.equal(response.items[0].status,'not_claimed');assert.equal(f.calls.length,0);assert.equal(f.db.prepare('SELECT status FROM google_send_queue WHERE id=?').get(item.id).status,'queued');
});

test('follow-up-column upgrade preserves existing reply queues and keeps new routing nullable',()=>{
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../cloud/google-send-schema.sql',import.meta.url),'utf8').replace('  follow_up_context TEXT,\n',''));
 db.exec(readFileSync(new URL('../cloud/google-send-followups.sql',import.meta.url),'utf8'));
 assert.equal(db.prepare('pragma table_info(google_send_queue)').all().filter(column=>column.name==='follow_up_context').length,1);
});

test('trusted GP applications freeze two encrypted PDFs and deliver short body plus exact Unicode filenames',async()=>{
 const {buildGpApplicationEmail}=await import('../cloud/gp-mail-documents.mjs');
 const f=await fixture(),practiceName='St Mary’s Practice',coverLetter='Dear Practice Manager,\n\nA distinct long cover letter describing the verified practice.\n\nKind regards,\nDr Arash Entezar';
 const scoped={...f.arash,applicationDocuments:{practiceName,coverLetter}};
 const input={...payload(),body:buildGpApplicationEmail({practiceName}),cvVersionId:ownCV};
 const preview=await(await f.call('preview',input,scoped)).json();
 assert.equal(preview.attachments.length,2);assert.equal(preview.attachments[0].name,'Dr Arash Entezar – CV.pdf');assert.equal(preview.attachments[1].name,'Dr Arash Entezar – Cover Letter – St Mary’s Practice.pdf');assert(!JSON.stringify(preview).includes('bytes'));
 const queued=await(await f.call('queue',input,scoped)).json();assert.deepEqual(queued.attachments,preview.attachments);assert.deepEqual(queued.items[0].attachments,preview.attachments);
 const row=f.db.prepare('select * from google_send_queue').get();assert.match(row.raw_mime,/^application-v1\./);assert(!row.raw_mime.includes('cover letter'));
 const again=await(await f.call('queue',input,scoped)).json();assert.equal(again.items[0].id,queued.items[0].id);
 const sent=await(await f.call('dispatch',{ids:[row.id]})).json();assert.equal(sent.items[0].status,'sent');
 const raw=Buffer.from(JSON.parse(f.calls[0].options.body).raw,'base64url').toString('utf8');assert.equal((raw.match(/Content-Type: application\/pdf/g)||[]).length,2);assert(!raw.includes('wordprocessingml'));
 const parts=raw.split(/--immi_[^\r\n]+\r\n/).slice(1,4);
 assert.equal(Buffer.from(parts[0].split('\r\n\r\n')[1].trim(),'base64').toString('utf8'),input.body);
 for(let i=0;i<2;i++){
  const part=parts[i+1],header=part.split('\r\n\r\n')[0],segments=[...header.matchAll(/filename\*\d+\*=([^;\r\n]+)/g)].map(m=>m[1]).join('').replace(/^UTF-8''/,'');
  assert.equal(decodeURIComponent(segments),preview.attachments[i].name);
  const pdf=Buffer.from(part.split('\r\n\r\n')[1].trim(),'base64');assert.equal(pdf.length,preview.attachments[i].size);assert.equal(Buffer.from(await crypto.subtle.digest('SHA-256',pdf)).toString('hex'),preview.attachments[i].hash);
 }
 assert.match(Buffer.from(parts[2].split('\r\n\r\n')[1].trim(),'base64').toString('latin1'),/distinct long cover letter/);
});
test('GP documents cannot be supplied by client JSON or another owner and changed frozen content creates new queue',async()=>{
 const f=await fixture(),input={...payload(),cvVersionId:ownCV},documents={practiceName:'Synthetic Practice',coverLetter:'Synthetic reviewed cover letter'};
 assert.equal((await f.call('queue',{...input,applicationDocuments:documents})).status,400);
 assert.equal((await f.call('queue',input,{...f.amir,applicationDocuments:documents})).status,403);
 const scoped={...f.arash,applicationDocuments:documents};
 assert.equal((await f.call('queue',payload(),scoped)).status,400);
 assert.equal((await f.call('queue',{...input,replyContext:{messageId:'x'}},scoped)).status,400);
 const a=await(await f.call('queue',input,scoped)).json(),b=await(await f.call('queue',input,{...scoped,applicationDocuments:{...documents,coverLetter:documents.coverLetter+' Changed.'}})).json();assert.notEqual(a.items[0].id,b.items[0].id);
 const unsupported=await f.call('queue',input,{...scoped,applicationDocuments:{...documents,coverLetter:'فارسی'}});assert.equal(unsupported.status,422);assert.deepEqual(await unsupported.json(),{error:'gp_application_pdf_text_unsupported',document:'cover_letter'});
});
test('tampered GP PDF ciphertext and removed encryption prefix fail before Gmail transport',async()=>{
 for(const mutate of [raw=>raw.slice(0,-4)+'AAAA',()=> 'MIME-Version: 1.0\r\n\r\nInjected']){
  const f=await fixture(),scoped={...f.arash,applicationDocuments:{practiceName:'Synthetic Practice',coverLetter:'Synthetic cover'}};
  const queued=await(await f.call('queue',{...payload(),cvVersionId:ownCV},scoped)).json(),row=f.db.prepare('select * from google_send_queue').get();
  f.db.prepare('update google_send_queue set raw_mime=? where id=?').run(mutate(row.raw_mime),row.id);
  const result=await(await f.call('dispatch',{ids:[queued.items[0].id]})).json();assert.equal(result.items[0].reason,'attachment_integrity_failed');assert.equal(f.calls.length,0);
 }
});
