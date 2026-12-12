import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleMailSchedulerRequest as schedule,dispatchScheduledMail as dispatch} from '../cloud/mail-automation-scheduler.mjs';
import {encryptGoogleSecret} from '../cloud/google-oauth.mjs';
import {handleGoogleSendRequest as google} from '../cloud/google-send.mjs';

const origin='https://synthetic.example.invalid';
const cv='22222222-2222-4222-8222-222222222222';
const at=minutes=>new Date(Date.now()+minutes*60000).toISOString();
function binding(db){
 const wrap=(sql,p=[])=>({
  bind:(...args)=>wrap(sql,args),
  async first(){return db.prepare(sql).get(...p)||null;},
  async all(){return {results:db.prepare(sql).all(...p)};},
  async run(){return {meta:db.prepare(sql).run(...p)};},
 });
 return {prepare:wrap,async batch(statements){
  db.exec('BEGIN');
  try{const results=[];for(const statement of statements)results.push(await statement.all());db.exec('COMMIT');return results;}
  catch(e){db.exec('ROLLBACK');throw e;}
 }};
}
async function fixture(profile='arash',mailbox='primary'){
 const db=new DatabaseSync(':memory:');
 for(const name of ['google-schema','google-mail-schema','google-send-schema','mail-automation-schema','mail-automation-scheduler-schema'])
  db.exec(readFileSync(new URL('../cloud/'+name+'.sql',import.meta.url),'utf8'));
 const owner=profile+'-owner',scoped=owner+(mailbox==='secondary'?':secondary':''),email=profile+'-'+mailbox+'@example.invalid';
 const env={GOOGLE_DB:binding(db),OPPORTUNITY_DB:{},GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',
  GOOGLE_TOKEN_KEY:Buffer.alloc(32,3).toString('base64'),GOOGLE_REDIRECT_URI:origin+'/api/google/callback',GOOGLE_SECONDARY_EMAIL:email,
  MAIL_SCHEDULER_ENABLED:'true',SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic',AUTOMATION_MEMBERSHIP_KEY:'m'.repeat(43)};
 const cipher=await encryptGoogleSecret(env,scoped,{access_token:'synthetic-token',refresh_token:'synthetic-refresh'});
 db.prepare('INSERT INTO google_accounts VALUES(?,?,?,?,?,?,?,?,?)').run(scoped,profile,'test-sub',email,JSON.stringify(['https://www.googleapis.com/auth/gmail.send']),cipher,Date.now()+3600000,'connected',Date.now());
 const id='cl_00000000000000000001',recipient='recruit@example.invalid',text='Synthetic message\nنامهٔ آزمایشی';
 const context={userId:scoped,rootUserId:owner,profileId:profile,mailbox,rest:async table=>{
  if(table==='immi_clinics')return [{id,data:{email:recipient}}];
  if(table==='immi_cv_versions')return [{id:cv,text:'Synthetic CV',version:2}];
  throw Error('Unexpected access');
 }};
 const calls=[],fetcher=async(url,opts)=>{
  if(url===env.SUPABASE_URL+'/rest/v1/rpc/immi_automation_owner_active')return Response.json(true);
  calls.push(url);assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  assert.equal(opts.headers.Authorization,'Bearer synthetic-token');return Response.json({id:'mock-ack'});
 };
 const post=input=>({method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(input)});
 const make=async(subject='Synthetic GP',attach=false)=>{
  const r=await google(new Request(origin+'/api/google/mail/queue',post({subject,body:text,clinicIds:[id],...(attach?{cvVersionId:cv}:{})})),env,context,fetcher);
  assert.equal(r.status,201);return (await r.json()).items[0].id;
 };
 const call=(path='',input,person=profile,details=true)=>schedule(
  new Request(origin+'/api/mail-automation/scheduler'+path+'?profile='+person+(details?'&details=true':''),input?post(input):{}),
  env,{userId:person+'-owner',profileId:person});
 const approve=async(queueId,sendAfter=at(2))=>{
  const response=await call('/queue',{queueId,sendAfter,confirmSend:true}),result=await response.json();
  assert.equal(response.status,201,JSON.stringify(result));return result;
 };
 const edit=(a,t=at(10))=>({approvalId:a.id,sendAfter:t,expectedSendAfter:a.sendAfter,confirmSend:true});
 const due=()=>db.prepare("UPDATE mail_scheduled_approvals SET send_after=?,expires_at=? WHERE status='approved'").run(Date.now()-1000,Date.now()+1200000);
 return {db,env,owner,scoped,context,calls,call,fetcher,make,approve,edit,due,text,email,recipient};
}

test('explicit composer schedules show only this sender, retain subject, plain text and optional CV and dispatch once',async()=>{
 for(const [profile,slot,attach] of [['amir','primary',false],['arash','secondary',true]]){
  const f=await fixture(profile,slot),queueId=await f.make('Synthetic GP',attach);
  const approval=await f.approve(queueId);
  assert.equal(approval.status,'approved');assert.equal(approval.sender,f.email);assert.equal(approval.mailbox,slot);assert.equal(approval.sent,false);
  const summary=await (await f.call('',undefined,profile,false)).json();
  assert.equal(summary.approvals[0].body,undefined);
  const r=await f.call();assert.equal(r.headers.get('cache-control'),'no-store');
  const data=await r.json(),item=data.approvals[0];assert.equal(item.kind,'composer_v1');
  assert.equal(item.subject,'Synthetic GP');assert.equal(item.body,f.text);
  assert.equal(item.cvVersionId,attach?cv:null);
  assert.equal(Boolean(item.attachmentName),attach);
  assert.doesNotMatch(JSON.stringify(data),/test-sub|raw_mime|queue_digest|MIME-Version|synthetic-token/);
  assert.equal(f.calls.length,0);
  const edit=f.edit(approval);
  const next=await f.call('/reschedule',edit);
  assert.equal(next.status,200);assert.equal((await next.json()).sendAfter,edit.sendAfter);
  assert.equal((await f.call('/reschedule',edit)).status,409);
  assert.equal(f.db.prepare('SELECT count(*) n FROM mail_scheduled_approvals').get().n,1);
  f.due();assert.equal((await dispatch(f.env,f.fetcher)).status,'sent');
  assert.equal((await dispatch(f.env,f.fetcher)).attempted,0);assert.equal(f.calls.length,1);
  assert.equal((await f.call('/reschedule',f.edit(approval))).status,409);
 }
});
test('queue scheduling blocks hidden overrides, application rerouting, other users and unverified identities',async()=>{
 const f=await fixture(),queueId=await f.make(),input={queueId,confirmSend:true,sendAfter:at(5)};
 assert.equal((await f.call('/queue',input,'amir')).status,404);
 assert.equal((await f.call('/queue',{...input,confirmSend:false})).status,400);
 assert.equal((await f.call('/queue',{...input,recipient:'other@example.invalid'})).status,400);
 assert.equal((await f.call('/queue',{...input,sendAfter:at(24*60)})).status,400);
 f.db.exec("UPDATE google_send_queue SET mail_opportunity_context='{}'");
 assert.equal((await f.call('/queue',input)).status,409);
 f.db.exec("UPDATE google_send_queue SET mail_opportunity_context=NULL,raw_mime=raw_mime||'.public-v1'");
 assert.equal((await f.call('/queue',input)).status,409);
 const other=await f.make('Another');
 const approved=await f.approve(other);
 assert.equal((await f.call('/reschedule',f.edit(approved),'amir')).status,404);
 assert.equal((await f.call('/cancel',{approvalId:approved.id},'amir')).status,404);
 assert.deepEqual((await (await f.call('',undefined,'amir')).json()).approvals,[]);
 f.db.exec("UPDATE google_accounts SET google_sub='another'");
 assert.deepEqual((await (await f.call()).json()).approvals,[]);
 assert.equal((await f.call('/reschedule',f.edit(approved))).status,409);
 assert.equal(f.calls.length,0);
});
test('reschedule keeps old time on conflict or suppression and cancel removes only the reviewed queue',async()=>{
 const f=await fixture(),id=await f.make(),other=await f.make('Unrelated'),a=await f.approve(id);
 for(const change of [{confirmSend:false},{expectedSendAfter:at(6)},{sendAfter:at(0)},{subject:'Unsafe field'}]){
  assert((await f.call('/reschedule',{...f.edit(a),...change})).status>=400);
 }
 f.db.prepare('INSERT INTO google_send_suppressions VALUES(?,?,?)').run(f.owner+':secondary',f.recipient,at(0));
 assert.equal((await f.call('/reschedule',f.edit(a))).status,409);
 assert.equal(f.db.prepare('SELECT send_after FROM mail_scheduled_approvals').get().send_after,Date.parse(a.sendAfter));
 assert.equal((await f.call('/cancel',{approvalId:a.id,expectedSendAfter:at(6)})).status,409);
 assert.equal(f.db.prepare('SELECT count(*) n FROM google_send_queue').get().n,2);
 assert.equal((await f.call('/cancel',{approvalId:a.id,expectedSendAfter:a.sendAfter})).status,200);
 assert.equal(f.db.prepare('SELECT id FROM google_send_queue').get().id,other);
 assert.equal(f.db.prepare('SELECT count(*) n FROM mail_automation_jobs').get().n,0);
 assert.equal((await f.call('/reschedule',f.edit(a))).status,409);
 assert.equal(f.calls.length,0);
});
test('a concurrent new time wins over stale scheduled claim and stale block without deleting its queue',async()=>{
 for(const member of [true,false]){
  const f=await fixture(),id=await f.make(),a=await f.approve(id);f.due();
  a.sendAfter=new Date(f.db.prepare('SELECT send_after FROM mail_scheduled_approvals').get().send_after).toISOString();
  const edit=f.edit(a);
  let moved=false;
  const result=await dispatch(f.env,async(url,opts)=>{
   if(!moved&&url.endsWith('/immi_automation_owner_active')){
    moved=true;assert.equal((await f.call('/reschedule',edit)).status,200);return Response.json(member);
   }
   return f.fetcher(url,opts);
  });
  assert.equal(result.attempted,0);assert.equal(f.calls.length,0);
  const current=f.db.prepare('SELECT status,send_after FROM mail_scheduled_approvals').get();
  assert.equal(current.status,'approved');assert.equal(current.send_after,Date.parse(edit.sendAfter));
  assert.equal(f.db.prepare('SELECT id FROM google_send_queue').get().id,id);
 }
});
test('scheduled quota cannot create a fourth job or authorize two deliveries of one queue row',async()=>{
 const f=await fixture(),ids=[];for(let i=0;i<4;i++)ids.push(await f.make('Synthetic '+i));
 const sendAfter=at(30);
 for(const id of ids.slice(0,3))await f.approve(id,sendAfter);
 for(const id of [ids[0],ids[3]])assert.equal((await f.call('/queue',{queueId:id,sendAfter,confirmSend:true})).status,409);
 assert.equal(f.db.prepare('SELECT count(*) n FROM mail_automation_jobs').get().n,3);
 assert.equal(f.db.prepare('SELECT count(*) n FROM mail_scheduled_approvals').get().n,3);
 assert.equal(f.calls.length,0);
});
test('reply restoration requires an exact same-owner Gmail parent and changed routing blocks transport',async()=>{
 const f=await fixture(),id=await f.make(),rfc='<mail@example.invalid>';
 f.db.prepare("UPDATE google_send_queue SET reply_thread_id='thread1',raw_mime=replace(raw_mime,'MIME-Version: 1.0',?)").run('MIME-Version: 1.0\r\nIn-Reply-To: '+rfc+'\r\nReferences: '+rfc);
 const insert=(owner,sub,msg)=>f.db.prepare('INSERT INTO google_mail_messages VALUES(?,?,?,?,?,?,?,?)').run(owner,sub,msg,'thread1',Date.now(),'normal',JSON.stringify({rfcMessageId:rfc}),Date.now());
 insert('amir-owner','test-sub','foreign');insert(f.scoped,'previous','old');
 await f.approve(id);const current=async()=> (await (await f.call()).json()).approvals[0];
 assert.equal((await current()).replyContext,null);
 insert(f.scoped,'test-sub','actual');
 assert.deepEqual((await current()).replyContext,{messageId:'actual',threadId:'thread1',to:f.recipient});
 f.db.exec("UPDATE google_send_queue SET reply_thread_id='another'");
 f.due();await dispatch(f.env,f.fetcher);assert.equal(f.calls.length,0);
});

test('editor cancellation releases a tagged unattempted public application but not an untagged legacy queue',async()=>{
 for(const tagged of [false,true]){
  const f=await fixture(),id=await f.make(),a=await f.approve(id);
  f.db.exec("UPDATE mail_automation_jobs SET snapshot_json=json_set(snapshot_json,'$.kind','opportunity_application_v1')");
  if(tagged)f.db.exec("UPDATE google_send_queue SET raw_mime=raw_mime||'.public-v1'");
  assert.equal((await f.call('/cancel',{approvalId:a.id,expectedSendAfter:a.sendAfter})).status,200);
  assert.equal(f.db.prepare('SELECT count(*) n FROM google_send_queue').get().n,tagged?0:1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM mail_automation_jobs').get().n,tagged?0:1);
  assert.equal(f.db.prepare('SELECT status FROM mail_scheduled_approvals').get().status,'cancelled');
  assert.equal(f.calls.length,0);
 }
});
