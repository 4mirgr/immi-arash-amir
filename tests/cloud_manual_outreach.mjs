import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleManualOutreachRequest} from '../cloud/manual-outreach.mjs';
import {encryptGoogleSecret} from '../cloud/google-oauth.mjs';
import {createHandler} from '../cloud/worker.mjs';

const origin='https://workspace.example.invalid';
const owners={arash:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',amir:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'};
const cvs={arash:'aaaaaaaa-aaaa-4aaa-8aaa-111111111111',amir:'bbbbbbbb-bbbb-4bbb-8bbb-111111111111'};
const presetId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const path='/api/google/manual-outreach/';
const letter={
 recipient:'manager@practice.example.invalid',
 subject:'General employment enquiry',
 body:'Dear Practice Manager, I would welcome a conversation about joining your team.',
};

function bindDb(db){
 function wrap(sql,params=[]){
  return {
   bind(...args){return wrap(sql,args);},
   async first(){return db.prepare(sql).get(...params)||null;},
   async all(){return {results:db.prepare(sql).all(...params)};},
   async run(){return {meta:db.prepare(sql).run(...params)};},
  };
 }
 return {prepare:sql=>wrap(sql)};
}

async function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const schema of ['google-schema.sql','google-send-schema.sql','mail-automation-schema.sql']){
  db.exec(readFileSync(new URL('../cloud/'+schema,import.meta.url),'utf8'));
 }
 const env={GOOGLE_DB:bindDb(db),GOOGLE_CLIENT_ID:'synthetic-client',GOOGLE_CLIENT_SECRET:'synthetic-secret',
  GOOGLE_TOKEN_KEY:Buffer.alloc(32,5).toString('base64'),GOOGLE_REDIRECT_URI:origin+'/api/google/callback',
  SUPABASE_URL:'https://synthetic.example.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fake'};
 const cvText={arash:'Synthetic Arash CV\nExperience: GP',amir:'Synthetic Amir CV\nExperience: medicine'};
 const deliveries=[];
 const addGrant=async (profile,slot)=>{
  const suffix=slot==='secondary'?':secondary':'',owner=owners[profile]+suffix,alias=profile+slot;
  const cipher=await encryptGoogleSecret(env,owner,{access_token:'synthetic-'+alias,refresh_token:'synthetic-refresh'});
  db.prepare('INSERT INTO google_accounts VALUES(?,?,?,?,?,?,?,?,?)').run(owner,profile,'subject-'+alias,alias+'@example.invalid',
   JSON.stringify(['https://www.googleapis.com/auth/gmail.send']),cipher,Date.now()+3600000,'connected',Date.now());
 };
 await Promise.all([addGrant('amir','primary'),addGrant('arash','primary'),addGrant('arash','secondary')]);
 function context(profile,mailbox='primary'){
  const rootUserId=owners[profile],userId=rootUserId+(mailbox==='secondary'?':secondary':'');
  return {rootUserId,userId,profileId:profile,mailbox,async rest(table,query){
   assert(query.includes('profile_id=eq.'+profile));
   assert(query.includes('user_id=eq.'+rootUserId));
   if(table==='immi_cv_versions'){
    if(query.includes('&id=eq.')&&!query.includes('&id=eq.'+cvs[profile]))return [];
    return [{id:cvs[profile],name:profile+' verified CV',text:cvText[profile],version:2}];
   }
   if(table==='immi_presets')return [{id:presetId,data:{name:profile+' own template',subject:'Own subject',body:'Own body'}}];
   if(table==='immi_preset_defaults')return [{preset_id:presetId}];
   if(table==='immi_cv_defaults')return [{version_id:cvs[profile]}];
   if(table==='immi_profiles')return [{data:{name:profile+' Synthetic',privateNotes:'private notes never returned'}}];
   assert.fail('Unexpected owner database operation '+table);
  }};
 }
 let failureCode=null;
 const simulateGmail=async (url,options)=>{
  assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  deliveries.push({sender:options.headers.Authorization,mime:Buffer.from(JSON.parse(options.body).raw,'base64url').toString('utf8')});
  return failureCode?new Response(null,{status:failureCode}):Response.json({id:'synthetic-accept-id'});
 };
 function call(action,input,owner=context('arash'),overrides={}){
  const query=overrides.query||'?profile='+owner.profileId+'&mailbox='+owner.mailbox;
  return handleManualOutreachRequest(new Request(origin+path+action+query,{
   method:input?'POST':'GET',headers:{Origin:overrides.origin||origin,'Content-Type':'application/json'},
   ...(input?{body:JSON.stringify(input)}:{}),
  }),env,owner,simulateGmail);
 }
 return {db,env,deliveries,cvText,context,simulateGmail,call,failGoogle(status){failureCode=status;}};
}

