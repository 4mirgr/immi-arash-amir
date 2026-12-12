import {storageFailureResponse} from './storage-read-budget.mjs';
// Only an explicitly authorized frozen job may reach the existing Gmail dispatcher.
import {handleGoogleSendRequest,queuedPlainText,queuedApplicationText,queuedReplyMessageId} from './google-send.mjs';
import {publishedRecipients} from './mail-automation.mjs';
import {enrichReadPages} from './opportunity-store.mjs';
import {checkAutomationMembership} from './automation-membership.mjs';
import {CHN_GP_SOURCE_DEFINITIONS} from './chn-gp-source-adapter.mjs';
import sourceRegistry from './source-registry.json' with {type:'json'};
import {RURAL_SOURCE_DEFINITIONS} from './rural-source-adapters.mjs';
import {ITALY_SOURCE_DEFINITIONS} from './italy-source-adapters.mjs';
import {AU_SOURCE_DEFINITIONS} from './au-source-adapters.mjs';
import {GP_EXPANDED_SOURCE_DEFINITIONS} from './gp-expanded-sources.mjs';
import {GP_REVIEWED_SOURCE_DEFINITIONS} from './gp-reviewed-source-adapter.mjs';
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const all=async(db,sql,...args)=>(await stmt(db,sql,...args).all()).results||[];
const parse=value=>{try{return JSON.parse(value);}catch{return {};}};
const enabled=env=>env.MAIL_SCHEDULER_ENABLED==='true';
const COMPOSER='composer_v1';
const PRIVATE_GENERAL='private_general_enquiry_v1';
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const DAY=86400000,WINDOW=1800000,SOURCE_FRESHNESS=72*60*60*1000;
const executableSources=new Set([...sourceRegistry,...RURAL_SOURCE_DEFINITIONS,...ITALY_SOURCE_DEFINITIONS,...AU_SOURCE_DEFINITIONS,...GP_EXPANDED_SOURCE_DEFINITIONS,...GP_REVIEWED_SOURCE_DEFINITIONS,...CHN_GP_SOURCE_DEFINITIONS].filter(source=>source.executable&&source.trust==='official').map(source=>source.id));
class SchedulerError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
const fail=(code,status)=>{throw new SchedulerError(code,status);};
function identity(context){if(typeof context?.userId!=='string'||!context.userId||context.userId.includes(':')||!['amir','arash'].includes(context.profileId))fail('workspace_required',403);return context.userId;}
function itemView(row){return {id:row.id,jobId:row.job_id,queueId:row.queue_id,cvVersionId:row.cv_version_id||null,...(row.opportunity_id?{opportunityId:row.opportunity_id}:{}),mailbox:row.mailbox,sender:row.sender,recipient:row.recipient,sendAfter:new Date(row.send_after).toISOString(),expiresAt:new Date(row.expires_at).toISOString(),status:row.status,reason:row.reason||null,createdAt:new Date(row.created_at).toISOString(),attemptedAt:row.attempted_at?new Date(row.attempted_at).toISOString():null,authorization:'explicit_frozen_message',automaticRetry:false};}
async function input(request){if(Number(request.headers.get('Content-Length')||0)>3000)fail('payload_too_large',413);const raw=await request.text();if(new TextEncoder().encode(raw).length>3000)fail('payload_too_large',413);let value;try{value=JSON.parse(raw);}catch{fail('invalid_payload');}if(!value||Array.isArray(value)||typeof value!=='object')fail('invalid_payload');return value;}
function keys(value,allowed){if(Object.keys(value).some(k=>!allowed.includes(k)))fail('unexpected_field');}
export function scheduleTime(value,now){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))fail('invalid_schedule_time');const [year,month,day]=value.slice(0,10).split('-').map(Number),at=Date.parse(value);if(month<1||month>12||day<1||day>new Date(Date.UTC(year,month,0)).getUTCDate()||!Number.isFinite(at)||at<=now+15000||at>now+DAY-WINDOW)fail('schedule_must_be_within_next_23_5_hours');return at;}
function sourceTimestamp(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return NaN;
 const calendar=Date.parse(value.slice(0,10)+'T00:00:00Z');if(!Number.isFinite(calendar)||new Date(calendar).toISOString().slice(0,10)!==value.slice(0,10))return NaN;
 return Date.parse(value);
}
function activeSource(row,profile,now){
 const published=row?.published_at==null?null:sourceTimestamp(row.published_at),closing=row?.closing_at==null?null:sourceTimestamp(row.closing_at),seen=sourceTimestamp(row?.last_seen_at);
 return row&&row.trust==='official'&&executableSources.has(row.source_id)&&(!(row.country==='IT'||row.profile_scope==='amir')||profile==='amir')&&!['closed','future','source_removed'].includes(row.status)&&(published===null||Number.isFinite(published)&&published<=now)&&(closing===null||Number.isFinite(closing)&&closing>now)&&Number.isFinite(seen)&&seen<=now&&now-seen<=SOURCE_FRESHNESS;
}
async function recentlyVerifiedSource(env,row,profile){
 const now=Date.now();if(!activeSource(row,profile,now))return false;
 const check=await stmt(env.OPPORTUNITY_DB,'SELECT status,last_success_at FROM registered_source_checks WHERE source_id=?',row.source_id).first();
 return !!check&&['updated','not_modified'].includes(check.status)&&Number.isFinite(check.last_success_at)&&check.last_success_at<=now&&now-check.last_success_at<=SOURCE_FRESHNESS;
}
// Shared source snapshot for an explicitly selected, reviewed opportunity mail.
// Public fields only; no profile, CV, preset or Google token is consulted here.
export async function opportunityScheduleEvidence(env,row,profileId,currentSource=null,verifiedClinicEvidence=[]){
 let source=currentSource||parse(row.data);
 let clinicEvidence=Array.isArray(verifiedClinicEvidence)?verifiedClinicEvidence:[];
 if(!currentSource&&env.PUBLIC_PAGE_READING_ENABLED==='true'){
  const [enriched]=await enrichReadPages(env.OPPORTUNITY_DB,[row],profileId,Date.now(),true);
  if(['read','read_partial'].includes(enriched?.reading?.status)){
   source={...source,fullText:enriched.fullText,reading:enriched.reading,contactEvidence:enriched.contactEvidence||[],namedContactEvidence:enriched.namedContactEvidence||[]};
   clinicEvidence=Array.isArray(enriched.clinicEvidence)?enriched.clinicEvidence:[];
  }
 }
 const recipientEvidence=(Array.isArray(source.contactEvidence)?source.contactEvidence:[]).filter(c=>c?.type==='email'&&['same_page','linked_page'].includes(c.sourceRelation)&&['application','organization_general','unknown'].includes(c.contactRole)&&typeof c.value==='string'&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(c.value));
 const recipients=[...new Set([...publishedRecipients(source),...recipientEvidence.map(c=>c.value.toLowerCase())])];
 const evidence={editionKey:row.edition_key,url:row.url,source:parse(row.data),fullText:source.fullText||'',contacts:recipientEvidence,people:Array.isArray(source.namedContactEvidence)?source.namedContactEvidence:[],reading:source.reading?{status:source.reading.status,readAt:source.reading.readAt}:null};
 // Only an already verified enrichment result, or the trusted same-request
 // caller, supplies this corpus. Never read it from raw publisher data. Keep
 // empty legacy snapshots unchanged; any selected child-proof drift blocks a
 // previously approved scheduled application at the next dispatch check.
 const facts=clinicEvidence.filter(f=>f&&['text','sourceURL','readAt','parentPageId','parentReadAt'].every(key=>typeof f[key]==='string')).slice(0,12).map(({text,sourceURL,readAt,parentPageId,parentReadAt})=>({text,sourceURL,readAt,parentPageId,parentReadAt}));
 if(facts.length)evidence.clinicEvidence=facts;
 const sourceEvidenceDigest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(evidence))))].map(b=>b.toString(16).padStart(2,'0')).join('');
 return {recipients,sourceEvidenceDigest};
}
export async function opportunitySchedulingStatus(env,owner,profileId,source){
 let settings=null,approvals=[];
 try{
  settings=await stmt(env.GOOGLE_DB,'SELECT requested_mode FROM mail_automation_settings WHERE owner_id=?',owner).first();
 approvals=(await all(env.GOOGLE_DB,"SELECT a.*,j.opportunity_id,j.snapshot_json,q.attachment_name FROM mail_scheduled_approvals a JOIN mail_automation_jobs j ON j.id=a.job_id AND j.owner_id=a.owner_id LEFT JOIN google_send_queue q ON q.id=a.queue_id AND q.owner_id=(j.owner_id||CASE WHEN j.mailbox='secondary' THEN ':secondary' ELSE '' END) WHERE a.owner_id=? AND j.opportunity_id=? ORDER BY a.created_at DESC LIMIT 10",owner,source.id)).map(row=>{
  const snapshot=parse(row.snapshot_json),documents=snapshot.coverLetter&&Array.isArray(snapshot.attachments)?{coverLetter:snapshot.coverLetter,attachments:snapshot.attachments}:null;
  return {...itemView(row),message:{subject:snapshot.subject||'',body:snapshot.body||''},attachmentName:documents?.attachments[0]?.name||row.attachment_name||null,...(documents||{})};
 });
 }catch{return {enabled:false,modeReady:false,sourceEligible:false,maxHours:23.5,status:'storage_not_configured',approvals:[]};}
 let sourceEligible=false;try{sourceEligible=await recentlyVerifiedSource(env,source,profileId);}catch{}
 return {enabled:enabled(env),modeReady:settings?.requested_mode==='automatic',sourceEligible,maxHours:23.5,validityMinutes:30,approvals};
}
export async function validateOpportunitySchedule(env,owner,profileId,source,sendAfter){
 if(!enabled(env))fail('scheduler_not_enabled',503);
 scheduleTime(sendAfter,Date.now());
 const setting=await stmt(env.GOOGLE_DB,'SELECT requested_mode FROM mail_automation_settings WHERE owner_id=?',owner).first();
 if(setting?.requested_mode!=='automatic')fail('scheduled_mode_required',409);
 if(!await recentlyVerifiedSource(env,source,profileId))fail('source_no_longer_actionable',409);
}
export async function scheduledQueueDigest(job,queue){const data=JSON.stringify({snapshot:job.snapshot_json,mailbox:job.mailbox,recipient:queue.recipient,subject:queue.subject,rawMime:queue.raw_mime,cvVersionId:queue.cv_version_id,googleSubject:queue.google_subject,sender:queue.google_email,queueId:queue.id,...(queue.mail_opportunity_context?{mailOpportunityContext:queue.mail_opportunity_context}:{}),...(parse(job.snapshot_json).kind===COMPOSER?{replyThreadId:queue.reply_thread_id,followUp:queue.follow_up_context,attachment:queue.attachment_name}:{})});return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data)))].map(b=>b.toString(16).padStart(2,'0')).join('');}
const PRIVATE_DAILY_LIMIT="coalesce((SELECT daily_limit FROM mail_automation_settings WHERE owner_id=?),3)";

