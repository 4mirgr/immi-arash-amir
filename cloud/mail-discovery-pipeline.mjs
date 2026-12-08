// Connect the lossless mailbox cursor to the owner's private discovery queue.
// No candidate, draft or notification constitutes an application approval.
import {syncClinicCorrespondence} from './google-mail-correspondence-reader.mjs';
import {ingestMailOpportunities,invalidateMailOpportunities,invalidateMailOpportunityHistory,processMailOpportunityInputs} from './mail-opportunities.mjs';
import {recordClinicCorrespondenceBatchStops} from './clinic-correspondence.mjs';
import {getAutomationWritingContext} from './automation-writing-context.mjs';

// Retain a useful server stage without persisting provider messages, addresses
// or database error text. Known typed errors keep their existing meaning.
async function stage(code,operation){
 try{return await operation();}
 catch(error){if(/^[a-z_]{3,80}$/.test(error?.code||''))throw error;throw Object.assign(new Error(code,{cause:error}),{code,status:503});}
}

export async function syncMailDiscovery(env,context,fetcher=fetch,options={}){
 const readerOptions={...options,maxProviderReads:Math.min(6,Number.isInteger(options.maxProviderReads)&&options.maxProviderReads>0?options.maxProviderReads:6)};
 if(context.profileId!=='arash')return syncClinicCorrespondence(env,context,fetcher,readerOptions);
 let stopsRecorded=false,currentIdentity=null,queued=0,deferProcessing=false,writingContextStatus='not_needed';
 const root=context.rootUserId||context.userId.replace(/:secondary$/,'');
 const writingContextProvider=async()=>{
  try{
   const snapshot=await (options.writingContextProvider||getAutomationWritingContext)(env,root,'arash',fetcher);
   if(snapshot?.available===true){writingContextStatus='available';return snapshot;}
   writingContextStatus='writing_context_unavailable';
  }catch{writingContextStatus='mail_writing_context_failed';}
  return {};
 };
 const reader=options.reader||syncClinicCorrespondence;
 const progress=await reader(env,context,fetcher,{
  ...readerOptions,
  onMessages:async(messages,scoped,identity)=>{
   currentIdentity=identity;
   const batch=await stage('mail_opportunity_ingestion_failed',()=>(options.ingest||ingestMailOpportunities)(env,scoped,messages,identity,{now:options.now,deferProcessing:true}));
   queued+=Number(batch.queued)||0;
   deferProcessing ||= batch.deferred==='label_invalidation';
   await stage('mail_contact_stop_recording_failed',()=>(options.recordStops||recordClinicCorrespondenceBatchStops)(env,scoped,identity,messages));stopsRecorded=true;
  },
  onDeleted:async(ids,scoped,identity)=>{currentIdentity=identity;await stage('mail_opportunity_removal_failed',()=>(options.invalidate||invalidateMailOpportunities)(env,scoped,ids,identity));},
  onHistoryGap:async(scoped,identity)=>{currentIdentity=identity;await stage('mail_opportunity_history_recovery_failed',()=>(options.invalidateHistory||invalidateMailOpportunityHistory)(env,scoped,identity));},
 });
 // Committing Gmail's cursor requires durable inputs and stop records. Draft
 // preparation can fail or need a CV lookup without replaying the Gmail page.
 // Idle passes also drain the durable cursor for longer LinkedIn digests.
 if(!currentIdentity){
  const account=await env.GOOGLE_DB.prepare("SELECT google_sub,email FROM google_accounts WHERE owner_id=? AND profile_id=? AND status='connected'").bind(context.userId,'arash').first();
  if(account)currentIdentity={subject:account.google_sub,email:account.email};
 }
 if(!stopsRecorded&&currentIdentity)await stage('mail_contact_stop_recording_failed',()=>(options.recordStops||recordClinicCorrespondenceBatchStops)(env,context,currentIdentity,[]));
 const processed=currentIdentity&&!deferProcessing?await stage('mail_opportunity_ingestion_failed',()=>(options.process||processMailOpportunityInputs)(env,context,currentIdentity,{now:options.now,writingContextProvider})):null;
 return {...progress,opportunitiesQueued:queued,opportunitiesProcessed:Number(processed?.processed)||0,writingContextStatus};
}
