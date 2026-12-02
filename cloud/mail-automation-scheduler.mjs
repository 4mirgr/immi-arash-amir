// Only an explicitly authorized frozen job may reach the existing Gmail dispatcher.
import {handleGoogleSendRequest} from './google-send.mjs';
import {publishedRecipients} from './mail-automation.mjs';
import {enrichReadPages} from './opportunity-store.mjs';
import {checkAutomationMembership} from './automation-membership.mjs';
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
const PRIVATE_GENERAL='private_general_enquiry_v1';
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const DAY=86400000,WINDOW=1800000,SOURCE_FRESHNESS=72*60*60*1000;
const executableSources=new Set([...sourceRegistry,...RURAL_SOURCE_DEFINITIONS,...ITALY_SOURCE_DEFINITIONS,...AU_SOURCE_DEFINITIONS,...GP_EXPANDED_SOURCE_DEFINITIONS,...GP_REVIEWED_SOURCE_DEFINITIONS].filter(source=>source.executable&&source.trust==='official').map(source=>source.id));
class SchedulerError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status;}}
const fail=(code,status)=>{throw new SchedulerError(code,status);};
function identity(context){if(typeof context?.userId!=='string'||!context.userId||context.userId.includes(':')||!['amir','arash'].includes(context.profileId))fail('workspace_required',403);return context.userId;}
function itemView(row){return {id:row.id,jobId:row.job_id,queueId:row.queue_id,cvVersionId:row.cv_version_id,...(row.opportunity_id?{opportunityId:row.opportunity_id}:{}),mailbox:row.mailbox,sender:row.sender,recipient:row.recipient,sendAfter:new Date(row.send_after).toISOString(),expiresAt:new Date(row.expires_at).toISOString(),status:row.status,reason:row.reason||null,createdAt:new Date(row.created_at).toISOString(),attemptedAt:row.attempted_at?new Date(row.attempted_at).toISOString():null,authorization:'explicit_frozen_message',automaticRetry:false};}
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
export async function scheduledQueueDigest(job,queue){const data=JSON.stringify({snapshot:job.snapshot_json,mailbox:job.mailbox,recipient:queue.recipient,subject:queue.subject,rawMime:queue.raw_mime,cvVersionId:queue.cv_version_id,googleSubject:queue.google_subject,sender:queue.google_email,queueId:queue.id,...(queue.mail_opportunity_context?{mailOpportunityContext:queue.mail_opportunity_context}:{})});return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data)))].map(b=>b.toString(16).padStart(2,'0')).join('');}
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
// Delete only unattempted scheduled-only MIME. The approval history remains
// visible and a new send always needs a new review.
const releasePrivateQueue=(db,approvalId)=>stmt(db,`DELETE FROM google_send_queue WHERE status='queued' AND attempted_at IS NULL
 AND json_extract(mail_opportunity_context,'$.scheduledOnly')=1 AND EXISTS(
 SELECT 1 FROM mail_scheduled_approvals a WHERE a.id=? AND a.queue_id=google_send_queue.id
 AND google_send_queue.owner_id=a.owner_id||CASE WHEN a.mailbox='secondary' THEN ':secondary' ELSE '' END
 AND a.status IN ('cancelled','expired','blocked'))`,approvalId);