export async function privateMailSchedulingStatus(env,context,opportunityId){
 const owner=context.rootUserId||context.userId.replace(/:secondary$/,'');
 const isEnabled=enabled(env);
 if(!isEnabled&&!await stmt(env.GOOGLE_DB,"SELECT name FROM sqlite_master WHERE type='table' AND name='mail_scheduled_approvals'").first())return {enabled:false,approvals:[]};
 const approvals=await all(env.GOOGLE_DB,`SELECT a.*,j.opportunity_id FROM mail_scheduled_approvals a JOIN mail_automation_jobs j
  ON j.owner_id=a.owner_id AND j.id=a.job_id WHERE a.owner_id=? AND a.profile_id='arash' AND a.mailbox=?
  AND json_extract(j.snapshot_json,'$.kind')=?${opportunityId?' AND j.opportunity_id=?':''}
  ORDER BY (a.status IN ('approved','sending')) DESC,a.created_at DESC LIMIT ?`,owner,context.mailbox||'primary',PRIVATE_GENERAL,...(opportunityId?[opportunityId,10]:[30]));
 return {enabled:isEnabled,approvals:approvals.map(itemView)};
}

export function privateMailSchedule(env,context,value){
 if(!enabled(env))fail('scheduler_not_enabled',503);
 const owner=context.rootUserId||context.userId.replace(/:secondary$/,''),mailbox=context.mailbox||'primary';
 if(context.profileId!=='arash'||!['primary','secondary'].includes(mailbox)||context.userId!==owner+(mailbox==='secondary'?':secondary':''))fail('mailbox_access_denied',403);
 const sendAfter=scheduleTime(value,Date.now());
 return async ({db,insert,queue})=>{
  const at=Date.now();
  if(sendAfter<=at+15000)fail('schedule_must_be_within_next_23_5_hours');
  const routing=parse(queue.mail_opportunity_context);
  if(routing?.scheduledOnly!==true||routing.rootOwner!==owner||!/^mop_[a-f0-9]{32}$/.test(routing.id||''))fail('private_schedule_context_required',409);
  const day=new Date(sendAfter).toISOString().slice(0,10),dayStart=Date.parse(day+'T00:00:00Z'),jobId=crypto.randomUUID(),id=crypto.randomUUID();
  const snapshot=JSON.stringify({kind:PRIVATE_GENERAL,opportunityId:routing.id,recipient:queue.recipient,subject:queue.subject,cvVersionId:queue.cv_version_id});
  const digest=await scheduledQueueDigest({snapshot_json:snapshot,mailbox},queue),created=new Date(at).toISOString();
  // Reserve the Gmail payload, job and explicit authorization in one D1 transaction.
  const [reservation,,approval]=await db.batch([
   insert(` AND (SELECT count(*) FROM mail_scheduled_approvals WHERE owner_id=? AND
    (attempt_day=? OR (status='approved' AND send_after>=? AND send_after<?)))<${PRIVATE_DAILY_LIMIT}`,[owner,day,dayStart,dayStart+DAY,owner]),
   stmt(db,`INSERT INTO mail_automation_jobs(id,owner_id,opportunity_id,recipient,mailbox,status,snapshot_json,queue_id,created_at,created_day,updated_at)
    SELECT ?,?,?,?,?,'queued',?,?,?,?,? WHERE EXISTS(SELECT 1 FROM google_send_queue WHERE id=? AND owner_id=? AND status='queued')
    ON CONFLICT(owner_id,opportunity_id,recipient) DO UPDATE SET mailbox=excluded.mailbox,snapshot_json=excluded.snapshot_json,
     queue_id=excluded.queue_id,status='queued',updated_at=excluded.updated_at`,jobId,owner,routing.id,queue.recipient,mailbox,snapshot,queue.id,created,created.slice(0,10),created,queue.id,context.userId),
   stmt(db,`INSERT INTO mail_scheduled_approvals(id,owner_id,profile_id,job_id,queue_id,queue_digest,mailbox,google_subject,sender,recipient,cv_version_id,consent_version,send_after,expires_at,status,created_at,updated_at)
    SELECT ?,owner_id,'arash',id,queue_id,?,mailbox,?,?,recipient,?,'frozen_mail_v1',?,?,'approved',?,?
    FROM mail_automation_jobs WHERE owner_id=? AND opportunity_id=? AND recipient=? AND queue_id=? RETURNING *`,
   id,digest,queue.google_subject,queue.google_email,queue.cv_version_id,sendAfter,sendAfter+WINDOW,at,at,owner,routing.id,queue.recipient,queue.id),
  ]);
  if(!reservation.results?.length){
   const next=await stmt(db,`SELECT (SELECT count(*) FROM mail_scheduled_approvals WHERE owner_id=? AND
    (attempt_day=? OR (status='approved' AND send_after>=? AND send_after<?)))>=${PRIVATE_DAILY_LIMIT} AS full`,owner,day,dayStart,dayStart+DAY,owner).first();
   fail(next?.full?'daily_scheduled_quota_or_guard':'private_application_reserved_or_quota',409);
  }
  if(!approval.results?.[0])fail('schedule_reservation_unconfirmed',503);
  return {row:reservation.results[0],approval:itemView({...approval.results[0],opportunity_id:routing.id})};
 };
}
// A cancelled schedule must not leave a manually sendable copy. Legacy shared
// queues keep their original semantics. Only tagged public applications qualify
// for removal from the scheduled-message editor.
const releaseExclusiveQueue=(db,approvalId,cancelledAt=null)=>stmt(db,`DELETE FROM google_send_queue WHERE status='queued' AND attempted_at IS NULL
 AND EXISTS(
 SELECT 1 FROM mail_scheduled_approvals a WHERE a.id=? AND a.queue_id=google_send_queue.id
 AND google_send_queue.owner_id=a.owner_id||CASE WHEN a.mailbox='secondary' THEN ':secondary' ELSE '' END
 AND ${cancelledAt===null?"a.status IN ('cancelled','expired','blocked')":"a.status='cancelled' AND a.updated_at=?"}
 AND NOT EXISTS (SELECT 1 FROM mail_scheduled_approvals other WHERE other.queue_id=a.queue_id AND other.status IN ('approved','sending'))
 AND (json_extract(google_send_queue.mail_opportunity_context,'$.scheduledOnly')=1
 ${cancelledAt===null?'':"OR substr(google_send_queue.raw_mime,-10)='.public-v1'"}
 OR EXISTS(SELECT 1 FROM mail_automation_jobs j WHERE j.owner_id=a.owner_id AND j.id=a.job_id AND j.queue_id=a.queue_id AND json_extract(j.snapshot_json,'$.kind')='${COMPOSER}')))`,approvalId,...(cancelledAt===null?[]:[cancelledAt]));
