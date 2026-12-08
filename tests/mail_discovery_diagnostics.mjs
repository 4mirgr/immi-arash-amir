import test from 'node:test';
import assert from 'node:assert/strict';
import {syncMailDiscovery} from '../cloud/mail-discovery-pipeline.mjs';

const context={userId:'11111111-1111-4111-8111-111111111111',profileId:'arash'},identity={subject:'synthetic-own-subject',email:'owner@example.invalid'};
const privateError=()=>{throw Error('PRIVATE_PROVIDER_OR_SQL_MESSAGE');};
function options(overrides={}){return {reader:async(env,scoped,fetcher,callbacks)=>{await callbacks.onMessages([{id:'synthetic-message'}],scoped,identity);return {status:'connected'};},writingContextProvider:async()=>({available:true}),ingest:async()=>({queued:0,processed:0}),recordStops:async()=>({recorded:0}),...overrides};}
for(const [key,code] of [['ingest','mail_opportunity_ingestion_failed'],['recordStops','mail_contact_stop_recording_failed']])test('mail discovery exposes only the safe failing stage: '+key,async()=>{
 await assert.rejects(()=>syncMailDiscovery({},context,()=>{},options({[key]:privateError})),error=>error.code===code&&error.message===code&&!JSON.stringify(error).includes('PRIVATE_PROVIDER_OR_SQL_MESSAGE'));
});
test('typed authorization errors retain their meaning rather than being reported as an internal failure',async()=>{
 const failure=Object.assign(Error('Renew this owner grant'),{code:'reconnect_required',status:409});
 await assert.rejects(()=>syncMailDiscovery({},context,()=>{},options({ingest:async()=>{throw failure;}})),error=>error===failure);
});
test('deleted-source handling has an independent safe stage and cannot silently advance the caller',async()=>{
 let returned=false;
 const config=options({reader:async(env,scoped,fetcher,callbacks)=>{await callbacks.onDeleted(['synthetic-message'],scoped,identity);returned=true;return {};},invalidate:privateError});
 await assert.rejects(()=>syncMailDiscovery({},context,()=>{},config),error=>error.code==='mail_opportunity_removal_failed');assert.equal(returned,false);
});
test('a writing-context failure cannot block Gmail cursor or stop records and the draft receives no private writing context',async()=>{
 const order=[];
 const result=await syncMailDiscovery({},context,()=>{},options({
  reader:async(env,scoped,fetcher,callbacks)=>{await callbacks.onMessages([{id:'synthetic-message'}],scoped,identity);order.push('cursor');return {status:'connected'};},
  ingest:async(env,scoped,messages,received,settings)=>{assert.equal(settings.deferProcessing,true);order.push('enqueue');return {queued:1,processed:0};},
  recordStops:async()=>{order.push('stops');return {recorded:1};},
  writingContextProvider:async()=>{order.push('writing');return privateError();},
  process:async(env,scoped,received,settings)=>{assert.equal(scoped,context);assert.equal(received,identity);assert.deepEqual(await settings.writingContextProvider(),{});order.push('process');return {processed:1};},
 }));
 assert.deepEqual(order,['enqueue','stops','cursor','writing','process']);
 assert.equal(result.status,'connected');assert.equal(result.opportunitiesQueued,1);assert.equal(result.opportunitiesProcessed,1);assert.equal(result.writingContextStatus,'mail_writing_context_failed');assert(!JSON.stringify(result).includes('PRIVATE_PROVIDER_OR_SQL_MESSAGE'));
});
test('a downstream candidate write failure cannot roll back a successful Gmail read',async()=>{
 let cursorAdvanced=false;
 const config=options({
  reader:async(env,scoped,fetcher,callbacks)=>{await callbacks.onMessages([{id:'synthetic-message'}],scoped,identity);cursorAdvanced=true;return {status:'connected'};},
  process:async()=>{assert.equal(cursorAdvanced,true);return privateError();},
 });
 await assert.rejects(()=>syncMailDiscovery({},context,()=>{},config),error=>error.code==='mail_opportunity_ingestion_failed');
 assert.equal(cursorAdvanced,true);
});
test('a batch with hidden sources observes stops but postpones candidate writing and writing-context access',async()=>{
 let recorded=false;
 const result=await syncMailDiscovery({},context,()=>{},options({
  ingest:async()=>({queued:1,processed:0,deferred:'label_invalidation'}),
  recordStops:async()=>{recorded=true;return {recorded:1};},
  process:async()=>assert.fail('Hidden-source batch should leave pending candidates queued'),
  writingContextProvider:async()=>assert.fail('Hidden-source batch should not fetch the CV'),
 }));
 assert.equal(recorded,true);assert.equal(result.opportunitiesQueued,1);assert.equal(result.opportunitiesProcessed,0);
});
