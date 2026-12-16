// Owner-private public-page enrichment for Gmail discoveries. Reading a clinic's
// page is evidence of its published wording, not an accepted job or supervision.
import {readQueuedPage,PUBLIC_PAGE_REQUEST_LIMIT} from './public-page-worker.mjs';
import {buildClinicResearchContext,selectClinicResearchLinks,extractClinicResearchStatements,clinicResearchPageKind} from './clinic-research-context.mjs';
import {recoverLinkedInSearchLead,prepareMailOpportunityDraft,MAIL_OPPORTUNITY_NEW_SOURCE_SQL} from './mail-opportunities.mjs';
import {hasOptionalTable} from './optional-table.mjs';
import {checkAutomationMembership} from './automation-membership.mjs';
import {assessOpportunityFit} from './opportunity-fit.mjs';
import {assessMailOutreachEvidence,assessGeneralMailOutreachEvidence,MAIL_LEAD_DISCOVERY_VERSION,MAIL_PUBLIC_EVIDENCE_MAX_AGE,mailLeadPublicURL,mailEmployerPublicURL,mailPublicEmployerHints,isMailEmploymentBoard,mailPageNamesEmployer,mailEmployerIdentityEvidence,normalizeMailClinicName,resolveOwnedMailClinicSource,selectMailEmployerLinks,discoverMailClinicSocialLinks,upsertOwnedMailClinicEvidence} from './mail-lead-discovery.mjs';
import {applyOwnedMailClinicBankProof} from './mail-clinic-bank-proof.mjs';
import {mailEmployerSearchQuery,discoverMailEmployerSearch,mailEmployerSearchName} from './mail-lead-search.mjs';
import {isMailTrackingSourceURL,publishedGPEmployerName,publicGPHeadlineMatchesPage} from './mail-public-job-headline.mjs';

const DAY=86400000,LEASE_MS=6*60000;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ID=/^mop_[a-f0-9]{32}$/;
const NO_REPLY=/^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|alerts?|notifications?|updates?|newsletters?|bounce)[+@._-]/i;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const parse=value=>{try{const out=JSON.parse(value||'{}');return out&&typeof out==='object'&&!Array.isArray(out)?out:{};}catch{return {};}};
const text=(value,max=1000)=>typeof value==='string'?value.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max):'';
const hostname=value=>new URL(value).hostname.toLowerCase().replace(/^www\./,'');
const readOK=record=>['read','read_partial'].includes(record?.status);
const timestamp=value=>typeof value==='number'?value:Date.parse(value||'');
const validEmail=value=>typeof value==='string'&&value.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(value)&&!NO_REPLY.test(value);
function employmentPageURL(value){
 const source=mailResearchURL(value);
 return source&&/\b(?:jobs?|careers?|vacanc(?:y|ies)|positions?|roles?|general practitioner|gp)\b/i.test(new URL(source).pathname.replace(/[-_/]+/g,' '))?source:null;
}
function isGPEmploymentPage(page){
 if(!readOK(page))return false;
 const body=typeof page.text==='string'?page.text.slice(0,50000):'';
 const other='(?:practice\\s+nurses?|registered\\s+nurses?|nurs(?:e|es|ing)|receptionists?|practice\\s+managers?|physiotherapists?|dentists?|administrators?)',otherRole=new RegExp('\\b'+other+'\\b','i');
 const patientContext=/\b(?:patients?|registration|rebates?|appointments?|treatment)\b(?![- ](?:centred|centered|focused))/i;
 const absence=/\b(?:no|without)\s+(?:(?:current|open|available|suitable|new)\s+){0,2}(?:GPs?|general practitioners?)\s+(?:vacanc(?:y|ies)|positions?|jobs?|employment|recruitment|applications?)\b|\b(?:GPs?|general practitioners?)\s+(?:vacanc(?:y|ies)|positions?|jobs?|applications?)\b[^.!?;\n]{0,30}\b(?:not (?:currently )?(?:available|open)|closed|filled)\b|\b(?:future|potential|possible)\s+(?:GPs?|general practitioners?)\s+(?:vacanc(?:y|ies)|positions?|jobs?)\b/i;
 let noCurrentPosition=false;
 const enquiryOnly=/\b(?:expressions? of interest|talent pool|register (?:your|an) interest|future (?:career |job )?(?:opportunities|vacanc(?:y|ies)|positions|openings))\b/i;
 // Recruitment/position wording must concern a GP, not another staff role
 // or a patient's application for registration, rebates or clinical care.
 for(const clause of body.split(/\n+|(?<=[.!?;])\s+/)){
  if(absence.test(clause)){noCurrentPosition=true;continue;}
  if(enquiryOnly.test(clause))continue;
  for(const match of clause.matchAll(/\bwe (?:are )?(?:seeking|recruiting|looking for|hiring)\b([^.!?;\n]{0,100}?)\b(?:GPs?|general practitioners?)\b/gi))if(!otherRole.test(match[1])&&!patientContext.test(match[1]))return true;
  const position=clause.match(/\b(?:GP|general practitioner)\s+(?:vacanc(?:y|ies)|positions?|jobs?|employment|recruitment)\b|\bGP\s+applications?\s+(?:are\s+)?(?:invited|open|welcome)\b/i);
  if(position&&!otherRole.test(clause.slice(0,position.index))&&!patientContext.test(clause.slice(0,position.index)))return true;
 }
 if(noCurrentPosition)return false;
 const title=String(page.title||'').split(/\s*[|–—]\s*|\s+-\s*/)[0].trim();
 if(!/^(?:(?:locum|rural|remote|salaried|non[- ]VR|VR)\s+)*(?:general practitioner|GP)(?:\s+\([^)]*\))?$/i.test(title))return false;
 if(!/\b(?:job\s+(?:type|description)|employment\s+type|position\s+description)\b/i.test(body))return false;
 const otherStaffJob=new RegExp('\\b'+other+'\\b[^.!?;\\n]{0,80}\\b(?:vacanc\\w*|position|role|job|employment)\\b|\\b(?:seeking|recruiting|looking for|hiring)\\b[^.!?;\\n]{0,80}\\b'+other+'\\b|\\b(?:job\\s+(?:title|type)|position|role)\\s*[:–—-]\\s*'+other+'\\b','i');
 return !otherStaffJob.test(body);
}