async function checkJob(env,owner,profileId,jobId,approval=null){
 const db=env.GOOGLE_DB,job=await stmt(db,'SELECT * FROM mail_automation_jobs WHERE owner_id=? AND id=?',owner,jobId).first();if(!job)fail('job_not_found',404);if(job.status!=='queued'||!job.queue_id)fail('reviewed_queue_required',409);if(!['amir','arash'].includes(profileId)||!['primary','secondary'].includes(job.mailbox))fail('mailbox_access_denied',403);
 const selected=parse(job.snapshot_json),scopedOwner=owner+(job.mailbox==='secondary'?':secondary':'');
 const queue=await stmt(db,'SELECT * FROM google_send_queue WHERE owner_id=? AND id=?',scopedOwner,job.queue_id).first();if(!queue||queue.profile_id!==profileId||queue.status!=='queued')fail('queue_not_pending',409);if((!uuid(selected.cvVersionId)&&!(selected.kind===COMPOSER&&selected.cvVersionId===null))||selected.cvVersionId!==queue.cv_version_id||selected.recipient!==queue.recipient||job.recipient!==queue.recipient||selected.subject!==queue.subject)fail('frozen_message_mismatch',409);
 const account=await checkedSender(db,owner,profileId,scopedOwner,queue);
 const privateGeneral=selected.kind===PRIVATE_GENERAL,composer=selected.kind===COMPOSER;
 if(composer){
  if(job.opportunity_id!=='compose_'+queue.id||queue.mail_opportunity_context||queue.raw_mime.endsWith('.public-v1')||
     await stmt(db,'SELECT id FROM mail_automation_jobs WHERE owner_id=? AND queue_id=? AND id<>? LIMIT 1',owner,queue.id,job.id).first())fail('source_schedule_required',409);
 }else if(privateGeneral){
  const routing=parse(queue.mail_opportunity_context);
  if(profileId!=='arash'||routing?.scheduledOnly!==true||routing.rootOwner!==owner||routing.id!==job.opportunity_id||selected.opportunityId!==job.opportunity_id||routing.recipient!==queue.recipient)fail('frozen_message_mismatch',409);
 }else{
  const source=await stmt(env.OPPORTUNITY_DB,'SELECT * FROM opportunity_editions WHERE id=?',job.opportunity_id).first();if(!await recentlyVerifiedSource(env,source,profileId))fail('source_no_longer_actionable',409);
  if(selected.kind==='opportunity_application_v1'){
  if(selected.opportunityId!==source.id||selected.editionKey!==source.edition_key||selected.url!==source.url)fail('approved_message_changed',409);
  const current=await opportunityScheduleEvidence(env,source,profileId);
  if(current.sourceEvidenceDigest!==selected.sourceEvidenceDigest)fail('approved_message_changed',409);
  if(!current.recipients.includes(queue.recipient))fail('published_recipient_changed',409);
  }else{const contacts=publishedRecipients(parse(source.data));if(contacts.length!==1||contacts[0]!==queue.recipient)fail('published_recipient_changed',409);}
 }
 const settings=await stmt(db,'SELECT * FROM mail_automation_settings WHERE owner_id=?',owner).first();if(!composer&&!privateGeneral&&settings?.requested_mode!=='automatic')fail('scheduled_mode_required',409);const dailyLimit=Math.max(1,Math.min(3,settings?.daily_limit||3));
 const digest=await scheduledQueueDigest(job,queue);if(approval&&(approval.queue_id!==queue.id||approval.queue_digest!==digest||approval.mailbox!==job.mailbox||approval.google_subject!==account.google_sub||approval.sender!==queue.google_email||approval.recipient!==queue.recipient||approval.cv_version_id!==(queue.cv_version_id??'')||approval.consent_version!=='frozen_mail_v1'))fail('approved_message_changed',409);
 return {job,queue,account,digest,scopedOwner,dailyLimit,privateGeneral,composer};
}
// Only return the current sender's pending message. The queue's encrypted MIME,
// provider identity and authentication material must remain server-side.
async function approvalViews(env,owner,profile,details){
 const db=env.GOOGLE_DB;
 const rows=await all(db,`SELECT a.*,j.opportunity_id,json_extract(j.snapshot_json,'$.kind') AS kind,
   q.subject,q.attachment_name,q.follow_up_context,q.reply_thread_id,
   CASE WHEN ? AND a.status='approved' THEN json_extract(j.snapshot_json,'$.coverLetter') END AS cover_letter
   FROM mail_scheduled_approvals a
   JOIN google_accounts g ON g.owner_id=a.owner_id||CASE WHEN a.mailbox='secondary' THEN ':secondary' ELSE '' END
    AND g.profile_id=a.profile_id AND g.google_sub=a.google_subject AND lower(g.email)=a.sender
   LEFT JOIN mail_automation_jobs j ON j.owner_id=a.owner_id AND j.id=a.job_id AND j.queue_id=a.queue_id
   LEFT JOIN google_send_queue q ON q.id=a.queue_id AND q.owner_id=g.owner_id AND q.profile_id=g.profile_id
    AND q.google_subject=g.google_sub AND q.google_email=a.sender AND q.recipient=a.recipient
   WHERE a.owner_id=? AND a.profile_id=?
   ORDER BY (a.status IN ('approved','sending')) DESC,a.created_at DESC LIMIT 60`,Number(details),owner,profile);
 const result=[];
 for(const row of rows){
  const view=itemView(row),kind=row.kind||'opportunity';
  if(kind===COMPOSER)delete view.opportunityId;
  if(!details){result.push(view);continue;}
  const documents=parse(row.attachment_name);
  const attachments=Array.isArray(documents)?documents.filter(f=>f?.mimeType==='application/pdf'&&typeof f.name==='string').map(f=>({name:f.name,mimeType:f.mimeType,size:f.size})):null;
  const attachmentName=attachments?attachments[0]?.name||null:row.attachment_name||null;
  const follow=parse(row.follow_up_context),replyThreadId=row.reply_thread_id||null;
  const followUpContext=follow?.messageId&&replyThreadId&&follow.threadId===replyThreadId&&follow.to===row.recipient?{messageId:follow.messageId,threadId:replyThreadId,to:row.recipient}:null;
  let body=null,replyContext=null,application=null;
  const subject=row.subject||'';
  // Each encrypted message can approach 2MB. Load one pending row at a time
  // rather than aggregating all the attachments into the inbox query.
  if(row.status==='approved'&&subject){
   const scoped=owner+(row.mailbox==='secondary'?':secondary':'');
   const queue=await stmt(db,`SELECT q.* FROM google_send_queue q JOIN google_accounts g
    ON g.owner_id=q.owner_id AND g.google_sub=q.google_subject AND lower(g.email)=q.google_email AND g.profile_id=q.profile_id
    WHERE q.id=? AND q.owner_id=? AND q.profile_id=? AND q.google_subject=? AND q.status='queued'`,
    row.queue_id,scoped,profile,row.google_subject).first();
   if(queue){
    try{
     body=await queuedPlainText(env,queue);
     application=await queuedApplicationText(env,queue);
     if(replyThreadId&&!row.follow_up_context){
      // Never guess the parent from thread order. Only the exact cached
      // reference in this mailbox can restore reply mode after editing.
      const reference=await queuedReplyMessageId(env,queue);
      if(reference){
       const matches=await all(db,`SELECT gmail_id FROM google_mail_messages WHERE owner_id=? AND google_sub=? AND thread_id=?
        AND json_extract(data,'$.rfcMessageId')=? LIMIT 2`,scoped,row.google_subject,replyThreadId,reference);
       if(matches.length===1)replyContext={messageId:matches[0].gmail_id,threadId:replyThreadId,to:row.recipient};
      }
     }
    }catch{/* Unreadable content cannot be substituted with a different message. */}
   }
  }
  result.push({...view,kind,subject,body,message:{subject,body},replyThreadId,replyContext,followUpContext,attachmentName,
   ...(attachments?{attachments}:{}),...(application?{coverLetter:application.coverLetter,sourceLabel:application.practiceName}:row.cover_letter?{coverLetter:row.cover_letter}:{})});
 }
 return result;
}

