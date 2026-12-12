import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {encryptGoogleSecret,GOOGLE_SCOPES} from '../cloud/google-oauth.mjs';
import {createHandler} from '../cloud/worker.mjs';

const env={SUPABASE_URL:'https://mock.example.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic'};
const base='https://app.example.invalid/api/';
const cvId='e938f8a1-2538-49f9-9d82-69765a8ef72b';
const clinicId='cl_'+'e'.repeat(20);
function fixture(options=env){
 const rows=[],writes=[];
 const handler=createHandler(async(value,init)=>{
  const url=new URL(value),profile=init.headers.Authorization.slice('Bearer '.length),owner='user-'+profile;
  assert.equal(url.origin,env.SUPABASE_URL);
  if(url.pathname==='/auth/v1/user')return Response.json({id:owner});
  if(url.pathname==='/rest/v1/immi_memberships')return Response.json([{profile_id:profile}]);
  const query=url.searchParams;
  if(url.pathname==='/rest/v1/immi_clinics')return Response.json(query.get('id')==='in.('+clinicId+')'?[{id:clinicId}]:[]);
  if(init.method!=='POST'){
   assert.equal(query.get('user_id'),'eq.'+owner);
   assert.equal(query.get('profile_id'),'eq.'+profile);
  }
  if(url.pathname==='/rest/v1/immi_cv_versions')return Response.json(query.get('id')==='eq.'+cvId&&profile==='arash'?[{id:cvId}]:[]);
  assert.equal(url.pathname,'/rest/v1/immi_drafts');
  if(init.method==='POST'){
   const row=JSON.parse(init.body);
   assert.equal(row.user_id,owner);assert.equal(row.profile_id,profile);
   assert.equal(row.data.status,'draft');assert.equal(row.data.id,row.id);
   assert.equal(init.headers.Prefer,'return=minimal');
   writes.push(row);rows.unshift({...row,created_at:new Date().toISOString()});return new Response('',{status:201});
  }
  assert.equal(query.get('data->>deletedAt'),'is.null');
  const owned=rows.filter(row=>row.user_id===owner&&row.profile_id===profile&&!row.data.deletedAt);
  if(init.method==='PATCH'){
   assert.equal(init.headers.Prefer,'return=representation');
   const match=owned.find(row=>query.get('id')==='eq.'+row.id&&query.get('data->>updatedAt')===(row.data.updatedAt?'eq.'+row.data.updatedAt:'is.null'));
   if(!match)return Response.json([]);
   const patch=JSON.parse(init.body);assert.deepEqual(Object.keys(patch),['data']);
   match.data=patch.data;writes.push(patch);return Response.json([{id:match.id}]);
  }
  const offset=Number(query.get('offset'))||0;
  return Response.json(owned.slice(offset,offset+(Number(query.get('limit'))||1000)));
 });
 const call=(profile,body,path='panel-drafts?profile='+profile)=>handler(new Request(base+path,{
  headers:{Authorization:'Bearer '+profile},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})
 }),options);
 return {rows,writes,call};
}

test('panel stores editable text and own attachment references without requiring a Gmail connection or approving any sends',async()=>{
 const {call,writes}=fixture();
 const input={body:'Synthetic draft only',to:[],mailbox:'secondary',kind:'private',cvVersionId:cvId,coverLetter:'Draft cover',sourceLabel:'Test clinic',opportunityId:'mop_'+'1'.repeat(32)};
 const response=await call('arash',input);assert.equal(response.status,201);assert.equal(response.headers.get('Cache-Control'),'no-store');
 const saved=await response.json();assert.equal(saved.status,'draft');assert.equal(saved.subject,'');assert.equal(saved.cvVersionId,cvId);
 assert.equal(writes.length,1);assert.equal(writes[0].data.mailbox,'secondary');
 const own=await (await call('arash')).json();
 assert.equal(own.drafts[0].coverLetter,input.coverLetter);assert.equal(own.drafts[0].id,saved.id);
 assert.deepEqual((await (await call('amir')).json()).drafts,[]);
 assert.equal((await call('amir',input)).status,404);
 assert.equal((await call('amir',undefined,'panel-drafts?profile=arash')).status,403);
 const manual=await call('amir',{subject:'Incomplete',to:['recipient@'],clinicIds:[clinicId]});
 assert.equal(manual.status,201);assert.equal((await manual.json()).body,'');
});

test('updates and erasure are owner scoped, compare the original revision, and never resurrect deleted content',async()=>{
 const {call,rows}=fixture();
 const value=await (await call('arash',{subject:'Old',body:'Letters',to:['recipient@example.invalid']})).json();
 const {id,updatedAt}=value,edit={id,updatedAt,subject:'Updated',body:'Private body',to:['recipient@example.invalid']};
 assert.equal((await call('amir',edit)).status,409);
 assert.equal((await call('amir',{id,updatedAt},'panel-drafts/delete')).status,409);
 const updated=await (await call('arash',edit)).json();
 assert.equal(updated.id,id);assert(updated.updatedAt>updatedAt);assert.equal(rows.length,1);
 assert.equal((await call('arash',edit)).status,409);
 assert.equal((await call('arash',{id,updatedAt},'panel-drafts/delete')).status,409);
 const remove=await call('arash',{id,updatedAt:updated.updatedAt},'panel-drafts/delete');
 assert.deepEqual(await remove.json(),{deleted:true});
 assert.deepEqual(Object.keys(rows[0].data).sort(),['deletedAt','id','profileId','status','updatedAt']);
 assert.deepEqual((await (await call('arash')).json()).drafts,[]);
 assert.deepEqual(await (await call('arash',undefined,'drafts')).json(),[]);
 assert.equal((await call('arash',{...edit,updatedAt:updated.updatedAt})).status,409);
});

