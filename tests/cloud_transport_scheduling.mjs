import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {encryptGoogleSecret} from '../cloud/google-oauth.mjs';
import {normalizeMessage} from '../cloud/google-mail.mjs';
import {handleMailOpportunitySendRequest} from '../cloud/mail-opportunity-send.mjs';
import {handleGoogleSendRequest,queuedApplicationText,queuedPlainText,queuedReplyMessageId} from '../cloud/google-send.mjs';
import {ingestMailOpportunities} from '../cloud/mail-opportunities.mjs';
import {dispatchScheduledMail,handleMailSchedulerRequest} from '../cloud/mail-automation-scheduler.mjs';
import {handleManualOutreachRequest} from '../cloud/manual-outreach.mjs';
import {seedVerifiedMailOpportunity} from './helpers/mail_opportunity_fixture.mjs';
const owner='11111111-1111-4111-8111-111111111111',cv1='22222222-2222-4222-8222-222222222222';

const origin='https://app.example.invalid',scopes=['https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.send'];
const profile={name:'Synthetic Applicant',planning:{gpApplicationWriting:{confirmedByOwner:true,writingVersion:'human-four-paragraph-v1',openingParagraph:'I am a general practitioner seeking a long-term supervised GP role in Australia.',closingParagraph:'Please let me know a convenient time to discuss how I can support your practice.',signatureEmail:'applicant@example.invalid',signaturePhone:'+61000000000'}}};
const cvText='Managed chronic disease consultations, acute presentations and preventive care in general practice.';
const raw=id=>({id,threadId:'thread_'+id,internalDate:String(Date.now()-60000),labelIds:['INBOX'],payload:{mimeType:'text/plain',headers:[{name:'From',value:'Practice Manager <manager@clinic.example.invalid>'},{name:'To',value:'applicant@example.invalid'},{name:'Subject',value:'Australia General Practitioner vacancy at Harbour Medical Centre'},{name:'Message-ID',value:'<'+id+'@clinic.example.invalid>'}],body:{data:Buffer.from('Harbour Medical Centre is recruiting a general practitioner in regional Australia. Harbour Medical Centre provides chronic disease management, preventive care and wound care. Level 1 supervision and visa sponsorship may be available. Please email manager@clinic.example.invalid. https://clinic.example.invalid/careers/gp').toString('base64url')}}});