async function checkedSender(db,owner,profileId,scopedOwner,queue){
 if(await stmt(db,'SELECT email FROM mail_automation_suppressions WHERE owner_id=? AND email=?',owner,queue.recipient).first()||
    await stmt(db,'SELECT email FROM google_send_suppressions WHERE owner_id IN (?,?) AND email=?',owner,owner+':secondary',queue.recipient).first())fail('recipient_suppressed',409);
 const account=await stmt(db,'SELECT profile_id,google_sub,email,status,scopes_json FROM google_accounts WHERE owner_id=?',scopedOwner).first();
 if(!account||account.status!=='connected'||account.profile_id!==profileId||account.google_sub!==queue.google_subject||account.email.toLowerCase()!==queue.google_email)fail('sender_connection_changed',409);
 const scopes=parse(account.scopes_json);
 if(!Array.isArray(scopes)||!scopes.includes('https://www.googleapis.com/auth/gmail.send'))fail('gmail_send_scope_required',409);
 return account;
}
function dayBounds(sendAfter){
 const day=new Date(sendAfter).toISOString().slice(0,10),start=Date.parse(day+'T00:00:00Z');
 return [day,start,start+DAY];
}
const reservationCount=`SELECT count(*) FROM mail_scheduled_approvals WHERE owner_id=? AND id<>?
 AND (attempt_day=? OR (status='approved' AND send_after>=? AND send_after<?))`;