test('options return only the authenticated mailbox, profile metadata and defaults',async()=>{
 const f=await fixture(),response=await f.call('options',null,f.context('arash','secondary'));
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'no-store');
 const data=await response.json();
 assert.deepEqual(data.account,{email:'arashsecondary@example.invalid',connected:true,canSend:true,status:'connected'});
 assert.deepEqual(data.cvs,[{id:cvs.arash,name:'arash verified CV',isDefault:true,version:2}]);
 assert.equal(data.presets[0].name,'arash own template');
 assert.equal(data.presets[0].isDefault,true);
 assert(!JSON.stringify(data).includes('private notes'));
 assert(!JSON.stringify(data).includes('Synthetic Arash CV'));
 assert.equal((await f.call('options',null,f.context('amir'),{query:'?profile=arash'})).status,403);
 assert.equal(f.deliveries.length,0);
});

test('the exact manual recipient, sender, subject, text and optional two PDFs are reviewed before a single send',async()=>{
 const f=await fixture();
 const input={...letter,cvVersionId:cvs.arash,practiceName:'Synthetic Practice',coverLetter:'This is a fictional cover letter for the outreach test.'};
 const reviewResponse=await f.call('preview',input),reviewed=await reviewResponse.json();
 assert.equal(reviewResponse.status,200,JSON.stringify(reviewed));
 assert.match(reviewed.reviewHash,/^[a-f0-9]{64}$/);
 assert.equal(reviewed.sender,'arashprimary@example.invalid');
 assert.equal(reviewed.recipient,input.recipient);
 assert.equal(reviewed.message.body,input.body);
 assert.equal(reviewed.coverLetter,input.coverLetter);
 assert.equal(reviewed.sent,false);
 assert.equal(reviewed.attachments.length,2);
 assert(reviewed.attachments.every(file=>file.mimeType==='application/pdf'&&file.hash.length===64));
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM google_send_queue').get().n,0);
 const approved={...input,reviewHash:reviewed.reviewHash,confirmSend:true};
 assert.equal((await f.call('send',input)).status,409);
 for(const altered of [{recipient:'different@practice.example.invalid'},{subject:'Changed subject'},{body:'Changed message'},{coverLetter:'Changed letter'}]){
  assert.equal((await f.call('send',{...approved,...altered})).status,409);
 }
 assert.equal((await f.call('send',approved,f.context('arash','secondary'))).status,409);
 assert.equal(f.deliveries.length,0);
 const results=await Promise.all([f.call('send',approved),f.call('send',approved)]);
 assert.deepEqual((await Promise.all(results.map(r=>r.json()))).map(r=>r.sent).sort(),[false,true]);
 assert.equal(f.deliveries.length,1);
 assert.match(f.deliveries[0].mime,/To: manager@practice\.example\.invalid\r\n/);
 assert.match(f.deliveries[0].mime,/Content-Type: application\/pdf/);
 assert.equal(f.deliveries[0].sender,'Bearer synthetic-arashprimary');
 const queued=f.db.prepare('SELECT raw_mime,attachment_name,status FROM google_send_queue').get();
 assert.match(queued.raw_mime,/^application-v1\./);
 assert.equal(queued.status,'sent');
 assert.deepEqual(JSON.parse(queued.attachment_name),reviewed.attachments);
});