async function checkJob(env,owner,profileId,jobId,approval=null){
 const db=env.GOOGLE_DB,job=await stmt(db,'SELECT * FROM mail_automation_jobs WHERE owner_id=? AND id=?',owner,jobId).first();if(!job)fail('job_not_found',404);if(job.status!=='queued'||!job.queue_id)fail('reviewed_queue_required',409);if(!['amir','arash'].includes(profileId)||!['primary','secondary'].includes(job.mailbox))fail('mailbox_access_denied',403);
 const selected=parse(job.snapshot_json),scopedOwner=owner+(job.mailbox==='secondary'?':secondary':'');
 const queue=await stmt(db,'SELECT * FROM google_send_queue WHERE owner_id=? AND id=?',scopedOwner,job.queue_id).first();if(!queue||queue.profile_id!==profileId||queue.status!=='queued')fail('queue_not_pending',409);if(!uuid(selected.cvVersionId)||selected.cvVersionId!==queue.cv_version_id||selected.recipient!==queue.recipient||job.recipient!==queue.recipient||selected.subject!==queue.subject)fail('frozen_message_mismatch',409);
 if(await stmt(db,'SELECT email FROM mail_automation_suppressions WHERE owner_id=? AND email=?',owner,queue.recipient).first()||await stmt(db,'SELECT email FROM google_send_suppressions WHERE owner_id IN (?,?) AND email=?',owner,owner+':secondary',queue.recipient).first())fail('recipient_suppressed',409);
 const account=await stmt(db,'SELECT profile_id,google_sub,email,status,scopes_json FROM google_accounts WHERE owner_id=?',scopedOwner).first();if(!account||account.status!=='connected'||account.profile_id!==profileId||account.google_sub!==queue.google_subject||account.email.toLowerCase()!==queue.google_email)fail('sender_connection_changed',409);const scopes=parse(account.scopes_json);if(!Array.isArray(scopes)||!scopes.includes('https://www.googleapis.com/auth/gmail.send'))fail('gmail_send_scope_required',409);
 const privateGeneral=selected.kind===PRIVATE_GENERAL;
 if(privateGeneral){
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
 const settings=await stmt(db,'SELECT * FROM mail_automation_settings WHERE owner_id=?',owner).first();if(!privateGeneral&&settings?.requested_mode!=='automatic')fail('scheduled_mode_required',409);const dailyLimit=Math.max(1,Math.min(3,settings?.daily_limit||3));
 const digest=await scheduledQueueDigest(job,queue);if(approval&&(approval.queue_id!==queue.id||approval.queue_digest!==digest||approval.mailbox!==job.mailbox||approval.google_subject!==account.google_sub||approval.sender!==queue.google_email||approval.recipient!==queue.recipient||approval.cv_version_id!==queue.cv_version_id||approval.consent_version!=='frozen_mail_v1'))fail('approved_message_changed',409);
 return {job,queue,account,digest,scopedOwner,dailyLimit,privateGeneral};
}
export async function handleMailSchedulerRequest(request,env,context){
 const url=new URL(request.url),base='/api/mail-automation/scheduler';if(url.pathname!==base&&!url.pathname.startsWith(base+'/'))return null;
 try{
  const owner=identity(context);if(url.searchParams.has('profile')&&url.searchParams.get('profile')!==context.profileId)fail('profile_access_denied',403);if(!env.GOOGLE_DB||!env.OPPORTUNITY_DB)fail('scheduler_storage_not_configured',503);if(request.method!=='GET'&&request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)fail('origin_rejected',403);const db=env.GOOGLE_DB,path=url.pathname.slice(base.length);
  if(path===''&&request.method==='GET')return json({profileId:context.profileId,enabled:enabled(env),approvals:(await all(db,'SELECT * FROM mail_scheduled_approvals WHERE owner_id=? ORDER BY created_at DESC LIMIT 60',owner)).map(itemView),maxPerRun:1,maxDaily:3,validityMinutes:30,automaticRetry:false,notice:'ارسال واقعی فقط برای پیام ثابت و جداگانه تأییدشده، پس از زمان انتخابی و در نوبت بعدی سرور انجام می‌شود. انتخاب حالت خودکار به‌تنهایی اجازهٔ ارسال نیست.'});
  if(request.method!=='POST')fail('method_not_allowed',405);const value=await input(request);
  if(path==='/approve'){
   keys(value,['jobId','sendAfter','confirmSend']);if(!enabled(env))fail('scheduler_not_enabled',503);if(!uuid(value.jobId)||value.confirmSend!==true)fail('explicit_send_approval_required');const at=Date.now(),sendAfter=scheduleTime(value.sendAfter,at),checked=await checkJob(env,owner,context.profileId,value.jobId),id=crypto.randomUUID();
   if(checked.privateGeneral)fail('private_schedule_context_required',409);
   const result=await stmt(db,"INSERT INTO mail_scheduled_approvals(id,owner_id,profile_id,job_id,queue_id,queue_digest,mailbox,google_subject,sender,recipient,cv_version_id,consent_version,send_after,expires_at,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'frozen_mail_v1',?,?,'approved',?,?) ON CONFLICT DO NOTHING RETURNING *",id,owner,context.profileId,checked.job.id,checked.queue.id,checked.digest,checked.job.mailbox,checked.account.google_sub,checked.queue.google_email,checked.queue.recipient,checked.queue.cv_version_id,sendAfter,sendAfter+WINDOW,at,at).first();
   if(!result){const prior=await stmt(db,"SELECT * FROM mail_scheduled_approvals WHERE owner_id=? AND job_id=? AND status IN ('approved','sending')",owner,value.jobId).first();if(prior?.status==='approved'&&prior.send_after===sendAfter&&prior.queue_digest===checked.digest)return json({...itemView(prior),reused:true});fail('active_approval_exists_cancel_before_rescheduling',409);}return json({...itemView(result),sent:false},201);
  }
  if(path==='/cancel'){
   keys(value,['approvalId']);if(!uuid(value.approvalId))fail('valid_approval_required');const row=await stmt(db,'SELECT * FROM mail_scheduled_approvals WHERE owner_id=? AND id=?',owner,value.approvalId).first();if(!row)fail('approval_not_found',404);if(row.status==='cancelled')return json(itemView(row));if(row.status!=='approved')fail('approval_already_started_or_terminal',409);
   const update=stmt(db,"UPDATE mail_scheduled_approvals SET status='cancelled',updated_at=? WHERE owner_id=? AND id=? AND status='approved' RETURNING *",Date.now(),owner,row.id);
   const job=await stmt(db,'SELECT snapshot_json FROM mail_automation_jobs WHERE owner_id=? AND id=?',owner,row.job_id).first();
   const cancelled=parse(job?.snapshot_json).kind===PRIVATE_GENERAL?(await db.batch([update,releasePrivateQueue(db,row.id)]))[0].results?.[0]:await update.first();
   if(!cancelled)fail('approval_already_started_or_terminal',409);return json(itemView(cancelled));
  }
  fail('not_found',404);
 }catch(error){return json({error:error instanceof SchedulerError?error.message:'scheduler_request_failed'},error instanceof SchedulerError?error.status:500);}
}
export async function dispatchScheduledMail(env,fetcher=fetch,options={}){
 if(!enabled(env)||!env.GOOGLE_DB||!env.OPPORTUNITY_DB)return {enabled:false,attempted:0};const db=env.GOOGLE_DB,now=Date.now(),day=new Date(now).toISOString().slice(0,10);
 // An elapsed approval cannot claim transport. Release its private MIME
 // first so an interrupted cron cannot strand that clinic in the send queue.
 await stmt(db,`DELETE FROM google_send_queue WHERE id IN (SELECT q.id FROM mail_scheduled_approvals a
  JOIN google_send_queue q ON q.id=a.queue_id AND q.owner_id=a.owner_id||CASE WHEN a.mailbox='secondary' THEN ':secondary' ELSE '' END
  WHERE a.status='approved' AND a.expires_at<=? AND q.status='queued' AND q.attempted_at IS NULL
  AND json_extract(q.mail_opportunity_context,'$.scheduledOnly')=1)`,now).run();
 await stmt(db,"UPDATE mail_scheduled_approvals SET status='expired',reason='approval_window_expired',updated_at=? WHERE status='approved' AND expires_at<=?",now,now).run();
 const row=await stmt(db,"SELECT * FROM mail_scheduled_approvals WHERE status='approved' AND send_after<=? AND expires_at>? ORDER BY send_after,created_at LIMIT 1",now,now).first();if(!row)return {enabled:true,attempted:0,...(options.reportIdle===true?{idle:true}:{})};
 const block=async reason=>{
  const update=stmt(db,"UPDATE mail_scheduled_approvals SET status='blocked',reason=?,updated_at=? WHERE id=? AND status='approved'",reason,now,row.id);
  const job=checked?.job||await stmt(db,'SELECT snapshot_json FROM mail_automation_jobs WHERE owner_id=? AND id=?',row.owner_id,row.job_id).first();
  if(parse(job?.snapshot_json).kind===PRIVATE_GENERAL)await db.batch([update,releasePrivateQueue(db,row.id)]);
  else await update.run();
 };
 let checked;try{const membership=await checkAutomationMembership(env,row.owner_id,row.profile_id,fetcher);if(!membership.active)fail(membership.reason,409);checked=await checkJob(env,row.owner_id,row.profile_id,row.job_id,row);}catch(error){await block(error instanceof SchedulerError?error.message:'preflight_failed');return {enabled:true,attempted:0,blocked:1};}
 const claim=await stmt(db,"UPDATE mail_scheduled_approvals SET status='sending',attempted_at=?,attempt_day=?,updated_at=? WHERE id=? AND status='approved' AND send_after<=? AND expires_at>? AND (?=1 OR EXISTS(SELECT 1 FROM mail_automation_settings s WHERE s.owner_id=mail_scheduled_approvals.owner_id AND s.requested_mode='automatic')) AND (SELECT count(*) FROM mail_scheduled_approvals p WHERE p.owner_id=mail_scheduled_approvals.owner_id AND p.attempt_day=?)<? RETURNING id",now,day,now,row.id,now,now,Number(checked.privateGeneral),day,checked.dailyLimit).first();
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
 try{const update=stmt(db,"UPDATE mail_scheduled_approvals SET status=?,reason=?,gmail_message_id=?,updated_at=? WHERE id=? AND status='sending'",status,reason,messageId,Date.now(),row.id);if(status==='blocked'&&checked.privateGeneral)await db.batch([update,releasePrivateQueue(db,row.id)]);else await update.run();}catch{status='delivery_unknown';}
 return {enabled:true,attempted:1,status,automaticRetry:false};
}