async function scheduleQueue(env,owner,profile,value){
 keys(value,['queueId','sendAfter','confirmSend']);
 if(!enabled(env))fail('scheduler_not_enabled',503);
 if(!uuid(value.queueId)||value.confirmSend!==true)fail('explicit_send_approval_required');
 const db=env.GOOGLE_DB,sendAfter=scheduleTime(value.sendAfter,Date.now());
 const queue=await stmt(db,'SELECT * FROM google_send_queue WHERE id=? AND owner_id IN (?,?) AND profile_id=?',
  value.queueId,owner,owner+':secondary',profile).first();
 if(!queue)fail('queue_item_not_found',404);
 if(queue.status!=='queued'||queue.attempted_at!=null)fail('queue_not_pending',409);
 if(queue.mail_opportunity_context||queue.raw_mime.endsWith('.public-v1'))fail('source_schedule_required',409);
 const prior=await stmt(db,'SELECT id FROM mail_automation_jobs WHERE owner_id=? AND queue_id=? LIMIT 1',owner,queue.id).first();
 if(prior)fail('source_schedule_required',409);
 await checkedSender(db,owner,profile,queue.owner_id,queue);
 const mailbox=queue.owner_id===owner?'primary':'secondary';
 const id=crypto.randomUUID(),jobId=crypto.randomUUID(),opportunity='compose_'+queue.id;
 const snapshot=JSON.stringify({kind:COMPOSER,recipient:queue.recipient,subject:queue.subject,cvVersionId:queue.cv_version_id});
 const digest=await scheduledQueueDigest({snapshot_json:snapshot,mailbox},queue);
 const at=Date.now(),created=new Date(at).toISOString();
 scheduleTime(value.sendAfter,at);
 // No unguarded job can be left by a failed reservation. Bind to this exact
 // queue. Public and private job queues have their own source-specific paths.
 const [approval]=await db.batch([
  stmt(db,`INSERT INTO mail_scheduled_approvals(id,owner_id,profile_id,job_id,queue_id,queue_digest,mailbox,google_subject,sender,recipient,cv_version_id,consent_version,send_after,expires_at,status,created_at,updated_at)
   SELECT ?,?,q.profile_id,?,q.id,?,?,q.google_subject,q.google_email,q.recipient,coalesce(q.cv_version_id,''),'frozen_mail_v1',?,?,'approved',?,?
   FROM google_send_queue q WHERE q.id=? AND q.owner_id=? AND q.profile_id=? AND q.google_subject=? AND q.fingerprint=?
   AND q.status='queued' AND q.attempted_at IS NULL AND q.mail_opportunity_context IS NULL
   AND NOT EXISTS(SELECT 1 FROM mail_automation_jobs j WHERE j.owner_id=? AND j.queue_id=q.id)
   AND NOT EXISTS(SELECT 1 FROM mail_scheduled_approvals a WHERE a.queue_id=q.id AND a.status IN ('approved','sending'))
   AND (${reservationCount})<${PRIVATE_DAILY_LIMIT} RETURNING *`,
   id,owner,jobId,digest,mailbox,sendAfter,sendAfter+WINDOW,at,at,queue.id,queue.owner_id,profile,queue.google_subject,queue.fingerprint,
   owner,owner,id,...dayBounds(sendAfter),owner),
  stmt(db,`INSERT INTO mail_automation_jobs(id,owner_id,opportunity_id,recipient,mailbox,status,snapshot_json,queue_id,created_at,created_day,updated_at)
   SELECT job_id,owner_id,?,recipient,mailbox,'queued',?,queue_id,?,?,? FROM mail_scheduled_approvals
   WHERE id=? AND owner_id=? AND profile_id=? AND job_id=? AND status='approved'`,
   opportunity,snapshot,created,created.slice(0,10),created,id,owner,profile,jobId)
 ]);
 const row=approval.results?.[0];
 if(!row)fail('daily_scheduled_quota_or_guard',409);
 return json({...itemView(row),kind:COMPOSER,sent:false},201);
}
async function reschedule(env,owner,profile,value){
 keys(value,['approvalId','sendAfter','expectedSendAfter','confirmSend']);
 if(!enabled(env))fail('scheduler_not_enabled',503);
 if(!uuid(value.approvalId)||value.confirmSend!==true)fail('explicit_send_approval_required');
 const db=env.GOOGLE_DB,expected=sourceTimestamp(value.expectedSendAfter);
 const row=await stmt(db,'SELECT * FROM mail_scheduled_approvals WHERE id=? AND owner_id=? AND profile_id=?',value.approvalId,owner,profile).first();
 if(!row)fail('approval_not_found',404);
 if(row.status!=='approved'||row.attempted_at!=null||row.expires_at<=Date.now())fail('approval_already_started_or_terminal',409);
 if(row.send_after!==expected)fail('schedule_changed',409);
 const {job}=await checkJob(env,owner,profile,row.job_id,row);
 const now=Date.now(),sendAfter=scheduleTime(value.sendAfter,now);
 // A stale tab or an in-flight cron must never replace the winner's time.
 const updated=await stmt(db,`UPDATE mail_scheduled_approvals SET send_after=?,expires_at=?,updated_at=?
  WHERE id=? AND owner_id=? AND profile_id=? AND status='approved' AND attempted_at IS NULL
  AND send_after=? AND expires_at>? AND queue_digest=? AND (${reservationCount})<${PRIVATE_DAILY_LIMIT}
  RETURNING *`,sendAfter,sendAfter+WINDOW,now,row.id,owner,profile,expected,now,row.queue_digest,
  owner,row.id,...dayBounds(sendAfter),owner).first();
 if(!updated){
  const current=await stmt(db,'SELECT status,send_after FROM mail_scheduled_approvals WHERE owner_id=? AND id=?',owner,row.id).first();
  fail(current?.status!=='approved'||current.send_after!==expected?'schedule_changed':'daily_scheduled_quota_or_guard',409);
 }
 return json({...itemView(updated),kind:parse(job.snapshot_json).kind||'opportunity',sent:false});
}
export async function handleMailSchedulerRequest(request,env,context){
 const url=new URL(request.url),base='/api/mail-automation/scheduler';if(url.pathname!==base&&!url.pathname.startsWith(base+'/'))return null;
 try{
  const owner=identity(context);if(url.searchParams.has('profile')&&url.searchParams.get('profile')!==context.profileId)fail('profile_access_denied',403);if(!env.GOOGLE_DB||!env.OPPORTUNITY_DB)fail('scheduler_storage_not_configured',503);if(request.method!=='GET'&&request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)fail('origin_rejected',403);const db=env.GOOGLE_DB,path=url.pathname.slice(base.length);
  if(path===''&&request.method==='GET')return json({profileId:context.profileId,enabled:enabled(env),approvals:await approvalViews(env,owner,context.profileId,url.searchParams.get('details')==='true'),maxPerRun:1,maxDaily:3,validityMinutes:30,automaticRetry:false,notice:'ارسال واقعی فقط برای پیام ثابت و جداگانه تأییدشده، پس از زمان انتخابی و در نوبت بعدی سرور انجام می‌شود. انتخاب حالت خودکار به‌تنهایی اجازهٔ ارسال نیست.'});
  if(request.method!=='POST')fail('method_not_allowed',405);const value=await input(request);
  if(path==='/queue')return await scheduleQueue(env,owner,context.profileId,value);
  if(path==='/reschedule')return await reschedule(env,owner,context.profileId,value);
  if(path==='/approve'){
   keys(value,['jobId','sendAfter','confirmSend']);if(!enabled(env))fail('scheduler_not_enabled',503);if(!uuid(value.jobId)||value.confirmSend!==true)fail('explicit_send_approval_required');const at=Date.now(),sendAfter=scheduleTime(value.sendAfter,at),checked=await checkJob(env,owner,context.profileId,value.jobId),id=crypto.randomUUID();
   if(checked.privateGeneral||checked.composer)fail('private_schedule_context_required',409);
   const result=await stmt(db,"INSERT INTO mail_scheduled_approvals(id,owner_id,profile_id,job_id,queue_id,queue_digest,mailbox,google_subject,sender,recipient,cv_version_id,consent_version,send_after,expires_at,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'frozen_mail_v1',?,?,'approved',?,?) ON CONFLICT DO NOTHING RETURNING *",id,owner,context.profileId,checked.job.id,checked.queue.id,checked.digest,checked.job.mailbox,checked.account.google_sub,checked.queue.google_email,checked.queue.recipient,checked.queue.cv_version_id,sendAfter,sendAfter+WINDOW,at,at).first();
   if(!result){const prior=await stmt(db,"SELECT * FROM mail_scheduled_approvals WHERE owner_id=? AND job_id=? AND status IN ('approved','sending')",owner,value.jobId).first();if(prior?.status==='approved'&&prior.send_after===sendAfter&&prior.queue_digest===checked.digest)return json({...itemView(prior),reused:true});fail('active_approval_exists_cancel_before_rescheduling',409);}return json({...itemView(result),sent:false},201);
  }
  if(path==='/cancel'){
   keys(value,['approvalId','expectedSendAfter']);
   if(!uuid(value.approvalId))fail('valid_approval_required');
   const row=await stmt(db,'SELECT * FROM mail_scheduled_approvals WHERE owner_id=? AND profile_id=? AND id=?',owner,context.profileId,value.approvalId).first();
   if(!row)fail('approval_not_found',404);
   const expected=value.expectedSendAfter===undefined?row.send_after:sourceTimestamp(value.expectedSendAfter);
   if(expected!==row.send_after)fail('schedule_changed',409);
   if(row.status==='cancelled')return json(itemView(row));
   if(row.status!=='approved')fail('approval_already_started_or_terminal',409);
   const cancelledAt=Date.now();
   const update=stmt(db,"UPDATE mail_scheduled_approvals SET status='cancelled',updated_at=? WHERE owner_id=? AND id=? AND status='approved' AND send_after=? AND attempted_at IS NULL RETURNING *",cancelledAt,owner,row.id,expected);
   const job=await stmt(db,'SELECT snapshot_json FROM mail_automation_jobs WHERE owner_id=? AND id=?',owner,row.job_id).first();
   const kind=parse(job?.snapshot_json).kind;
   const exclusive=[PRIVATE_GENERAL,COMPOSER].includes(kind)||(kind==='opportunity_application_v1'&&value.expectedSendAfter!==undefined);
   // With no MIME remaining, a queued job would keep this recipient out of
   // future suggestions and prevent the user from scheduling the revised mail.
   const releaseJob=stmt(db,`DELETE FROM mail_automation_jobs WHERE owner_id=? AND id=? AND queue_id=? AND status='queued'
    AND NOT EXISTS (SELECT 1 FROM google_send_queue WHERE id=?)
    AND EXISTS (SELECT 1 FROM mail_scheduled_approvals WHERE id=? AND owner_id=? AND status='cancelled' AND updated_at=?)`,
    owner,row.job_id,row.queue_id,row.queue_id,row.id,owner,cancelledAt);
   const cancelled=exclusive?(await db.batch([update,releaseExclusiveQueue(db,row.id,cancelledAt),releaseJob]))[0].results?.[0]:await update.first();
   if(!cancelled)fail('approval_already_started_or_terminal',409);return json(itemView(cancelled));
  }
  fail('not_found',404);
 }catch(error){return storageFailureResponse(error,env)||json({error:error instanceof SchedulerError?error.message:'scheduler_request_failed'},error instanceof SchedulerError?error.status:500);}
}
export async function dispatchScheduledMail(env,fetcher=fetch,options={}){
 if(!enabled(env)||!env.GOOGLE_DB||!env.OPPORTUNITY_DB)return {enabled:false,attempted:0};const db=env.GOOGLE_DB,now=Date.now(),day=new Date(now).toISOString().slice(0,10);
 // An elapsed approval cannot claim transport. Release its private MIME
 // first so an interrupted cron cannot strand that clinic in the send queue.
 await stmt(db,`DELETE FROM google_send_queue WHERE id IN (SELECT q.id FROM mail_scheduled_approvals a
  JOIN google_send_queue q ON q.id=a.queue_id AND q.owner_id=a.owner_id||CASE WHEN a.mailbox='secondary' THEN ':secondary' ELSE '' END
  WHERE a.status='approved' AND a.expires_at<=? AND q.status='queued' AND q.attempted_at IS NULL
  AND (json_extract(q.mail_opportunity_context,'$.scheduledOnly')=1
   OR EXISTS(SELECT 1 FROM mail_automation_jobs j WHERE j.owner_id=a.owner_id AND j.id=a.job_id AND j.queue_id=a.queue_id AND json_extract(j.snapshot_json,'$.kind')='${COMPOSER}')))`,now).run();
 await stmt(db,"UPDATE mail_scheduled_approvals SET status='expired',reason='approval_window_expired',updated_at=? WHERE status='approved' AND expires_at<=?",now,now).run();
 const row=await stmt(db,"SELECT * FROM mail_scheduled_approvals WHERE status='approved' AND send_after<=? AND expires_at>? ORDER BY send_after,created_at LIMIT 1",now,now).first();if(!row)return {enabled:true,attempted:0,...(options.reportIdle===true?{idle:true}:{})};
 const block=async reason=>{
  const update=stmt(db,"UPDATE mail_scheduled_approvals SET status='blocked',reason=?,updated_at=? WHERE id=? AND status='approved' AND send_after=? AND expires_at=?",reason,now,row.id,row.send_after,row.expires_at);
  const job=checked?.job||await stmt(db,'SELECT snapshot_json FROM mail_automation_jobs WHERE owner_id=? AND id=?',row.owner_id,row.job_id).first();
  if([PRIVATE_GENERAL,COMPOSER].includes(parse(job?.snapshot_json).kind))await db.batch([update,releaseExclusiveQueue(db,row.id)]);
  else await update.run();
 };
 let checked;try{const membership=await checkAutomationMembership(env,row.owner_id,row.profile_id,fetcher);if(!membership.active)fail(membership.reason,409);checked=await checkJob(env,row.owner_id,row.profile_id,row.job_id,row);}catch(error){await block(error instanceof SchedulerError?error.message:'preflight_failed');return {enabled:true,attempted:0,blocked:1};}
 const claim=await stmt(db,"UPDATE mail_scheduled_approvals SET status='sending',attempted_at=?,attempt_day=?,updated_at=? WHERE id=? AND status='approved' AND send_after=? AND expires_at=? AND send_after<=? AND expires_at>? AND (?=1 OR EXISTS(SELECT 1 FROM mail_automation_settings s WHERE s.owner_id=mail_scheduled_approvals.owner_id AND s.requested_mode='automatic')) AND (SELECT count(*) FROM mail_scheduled_approvals p WHERE p.owner_id=mail_scheduled_approvals.owner_id AND p.attempt_day=?)<? RETURNING id",now,day,now,row.id,row.send_after,row.expires_at,now,now,Number(checked.privateGeneral||checked.composer),day,checked.dailyLimit).first();
 if(!claim){await block('daily_scheduled_quota_or_guard');return {enabled:true,attempted:0};}
 let status='delivery_unknown',reason='dispatch_outcome_unconfirmed',messageId=null;
 try{
  await checkJob(env,row.owner_id,row.profile_id,row.job_id,row);
  const membership=await checkAutomationMembership(env,row.owner_id,row.profile_id,fetcher);if(!membership.active)fail(membership.reason,409);
  const context={userId:checked.scopedOwner,rootUserId:row.owner_id,profileId:row.profile_id,mailbox:row.mailbox,scheduledApprovalId:row.id,rest:async()=>{throw Error('scheduled_dispatch_must_not_read_rest');}};
  const result=await handleGoogleSendRequest(new Request('https://scheduled.internal/api/google/mail/dispatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:[row.queue_id]})}),env,context,fetcher),data=await result.json(),item=data.items?.find(x=>x.id===row.queue_id);
  if(result.ok&&item){if(['sent','failed','delivery_unknown'].includes(item.status)){status=item.status;reason=item.status==='sent'?'gmail_acknowledged':'terminal_no_automatic_retry';messageId=item.gmailMessageId||null;}else if(item.status==='sending'){status='delivery_unknown';reason='dispatch_outcome_unconfirmed';}else{status='blocked';reason=checked.privateGeneral&&item.reason?item.reason:'existing_dispatch_guard_blocked';}}
  else {status='blocked';reason='existing_dispatch_preflight_rejected';}
 }catch(error){if(error instanceof SchedulerError){status='blocked';reason=error.message;}}
 try{const update=stmt(db,"UPDATE mail_scheduled_approvals SET status=?,reason=?,gmail_message_id=?,updated_at=? WHERE id=? AND status='sending'",status,reason,messageId,Date.now(),row.id);if(status==='blocked'&&(checked.privateGeneral||checked.composer))await db.batch([update,releaseExclusiveQueue(db,row.id)]);else await update.run();}catch{status='delivery_unknown';}
 return {enabled:true,attempted:1,status,automaticRetry:false};
}
