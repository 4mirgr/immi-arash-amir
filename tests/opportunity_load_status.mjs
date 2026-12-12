import test from 'node:test';
import assert from 'node:assert/strict';
import {opportunityReadFailure,opportunityReadMessage,readOpportunityPage} from '../src/opportunity-load-status.mjs';

const request=new URLSearchParams({profile:'arash',limit:'25',offset:'25',sort:'fit'});
const signal=new AbortController().signal;
test('a gateway timeout retries a full page in bounded reads and keeps its offsets and priority',async()=>{
 const calls=[];
 const result=await readOpportunityPage(request,signal,{load:async path=>{
  const p=new URL('https://app.example.invalid/'+path).searchParams;
  const limit=Number(p.get('limit')),offset=Number(p.get('offset'));
  calls.push([limit,offset]);
  if(limit===25)throw Object.assign(Error('upstream'),{status:504});
  return {total:80,goalMode:'employment',opportunities:Array.from({length:limit},(_,index)=>({id:offset+index,gpApplicationPriority:{tier:1+(offset+index)%5}}))};
 }});
 assert.deepEqual(calls,[[25,25],[8,25],[8,33],[8,41],[1,49]]);
 assert.equal(result.small,true);
 assert.equal(result.data.total,80);
 assert.equal(result.data.limit,25);
 assert.equal(result.data.offset,25);
 assert.equal(result.data.opportunities[0].gpApplicationPriority.tier,5);
 assert.deepEqual(result.data.opportunities.map(item=>item.id).sort((a,b)=>a-b),Array.from({length:25},(_,index)=>25+index));
});
test('HTTP retries respect quota, retry-after and terminal authentication',async()=>{
 for(const error of [{status:503,code:'storage_daily_read_limit'},{status:502,retryAfterSeconds:90},{status:401}]){
  let calls=0;
  await assert.rejects(readOpportunityPage(request,signal,{load:async()=>{calls++;throw Object.assign(Error('failure'),error);}}));
  assert.equal(calls,1);
 }
});
test('result notices distinguish stale rows, upstream timeout and access conditions without raw server text',()=>{
 const reason={status:504,code:'secret-provider-error',message:'PRIVATE TOKEN'};
 const failure=opportunityReadFailure(reason,false);
 assert.equal(failure.type,'timeout');assert.equal(failure.code,null);
 assert.match(opportunityReadMessage(failure,true),/timed out/);
 assert.doesNotMatch(opportunityReadMessage(failure,true),/previously loaded|PRIVATE TOKEN/);
 assert.match(opportunityReadMessage(opportunityReadFailure({status:502},true),true),/gateway.*previously loaded/);
 const budget=opportunityReadFailure({status:503,code:'storage_daily_read_limit',retryAfterSeconds:100},true);
 assert.match(opportunityReadMessage(budget,true),/allowance.*Tehran time/);
 assert.equal(opportunityReadFailure({status:403},true).type,'auth');
});

test('a confirmed daily limit pauses authenticated D1 reads only and clears on expiry or session change',async t=>{
 const {api,setAccessToken,rememberStoragePause}=await import('../src/api.js');
 const calls=[];
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 t.mock.method(globalThis,'fetch',async(path,options)=>{
  calls.push([path,options.method||'GET']);
  if(calls.length===1)return Response.json({error:'storage_daily_read_limit',retryAfterSeconds:90},{status:503});
  return Response.json({ok:true});
 });
 setAccessToken('synthetic-a');
 t.after(()=>setAccessToken(''));
 await assert.rejects(api('opportunities?profile=arash'),{code:'storage_daily_read_limit'});
 for(const path of ['opportunities?profile=arash&offset=2','opportunities/sources','mail-automation/scheduler','google/mail-opportunities','clinic-bank/items']){
  await assert.rejects(api(path),{code:'storage_daily_read_limit',status:503});
 }
 assert.equal(calls.length,1);
 for(const path of ['bootstrap','me','updates','profiles','panel-drafts?profile=arash','drafts','cv/versions','presets','clinics']){
  assert.ok((await api(path)).ok);
 }
 // No write is intercepted or replayed. Dispatch still requires server approval.
 await api('opportunities/refresh',{method:'POST',body:'{}'});
 assert.equal(calls.filter(([_,method])=>method==='POST').length,1);
 now+=91000;
 assert.ok((await api('opportunities')).ok);
 rememberStoragePause({error:'storage_daily_read_limit',retryAt:new Date(now+10000).toISOString()});
 await assert.rejects(api('opportunities'),{status:503});
 setAccessToken('synthetic-b');
 assert.ok((await api('opportunities')).ok);
});