/** No credentials, authenticated social pages or guessed email-domain roots. */
export function mailResearchURL(value){
 return mailLeadPublicURL(value);
}
function safeContext(row){
 const root=row.root_owner_id,secondary=row.owner_id===root+':secondary';
 if(!ID.test(row.id)||!UUID.test(root||'')||row.profile_id!=='arash'||row.owner_id!==root&&!secondary)return null;
 return {userId:row.owner_id,rootUserId:root,profileId:'arash',mailbox:secondary?'secondary':'primary',googleSubject:row.google_sub};
}
function employerName(record){
 const match=text(record?.title,500).match(/\b([A-Z][A-Za-z'&.-]*(?:\s+[A-Z][A-Za-z'&.-]*){0,6}\s+(?:Medical (?:Centre|Center|Practice|Clinic)|Family Practice|Medical Surgery|Health Clinic|Surgery))\b/);
 return match?text(match[1],180):'';
}
/** Only actual primary-page employment wording can restrict this position. */
export function assessMailResearchSource(record,row,now=Date.now()){
 const fullText=typeof record.text==='string'?record.text.slice(0,50000):'',sourceURL=record.finalUrl||record.url,checkedAt=new Date(now).toISOString();
 const assessment=assessOpportunityFit({title:record.title||row.title,country:'AU',opportunityType:'job',fullText,url:sourceURL},'arash'),restrictions=[];
 // "No sponsorship required" describes a requirement, not an employer's
 // explicit refusal to sponsor. Preserve any separate actual refusal.
 const sponsorship=assessment.signals.sponsorship;
 if(sponsorship){const excerpts=sponsorship.excerpts.filter(item=>!/^\s*(?:no|without)\s+(?:(?:work\s+)?visa\s+|employer\s+)?sponsorship\s+(?:(?:is|will be)\s+)?(?:required|needed|necessary)\s*[.!?]?\s*$/i.test(item.text));assessment.signals.sponsorship={...sponsorship,excerpts,status:excerpts.some(item=>item.status==='restricted')?'restricted':excerpts.some(item=>item.status==='supported')?'supported':'not_stated'};}
 const parts=fullText.split(/\n+|(?<=[.!?;])\s+/).map(part=>part.trim()).filter(part=>part.length>=3&&part.length<=1200);
 const add=(code,quote)=>{if(!restrictions.some(item=>item.code===code))restrictions.push({code,sourceURL,quote:text(quote,600),checkedAt});};
 for(const barrier of assessment.barriers)add('source_'+barrier.code,barrier.text);
 const closure=/\b(?:applications?\s+(?:(?:for\s+(?:this|the)\s+(?:GP\s+)?(?:position|role)\s+)?(?:are|is|have|has)\s+)?(?:now\s+|been\s+)?closed|(?:this\s+)?(?:GP\s+)?(?:position|vacancy|role|job)\s+(?:(?:has\s+been|is|was)\s+)?(?:filled|closed|withdrawn)|(?:this\s+)?(?:position|vacancy|role|job)\s+(?:is\s+)?no\s+longer\s+(?:available|open)|(?:we\s+are\s+)?(?:not|no\s+longer)\s+(?:currently\s+)?(?:recruiting|hiring)\s+(?:GPs?|general practitioners?))\b/i;
 for(const clause of parts){
  if(closure.test(clause)&&!/\b(?:vaccinations?|immunisations?|immunizations?|patient intake|appointments?)\b/i.test(clause))add('source_applications_closed',clause);
  if(!/\b(?:not required|not essential|not mandatory|preferred|working towards|non[- ]VR|not restricted|not limited)\b/i.test(clause)&&(/\b(?:FRACGP|FACRRM)\b[^.!?;]{0,40}\bonly\b|\bonly\b[^.!?;]{0,40}\b(?:FRACGP|FACRRM)\b|\b(?:VR GPs? only|only VR GPs?|must (?:have|hold) VR status)\b/i.test(clause)))add('source_registration_restricted',clause);
  if(!/\b(?:not required|not essential|preferred|working towards|non[- ]VR)\b/i.test(clause)&&/\b(?:seeking|recruiting|looking for|require)\b[^.!?;]{0,80}\b(?:a\s+)?(?:Vocationally Registered\s*(?:\(VR\))?|VR)\s+GP\b/i.test(clause))add('source_registration_restricted',clause);
 }
 // Qualifications listed under an explicit applicant/requirements heading are
 // requirements even when each bullet does not repeat "must" or "required".
 const requirementSection=fullText.match(/\b(?:requirements?|essential (?:criteria|qualifications)|about you|what you (?:will|need to))\s*:?([\s\S]{0,1800})/i)?.[1]?.split(/\b(?:benefits|what we offer|why join|how to apply|apply here|about us)\b/i)[0]||'';
 const qualifications=requirementSection.split(/\n+|(?<=[.!?;])\s+/).map(part=>part.trim()).filter(Boolean);
 const restrictedQualification=qualifications.find(part=>/\b(?:FRACGP|FACRRM|Vocational Registration)\b/i.test(part)&&!/(?:not required|not essential|not mandatory|preferred|working towards|non[- ]VR)/i.test(part));
 if(restrictedQualification)add('source_registration_restricted',restrictedQualification);
 const residence=qualifications.find(part=>/\b(?:reside|live|be based)\s+in Australia\b/i.test(part)&&!/\b(?:not|before (?:commencement|commencing|starting)|after relocation|when commencing)\b/i.test(part));if(residence)add('source_australian_residence_required',residence);
 const registration=restrictions.find(item=>item.code==='source_registration_restricted');
 if(registration)assessment.signals.registration={...assessment.signals.registration,status:'restricted',excerpts:[{text:registration.quote,status:'restricted',reason:'stated_qualification_prerequisite'},...(assessment.signals.registration?.excerpts||[])].slice(0,3)};
 for(const field of ['level1','sponsorship','registration','img','supervision'])if(assessment.signals[field]?.status==='restricted')add('source_'+field+'_restricted',assessment.signals[field].excerpts.find(item=>item.status==='restricted')?.text||'');
 const deadlines=[];
 for(const match of fullText.matchAll(/\b(?:closing date|applications? close|application deadline|deadline for applications?)\s*[:–—-]?\s*(\d{4}-\d{2}-\d{2}(?:T[^\s<]+)?|\d{1,2}\s+[A-Za-z]+\s+\d{4})\b/gi)){
  const parsed=Date.parse(match[1]),dateOnly=!/T/.test(match[1]);if(Number.isFinite(parsed))deadlines.push({at:parsed+(dateOnly?DAY-1:0),quote:match[0]});
 }
 const structured=(record.enrichment?.publicationDates||[]).filter(item=>item.field==='validThrough'&&Number.isFinite(Date.parse(item.value)));
 if(structured.length===1){const item=structured[0],parsed=Date.parse(item.value);deadlines.push({at:parsed+(/^\d{4}-\d{2}-\d{2}$/.test(item.value)?DAY-1:0),quote:item.quote||'validThrough: '+item.value});}
 const expired=deadlines.find(item=>item.at<=now);if(expired)add('source_deadline_expired',expired.quote);
 return {restrictions,sourceReviewRequired:restrictions.length>0,publicationClosed:restrictions.some(item=>['source_applications_closed','source_deadline_expired'].includes(item.code)),closesAt:deadlines.length?new Date(Math.min(...deadlines.map(item=>item.at))).toISOString():null,assessment,sourceURL,checkedAt};
}
function publicEvidence(pages,rootURL,name,now,unverifiedURLs){
 const normalizedHost=hostname(rootURL),successful=pages.filter(page=>!unverifiedURLs.has(page.url)&&readOK(page)&&mailEmployerPublicURL(page.finalUrl||page.url)&&hostname(page.finalUrl||page.url)===normalizedHost),identity=successful.map(page=>mailEmployerIdentityEvidence(page,name,now)).filter(Boolean),clinicalPages=identity.length?successful:[];
 const compatibleRoot=new URL(rootURL);compatibleRoot.search='';
 const research=buildClinicResearchContext({rootURL:compatibleRoot.href,observedAt:new Date(now).toISOString(),pages:clinicalPages.filter(page=>!new URL(page.finalUrl||page.url).search)});
 research.sourcePages=pages.map(page=>({url:page.url,sourceURL:page.finalUrl||page.url,status:page.status,readAt:page.readAt||new Date(now).toISOString(),kind:page.kind||'root'}));
 const facts=new Map(research.facts.map(fact=>[fact.text,fact]));
 for(const page of clinicalPages)for(const fact of extractClinicResearchStatements(page.text,page.title,8))if(facts.size<24&&!facts.has(fact.text))facts.set(fact.text,{...fact,sourceURL:page.finalUrl||page.url,readAt:new Date(now).toISOString()});
 research.facts=[...facts.values()];research.validUntil=now+7*DAY;
 research.publicEmployerVerified=identity.length>0;
 research.verification={version:MAIL_LEAD_DISCOVERY_VERSION,officialSourceURL:rootURL,clinicName:name,checkedAt:new Date(now).toISOString(),identityEvidence:identity.slice(0,3)};
 const contacts=new Map(),publicContacts=new Map();
 for(const page of successful){
  if(!identity.length)continue;
  const source=page.finalUrl||page.url;
  for(const contact of page.enrichment?.contacts||[]){
   if(!['email','phone','website','social'].includes(contact?.type)||typeof contact.quote!=='string'||mailResearchURL(contact.sourceURL||contact.sourceUrl)!==mailResearchURL(source))continue;
   const published={type:contact.type,value:contact.value,quote:text(contact.quote,500),sourceURL:source,readAt:new Date(now).toISOString(),method:contact.method,contactRole:contact.contactRole,sourceRelation:page===successful[0]?'same_page':'linked_page'};
   const accepted=contact.type==='email'?validEmail(contact.value)&&contact.quote.toLowerCase().includes(contact.value.toLowerCase()):contact.type==='phone'?typeof contact.value==='string'&&/^\+?[\d ().-]{6,30}$/.test(contact.value):Boolean(mailLeadPublicURL(contact.value,{social:contact.type==='social'}));
   if(!accepted)continue;
   if(publicContacts.size<30)publicContacts.set(contact.type+'\n'+contact.value,published);
   if(contact.type!=='email')continue;
   if(contacts.size<20)contacts.set(contact.value.toLowerCase(),{...contact,value:contact.value.toLowerCase(),readAt:new Date(now).toISOString(),sourceRelation:page===successful[0]?'same_page':'linked_page'});
  }
 }
 const ordered=[...contacts.values()].sort((a,b)=>['application','organization_general','unknown'].indexOf(a.contactRole)-['application','organization_general','unknown'].indexOf(b.contactRole));
 research.publicContactEvidence=[...publicContacts.values()];
 return {research,contacts:ordered,clinicalFacts:research.facts.filter(fact=>['services','team','training','recruitment'].includes(fact.category)).map(fact=>fact.text).slice(0,24),clinicalSourceUrl:research.facts[0]?.sourceURL||null};
}