test('legacy draft edits accept a missing first revision once and paginate safely',async()=>{
 const {call}=fixture();
 const legacy=await (await call('amir',{subject:'First',body:'Test',clinicIds:[clinicId]},'drafts')).json();
 await call('amir',{subject:'Second'});
 const first=await (await call('amir',undefined,'panel-drafts?limit=1')).json();assert(first.hasMore);
 const last=await (await call('amir',undefined,'panel-drafts?offset=1&limit=1')).json();assert(!last.hasMore);
 assert.equal(last.drafts[0].id,legacy.id);
 const edit={id:legacy.id,body:'First revision'};
 assert.equal((await call('amir',edit)).status,200);
 assert.equal((await call('amir',edit)).status,409);
});

test('invalid, dangerous and cross-profile writes fail without creating draft data',async()=>{
 const {call,writes}=fixture();
 for(const value of [{subject:'\nBcc: hidden'}, {body:'  '},{subject:'x'.repeat(501)},{body:'x'.repeat(50001)},{subject:'x',to:['a\nb']},
  {subject:'x',owner_id:'someone'},{subject:'x',status:'sent'},{subject:'x',confirmSend:true},{subject:'x',reviewHash:'forged'},{subject:'x',refresh_token:'fake'},
  {subject:'x',id:'bad-identifier'},{subject:'x',mailbox:'other'},{subject:'x',cvVersionId:'bad'},
  {subject:'x',replyContext:{token:'fake'}},{subject:'x',replyContext:{messageId:'one'},followUpContext:{messageId:'two'}},
  {subject:'x',sourceLabel:'foo\r\n'},{subject:'x',clinicIds:['cl_'+'b'.repeat(20)]}
 ])assert.equal((await call('arash',value)).status,400);
 assert.equal((await call('arash',{profileId:'amir',body:'Foreign'})).status,403);
 assert.equal((await call('arash',{subject:'Test',replyContext:{messageId:'a'}})).status,503);
 assert.equal(writes.length,0);
});

test('reply drafts derive routing only from the selected owner and mailbox, with no credential or header in returned data',async()=>{
 const db=new DatabaseSync(':memory:');
 for(const file of ['google-schema.sql','google-mail-schema.sql'])db.exec(readFileSync(new URL('../cloud/'+file,import.meta.url),'utf8'));
 const options={...env,GOOGLE_DB:{prepare:sql=>({bind:(...args)=>({first:async()=>db.prepare(sql).get(...args)})})},
  GOOGLE_SECONDARY_EMAIL:'secondary@mailbox.invalid',GOOGLE_CLIENT_ID:'synthetic-client',GOOGLE_CLIENT_SECRET:'synthetic-secret',GOOGLE_TOKEN_KEY:Buffer.alloc(32,21).toString('base64'),GOOGLE_REDIRECT_URI:base+'google/callback'};
 for(const slot of ['primary','secondary']){
  const id=slot==='primary'?'user-amir':'user-amir:secondary',sub='private-subject-'+slot;
  const cipher=await encryptGoogleSecret(options,id,{access_token:'synthetic-test',refresh_token:'synthetic-refresh'});
  db.prepare('INSERT INTO google_accounts VALUES(?,?,?,?,?,?,?,?,?)').run(id,'amir',sub,slot+'@mailbox.invalid',JSON.stringify(GOOGLE_SCOPES),cipher,Date.now()+3600000,'connected',Date.now());
  const message={id:'message1',threadId:'thread1',direction:'received',from:slot+'@clinic.invalid',subject:'Example',rfcMessageId:'<private-message@clinic.invalid>'};
  db.prepare('INSERT INTO google_mail_messages VALUES(?,?,?,?,?,?,?,?)').run(id,sub,message.id,message.threadId,Date.now(),'medium',JSON.stringify(message),Date.now());
 }
 const {call,writes}=fixture(options),input={subject:'Re: Example',to:['untrusted@example.invalid'],mailbox:'secondary',replyContext:{messageId:'message1',threadId:'thread1'}};
 const response=await call('amir',input);assert.equal(response.status,201,await response.clone().text());
 const draft=await response.json();
 assert.deepEqual(draft.to,['secondary@clinic.invalid']);assert.equal(draft.replyContext.to,draft.to[0]);
 assert.equal((await call('arash',input)).status,409);
 assert.equal(writes.length,1);assert.doesNotMatch(JSON.stringify(writes),/untrusted|private-message|private-subject|access_token|refresh_token/);
 db.close();
});