test('one explicit authorisation cannot be used with a changed CV or foreign CV',async()=>{
 const f=await fixture(),input={...letter,cvVersionId:cvs.amir};
 const preview=await (await f.call('preview',input,f.context('amir'))).json();
 assert.equal(preview.attachments[0].name,'cv-amir-v2.docx');
 assert.equal((await f.call('preview',input,f.context('arash'))).status,404);
 f.cvText.amir='Changed test evidence after preview';
 const changed=await f.call('send',{...input,reviewHash:preview.reviewHash,confirmSend:true},f.context('amir'));
 assert.equal(changed.status,409);
 assert.equal((await changed.json()).error,'manual_outreach_changed_review_required');
 assert.equal(f.deliveries.length,0);
});

test('manual outreach respects opt-out, origin, sender permission and one valid recipient',async()=>{
 const f=await fixture();
 for(const recipient of ['Manager <manager@practice.example.invalid>','x@a.invalid, y@b.invalid','a@b.invalid\r\nBcc: other@c.invalid','bad site','person..test@practice.example.invalid']){
  assert.equal((await f.call('preview',{...letter,recipient})).status,400);
 }
 assert.equal((await f.call('preview',letter,f.context('arash'),{origin:'https://unrelated.example.invalid'})).status,403);
 f.db.prepare('INSERT INTO mail_automation_suppressions(owner_id,email,reason,created_at) VALUES(?,?,?,?)')
  .run(owners.arash,letter.recipient,'opt-out',new Date().toISOString());
 const suppressed=await f.call('preview',letter,f.context('arash','secondary'));
 assert.equal(suppressed.status,409);
 assert.equal((await suppressed.json()).error,'recipient_suppressed');
 f.db.prepare('UPDATE google_accounts SET scopes_json=? WHERE owner_id=?').run('[]',owners.amir);
 const permissions=await f.call('preview',letter,f.context('amir'));
 assert.equal(permissions.status,403);
 assert.equal((await permissions.json()).error,'gmail_send_consent_required');
 assert.equal(f.deliveries.length,0);
});

test('ambiguous Gmail outcomes retain a durable receipt and cannot be replayed',async()=>{
 const f=await fixture(),preview=await (await f.call('preview',letter)).json();
 const input={...letter,reviewHash:preview.reviewHash,confirmSend:true};
 f.failGoogle(502);
 const first=await (await f.call('send',input)).json();
 assert.deepEqual(first,{recipient:letter.recipient,status:'delivery_unknown',reason:null,sent:false,reused:false,automaticRetry:false});
 f.failGoogle(null);
 const duplicate=await (await f.call('send',input)).json();
 assert.equal(duplicate.status,'delivery_unknown');
 assert.equal(duplicate.reused,true);
 assert.equal(duplicate.sent,false);
 assert.equal(f.deliveries.length,1);
});

test('the live Worker route checks application membership before allowing manual preview',async()=>{
 const f=await fixture(),worker=createHandler(async(url,options)=>{
  if(url===f.env.SUPABASE_URL+'/auth/v1/user')return Response.json({id:owners.arash});
  if(url===f.env.SUPABASE_URL+'/rest/v1/immi_memberships?select=profile_id&user_id=eq.'+owners.arash)return Response.json([{profile_id:'arash'}]);
  return f.simulateGmail(url,options);
 });
 const request=authorization=>new Request(origin+path+'preview?profile=arash&mailbox=primary',{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(authorization?{Authorization:authorization}:{})},
  body:JSON.stringify(letter),
 });
 assert.equal((await worker(request(),f.env)).status,401);
 const owned=await worker(request('Bearer synthetic-supabase-session'),f.env);
 assert.equal(owned.status,200);
 assert.equal((await owned.json()).sender,'arashprimary@example.invalid');
 assert.equal(f.deliveries.length,0);
});