/** Independent scheduled lane: one private opportunity, <=6 public HTTP reads. */
export async function dispatchMailOpportunityResearch(env,{fetcher=fetch,now=Date.now(),writingContextProvider,membership=checkAutomationMembership,pageReader=readQueuedPage,sleep}={}){
 if(env.MAIL_OPPORTUNITY_RESEARCH_ENABLED!=='true'||!env.GOOGLE_DB)return {attempted:0,status:'disabled'};
 if(!Number.isSafeInteger(now)||now<0)return {attempted:0,status:'invalid_scheduled_time'};
 const db=env.GOOGLE_DB,exists=await hasOptionalTable(db,'private_mail_opportunity_research');
 if(!exists)return {attempted:0,status:'research_storage_required'};
 // The dedicated turn is every sixth minute (phase 0). Advance separate
 // rotations on its fair and priority turns so a busy alert lane cannot
 // strand old mail, even when the number of windows is a multiple of four.
 // Phase 1 is extra coverage, walking back from the other end.
 const slot=Math.floor(now/120000),cycle=Math.floor(slot/3),dedicated=slot%3===0;
 const prioritizeUsable=slot%4!==0;
 const turn=dedicated?(prioritizeUsable?cycle-1-Math.floor(cycle/4):cycle/4):cycle;
 const width=48;
 // Check recent arrivals and the earliest due retries alongside one bounded
 // slice of the append-only table. rowid is only a local scan boundary, not
 // a saved identity or permission. All candidates still have to match the
 // connected account and the current source, version and lease conditions.
 // NOT INDEXED applies only to the final integer-key lookup. Without this,
 // SQLite may rescan the entire owner's index for each correlated subquery.
 const receipt="CASE WHEN json_valid(r.receipt_json) THEN r.receipt_json ELSE '{}' END";
 const selected=await first(db,`WITH extent AS MATERIALIZED (
   SELECT coalesce((max(rowid)-1)/${width}+1,1) AS windows FROM private_mail_opportunities
  ), slice AS MATERIALIZED (
   SELECT ${width}*(${dedicated?'':'windows-1-'}(? % windows)) AS base FROM extent
  )
  SELECT o.id,o.owner_id,o.root_owner_id,o.google_sub,o.profile_id,o.updated_at
  FROM google_accounts g CROSS JOIN private_mail_opportunities o NOT INDEXED ON o.rowid IN (
   SELECT rowid FROM (
    SELECT o.rowid AS rowid FROM private_mail_opportunities o INDEXED BY private_mail_opportunities_owner
    WHERE o.owner_id=g.owner_id AND o.google_sub=g.google_sub AND o.profile_id=g.profile_id
    ORDER BY o.received_at DESC LIMIT 8
   )
   UNION ALL
   SELECT m.rowid FROM slice s CROSS JOIN private_mail_opportunities m ON m.rowid BETWEEN s.base+1 AND s.base+${width}
   UNION ALL
   SELECT rowid FROM private_mail_opportunities WHERE id IN (
    SELECT opportunity_id FROM private_mail_opportunity_research
    WHERE next_attempt_at>0 AND next_attempt_at<=? ORDER BY next_attempt_at LIMIT 8
   )
  ) AND g.owner_id=o.owner_id AND g.google_sub=o.google_sub AND g.profile_id=o.profile_id AND g.status='connected'
  LEFT JOIN private_mail_opportunity_research r ON r.opportunity_id=o.id AND r.owner_id=o.owner_id AND r.google_sub=o.google_sub
  WHERE g.profile_id='arash' AND o.profile_id='arash' AND o.status IN ('suggested','reviewed') AND ${MAIL_OPPORTUNITY_NEW_SOURCE_SQL} AND coalesce(r.lease_until,0)<=?
  AND (r.opportunity_id IS NULL OR r.next_attempt_at<=? OR r.source_updated_at<o.updated_at OR coalesce(json_extract(${receipt},'$.discoveryVersion'),0)<?)
  ORDER BY ${prioritizeUsable?`CASE
   WHEN coalesce(json_extract(${receipt},'$.draftReady'),0)=1 OR json_extract(CASE WHEN json_valid(o.draft_json) THEN o.draft_json ELSE '{}' END,'$.readyForReview')=1 THEN 0
   WHEN r.status='read' AND coalesce(json_extract(${receipt},'$.contacts'),0)>0 THEN 1 ELSE 2 END,`:''}
  coalesce(r.next_attempt_at,0),${prioritizeUsable?'':'o.created_at,'}o.received_at DESC,o.id LIMIT 1`,turn,now,now,now,MAIL_LEAD_DISCOVERY_VERSION);
 if(!selected)return {attempted:0,status:'idle'};
 const context=safeContext(selected);if(!context)return {attempted:0,status:'owner_invalid'};
 if((await membership(env,context.rootUserId,'arash',fetcher))?.active!==true)return {attempted:0,status:'membership_unavailable'};
 const row=await first(db,"SELECT * FROM private_mail_opportunities WHERE id=? AND owner_id=? AND google_sub=? AND status IN ('suggested','reviewed')",selected.id,context.userId,context.googleSubject);
 if(!row)return {attempted:0,status:'source_changed'};
 const lease=await first(db,`INSERT INTO private_mail_opportunity_research(opportunity_id,owner_id,google_sub,status,attempts,next_attempt_at,lease_until,source_updated_at)
  VALUES(?,?,?,'reading',1,0,?,?) ON CONFLICT(opportunity_id) DO UPDATE SET owner_id=excluded.owner_id,google_sub=excluded.google_sub,status='reading',attempts=private_mail_opportunity_research.attempts+1,lease_until=excluded.lease_until,source_updated_at=excluded.source_updated_at
  WHERE private_mail_opportunity_research.lease_until<=? RETURNING attempts,receipt_json`,row.id,context.userId,context.googleSubject,now+LEASE_MS,row.updated_at,now);
 if(!lease)return {attempted:0,status:'already_reading'};
 const candidate=parse(row.data_json),pages=[],budget={remaining:PUBLIC_PAGE_REQUEST_LIMIT};let finalStatus='failed',code=null,prepared=false,publicContacts=0,sourceVersion=row.updated_at,searchReceipt={status:'not_needed',candidates:[],searchRequests:0};
 const priorReceipt=parse(lease.receipt_json),priorAttempts=new Map((Array.isArray(priorReceipt.sourceAttempts)?priorReceipt.sourceAttempts:[]).filter(item=>mailLeadPublicURL(item?.url,{social:true})).map(item=>[item.url,item]));
 const knownSourceURLs=new Set((Array.isArray(priorReceipt.knownSourceURLs)?priorReceipt.knownSourceURLs:[]).filter(mailResearchURL)),unverifiedEmployerURLs=new Set();
 const prioritize=items=>items.map((item,index)=>({...item,index})).sort((a,b)=>(Number(priorAttempts.get(a.url)?.failures)||0)-(Number(priorAttempts.get(b.url)?.failures)||0)||a.index-b.index).map(({index,...item})=>item);
 const attemptedSources=()=>{
  const attempts=new Map(priorAttempts);for(const page of pages)attempts.set(page.url,{url:page.url,status:page.status,readAt:page.readAt,...(unverifiedEmployerURLs.has(page.url)?{employerIdentity:'unverified'}:{}),failures:readOK(page)&&!unverifiedEmployerURLs.has(page.url)?0:Math.min(10,(Number(attempts.get(page.url)?.failures)||0)+1)});
  return [...attempts.values()].slice(-24);
 };
 const finish=async(next)=>run(db,'UPDATE private_mail_opportunity_research SET status=?,next_attempt_at=?,lease_until=0,last_read_at=?,last_error=?,receipt_json=?,source_updated_at=? WHERE opportunity_id=? AND owner_id=? AND google_sub=? AND lease_until=?',finalStatus,next,now,code,JSON.stringify({discoveryVersion:MAIL_LEAD_DISCOVERY_VERSION,pages:pages.length,publicRequests:PUBLIC_PAGE_REQUEST_LIMIT-budget.remaining,contacts:publicContacts,draftReady:prepared,searchStatus:searchReceipt.status,searchRequests:searchReceipt.searchRequests,...(searchReceipt.planDiagnostic?{searchPlan:searchReceipt.planDiagnostic}:{}),sourceAttempts:attemptedSources(),knownSourceURLs:[...knownSourceURLs].slice(-12)}),sourceVersion,row.id,context.userId,context.googleSubject,now+LEASE_MS);
 // A later failed check invalidates earlier green state. Patch only the guard
 // fields, preserving concurrent owner text/CV changes for this same source.
 const invalidateSource=async(reason)=>{
  const invalidated=await first(db,`UPDATE private_mail_opportunities SET
   data_json=json_set(CASE WHEN json_valid(data_json) THEN data_json ELSE '{}' END,'$.sourceUnavailable',json('true'),'$.sourceUnavailableReason',?,'$.sourceUnavailableAt',?),
   draft_json=json_set(CASE WHEN json_valid(draft_json) THEN draft_json ELSE '{}' END,'$.status','needs_source_review','$.readyForReview',json('false'),'$.missing',json('["latest_source_reading_required"]')),
   notification_eligible=0,updated_at=max(updated_at,?)
   WHERE id=? AND owner_id=? AND google_sub=? AND source_url IS ? AND status IN ('suggested','reviewed') RETURNING updated_at`,reason,now,now,row.id,context.userId,context.googleSubject,row.source_url);
  if(invalidated)sourceVersion=invalidated.updated_at;
 };
 const draftOptions={now,allowGeneral:row.created_at>0&&row.created_at<=now-5*DAY};
 let writing;
 const prepare=async data=>{
  if(!writing){writing={};if(typeof writingContextProvider==='function')try{const found=await writingContextProvider(env,context,fetcher);if(found?.profile&&typeof found.cvText==='string')writing=found;}catch{code='own_writing_context_unavailable';}}
  return prepareMailOpportunityDraft(data,writing,draftOptions);
 };
 const unsuppressed=async evidence=>{
  const emails=[...new Set(evidence.map(contact=>contact.value))];if(!emails.length)return [];
  const suppressed=new Set((await all(db,'SELECT email FROM mail_automation_suppressions WHERE owner_id=? AND email IN (SELECT value FROM json_each(?))',context.rootUserId,JSON.stringify(emails))).map(item=>item.email));
  return evidence.filter(contact=>!suppressed.has(contact.value));
 };
 const bankFallback=async (data,known)=>{
  const match=known||await resolveOwnedMailClinicSource(db,context,data);
  if(!match?.previouslyRead||pages.some(page=>mailEmployerPublicURL(page.finalUrl||page.url)&&hostname(page.finalUrl||page.url)===hostname(match.url)&&['root','employer','alternative_public_source'].includes(page.kind)&&!readOK(page)))return null;
  const stored=await first(db,"SELECT id,owner_id,profile_id,url,name,status,read_at,last_success_at,result_json FROM clinic_bank_leads WHERE id=? AND owner_id=? AND profile_id='arash'",match.leadId,context.rootUserId);
  const recovered=applyOwnedMailClinicBankProof(data,stored?[stored]:[],{rootOwnerId:context.rootUserId,now});
  if(recovered===data)return null;
  const contacts=await unsuppressed(recovered.research.contactEvidence),firstContact=contacts[0];if(!firstContact)return null;
  return {...recovered,canonicalApplicationURL:null,recipient:firstContact.value,recipients:[...new Set(contacts.map(contact=>contact.value))],contactBasis:{kind:'source_published_bank_contact',sourceUrl:firstContact.sourceURL,readAt:firstContact.readAt},research:{...recovered.research,contactEvidence:contacts,applicationSource:null}};
 };
 const persist=async (data,draft,{reusedBank=false,hideIdentity=false,unreadSearchHint=false}={})=>{
  const general=draft.outreachMode==='general_enquiry',outreach=(general?assessGeneralMailOutreachEvidence:assessMailOutreachEvidence)(data,{now});
  const reviewRequired=data.sourceReviewRequired||data.publicationClosed,restrictions=data.sourceRestrictions||[];
  if(reviewRequired||!outreach.verified){draft.status='needs_source_review';draft.readyForReview=false;draft.missing=[...new Set([...(draft.missing||[]),...(reviewRequired?['current_source_requires_review',...restrictions.map(item=>item.code)]:[]),...(!outreach.verified?['public_employer_verification_required']:[])])];}
  prepared=draft.readyForReview===true;publicContacts=(data.research?.contactEvidence||[]).length;
  if((await membership(env,context.rootUserId,'arash',fetcher))?.active!==true){finalStatus='blocked';code='membership_unavailable';await finish(now+3600000);return {attempted:1,status:finalStatus,code,publicRequests:PUBLIC_PAGE_REQUEST_LIMIT-budget.remaining,draftReady:false};}
  const mayNotify=prepared&&!general&&publicContacts>0&&!reviewRequired&&data.notificationEligible!==false&&!data.sourceIncomplete&&!data.historyGap&&row.received_at>0&&row.received_at<=now+60000&&now-row.received_at<=14*DAY;
  const saved=await run(db,"UPDATE private_mail_opportunities SET data_json=?,draft_json=?,fit_json=?,clinic_name=?,updated_at=?,notification_eligible=? WHERE id=? AND owner_id=? AND google_sub=? AND updated_at=? AND data_json=? AND draft_json IS ? AND source_url IS ? AND status IN ('suggested','reviewed') AND EXISTS(SELECT 1 FROM google_accounts g WHERE g.owner_id=? AND g.google_sub=? AND g.profile_id='arash' AND g.status='connected')",JSON.stringify(data),JSON.stringify(draft),JSON.stringify(data.fit||{}),hideIdentity?'':data.research.publicEmployerVerified?data.clinicName:row.clinic_name,now,mayNotify?1:0,row.id,context.userId,context.googleSubject,row.updated_at,row.data_json,row.draft_json,row.source_url,context.userId,context.googleSubject);
  if(!saved.meta?.changes){finalStatus='deferred';code='source_changed';await finish(now+60000);return {attempted:1,status:finalStatus,code,publicRequests:PUBLIC_PAGE_REQUEST_LIMIT-budget.remaining,draftReady:false};}
  sourceVersion=now;finalStatus='read';
  // Reusing a prior reading does not renew or replace its bank evidence.
  if(!reusedBank)try{await upsertOwnedMailClinicEvidence(db,context,data,{now,opportunityId:row.id,sourceVersion});}catch{code=code||'clinic_bank_refresh_failed';}
  const freshness=[data.research.verification?.checkedAt,...(data.research.contactEvidence||[]).map(contact=>contact.readAt)].map(timestamp).filter(Number.isFinite);
  const nextAt=reusedBank?Math.max(now+60000,Math.min(now+DAY,...freshness.map(at=>at+MAIL_PUBLIC_EVIDENCE_MAX_AGE))):now+(unreadSearchHint?120000:prepared&&!general?7*DAY:DAY);
  await finish(nextAt);
  return {attempted:1,status:finalStatus,publicRequests:PUBLIC_PAGE_REQUEST_LIMIT-budget.remaining,contacts:publicContacts,draftReady:prepared,...(code?{code}:{})};
 };
 try{
  const missingLocation=env.MAIL_LEAD_SEARCH_ENABLED==='true'&&candidate.sourceKind==='linkedin_alert'&&!candidate.clinicName&&!mailEmployerSearchQuery(candidate);
  if(missingLocation&&candidate.sourceUrl===row.source_url&&candidate.gmailId===row.gmail_id&&await hasOptionalTable(db,'google_mail_messages')){
   const cached=await first(db,'SELECT data FROM google_mail_messages WHERE owner_id=? AND google_sub=? AND gmail_id=? AND thread_id=?',context.userId,context.googleSubject,row.gmail_id,row.thread_id);
   const lead=cached&&await recoverLinkedInSearchLead(parse(cached.data),candidate);
   if(lead)candidate.publicJobLead=lead;
  }
  const hints=prioritize(mailPublicEmployerHints(candidate,now)),leadName=mailEmployerSearchName(candidate)||hints.find(item=>item.clinicName)?.clinicName||'';
  let url=mailResearchURL(row.source_url||candidate.sourceUrl),bank=null;
  if(url&&isMailTrackingSourceURL(url))url=null;
  if(!url){bank=await resolveOwnedMailClinicSource(db,context,candidate);url=bank?.url||null;}
  if(!url&&hints.length)url=hints[0].url;
  let searched=false,publicSourceClinicName='';
  const search=async()=>{if(searched)return;searched=true;searchReceipt=await discoverMailEmployerSearch(env,context,publicSourceClinicName?{...candidate,clinicName:publicSourceClinicName}:candidate,{fetcher,now,budget});hints.push(...prioritize(searchReceipt.candidates.map(item=>({...item,method:item.discoveryMethod}))));};
  for(const item of [...(url?[{url}]:[]),...(bank?[bank]:[]),...hints])knownSourceURLs.add(item.url);
  // Persistent but unusable URLs must not prevent wider discovery forever.
  // Reserve search's two requests before repeating reads on a later attempt.
  if(Number(lease.attempts)>1&&knownSourceURLs.size&&[...knownSourceURLs].every(known=>Number(priorAttempts.get(known)?.failures)>0)){
   await search();const discovered=prioritize(searchReceipt.candidates);if(discovered.length)url=discovered[0].url;
  }
  if(!url){await search();url=hints[0]?.url||null;}
  if(!url){
   finalStatus='blocked';code='public_employer_source_required';
   // Leads without a safe search query can be retried less often. A later source update
   // still makes the row due immediately through the version check above.
   const delay=searchReceipt.status==='public_employer_name_required'?7*DAY:DAY;
   await invalidateSource(code);await finish(now+delay);
   return {attempted:1,status:finalStatus,code,publicRequests:PUBLIC_PAGE_REQUEST_LIMIT-budget.remaining,draftReady:false};
  }
  const read=async(target,kind='root')=>{
   const result=await pageReader({id:row.id,url:target,data:JSON.stringify({officialBases:[hostname(target)]})},fetcher,sleep,budget);
   const record={...result,url:target,readAt:new Date(now).toISOString(),kind};pages.push(record);return record;
  };
  let root=await read(url);const originalReading=root,originalUnavailable=!readOK(root),originalURL=mailResearchURL(row.source_url||candidate.sourceUrl),socialOriginal=!originalURL,switchedOriginal=Boolean(originalURL&&originalURL!==url);
  if(originalUnavailable){
   if(!bank)bank=await resolveOwnedMailClinicSource(db,context,{...candidate,clinicName:leadName});
   // A gated board cannot answer whether a vacancy is live. A bounded first
   // enquiry may still use the independently read, matching clinic profile.
   const gate=reading=>['robots_blocked','access_denied'].includes(reading?.status);
   const priorBoard=priorAttempts.get(originalURL),priorBoardOnly=!candidate.sourceUnavailable||gate(priorBoard)&&timestamp(priorBoard.readAt)>=timestamp(candidate.sourceUnavailableAt);
   if(bank?.previouslyRead&&!switchedOriginal&&isMailEmploymentBoard(originalURL)&&gate(originalReading)&&priorBoardOnly&&!hints.some(item=>mailEmployerPublicURL(item.url))){
    const recovered=await bankFallback({...candidate,clinicName:leadName,research:{...candidate.research,originalAdvertisement:{sourceURL:originalURL,status:originalReading.status,readAt:originalReading.readAt}}},bank);
    if(recovered){const draft=await prepare(recovered);if(draft.readyForReview)return await persist(recovered,draft,{reusedBank:true});}
   }
   let alternatives=prioritize([...(bank?[{url:bank.url}]:[]),...hints].filter(item=>mailResearchURL(item.url)&&item.url!==url));
   for(const alternative of alternatives)knownSourceURLs.add(alternative.url);
   if(!alternatives.length){await search();alternatives=hints.filter(item=>item.url!==url);}
   for(const alternative of alternatives.slice(0,3)){if(budget.remaining<2)break;const found=await read(alternative.url,'alternative_public_source');if(readOK(found)){root=found;break;}}
   if(!readOK(root)){finalStatus='blocked';code=/^[a-z_]{3,80}$/.test(originalReading.status||'')?originalReading.status:'reading_failed';await invalidateSource(code);await finish(now+Math.min(DAY,3600000*2**Math.min(6,Number(lease.attempts)-1)));return {attempted:1,status:finalStatus,code,publicRequests:PUBLIC_PAGE_REQUEST_LIMIT-budget.remaining,draftReady:false};}
  }
  const headlineMatchRequired=candidate.research?.discovery?.headlineMatchRequired===true||searchReceipt.mode==='public_gp_attributes';
  const matchesHeadline=page=>publicGPHeadlineMatchesPage(candidate.publicJobLead,page);
  const alreadyRead=target=>pages.some(page=>page.url===target||page.finalUrl===target);
  const untriedHint=item=>!alreadyRead(item.url)&&!priorAttempts.has(item.url);
  if(headlineMatchRequired&&!matchesHeadline(root)){
   unverifiedEmployerURLs.add(root.url);
   for(const hint of hints.filter(untriedHint)){
    const origin=new URL(hint.url).origin;if(budget.remaining<(budget.policies?.has(origin)?1:2))continue;
    knownSourceURLs.add(hint.url);
    const alternative=await read(hint.url,'alternative_public_source');
    if(matchesHeadline(alternative)){root=alternative;break;}
    unverifiedEmployerURLs.add(alternative.url);
   }
  }
  const unreadSearchHint=headlineMatchRequired&&!matchesHeadline(root)&&hints.some(untriedHint);
  const rootSource=mailResearchURL(root.finalUrl||root.url);if(!rootSource||hostname(rootSource)!==hostname(root.url))throw Object.assign(Error('source_host_changed'),{code:'source_host_changed'});
  const headlineMatchVerified=!headlineMatchRequired||matchesHeadline(root);
  const clinicName=headlineMatchVerified?(leadName||publishedGPEmployerName(root)||employerName(root)||bank?.name||''):'';
  if(headlineMatchVerified)publicSourceClinicName=publishedGPEmployerName(root)||(mailEmployerIdentityEvidence(root,clinicName,now)?clinicName:'');
  let employerRoot=mailEmployerIdentityEvidence(root,clinicName,now)?root:null,employerLink=null;
  if(!employerRoot&&headlineMatchVerified){
   if(!bank)bank=await resolveOwnedMailClinicSource(db,context,{...candidate,clinicName});
   const selfSiteLinks=mailEmployerPublicURL(rootSource)?selectClinicResearchLinks(rootSource.replace(/\?.*$/,''),root.enrichment?.followLinks,{validateURL:mailResearchURL}).map(item=>({...item,method:'same_host_brand_check'})):[];
   let choices=[...(bank?[{url:bank.url,method:'own_bank_candidate'}]:[]),...hints.filter(item=>mailEmployerPublicURL(item.url)&&item.url!==rootSource),...selectMailEmployerLinks(root,clinicName),...selfSiteLinks];
   for(const choice of choices)knownSourceURLs.add(choice.url);
   if(!choices.length){await search();choices=hints.filter(item=>mailEmployerPublicURL(item.url)&&item.url!==rootSource);}
   for(const choice of prioritize(choices).slice(0,2)){
    if(budget.remaining<(hostname(choice.url)===hostname(rootSource)?1:2))break;
    const found=await read(choice.url,'employer');
    if(readOK(found)&&mailEmployerPublicURL(found.finalUrl||found.url)&&hostname(found.finalUrl||found.url)===hostname(choice.url)&&mailEmployerIdentityEvidence(found,clinicName,now)){employerRoot=found;employerLink=choice;break;}
   }
  }
  if(!employerRoot)for(const page of pages)if(readOK(page)&&page.kind!=='public_social')unverifiedEmployerURLs.add(page.url);
  const officialSource=employerRoot?.finalUrl||employerRoot?.url||rootSource,linkBase=new URL(officialSource);linkBase.search='';
  const firstParty=page=>Boolean(employerRoot&&mailEmployerPublicURL(page.finalUrl||page.url)&&hostname(page.finalUrl||page.url)===hostname(officialSource));
  const employerNamedInOriginal=Boolean(clinicName&&(normalizeMailClinicName(publishedGPEmployerName(root))===normalizeMailClinicName(clinicName)||mailPageNamesEmployer({title:root.title},clinicName)));
  const employerLinks=employerRoot?.enrichment?.followLinks||[],hasEmail=(employerRoot?.enrichment?.contacts||[]).some(contact=>contact.type==='email');
  const selectLinks=links=>selectClinicResearchLinks(linkBase.href,links,{hasEmail,validateURL:mailResearchURL});
  const following=selectLinks(employerLinks);
  // The clinic-bank reader normally spends both of its links on contacts and
  // services. Reserve one explicit careers link for an unresolved job lead.
  if(employerRoot&&(!isGPEmploymentPage(root)||!firstParty(root)&&!employerNamedInOriginal)){
   const [career]=selectLinks(employerLinks.filter(link=>employmentPageURL(link?.url)||clinicResearchPageKind(link?.url,link?.label)==='recruitment'));
   if(career&&!following.some(link=>link.url===career.url))following.splice(hasEmail?0:1,0,career);
  }
  const deduplicated=prioritize(following.filter(link=>!alreadyRead(link.url)));
  const previousPages=Array.isArray(candidate.research?.sourcePages)?candidate.research.sourcePages:[];
  deduplicated.sort((a,b)=>Number(previousPages.some(page=>page.url===a.url&&readOK(page)))-Number(previousPages.some(page=>page.url===b.url&&readOK(page))));
  // The employer's robots policy is already cached in this request budget, so
  // a remaining single request can still read its contact/services document.
  for(const link of deduplicated){if(budget.remaining<1)break;await read(link.url,link.kind);}
  const socialSources=employerRoot?discoverMailClinicSocialLinks(pages.filter(page=>!unverifiedEmployerURLs.has(page.url)),officialSource):[];
  for(const social of socialSources.slice(0,1)){
   if(budget.remaining<2)break;
   const reading=await read(social.url,'public_social');social.status=reading.status;social.readAt=reading.readAt;social.sourceURL=reading.finalUrl||reading.url;
  }
  const evidence=publicEvidence(pages,officialSource,clinicName,now,unverifiedEmployerURLs),contacts=await unsuppressed(evidence.contacts);
  const publishedFacts=evidence.clinicalFacts.length>0;
  const rootRelevant=headlineMatchVerified&&(root.url===originalURL||firstParty(root)||employerNamedInOriginal),assessmentPage=rootRelevant?root:headlineMatchVerified&&employerRoot;
  const currentSource=assessMailResearchSource(assessmentPage||{url:root.url,text:'',title:''},row,now),relatedAssessments=headlineMatchVerified?pages.filter(page=>!unverifiedEmployerURLs.has(page.url)&&readOK(page)&&page!==assessmentPage&&firstParty(page)).map(page=>assessMailResearchSource(page,row,now)):[];
  const priorRestrictions=Array.isArray(candidate.sourceRestrictions)?candidate.sourceRestrictions:[],restrictions=[...new Map([...priorRestrictions,...currentSource.restrictions,...relatedAssessments.flatMap(assessment=>assessment.restrictions)].map(item=>[item.code+'\n'+item.sourceURL,item])).values()].slice(0,12),reviewRequired=candidate.sourceReviewRequired===true||candidate.publicationClosed===true||restrictions.length>0;
  for(const assessment of relatedAssessments)for(const [field,signal] of Object.entries(assessment.assessment.signals))if(signal.status==='restricted'||signal.status==='supported'&&currentSource.assessment.signals[field]?.status==='not_stated')currentSource.assessment.signals[field]=signal;
  currentSource.restrictions=restrictions;currentSource.publicationClosed=currentSource.publicationClosed||relatedAssessments.some(assessment=>assessment.publicationClosed);currentSource.relatedSources=relatedAssessments.map(assessment=>({sourceURL:assessment.sourceURL,checkedAt:assessment.checkedAt,restrictions:assessment.restrictions}));
  const supportsApplication=page=>employmentPageURL(page.finalUrl||page.url)&&isGPEmploymentPage(page)&&(!headlineMatchRequired||matchesHeadline(page));
  // Prefer the actual clinic posting for a stable identity across job alerts.
  // A board/search page must explicitly identify the same employer.
  const applicationPage=employerRoot&&headlineMatchVerified&&(pages.find(page=>firstParty(page)&&supportsApplication(page))||(employerNamedInOriginal&&supportsApplication(root)?root:null));
  const applicationSourceVerified=Boolean(applicationPage);
  const priorFit=parse(row.fit_json),signalStatus=field=>currentSource.assessment.signals[field]?.status==='supported'?'supported':currentSource.assessment.signals[field]?.status==='restricted'?'restricted':'unknown';
  const fit={...priorFit,level1:signalStatus('level1'),sponsorship:signalStatus('sponsorship'),registration:signalStatus('registration'),pesci:signalStatus('pesci'),priority:reviewRequired?'review':signalStatus('level1')==='supported'&&signalStatus('sponsorship')!=='restricted'?'high':'review',sourceReviewRequired:reviewRequired,sourceRestrictions:restrictions,sourceURL:currentSource.sourceURL,checkedAt:currentSource.checkedAt,assessment:'current_public_page_signals_not_acceptance_probability'};
  const updated={...candidate,clinicName,fit,sourceUnavailable:false,sourceUnavailableReason:null,sourceUnavailableAt:null,sourceReviewRequired:reviewRequired,sourceRestrictions:restrictions,publicationClosed:candidate.publicationClosed===true||currentSource.publicationClosed,...(currentSource.closesAt?{closesAt:currentSource.closesAt}:{}),applicationSourceVerified,publicationBasis:applicationSourceVerified?'public_source_reviewed':'clinic_enquiry_unverified_vacancy',notificationEligible:reviewRequired?false:candidate.notificationEligible,clinicalFacts:publishedFacts?evidence.clinicalFacts:[],clinicalFactBasis:publishedFacts?'source_published_statement':null,clinicalSourceUrl:publishedFacts?evidence.clinicalSourceUrl:null,research:{...evidence.research,...(bank?{matchedOwnBankLeadId:bank.leadId,matchedOwnBankURL:bank.bankURL||bank.url}:{}),contactEvidence:contacts,sourceAssessment:currentSource,originalAdvertisement:{sourceURL:row.source_url||candidate.sourceUrl,status:isMailTrackingSourceURL(row.source_url||candidate.sourceUrl)?'unread_tracking_lead':socialOriginal?'unread_social_lead':switchedOriginal?priorAttempts.get(originalURL)?.status||'unread_original':originalReading.status,readAt:switchedOriginal?priorAttempts.get(originalURL)?.readAt||null:originalReading.readAt},socialSources,discovery:{version:MAIL_LEAD_DISCOVERY_VERSION,employerSource:employerLink?.method||bank?.from||'published_employer_page',searchStatus:searchReceipt.status,searchMode:searchReceipt.mode||'employer_name',headlineMatchRequired,headlineMatchVerified,coverage:'bounded_owned_bank_and_published_public_links',employerCandidates:hints.slice(0,4).map(item=>({url:item.url,discoveryMethod:item.method||item.discoveryMethod,status:pages.find(page=>page.url===item.url)?.status||'discovered_not_read'})),privateEmailIsLeadOnly:true}},researchStatus:employerRoot?'read':'needs_employer_source',researchReadAt:new Date(now).toISOString(),...(contacts.length?{recipient:contacts[0].value,recipients:contacts.map(contact=>contact.value),contactBasis:{kind:'source_published_research_contact',sourceUrl:contacts[0].sourceURL||contacts[0].sourceUrl,readAt:new Date(now).toISOString()}}:{recipient:null,recipients:[],contactBasis:null})};
  updated.canonicalApplicationURL=null;updated.research.applicationSource=null;
  if(applicationPage){
   const sourceURL=employmentPageURL(applicationPage.finalUrl||applicationPage.url);
   updated.canonicalApplicationURL=sourceURL;updated.research.applicationSource={kind:'public_gp_position',sourceURL,readAt:applicationPage.readAt};
  }
  const draft=await prepare(updated);
  if(!reviewRequired&&headlineMatchVerified&&clinicName&&(!draft.readyForReview||draft.outreachMode==='general_enquiry')&&!assessMailOutreachEvidence(updated,{now}).verified){
   const recovered=await bankFallback(updated,bank);
   if(recovered){
    const replacement=await prepare(recovered);
    if(replacement.readyForReview&&(!draft.readyForReview||replacement.outreachMode!=='general_enquiry'))return await persist(recovered,replacement,{reusedBank:true});
   }
  }
  return await persist(updated,draft,{hideIdentity:headlineMatchRequired&&!headlineMatchVerified,unreadSearchHint});
 }catch(error){
  finalStatus='failed';code=/^[a-z_]{3,80}$/.test(error?.code||'')?error.code:'private_research_failed';await invalidateSource(code);await finish(now+Math.min(DAY,3600000*2**Math.min(6,Number(lease.attempts)-1)));
  return {attempted:1,status:finalStatus,code,publicRequests:PUBLIC_PAGE_REQUEST_LIMIT-budget.remaining,draftReady:false};
 }
}