async function fixture(t){
 t.mock.timers.enable({apis:['Date'],now:Date.now()});
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 for(const file of ['google','google-send','mail-automation','mail-automation-scheduler','clinic-bank','mail-opportunities','mail-opportunity-research','gp-letter-edits']){
  db.exec(readFileSync(new URL('../cloud/'+file+'-schema.sql',import.meta.url),'utf8'));
 }
 const statement=(sql,args=[])=>({
  bind:(...values)=>statement(sql,values),
  first:()=>db.prepare(sql).get(...args)||null,
  all:()=>({results:db.prepare(sql).all(...args)}),
  run:()=>({meta:db.prepare(sql).run(...args)}),
 });
 const binding={prepare:statement,batch(statements){
  db.exec('BEGIN');
  try{const result=statements.map(item=>item.all());db.exec('COMMIT');return result;}
  catch(error){db.exec('ROLLBACK');throw error;}
 }};
 const env={GOOGLE_DB:binding,GOOGLE_TOKEN_KEY:Buffer.alloc(32,12).toString('base64'),GOOGLE_CLIENT_ID:'synthetic',
  GOOGLE_CLIENT_SECRET:'synthetic',GOOGLE_REDIRECT_URI:origin+'/api/google/callback',OPPORTUNITY_DB:{},
  MAIL_SCHEDULER_ENABLED:'true',SUPABASE_URL:'https://synthetic.supabase.co',
  SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic',AUTOMATION_MEMBERSHIP_KEY:'m'.repeat(43)};
 const ctx={userId:owner+':secondary',rootUserId:owner,profileId:'arash',mailbox:'secondary',rest:async table=>{
  if(table==='immi_profiles')return [{data:profile}];
  if(table==='immi_cv_defaults')return [];
  if(table==='immi_cv_versions')return [{id:cv1,text:cvText,version:1}];
  throw Error('Unexpected table '+table);
 }};
 const cipher=await encryptGoogleSecret(env,ctx.userId,{access_token:'synthetic',refresh_token:'refresh'});
 const identity={subject:'synthetic-sub',email:'secondary@example.invalid'};
 db.prepare('INSERT INTO google_accounts VALUES(?,?,?,?,?,?,?,?,?)').run(ctx.userId,'arash',identity.subject,identity.email,JSON.stringify(scopes),cipher,Date.now()+3600000,'connected',Date.now());
 const message=raw('source_secondary'),deliveries=[];
 const fetcher=async(url,options={})=>{
  if(url===env.SUPABASE_URL+'/rest/v1/rpc/immi_automation_owner_active')return Response.json(true);
  assert.equal(options.headers.Authorization,'Bearer synthetic');
  if(url.endsWith('/messages/send')){
   deliveries.push(Buffer.from(JSON.parse(options.body).raw,'base64url').toString('utf8'));
   return Response.json({id:'synthetic-sent'});
  }
  assert.equal(new URL(url).pathname.split('/').at(-1),message.id);
  return Response.json(message);
 };
 async function seed(){
  const writingContext={profile,cvText,cvVersionId:cv1};
  await ingestMailOpportunities(env,ctx,[normalizeMessage(message)],identity,{writingContext});
  const {id}=db.prepare('SELECT id FROM private_mail_opportunities').get();
  await seedVerifiedMailOpportunity(db,id,writingContext);
  return id;
 }
 const request=(path,body)=>new Request(origin+'/api/'+path+'?profile=arash',{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const send=(id,action,body)=>handleMailOpportunitySendRequest(request('google/mail-opportunities/'+id+'/'+action,body),env,ctx,fetcher);
 const manual=(action,body)=>handleManualOutreachRequest(request('google/manual-outreach/'+action,body),env,ctx,fetcher);
 const queue=async()=> (await (await handleGoogleSendRequest(request('google/mail/queue'),env,ctx,fetcher)).json()).items;
 const schedule=queueId=>handleMailSchedulerRequest(request('mail-automation/scheduler/queue',{queueId,confirmSend:true,sendAfter:later()}),env,{...ctx,userId:owner,mailbox:'primary'});
 const details=async()=>{
  const response=await handleMailSchedulerRequest(new Request(origin+'/api/mail-automation/scheduler?profile=arash&details=true'),env,{userId:owner,profileId:'arash'});
  assert.equal(response.status,200);
  return (await response.json()).approvals[0];
 };
 return {db,env,ctx,identity,request,fetcher,deliveries,seed,send,manual,queue,schedule,details};
}
const later=()=>new Date(Date.now()+120000).toISOString();

for(const changeDraft of [false,true]){
 test('scheduled tailored application '+(changeDraft?'blocks a changed draft':'keeps its approved text, mailbox and attachments'),async t=>{
  const f=await fixture(t),id=await f.seed();
  const review=await (await f.send(id,'preview',{cvVersionId:cv1})).json();
  assert(['job_application','initial_enquiry'].includes(review.outreachMode),JSON.stringify(review));
  const response=await f.send(id,'schedule',{cvVersionId:cv1,recipient:review.recipient,reviewHash:review.reviewHash,confirmSend:true,sendAfter:later()});
  const scheduled=await response.json();
  assert.equal(response.status,201,JSON.stringify(scheduled));
  assert.equal(scheduled.outreachMode,review.outreachMode);
  const [item]=await f.queue();
  assert.equal(item.scheduled,true);
  assert.equal(item.scheduleAtSource,true);
  assert.equal(item.raw_mime,undefined);
  const row=f.db.prepare('SELECT * FROM google_send_queue').get();
  assert.equal(await queuedPlainText(f.env,row),review.body);
  assert.equal((await queuedApplicationText(f.env,row)).coverLetter,review.coverLetter);
  assert(!row.raw_mime.includes(review.coverLetter));
  assert.equal((await f.details()).coverLetter,review.coverLetter);
  assert.equal((await dispatchScheduledMail(f.env,f.fetcher)).attempted,0);
  assert.equal(f.deliveries.length,0);
  if(changeDraft)f.db.prepare("UPDATE private_mail_opportunities SET draft_json='{}' WHERE id=?").run(id);
  t.mock.timers.tick(121000);
  const result=await dispatchScheduledMail(f.env,f.fetcher);
  assert.equal(result.status,changeDraft?'blocked':'sent',JSON.stringify(result));
  assert.equal(f.deliveries.length,changeDraft?0:1);
  if(!changeDraft){
   assert.equal((await f.queue())[0].scheduled,undefined);
   assert(!f.deliveries[0].includes('\0'));
   assert(!f.deliveries[0].includes(review.coverLetter));
   assert(f.deliveries[0].includes('To: '+review.recipient+'\r\n'));
   assert.equal(f.deliveries[0].match(/Content-Type: application\/pdf/g)?.length,2);
  }
 });
}
test('manual queue requires review and only dispatches after explicit scheduling, including without CV',async t=>{
 const f=await fixture(t),draft={recipient:'test@clinic.example.invalid',subject:'GP enquiry',body:'Hello,\nI am enquiring about a position.\nThank you.'};
 const review=await (await f.manual('preview',draft)).json();
 assert.equal((await f.manual('queue',draft)).status,409);
 const approved={...draft,confirmSend:true,reviewHash:review.reviewHash};
 assert.equal((await f.manual('queue',{...approved,body:'unreviewed'})).status,409);
 const response=await f.manual('queue',approved),item=await response.json();
 assert.equal(response.status,201,JSON.stringify(item));
 assert.equal(item.status,'queued');
 assert.equal(item.sender,f.identity.email);
 assert.equal(item.recipient,draft.recipient);
 assert.equal(item.sent,false);
 assert.equal((await (await f.manual('queue',approved)).json()).reused,true);
 const row=f.db.prepare('SELECT * FROM google_send_queue').get();
 assert.equal(await queuedPlainText(f.env,row),draft.body);
 assert.equal(await queuedReplyMessageId(f.env,row),null);
 assert.equal(await queuedPlainText(f.env,{...row,raw_mime:'corrupt'}),null);
 const reply={...row,reply_thread_id:'thread',raw_mime:row.raw_mime.replace('\r\nContent-Type:', '\r\nIn-Reply-To: <msg@example.invalid>\r\nReferences: <msg@example.invalid>\r\nContent-Type:')};
 assert.equal(await queuedReplyMessageId(f.env,reply),'<msg@example.invalid>');
 assert.equal((await f.queue())[0].scheduled,undefined);
 const schedule=await f.schedule(item.id);
 assert.equal(schedule.status,201,await schedule.text());
 assert.equal((await f.queue())[0].scheduled,true);
 assert.equal(f.deliveries.length,0);
 t.mock.timers.tick(121000);
 const result=await dispatchScheduledMail(f.env,f.fetcher);
 assert.equal(result.status,'sent',JSON.stringify(result));
 assert.equal(f.deliveries.length,1);
});

test('manual application cover letter stays encrypted and can be edited only by its mailbox',async t=>{
 const f=await fixture(t),draft={recipient:'manager@clinic.example.invalid',subject:'GP enquiry',body:'Please find my application attached.',
  cvVersionId:cv1,practiceName:'Synthetic Practice',coverLetter:'This is the fictional cover letter for this application.'};
 const review=await (await f.manual('preview',draft)).json();
 const response=await f.manual('queue',{...draft,reviewHash:review.reviewHash,confirmSend:true});
 assert.equal(response.status,201,await response.text());
 const row=f.db.prepare('SELECT * FROM google_send_queue').get();
 assert(!row.raw_mime.includes(draft.coverLetter));
 assert.equal(await queuedPlainText(f.env,row),draft.body);
 assert.deepEqual(await queuedApplicationText(f.env,row),{practiceName:draft.practiceName,coverLetter:draft.coverLetter});
 await assert.rejects(queuedApplicationText(f.env,{...row,owner_id:owner}),/attachment_integrity_failed/);
 await assert.rejects(queuedPlainText(f.env,{...row,raw_mime:row.raw_mime.replace(/\.editable-v1$/,'')}),/attachment_integrity_failed/);
 const scheduled=await f.schedule(row.id);
 assert.equal(scheduled.status,201,await scheduled.text());
 const detail=await f.details();
 assert.equal(detail.coverLetter,draft.coverLetter);
 assert.equal(detail.sourceLabel,draft.practiceName);
 assert.equal(f.deliveries.length,0);
});

test('source-bound outreach cannot bypass source checks before job linkage and never sends storage markers',async t=>{
 const f=await fixture(t),clinic='cl_00000000000000000001';
 const context={...f.ctx,expectedGoogleIdentity:f.identity,rest:async table=>{
  if(table==='immi_presets')return [{data:{subject:'GP enquiry',body:'Please find my application attached.'}}];
  if(table==='immi_clinics')return [{id:clinic,data:{email:'clinic@example.invalid'}}];
  return f.ctx.rest(table);
 }};
 const post=(action,body)=>handleGoogleSendRequest(f.request('google/mail/'+action,body),f.env,context,f.fetcher);
 const response=await post('queue',{clinicIds:[clinic],presetId:'33333333-3333-4333-8333-333333333333',cvVersionId:cv1});
 assert.equal(response.status,201,await response.text());
 const [item]=await f.queue();
 assert.equal(item.scheduleAtSource,true);
 assert.equal((await f.schedule(item.id)).status,409);
 assert.equal(f.deliveries.length,0);
 const delivery=await post('dispatch',{ids:[item.id]});
 assert.equal(delivery.status,200,await delivery.text());
 assert.equal(f.deliveries.length,1);
 assert(!f.deliveries[0].includes('.public-v1'));
});
