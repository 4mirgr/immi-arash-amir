import {storageFailureResponse} from './storage-read-budget.mjs';
// Private discovery from the owner's Gmail. An email alert is evidence of a
// message, never a verified vacancy, visa entitlement or acceptance probability.
import {getGoogleAccess} from './google-oauth.mjs';
import {extractEmails,normalizeMessage,readGoogleMailJson,rankMessage} from './google-mail.mjs';
import {correspondenceReplyText} from './clinic-correspondence.mjs';
import {assessOpportunityFit} from './opportunity-fit.mjs';
import {composeClinicParagraphs,readGpWritingProfile,suggestEvidencePair,cvEvidencePriority,classifyGpApplicationVariant} from './gp-letter-composer.mjs';
import {publishedApplicationContact} from './gp-contact-discovery.mjs';
import {buildGpApplicationEmail,GpMailDocumentError} from './gp-mail-documents.mjs';
import {buildGeneralMailEnquiry,DEFAULT_GENERAL_MAIL_TEMPLATE,validGeneralMailTemplate} from './gp-general-enquiry.mjs';
import {assessMailOutreachEvidence,assessGeneralMailOutreachEvidence,inferMailLeadEmployerName,mailLeadPublicURL,mailEmployerPublicURL,verifiedMailApplicationURL,mailInitialEnquiryKey,MAIL_LEAD_DISCOVERY_VERSION} from './mail-lead-discovery.mjs';
import {applyOwnedMailClinicBankProof} from './mail-clinic-bank-proof.mjs';
import {hydrateMailOpportunityEdit,handleMailOpportunityEditsRequest} from './mail-opportunity-edits.mjs';
import {mailJobLocationAfterAnchor,parseMailJobLocation} from './mail-job-location.mjs';
import {isMailGPJobAnchor,buildMailPublicJobLead,hasExplicitForeignGPJobLocation,isMailTrackingSourceURL} from './mail-public-job-headline.mjs';

const DAY=86400000,MAX_AGE=14*DAY,GENERAL_WAIT=5*DAY,MAX_INPUTS=8,MAX_CANDIDATES=3,INPUT_LEASE_MS=300000,MESSAGE_FINGERPRINT_VERSION=3;
const LAST_RESEARCH="(SELECT r.last_read_at FROM private_mail_opportunity_research r WHERE r.opportunity_id=o.id AND r.owner_id=o.owner_id AND r.google_sub=o.google_sub)";
const DRAFT_RECIPIENTS="json_each(json_extract(o.draft_json,'$.recipients'))";
const PRIOR_CONTACT_MATCH="q.owner_id IN (o.root_owner_id,o.root_owner_id||':secondary') AND q.profile_id='arash' AND q.status IN ('queued','sending','sent','delivery_unknown') AND json_extract(q.mail_opportunity_context,'$.id')=o.id";
const ALL_RECIPIENTS_CONTACTED=`EXISTS(SELECT 1 FROM ${DRAFT_RECIPIENTS} d) AND NOT EXISTS(SELECT 1 FROM ${DRAFT_RECIPIENTS} d WHERE NOT EXISTS(SELECT 1 FROM google_send_queue q WHERE ${PRIOR_CONTACT_MATCH} AND q.recipient=d.value))`;
const PRIOR_CONTACT=`CASE WHEN ${ALL_RECIPIENTS_CONTACTED} THEN (SELECT json_object('status',CASE WHEN q.status='sent' AND q.gmail_message_id IS NULL THEN 'delivery_unknown' ELSE q.status END,'recordedAt',coalesce(q.attempted_at,q.created_at)) FROM google_send_queue q WHERE ${PRIOR_CONTACT_MATCH} AND q.recipient IN (SELECT value FROM ${DRAFT_RECIPIENTS}) ORDER BY CASE q.status WHEN 'delivery_unknown' THEN 0 WHEN 'sending' THEN 1 WHEN 'queued' THEN 2 ELSE 3 END,coalesce(q.attempted_at,q.created_at) DESC LIMIT 1) END`;
const ACTIVE_INPUT_ACCOUNT="EXISTS(SELECT 1 FROM google_accounts a WHERE a.owner_id=i.owner_id AND a.google_sub=i.google_sub AND a.profile_id=i.profile_id AND a.status='connected')";
const ID=/^mop_[a-f0-9]{32}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GAP_ID='__history_gap__';
const GMAIL=/^[A-Za-z0-9_-]{1,200}$/;
const GP=/\b(?:general practitioner|general practice|family (?:physician|medicine)|rural generalist|GP)\b/i;
const CAREER=/\b(?:job|jobs|vacanc(?:y|ies)|position|positions|recruit(?:ing|ment)?|hiring|career|opportunit(?:y|ies)|offer|interview|application|apply|invitation to discuss)\b/i;
const AU=/\b(?:Australia(?:n)?|Sydney|Melbourne|Brisbane|Perth|Adelaide|Canberra|Hobart|Darwin|Queensland|Victoria|Tasmania|New South Wales|South Australia|Western Australia|Northern Territory|AHPRA|PESCI)\b/i;
const AU_STATE=/\b(?:NSW|QLD|VIC|ACT|SA|WA|NT|TAS)\b/;
const STOP_LEAD=/\b(?:application\s+(?:(?:was|is|has been)\s+)?(?:rejected|declined|unsuccessful)|not\s+(?:currently\s+)?(?:recruiting|hiring)|no\s+(?:current\s+)?vacancies|(?:do not|don't|please stop|stop)\s+(?:contact(?:ing)?|email(?:ing)?)|delivery fail|undeliverable)\b/i;
const JOB_BOARD=/(?:^|\.)(linkedin\.com|seek\.com\.au|indeed\.com(?:\.au)?|jora\.com|careerjet\.com\.au)$/i;
const LINKEDIN_JOB=/^https:\/\/www\.linkedin\.com\/jobs\/view\/\d+\/$/i;
const JOB_PATH=/(?:^|[/_-])(?:jobs?|careers?|vacanc(?:y|ies)|recruit(?:ing|ment)?|positions?)(?:[/_?\-]|$)/i;
const JOB_BUTTON=/^(?:(?:view|see|open)(?: this)? (?:job|position)|apply now)$/i;
const CV_REQUEST=/\b(?:(?:please|could you)\s+(?:send|forward|share|provide)(?:\s+us)?\s+(?:your\s+)?(?:CV|resume|curriculum vitae)|(?:can|could)\s+we\s+(?:arrange|schedule)\s+(?:a|an)\s+(?:meeting|call))\b/i;
const NON_GP=/\b(?:nurs(?:e|ing)|receptionist|dentist|dental|physiotherap(?:y|ist)|practice manager|administrat(?:or|ion)|PhD|postdoctoral|scholarship|research assistant)\b/i;
const INSTRUCTION=/ignore.{0,50}instructions?|system prompt|api[ _-]?key|password|credit.?card|send.{0,40}(?:token|secret)|javascript:/i;
const NO_REPLY=/^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|alerts?|notifications?|updates?|newsletters?|bounce)[+@._-]/i;
const CONSUMER=/^(?:gmail\.com|googlemail\.com|outlook\.com|hotmail\.com|yahoo\.[a-z.]+|icloud\.com)$/i;
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export class MailOpportunityError extends Error{constructor(status,code){super(code);this.code=code;this.status=status;}}
const fail=(code,status=400)=>{throw new MailOpportunityError(status,code);};
const automaticAcknowledgement=subject=>/^(?:(?:re|fw|fwd)\s*:\s*)*(?:automatic reply|auto[- ]?reply|out of (?:the )?office|automatic response)(?:\s*[:–—-]|\s*$)/i.test(String(subject||'').trim());
const applicationReply=subject=>/^(?:re\s*:\s*)+(?:gp|general practitioner)\s+(?:application|enquiry|inquiry)\b/i.test(String(subject||'').trim());
const correspondenceReason=subject=>automaticAcknowledgement(subject)?'mail_opportunity_automatic_reply':applicationReply(subject)?'mail_opportunity_correspondence_reply':null;
export const MAIL_OPPORTUNITY_NEW_SOURCE_SQL="lower(ltrim(o.title)) NOT GLOB 'automatic reply*' AND lower(ltrim(o.title)) NOT GLOB 'automatic response*' AND lower(ltrim(o.title)) NOT GLOB 'auto[- ]reply*' AND lower(ltrim(o.title)) NOT GLOB 'autoreply*' AND lower(ltrim(o.title)) NOT GLOB 'out of *office*' AND lower(ltrim(o.title)) NOT GLOB 're:*gp application*' AND lower(ltrim(o.title)) NOT GLOB 're:*general practitioner application*' AND lower(ltrim(o.title)) NOT GLOB 're:*gp enquiry*' AND lower(ltrim(o.title)) NOT GLOB 're:*gp inquiry*'";
const text=(value,max=32768)=>typeof value==='string'?value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').trim().slice(0,max):'';
const parse=(value,fallback={})=>{try{return JSON.parse(value||'{}');}catch{return fallback;}};
function privateStorageStage(sql){
 if(/^INSERT INTO private_mail_opportunity_inputs\b/.test(sql))return 'mail_opportunity_input_enqueue_failed';
 if(/^UPDATE private_mail_opportunity_inputs SET status='processing'/.test(sql))return 'mail_opportunity_input_claim_failed';
 if(/^UPDATE private_mail_opportunity_inputs\b/.test(sql))return 'mail_opportunity_input_finalize_failed';
 if(/^INSERT INTO private_mail_opportunities\b/.test(sql))return 'mail_opportunity_finding_write_failed';
 if(/\bFROM clinic_bank_leads\b/.test(sql))return 'mail_opportunity_bank_read_failed';
 return 'mail_opportunity_storage_unavailable';
}
async function privateStage(code,operation){
 try{return await operation();}
 catch(error){
  if(/^[a-z_]{3,80}$/.test(error?.code||''))throw error;
  // Inspect only to select a predefined family. Neither SQL text nor any
  // parameter/provider/message contents are retained in a returned error.
  const detail=[error?.message,error?.cause?.message].filter(value=>typeof value==='string').join(' ');
  const family=/too many sql variables|too many (?:bound |bind |sql )?parameters|(?:maximum|max) (?:number of )?(?:bound )?parameters[^.]{0,30}exceed/i.test(detail)?'_parameter_limit':
   /D1_TYPE_ERROR|unsupported (?:type|value)|(?:type|value)[^.]{0,40}not supported|undefined|wrong number of (?:parameter|binding)|number of bindings[^.]{0,30}(?:incorrect|mismatch)/i.test(detail)?'_binding':
   /too many subrequests|too many (?:sql |d1 )?queries|too many terms in compound select|query (?:count|quota)[^.]{0,30}(?:limit|exceed)|quota[^.]{0,30}exceed|(?:query|statement) limit exceeded|D1_[A-Z_]*LIMIT/i.test(detail)?'_limit':
   /no such table|no such column|has no column named|unknown column/i.test(detail)?'_schema':
   /constraint|SQLITE_CONSTRAINT/i.test(detail)?'_constraint':
   /malformed json|invalid json|json[^.]{0,25}(?:invalid|malformed)/i.test(detail)?'_json':'';
  const safe=code+family;throw Object.assign(new Error(safe,{cause:error}),{code:safe,status:503});
 }
}
const first=(db,sql,...args)=>privateStage(privateStorageStage(sql),()=>db.prepare(sql).bind(...args).first());
const all=async(db,sql,...args)=>(await privateStage(privateStorageStage(sql),()=>db.prepare(sql).bind(...args).all())).results||[];
const run=(db,sql,...args)=>privateStage(privateStorageStage(sql),()=>db.prepare(sql).bind(...args).run());
const hash=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))].map(v=>v.toString(16).padStart(2,'0')).join('');
function scope(context){
 const user=context?.userId,root=user?.replace(/:secondary$/,'');
 if(!UUID.test(root||'')||context.profileId!=='arash'||user!==root&&user!==root+':secondary'||context.rootUserId&&context.rootUserId!==root)fail('gp_workspace_required',403);
 return {owner:user,root,mailbox:user.endsWith(':secondary')?'secondary':'primary'};
}
function safeURL(value,priorVersion=false){
 try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||/^(?:localhost|\[)|^(?:\d{1,3}\.){3}\d{1,3}$|\.(?:local|localhost|internal|lan|home)$/i.test(u.hostname))return null;
 if(/(?:^|\.)linkedin\.com$/i.test(u.hostname)){
  if(!priorVersion){
   // Job alerts can link to a selected listing inside a search/collection.
   // A search without one explicit job id is not itself an opening.
   const view=u.pathname.match(/^\/(?:comm\/)?jobs\/view\/(?:[^/]*-)?([1-9]\d{0,19})\/?$/i);
   const selected=u.searchParams.getAll('currentJobId');
   if(!view&&!/^\/(?:comm\/)?jobs\/(?:search|view|collections\/[a-z0-9_-]+)\/?$/i.test(u.pathname))return null;
   const id=view?.[1]||selected[0];
   if(!/^[1-9]\d{0,19}$/.test(id||'')||selected.length>1||selected.length&&selected[0]!==id)return null;
   return 'https://www.linkedin.com/jobs/view/'+id+'/';
  }
  const match=u.pathname.match(/\/(?:comm\/)?jobs\/view\/(?:[^/?#]*-)?(\d+)(?:\/|$)/i);
  if(!match)return null;return 'https://www.linkedin.com/jobs/view/'+match[1]+'/';
 }
 if(/(?:unsubscribe|preferences|privacy|login|sign[-_]?in|track|redirect)/i.test(u.pathname))return null;
 u.hash='';for(const key of [...u.searchParams.keys()])if(/^(?:utm_|trk|tracking|ref(?:id)?$|token$|email$)/i.test(key))u.searchParams.delete(key);
 return u.href.slice(0,2000);
 }catch{return null;}
}
function host(value){try{return new URL(value).hostname.toLowerCase().replace(/^www\./,'');}catch{return null;}}
function validContact(value){const found=extractEmails(value||'');return found.length===1&&found[0]===String(value).trim().toLowerCase()&&!NO_REPLY.test(found[0])&&!/(?:^|\.)linkedin\.com$/i.test(found[0].split('@')[1])?found[0]:null;}
const date=message=>Number(message?.dateTimestamp)||Date.parse(message?.date||'')||0;
function visible(message){return message?.direction!=='sent'&&!(message?.labels||[]).some(label=>['SPAM','TRASH','DRAFT'].includes(label));}
function content(message){return correspondenceReplyText(message?.plainBody||message?.snippet||'');}
function linkedInTextCard(url,preceding){
 // Only associate a URL with the immediately preceding, bounded visible card.
 // Repeated job titles are disambiguated by the URL and the preceding URL
 // boundary, never by ordinal position among unrelated HTML anchors.
 const lines=preceding.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).slice(-6);
 if(/^(?:(?:view|see|open)(?: this)? (?:job|position)|apply now)\s*:?$/i.test(lines.at(-1)))lines.pop();
 const start=lines.findLastIndex(line=>GP.test(line)||NON_GP.test(line));
 if(start<0)return null;
 const label=lines[start],details=lines.slice(start+1).join('\n'),cardBody=lines.slice(start).join('\n');
 if(label.length>240||/\b(?:jobs|job alerts?|vacancies|opportunities)\b/i.test(label)||NON_GP.test(label)||hasExplicitForeignGPJobLocation(cardBody)||!isMailGPJobAnchor({url,label}))return null;
 const jobLocation=mailJobLocationAfterAnchor(url,label,details);
 if(!jobLocation&&!AU.test(label)&&!AU_STATE.test(label))return null;
 return {url,label,cardBody,jobLocation,sourceLabelKind:'visible_text'};
}
function links(message,{version=MESSAGE_FINGERPRINT_VERSION}={}){
 const legacy=version<2,priorVersion=version<3;
 const found=Array.isArray(message?.links)?message.links.filter(link=>!link?.quoted).map(link=>typeof link==='string'?{url:link,label:''}:link):[];
 const body=content(message),plain=!priorVersion&&message?.plainBody&&(!message.bodySource||message.bodySource==='text_plain')&&/(?:^|\.)linkedin\.com$/i.test((extractEmails(message.from||'')[0]||'').split('@')[1]||'');
 let last=0,count=0;
 for(const match of body.matchAll(/https:\/\/[^\s<>"']+/g)){
  if(++count>80)break;
  const url=match[0].replace(/[),.;]+$/,''),canonical=plain&&safeURL(url);
  const card=canonical&&LINKEDIN_JOB.test(canonical)&&linkedInTextCard(canonical,body.slice(Math.max(last,match.index-600),match.index));
  found.push(card||{url,label:''});
  last=match.index+match[0].length;
 }
 const byURL=new Map();
 for(const link of found){
  const label=text(legacy?link?.previousLabel??link?.label:link?.label,300);
  const canonical=safeURL(link?.url,priorVersion),linkedin=!priorVersion&&/(?:^|\.)linkedin\.com$/i.test(host(link?.url)||'');
  // Do not let a label turn an arbitrary LinkedIn page into an opening or
  // retain recipient-specific tracking data in the secondary evidence field.
  if(linkedin&&!canonical)continue;
  const lead=buildMailPublicJobLead(legacy?{url:link?.url,label,sourceLabelKind:link?.sourceLabelKind}:linkedin?{...link,url:canonical}:link),url=canonical||lead?.sourceURL;
  if(!url)continue;
  const previous=byURL.get(url);
  const betterLocation=linkedin&&lead&&previous?.publicJobLead&&label===previous.label&&!previous.publicJobLead.localities.length&&lead.localities.length;
  if(!previous||!legacy&&!previous.publicJobLead&&(lead||!previous.label&&label)||betterLocation)byURL.set(url,{url,label,...(lead?{publicJobLead:lead}:{}),...(link.cardBody?{cardBody:link.cardBody}:{})});
 }
 return [...byURL.values()];
}
function clinicName(message,label=''){
 const sources=[label,text(message.subject,500),text(message.from,500).split('<')[0],content(message)];
 for(const value of sources){const match=value.match(/\b([A-Z][A-Za-z'&.-]*(?:[ \t]+[A-Z][A-Za-z'&.-]*){0,6}[ \t]+(?:Medical (?:Centre|Center|Practice|Clinic)|Family Practice|Medical Surgery|Health Clinic|Surgery))\b/);if(match&&!INSTRUCTION.test(match[1]))return match[1].trim();}
 return '';
}
function clinicalFacts(value){return text(value,18000).split(/\n+|(?<=[.!?])\s+/).map(s=>s.replace(/\s+/g,' ').trim()).filter(s=>s.length>=25&&s.length<=600&&!INSTRUCTION.test(s)&&!/\b(?:no|not|without|cannot|can't|unable|testimonial|case report|patient story|DOB|Mr|Mrs)\b/i.test(s)&&/\b(?:provides?|offers?|delivers?|manages?|supports?|includes?|experience|chronic|wound|suturing|emergency|acute|preventive|teaching|multidisciplinary)\b/i.test(s)&&/\b(?:general practice|family medicine|patient|chronic|preventive|diabetes|wound|emergency|acute|community|clinical|teaching)\b/i.test(s)).slice(0,24);}
function cvFacts(value){return text(value,150000).split(/\n+|(?<=[.!?])\s+/).map(s=>s.replace(/\s+/g,' ').trim()).filter(s=>s.length>=25&&s.length<=600&&!INSTRUCTION.test(s)&&!/^(?:phone|email|address|referee|references|contact)\s*:/i.test(s)&&/\b(?:clinical|general practi(?:ce|tioner)|patient|chronic|preventive|diabetes|wound|suturing|emergency|acute|community|medical director|technical manager|multidisciplinary|teamwork|collaborat\w*|coordinat\w*|referrals?|triage|reassessment|teaching|professional development|continuing education)\b/i.test(s)).sort((a,b)=>cvEvidencePriority(b)-cvEvidencePriority(a)).slice(0,40);}
function fitSignals(value,title){
 const assessed=assessOpportunityFit({title:GP.test(title)?title:'General practitioner opportunity',country:'AU',opportunityType:'job',fullText:text(value).replace(/\bno\s+(?:work\s+visa|visa|employer)\s+sponsorship\s+(?:is\s+)?required\b/ig,'')},'arash'),map=signal=>signal?.status==='supported'?'supported':signal?.status==='restricted'?'restricted':'unknown';
 const level1=map(assessed.signals.level1),sponsorship=map(assessed.signals.sponsorship),pesci=map(assessed.signals.pesci),registration=map(assessed.signals.registration);
 // A general PESCI requirement is compatible with seeking a position for
 // PESCI. Only an explicit pre-application barrier downgrades that route.
 const barriers=assessed.barriers.map(item=>item.code);
 if(assessed.signals.img.status==='restricted')barriers.push('img_not_accepted');
 if(assessed.signals.supervision.status==='restricted')barriers.push('supervision_unavailable');
 return {priority:!barriers.length&&level1==='supported'&&sponsorship!=='restricted'&&registration!=='restricted'?'high':'review',barriers,why:['medical_gp_role','australian_context',...(level1==='supported'?['level1_wording']:[]),...(sponsorship==='supported'?['visa_sponsorship_wording']:[])],level1,sponsorship,pesci,registration,assessment:'mail_text_signals_not_acceptance_probability',acceptanceProbability:null};
}
function mailLeadContext(message){
 if(!message||!visible(message)||correspondenceReason(message.subject))return null;
 const body=content(message),subject=text(message.subject,2000),value=subject+'\n'+body;
 if(STOP_LEAD.test(value))return null;
 const fromDomain=(extractEmails(message.from||'')[0]||'').split('@')[1]||'';
 const linkedIn=/(?:^|\.)linkedin\.com$/i.test(fromDomain);
 // Some alerts link directly to the employer's GP vacancy. Keep descriptive
 // external job links, never generic buttons, tracking URLs or employer homepages.
 const boardLinks=linkedIn?links(message).filter(link=>LINKEDIN_JOB.test(link.url)||
  (GP.test(link.label)&&!isMailTrackingSourceURL(link.url)&&safeURL(link.url)&&JOB_PATH.test(new URL(link.url).pathname))):null;
 if(linkedIn&&!boardLinks.length)return null;
 const australian=AU.test(value)||AU_STATE.test(value)||/\.au$/i.test(fromDomain);
 const directClinicRequest=!CONSUMER.test(fromDomain)&&/\.au$/i.test(fromDomain)&&/\b(?:Level\s*(?:1|one)\s+(?:clinical\s+)?supervision|PESCI)\b/i.test(value)&&CV_REQUEST.test(body);
 if(australian&&GP.test(value)&&(CAREER.test(value)||directClinicRequest))return {body,fromDomain,...(boardLinks?{messageLinks:boardLinks}:{})};
 // Some board digests put the only role and location in the visible HTML
 // card. A card-only match must be supported by this card's own geography
 // and a job link on the same board as the sender.
 const board=JOB_BOARD.exec(fromDomain)?.[1];
 if(!board||/^\s*(?:re|fw|fwd)\s*:/i.test(subject))return null;
 const messageLinks=boardLinks||links(message),cards=messageLinks.filter(link=>{
  if(!link.publicJobLead||JOB_BOARD.exec(host(link.url)||'')?.[1]!==board)return false;
  if(board==='linkedin.com'?!LINKEDIN_JOB.test(link.url):!JOB_PATH.test(new URL(link.url).pathname)&&!isMailTrackingSourceURL(link.url))return false;
  return Boolean(link.publicJobLead.locationHint||link.publicJobLead.localities.length||AU.test(link.label)||AU_STATE.test(link.label));
 });
 return cards.length?{body,fromDomain,cards,messageLinks}:null;
}
export function isMailOpportunityMessage(message){return mailLeadContext(message)!==null;}
export async function extractMailOpportunityCandidates(message,{now=Date.now()}={}){
 const context=mailLeadContext(message);if(!context||!GMAIL.test(message?.id||'')||!GMAIL.test(message.threadId||''))return [];
 const {body,fromDomain,cards,messageLinks=links(message)}=context,linkedin=/(?:^|\.)linkedin\.com$/i.test(fromDomain);
 if(!linkedin&&rankMessage(((message.subject||'')+'\n'+body).replace(/\bno\s+(?:work\s+visa|visa|employer)\s+sponsorship\s+(?:is\s+)?required\b/ig,'')).reasons.includes('rejection_or_unavailable_position_signal'))return [];
 const jobLabels=linkedin?messageLinks:messageLinks.filter(link=>link.label&&GP.test(link.label)&&!NON_GP.test(link.label));
 const jobLinks=messageLinks.filter(link=>!hasExplicitForeignGPJobLocation(link.label)&&(LINKEDIN_JOB.test(link.url)||/\b(?:job|career|vacanc|recruit|position)/i.test(link.url)||isMailGPJobAnchor(link)));
 const usable=cards||jobLinks.filter(link=>link.label&&GP.test(link.label)&&!NON_GP.test(link.label));
 if(!cards&&!usable.length&&jobLinks.length===1&&(!linkedin||messageLinks.length===1&&!NON_GP.test(body)&&!hasExplicitForeignGPJobLocation(body))&&(!jobLinks[0].label||JOB_BUTTON.test(jobLinks[0].label)))usable.push({...jobLinks[0],label:''});
 const sourceItems=usable.length?usable:!linkedin?[messageLinks.find(link=>host(link.url)&&!/linkedin\.com$/.test(host(link.url)))||{url:null,label:''}]:[];
 const candidates=[],lower=body.toLowerCase(),boundaries=jobLabels.length?jobLabels:sourceItems;
 const uncertain=linkedin&&boundaries.some(other=>!other.label||JOB_BUTTON.test(other.label)||!lower.includes(other.label.toLowerCase()));
 for(const source of sourceItems){
  const title=text(source.label||message.subject,300);if(!GP.test(title)&&source.label||hasExplicitForeignGPJobLocation(title))continue;
  let localBody=body;
  const isolated=Boolean(cards)||sourceItems.length>1||jobLabels.length>1;
  if(source.cardBody)localBody=source.cardBody;
  else if(isolated){
   const label=source.label.toLowerCase();
   const unique=label&&boundaries.filter(item=>item.label.toLowerCase()===label).length===1;
   const start=unique?lower.indexOf(label):-1;
   const others=boundaries.filter(other=>other!==source);
   const ends=start<0||uncertain?[]:others.filter(other=>other.label).map(other=>lower.indexOf(other.label.toLowerCase(),start+label.length)).filter(at=>at>start);
   localBody=start>=0&&!uncertain?body.slice(start,ends.length?Math.min(...ends):body.length):source.label||'';
  }
  const name=linkedin||isolated?clinicName({subject:source.label||'',plainBody:localBody,from:''},source.label):clinicName(message,source.label),sender=validContact(extractEmails(message.replyTo||message.from||'')[0]||'');
  const stated=!linkedin&&localBody.match(/\b(?:send|email|forward|submit|contact|applications?|CV|resume)\b[^\n.!?]{0,100}\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i);
  const direct=!linkedin&&!cards&&!/\b(?:job alert|jobs for you|recommended jobs|newsletter|digest)\b/i.test(message.subject||'')?sender:null;
  const recipient=validContact(stated?.[1]?.toLowerCase())||direct,sourceIncomplete=message.bodyTruncated===true||message.linksTruncated===true;
  const fit=fitSignals(localBody,title),receivedAt=date(message),closing=localBody.match(/\b(?:closing date|applications? close|deadline)\s*[:–—-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]+\s+\d{4})\b/i),closingDate=closing?Date.parse(closing[1]):NaN,closesAt=Number.isFinite(closingDate)?new Date(closingDate+DAY-1).toISOString():null,current=receivedAt>0&&receivedAt<=now+60000&&now-receivedAt<=MAX_AGE&&(!closesAt||Date.parse(closesAt)>now);
  candidates.push({key:source.url||'gmail:'+message.id,title:GP.test(title)?title:'General practitioner opportunity',clinicName:name,sourceUrl:source.url,publicJobLead:source.publicJobLead||buildMailPublicJobLead(source),sourceKind:linkedin?'linkedin_alert':recipient?'email_offer':'job_notice',sourceIncomplete,closesAt,recipient,contactBasis:recipient?{kind:stated?'private_email_stated_contact':'private_email_reply_address',gmailId:message.id,sourceUrl:null}:null,fit,receivedAt,notificationEligible:current&&!sourceIncomplete&&!fit.barriers.length&&fit.level1!=='restricted'&&fit.sponsorship!=='restricted'&&fit.registration!=='restricted',gmailId:message.id,threadId:message.threadId,sourceText:localBody.slice(0,12000),clinicalFacts:clinicalFacts(localBody).filter(fact=>!linkedin||name&&fact.toLowerCase().includes(name.toLowerCase())),clinicalFactBasis:'private_email_statement',candidateHosts:[...new Set([host(source.url),!CONSUMER.test(fromDomain)&&!linkedin?fromDomain:null].filter(Boolean))],provenance:{gmailId:message.id,threadId:message.threadId,sourceUrl:source.url,kind:'private_email_statement',publicationVerified:false,sourceIncomplete}});
 }
 return candidates;
}
async function fingerprint(message,{version=MESSAGE_FINGERPRINT_VERSION}={}){return hash([text(message.from,2000),text(message.replyTo,2000),text(message.subject,2000),content(message),links(message,{version}).map(link=>({url:link.url,label:link.label}))]);}
// Re-read a single, unchanged, owner-bound alert at research time. The
// discovery hint never changes a saved message fingerprint or an approval.
export async function recoverLinkedInSearchLead(message,candidate){
 if(!LINKEDIN_JOB.test(candidate.sourceUrl)||candidate.sourceKind!=='linkedin_alert'||candidate.gmailId!==message?.id||!visible(message)||message.bodySource!=='text_plain'||message.linksTruncated||message.bodyTruncated)return null;
 if(!/(?:^|\.)linkedin\.com$/i.test((extractEmails(message.from||'')[0]||'').split('@')[1]||''))return null;
 if(await fingerprint(message,{version:candidate.messageFingerprintVersion??1})!==candidate.messageFingerprint)return null;
 const body=content(message);
 let previous=0,recovered=null,count=0;
 for(const match of body.matchAll(/https?:\/\/[^\s<>"']+/g)){
  if(++count>80)return null;
  const before=body.slice(Math.max(previous,match.index-600),match.index);
  previous=match.index+match[0].length;
  if(safeURL(match[0].replace(/[),.;]+$/,''))!==candidate.sourceUrl)continue;
  const lines=before.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).slice(-6);
  if(!/^view (?:job|position)\s*:?$/i.test(lines.pop()||''))continue;
  const start=lines.findLastIndex(line=>GP.test(line)||NON_GP.test(line));
  if(start<0||NON_GP.test(lines[start])||hasExplicitForeignGPJobLocation(lines.slice(start).join(' ')))continue;
  const label=lines[start];
  if(label!==candidate.title&&label!==candidate.publicJobLead?.headline)continue;
  const details=lines.slice(start+1);
  const locations=details.map(line=>parseMailJobLocation(line)).filter(Boolean);
  if(locations.length!==1||!locations[0].city||!details.slice(0,2).some(line=>parseMailJobLocation(line)))continue;
  const {city,state}=locations[0];
  const lead=buildMailPublicJobLead({url:candidate.sourceUrl,label,jobLocation:city+', '+state,sourceLabelKind:'visible_text'});
  if(!lead||lead.localities.length!==1||lead.localities[0]!==city||lead.states.length!==1||lead.states[0]!==state)return null;
  if(recovered&&recovered.locationHint!==lead.locationHint)return null;
  recovered=lead;
 }
 return recovered;
}
async function bankMatches(db,root,candidates,now){
 const domains=[...new Set(candidates.flatMap(c=>c.candidateHosts||[]))].filter(d=>d&&!/linkedin\.com$/.test(d)).slice(0,8),names=[...new Set(candidates.map(inferMailLeadEmployerName).filter(Boolean))].slice(0,3);
 // The proof adapter cannot use domain matches without a specific employer
 // name. Opaque job alerts should continue to public research, not scan a
 // whole private bank for rows that preparation will immediately discard.
 if(!names.length)return [];
 // D1's compound-SELECT ceiling is lower than native SQLite's. Use only
 // two indexed arms, regardless of how many bounded names/hosts occur in an
 // alert. Each term is bound as JSON, never interpolated into SQL.
 const prefixes=domains.flatMap(domain=>['https://'+domain+'/','https://www.'+domain+'/']).map(prefix=>({prefix,upper:prefix.slice(0,-1)+'0'}));
 // Every prefix ends in ASCII '/'; its exclusive successor '0' bounds exactly
 // that host's URL range under NOCASE. The LIKE guard retains the prior match
 // predicate, while explicit bounds make the existing URL index usable.
 // Preserve complete same-name ambiguity outside the twenty displayed rows;
 // unnamed direct-host imports still have a zero name-domain count.
 const sql=`WITH matching AS MATERIALIZED (
  SELECT b.id,b.url,b.name,lower(b.name) AS name_key,b.last_success_at
  FROM json_each(?) n CROSS JOIN clinic_bank_leads b
  WHERE b.owner_id=? AND b.profile_id='arash' AND b.name=n.value COLLATE NOCASE
  UNION
  SELECT b.id,b.url,b.name,lower(b.name) AS name_key,b.last_success_at
  FROM json_each(?) p CROSS JOIN clinic_bank_leads b
  WHERE b.owner_id=? AND b.profile_id='arash'
   AND b.url COLLATE NOCASE>=json_extract(p.value,'$.prefix') AND b.url COLLATE NOCASE<json_extract(p.value,'$.upper')
   AND b.url LIKE json_extract(p.value,'$.prefix')||'%'
 ), matched AS MATERIALIZED (
  SELECT * FROM matching ORDER BY last_success_at DESC,id LIMIT 20
 ), matched_names AS MATERIALIZED (
  SELECT DISTINCT name_key FROM matched WHERE trim(name)!=''
 ), named_sites AS MATERIALIZED (
  SELECT n.name_key,count(DISTINCT lower(substr(replace(b.url,'https://www.','https://'),9,instr(substr(replace(b.url,'https://www.','https://'),9),'/')-1))) AS name_domain_count
  FROM matched_names n CROSS JOIN clinic_bank_leads b
  WHERE b.owner_id=? AND b.profile_id='arash' AND b.name=n.name_key COLLATE NOCASE GROUP BY n.name_key
 ) SELECT b.id,b.owner_id,b.profile_id,b.url,b.name,b.status,b.read_at,b.last_success_at,b.result_json,coalesce(s.name_domain_count,0) AS name_domain_count
 FROM matched m JOIN clinic_bank_leads b ON b.id=m.id LEFT JOIN named_sites s ON s.name_key=m.name_key ORDER BY m.last_success_at DESC,m.id`;
 let rows;try{rows=await all(db,sql,JSON.stringify(names),root,JSON.stringify(prefixes),root,root);}catch(error){if(/no such table:? (?:main\.)?clinic_bank_leads/i.test(error.cause?.message||error.message||''))return [];throw error;}
 return rows.map(row=>({...row,result:parse(row.result_json)}));
}
function applyBank(candidate,matches,root,now){return applyOwnedMailClinicBankProof(candidate,matches,{rootOwnerId:root,now});}
export async function prepareMailOpportunityDraft(candidate,writingContext={},{now=Date.now(),allowGeneral=false}={}){
 const publicEvidence=assessMailOutreachEvidence(candidate,{now}),outreachMode=publicEvidence.outreachMode,initial=outreachMode==='initial_enquiry';
 // Mail/digest wording is a discovery lead. Both variant selection and the
 // letter's clinic facts use only the freshly verified public employer corpus.
 const clinicFacts=publicEvidence.verified?publicEvidence.clinicFacts.map(fact=>fact.text):[];
 const classification=classifyGpApplicationVariant({practiceName:publicEvidence.verified?candidate.clinicName:'',sourceText:clinicFacts.join('\n')});
 const writing=readGpWritingProfile(writingContext.profile||{},{variant:classification.variant}),ownFacts=cvFacts(writingContext.cvText||''),pair=suggestEvidencePair(clinicFacts.map(value=>({text:value})),ownFacts.map(value=>({text:value}))),clinicQuote=pair?.clinic?.text||pair?.clinicQuote||'',cvQuote=pair?.cv?.text||pair?.cvQuote||'';
 const restricted=mailOpportunityRestricted(candidate,now);
 const missing=[];if(!publicEvidence.verified)missing.push(publicEvidence.reason);if(candidate.sourceUnavailable)missing.push('source_unavailable_requires_review');if(restricted)missing.push('source_restrictions_require_review');if(candidate.sourceIncomplete)missing.push('mail_source_incomplete');if(candidate.historyGap)missing.push('mail_opportunity_requires_refresh');if(!initial&&(candidate.notificationEligible===false||candidate.receivedAt>0&&now-candidate.receivedAt>MAX_AGE))missing.push('source_freshness_or_fit_review_required');if(pair&&pair.evidenceMatch?.cvScope!=='clinical_self_report')missing.push('clinical_cv_evidence_required');if(pair&&!initial&&!pair.evidenceMatch?.sharedServices?.length)missing.push('specific_service_overlap_required');if(!writing.confirmed)missing.push('owner_writing_profile_required');if(!writing.signatureStatus.complete)missing.push(...writing.missingSignatureFields);if(!UUID.test(writingContext.cvVersionId||''))missing.push('cv_version_required');if(!candidate.clinicName)missing.push('clinic_name_required');if(!clinicQuote)missing.push('clinic_evidence_required');if(!cvQuote)missing.push('cv_evidence_required');
 const recipients=[...new Set((candidate.recipients||[candidate.recipient]).filter(value=>validContact(value)))];if(!recipients.length)missing.push('recruitment_contact_required');
 const selectedFact=publicEvidence.clinicFacts?.find(fact=>fact.text===clinicQuote),composed=composeClinicParagraphs({clinicName:candidate.clinicName,clinicQuote,cvQuote,confirmed:Boolean(cvQuote),professionalStrengths:writing.clinicalStrengths,supportingClinicFacts:publicEvidence.clinicFacts||[],now,clinicSourceURL:selectedFact?.sourceURL||candidate.clinicalSourceUrl||candidate.sourceUrl,clinicReadAt:selectedFact?.readAt||candidate.overlap?.readAt||new Date(candidate.receivedAt||Date.now()).toISOString()});
 const allPeople=publicEvidence.verified?(Array.isArray(candidate.research?.people)?candidate.research.people:[]).slice(0,12).map(person=>({...person,sourceRelation:person?.sourceURL===publicEvidence.officialSourceURL?'same_page':'linked_page'})):[];
 const people=allPeople.filter(person=>{
  const source=mailEmployerPublicURL(person?.sourceURL),at=Date.parse(person?.readAt||'');
  if(!source||host(source)!==host(publicEvidence.officialSourceURL)||!Number.isFinite(at)||at>now+60000||now-at>7*DAY||person.method!=='visible_role_label'||typeof person.name!=='string'||typeof person.quote!=='string'||!person.quote.toLowerCase().includes(person.name.toLowerCase()))return false;
  const latest=(candidate.research.sourcePages||[]).map((page,index)=>({...page,index})).filter(page=>mailEmployerPublicURL(page.sourceURL||page.url)===source).sort((a,b)=>Date.parse(b.readAt)-Date.parse(a.readAt)||b.index-a.index)[0];
  return latest&&['read','read_partial'].includes(latest.status)&&Date.parse(latest.readAt)>=at;
 });
 const selectedPerson=publishedApplicationContact({enrichment:{people:allPeople}}).selected;
 const manager=selectedPerson&&people.some(person=>person.name===selectedPerson.name&&person.role===selectedPerson.role)?selectedPerson.name:null;
 const mailEnvelope={practiceName:publicEvidence.verified?candidate.clinicName:'',practiceManager:manager,signatureName:writing.signatureName,signatureEmail:writing.signatureEmail,signaturePhone:writing.signaturePhone,signatureLinkedIn:writing.signatureLinkedIn};
 if(allowGeneral&&missing.length){
  const generalProof=assessGeneralMailOutreachEvidence(candidate,{now});
  if(generalProof.verified){
   const generalMissing=missing.filter(code=>['owner_writing_profile_required','cv_version_required','recruitment_contact_required'].includes(code)||writing.missingSignatureFields.includes(code));
   if(!writingContext.cvText?.trim())generalMissing.push('cv_evidence_required');
   return generalMailOpportunityDraft(candidate,writingContext,writing,mailEnvelope,generalMissing,recipients);
  }
 }
 const subject=(initial?'GP enquiry — ':'GP application — ')+(candidate.clinicName||'practice enquiry');
 const body=writing.confirmed&&writing.signatureStatus.complete&&clinicQuote&&cvQuote&&candidate.clinicName?['Dear '+(manager||'Practice Manager')+',',writing.opening,composed.clinicReason,composed.candidateValue,writing.closing,'Kind regards,\n'+writing.signatureName+'\nPhone: '+writing.signaturePhone+'\nEmail: '+writing.signatureEmail+(writing.signatureLinkedIn?'\nLinkedIn: '+writing.signatureLinkedIn:'')].join('\n\n'):'';
 let emailBody=null;
 if(!missing.length)try{emailBody=buildGpApplicationEmail(mailEnvelope);}catch(error){if(!(error instanceof GpMailDocumentError))throw error;missing.push(error.code);}
 const evidenceHash=await hash([outreachMode,candidate.gmailId,candidate.sourceUrl,candidate.contactBasis,clinicQuote,cvQuote,writingContext.cvVersionId,body]);
 return {status:missing.length?(recipients.length?'needs_evidence':'needs_contact'):'ready_for_review',readyForReview:missing.length===0,outreachMode,subject,body,mailEnvelope,emailBody,variant:classification.variant,recommendedVariant:classification.variant,variantReasons:classification.reasons,recipients,recipient:recipients[0]||null,cvVersionId:UUID.test(writingContext.cvVersionId||'')?writingContext.cvVersionId:null,evidenceHash,missing:[...new Set(missing)],paragraphs:{opening:writing.opening,clinic:composed.clinicReason,value:composed.candidateValue,closing:writing.closing},factBasis:{clinicQuote,cvQuote,kind:candidate.clinicalFactBasis==='source_published_statement'?'source_published_statement':'private_email_statement'},writingQuality:{...composed.writingQuality,outreachMode},reviewRequired:true,automaticSending:false};
}
async function generalMailOpportunityDraft(candidate,context,writing,mailEnvelope,missing,recipients){
 const outreachMode='general_enquiry',name=candidate.clinicName;
 const envelope={...mailEnvelope,practiceName:name,practiceManager:null};
 const drafts={direct:null,community:null,legacy:null};
 if(!missing.length)try{
  drafts.direct=buildGeneralMailEnquiry(envelope,'direct');
  drafts.community=buildGeneralMailEnquiry(envelope,'community');
  drafts.legacy=legacyGeneralMail(envelope,writing);
 }catch(error){if(!(error instanceof GpMailDocumentError))throw error;missing.push(error.code);}
 const readyForReview=missing.length===0;
 const evidence=[outreachMode,candidate.gmailId,candidate.sourceUrl,candidate.contactBasis,context.cvVersionId];
 for(const [template,entry] of Object.entries(drafts)){
  const {subject='GP enquiry — '+name,body='',emailBody=null,paragraphs={}}=readyForReview?entry:{};
  const evidenceHash=await hash(template==='legacy'?[...evidence,body]:[...evidence,template,subject,body,emailBody]);
  drafts[template]={subject,body,emailBody,paragraphs,evidenceHash};
 }
 return {status:readyForReview?'ready_for_review':'needs_evidence',readyForReview,outreachMode,...drafts.direct,mailEnvelope:envelope,variant:writing.variant,recipients,recipient:recipients[0]||null,cvVersionId:UUID.test(context.cvVersionId||'')?context.cvVersionId:null,missing:[...new Set(missing)],factBasis:{kind:'general_enquiry'},writingQuality:{outreachMode},reviewRequired:true,automaticSending:false,generalTemplate:DEFAULT_GENERAL_MAIL_TEMPLATE,generalTemplates:{community:drafts.community,legacy:drafts.legacy}};
}
// Previously queued messages have no template marker. Keep their exact body
// and evidence hash available during live Gmail verification after an upgrade.
function legacyGeneralMail(envelope,writing){
 const name=envelope.practiceName;
 const clinic=`I am writing to ${name} to ask whether you would consider a general practitioner seeking a supervised role. If you are open to an initial conversation, I would welcome the chance to learn about your team and the needs of your practice.`;
 const value='I would bring a collaborative approach to the role and would value regular feedback as I become familiar with your systems. I would be happy to discuss my clinical background and how I could support your practice.';
 const subject='GP enquiry — '+name,paragraphs={opening:writing.opening,clinic,value,closing:writing.closing};
 const emailBody=buildGpApplicationEmail(envelope);
 const body=['Dear Practice Manager,',...Object.values(paragraphs),'Kind regards,\n'+writing.signatureName+'\nPhone: '+writing.signaturePhone+'\nEmail: '+writing.signatureEmail+(writing.signatureLinkedIn?'\nLinkedIn: '+writing.signatureLinkedIn:'')].join('\n\n');
 return {subject,body,emailBody,paragraphs};
}
function selectGeneralMailTemplate(draft,template=DEFAULT_GENERAL_MAIL_TEMPLATE){
 const {generalTemplates,generalTemplate,...base}=draft;
 if(template===null)return generalTemplates?.legacy?{...base,...generalTemplates.legacy}:base;
 if(!validGeneralMailTemplate(generalTemplate)||!generalTemplates)return base;
 const evidenceHashes={direct:base.evidenceHash,community:generalTemplates.community.evidenceHash};
 return {...base,...(template==='community'?generalTemplates.community:{}),generalTemplate:template,generalTemplateEvidenceHashes:evidenceHashes};
}
function mailOpportunityRestricted(data,now){
 return Boolean(data.sourceReviewRequired||data.publicationClosed||data.sourceRestrictions?.length||data.closesAt&&Date.parse(data.closesAt)<=now||['level1','sponsorship','registration'].some(key=>data.fit?.[key]==='restricted'));
}
function generalWaitElapsed(row,now){return row.created_at>0&&now-row.created_at>=GENERAL_WAIT&&row.last_research_at>0;}
function view(row,now=Date.now()){
 const data=parse(row.data_json),evidence=assessMailOutreachEvidence(data,{now}),priorContact=row.prior_contact?parse(row.prior_contact):null;let draft=row.draft_json?selectGeneralMailTemplate(parse(row.draft_json)):{status:'not_prepared',missing:['own_profile_context_required']};
 const replyReason=correspondenceReason(row.title);
 const open=['suggested','reviewed'].includes(row.status)&&row.received_at<=now+60000&&!mailOpportunityRestricted(data,now)&&!data.historyGap&&!data.sourceIncomplete&&!replyReason&&!priorContact;
 const elapsed=generalWaitElapsed(row,now),general=elapsed&&open?assessGeneralMailOutreachEvidence(data,{now}):null;
 // A manual enquiry can use a current public address before the automated
 // general-enquiry waiting period. Keep it separate from automatic eligibility.
 const manualEvidence=evidence.verified?evidence:general||assessGeneralMailOutreachEvidence(data,{now});
 const manualRecipients=manualEvidence.verified?[...new Set(manualEvidence.contacts.map(contact=>contact.value.toLowerCase()))].slice(0,20):[];
 const isGeneral=draft.outreachMode==='general_enquiry',proof=isGeneral?general:evidence;
 const draftUsable=open&&proof?.verified&&draft.outreachMode===proof.outreachMode&&draft.readyForReview===true&&draft.status==='ready_for_review'&&Boolean(draft.body?.trim()&&draft.emailBody?.trim())&&UUID.test(draft.cvVersionId||'')&&(draft.outreachMode!=='job_application'||now-row.received_at<=MAX_AGE&&data.notificationEligible!==false);
 const bucket=draftUsable&&!isGeneral?'ready':elapsed&&open?'general':'research';
 if(!draftUsable&&draft.readyForReview===true)draft={...draft,status:'needs_source_review',readyForReview:false,missing:[...new Set([...(draft.missing||[]),proof?.reason||'outreach_mode_review_required'])]};
 if(bucket==='general'&&!draftUsable)draft={...draft,body:'',emailBody:null,readyForReview:false,outreachMode:'general_enquiry',missing:general?.verified?draft.missing:[general?.reason||'published_recruitment_contact_required']};
 const sourceMap=new Map();for(const page of (Array.isArray(data.research?.sourcePages)?data.research.sourcePages:[]).slice(0,8)){const url=mailLeadPublicURL(page.sourceURL||page.url,{social:true})||safeURL(page.sourceURL||page.url);if(url)sourceMap.set(url,{url,status:page.status,readAt:page.readAt,kind:page.kind});}
 for(const page of (Array.isArray(data.research?.socialSources)?data.research.socialSources:[]).slice(0,6)){const url=mailLeadPublicURL(page.sourceURL||page.url,{social:true});if(url&&!sourceMap.has(url))sourceMap.set(url,{url,status:page.status||'discovered_not_read',readAt:page.readAt||null,kind:'public_social'});}
 const research={status:data.sourceUnavailable?'source_unavailable':data.researchStatus||'queued',verified:evidence.verified,reason:evidence.reason,checkedAt:data.researchReadAt||null,officialSourceUrl:evidence.officialSourceURL,searchStatus:data.research?.discovery?.searchStatus||null,sources:[...sourceMap.values()].slice(0,12),gaps:[...new Set([...(Array.isArray(data.sourceRestrictions)?data.sourceRestrictions.map(item=>item.code).filter(code=>typeof code==='string'):[]),...(Array.isArray(data.research?.gaps)?data.research.gaps:[])])].slice(0,12)};
 return {id:row.id,bucket,canPrepare:bucket==='ready'||bucket==='general'&&general?.verified===true,generalReason:general?.reason||null,reviewReason:replyReason,priorContact,outreachMode:bucket==='general'?'general_enquiry':evidence.outreachMode,title:row.title,clinicName:row.clinic_name,sourceUrl:row.source_url,sourceKind:data.sourceKind||'job_notice',status:row.status,mailbox:row.owner_id.endsWith(':secondary')?'secondary':'primary',receivedAt:row.received_at,updatedAt:row.updated_at,unread:!row.read_at,fit:parse(row.fit_json),draft,manualRecipients,overlap:data.overlap||{status:'not_checked'},research,provenance:data.provenance||{gmailId:row.gmail_id,threadId:row.thread_id,sourceUrl:row.source_url},notificationEligible:bucket==='ready'&&Boolean(row.notification_eligible),private:true};
}
export async function processMailOpportunityInputs(env,context,identity,options={}){
 const {owner,root}=scope(context);if(!env.GOOGLE_DB)fail('google_storage_required',503);if(!GMAIL.test(identity?.subject||''))fail('google_identity_required',403);
 const db=env.GOOGLE_DB,now=Number.isFinite(options.now)?options.now:Date.now(),leaseUntil=now+INPUT_LEASE_MS;
 const input=await first(db,`UPDATE private_mail_opportunity_inputs SET status='processing',lease_until=?,updated_at=? WHERE rowid=(SELECT i.rowid FROM private_mail_opportunity_inputs i WHERE i.owner_id=? AND i.google_sub=? AND i.status IN ('queued','processing') AND i.lease_until<=? AND i.created_at>=coalesce((SELECT g.created_at FROM private_mail_opportunity_inputs g WHERE g.owner_id=i.owner_id AND g.google_sub=i.google_sub AND g.gmail_id='__history_gap__'),0) AND ${ACTIVE_INPUT_ACCOUNT} ORDER BY i.created_at,i.gmail_id LIMIT 1) AND lease_until<=? RETURNING *`,leaseUntil,now,owner,identity.subject,now,now);
 if(!input)return {processed:0,more:false};
 try{
  const message=parse(input.payload_json),candidates=await extractMailOpportunityCandidates(message,{now}),selected=candidates.slice(input.candidate_offset,input.candidate_offset+MAX_CANDIDATES),matches=await bankMatches(db,root,selected,now),rows=[];
  const sourceFingerprint=selected.length?await fingerprint(message):null;
  const writingContext=options.writingContext||(selected.length?await options.writingContextProvider?.():null)||{};
  for(const raw of selected){
   const candidate=applyBank(raw,matches,root,now),id='mop_'+(await hash([owner,identity.subject,candidate.key])).slice(0,32),draft=await prepareMailOpportunityDraft(candidate,writingContext,{now}),data={...candidate,messageFingerprint:sourceFingerprint,messageFingerprintVersion:MESSAGE_FINGERPRINT_VERSION,observedAt:input.created_at,sourceText:undefined};
   rows.push([id,owner,root,'arash',identity.subject,candidate.gmailId,candidate.threadId,candidate.sourceUrl,candidate.title,candidate.clinicName,JSON.stringify(candidate.fit),JSON.stringify(data),JSON.stringify(draft),candidate.receivedAt,now,now,root,JSON.stringify(candidate.recipients||[candidate.recipient].filter(Boolean)),candidate.notificationEligible?1:0,owner,identity.subject,input.gmail_id,leaseUntil,input.created_at]);
  }
  if(rows.length){
   const prefix='private_mail_opportunities.data_json';
   const preserve="json_extract("+prefix+",'$.contactBasis.kind') IN ('source_published_research_contact','source_published_bank_contact') AND coalesce(json_extract("+prefix+",'$.research.validUntil'),0)>excluded.updated_at";
   const restrictions="coalesce(json_extract("+prefix+",'$.sourceReviewRequired'),0)=1 OR coalesce(json_extract("+prefix+",'$.publicationClosed'),0)=1 OR coalesce(json_array_length(json_extract("+prefix+",'$.sourceRestrictions')),0)>0 OR coalesce(json_extract("+prefix+",'$.sourceUnavailable'),0)=1";
   const kept="json_object('recipient',json_extract("+prefix+",'$.recipient'),'recipients',json_extract("+prefix+",'$.recipients'),'contactBasis',json_extract("+prefix+",'$.contactBasis'),'clinicalFacts',json_extract("+prefix+",'$.clinicalFacts'),'clinicalFactBasis',json_extract("+prefix+",'$.clinicalFactBasis'),'clinicalSourceUrl',json_extract("+prefix+",'$.clinicalSourceUrl'),'research',json_extract("+prefix+",'$.research'),'researchStatus',json_extract("+prefix+",'$.researchStatus'),'researchReadAt',json_extract("+prefix+",'$.researchReadAt'),'applicationSourceVerified',json(CASE WHEN json_extract("+prefix+",'$.applicationSourceVerified')=1 THEN 'true' ELSE 'false' END),'publicationBasis',json_extract("+prefix+",'$.publicationBasis'),'canonicalApplicationURL',json_extract("+prefix+",'$.canonicalApplicationURL'))";
   const keptRestrictions="json_object('sourceReviewRequired',json(CASE WHEN coalesce(json_extract("+prefix+",'$.sourceReviewRequired'),0)=1 THEN 'true' ELSE 'false' END),'sourceRestrictions',json_extract("+prefix+",'$.sourceRestrictions'),'publicationClosed',json(CASE WHEN coalesce(json_extract("+prefix+",'$.publicationClosed'),0)=1 THEN 'true' ELSE 'false' END),'closesAt',json_extract("+prefix+",'$.closesAt'),'sourceUnavailable',json(CASE WHEN coalesce(json_extract("+prefix+",'$.sourceUnavailable'),0)=1 THEN 'true' ELSE 'false' END),'sourceUnavailableReason',json_extract("+prefix+",'$.sourceUnavailableReason'),'sourceUnavailableAt',json_extract("+prefix+",'$.sourceUnavailableAt'))";
   const merged="json_patch(CASE WHEN "+preserve+" THEN json_patch(excluded.data_json,"+kept+") ELSE excluded.data_json END,CASE WHEN "+restrictions+" THEN "+keptRestrictions+" ELSE '{}' END)";
   const select=`SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM mail_automation_suppressions WHERE owner_id=? AND email IN(SELECT value FROM json_each(?))) THEN 0 ELSE ? END FROM private_mail_opportunity_inputs i WHERE i.owner_id=? AND i.google_sub=? AND i.gmail_id=? AND i.status='processing' AND i.lease_until=? AND i.created_at=? AND ${ACTIVE_INPUT_ACCOUNT}`;
   // Archive pages can arrive after history. Keep Gmail provenance and its
   // received date together instead of lending an old alert a recent date.
   await run(db,'INSERT INTO private_mail_opportunities(id,owner_id,root_owner_id,profile_id,google_sub,gmail_id,thread_id,source_url,title,clinic_name,fit_json,data_json,draft_json,received_at,created_at,updated_at,notification_eligible) '+rows.map(()=>select).join(' UNION ALL ')+" ON CONFLICT(id) DO UPDATE SET gmail_id=excluded.gmail_id,thread_id=excluded.thread_id,source_url=excluded.source_url,title=excluded.title,clinic_name=CASE WHEN "+preserve+" THEN private_mail_opportunities.clinic_name ELSE excluded.clinic_name END,fit_json=CASE WHEN "+preserve+" OR "+restrictions+" THEN private_mail_opportunities.fit_json ELSE excluded.fit_json END,data_json="+merged+",draft_json=CASE WHEN "+restrictions+" THEN json_set(excluded.draft_json,'$.status','needs_source_review','$.readyForReview',json('false'),'$.missing',json_array('source_restrictions_require_review')) WHEN "+preserve+" THEN private_mail_opportunities.draft_json ELSE excluded.draft_json END,received_at=excluded.received_at,updated_at=excluded.updated_at,notification_eligible=CASE WHEN private_mail_opportunities.status IN ('source_removed','dismissed') OR "+restrictions+" OR "+preserve+" AND json_extract(private_mail_opportunities.draft_json,'$.outreachMode')='general_enquiry' THEN 0 ELSE excluded.notification_eligible END WHERE coalesce(json_extract(excluded.data_json,'$.observedAt'),0)>=coalesce(json_extract(private_mail_opportunities.data_json,'$.observedAt'),0) AND excluded.received_at>=coalesce(json_extract(private_mail_opportunities.data_json,'$.receivedAt'),private_mail_opportunities.received_at)",...rows.flat());
  }
  const offset=input.candidate_offset+selected.length,complete=offset>=candidates.length;
  const finalized=await run(db,`UPDATE private_mail_opportunity_inputs AS i SET candidate_offset=?,status=?,payload_json=CASE WHEN ? THEN '{}' ELSE payload_json END,lease_until=0,updated_at=? WHERE owner_id=? AND google_sub=? AND gmail_id=? AND lease_until=? AND ${ACTIVE_INPUT_ACCOUNT}`,offset,complete?'completed':'queued',complete?1:0,now,owner,identity.subject,input.gmail_id,leaseUntil);
  return {processed:finalized.meta?.changes?rows.length:0,more:true,completedInput:complete&&Boolean(finalized.meta?.changes)};
 }catch(error){
  // Keep the claim's expiry as the next retry after a transient or item-specific error.
  await run(db,"UPDATE private_mail_opportunity_inputs SET status='queued',updated_at=? WHERE owner_id=? AND google_sub=? AND gmail_id=? AND lease_until=?",now,owner,identity.subject,input.gmail_id,leaseUntil);
  throw error;
 }
}
export async function ingestMailOpportunities(env,context,messages,identity,options={}){
 const {owner,root}=scope(context);if(!env.GOOGLE_DB)fail('google_storage_required',503);if(!GMAIL.test(identity?.subject||'')||!Array.isArray(messages)||messages.length>MAX_INPUTS)fail('invalid_mail_opportunity_batch');
 const now=Number.isFinite(options.now)?options.now:Date.now(),observedAt=Number.isFinite(identity.observedAt)?identity.observedAt:now,hidden=messages.filter(message=>(message?.labels||[]).some(label=>['SPAM','TRASH','DRAFT'].includes(label))).map(message=>message.id).filter(id=>GMAIL.test(id));
 if(hidden.length)await invalidateMailOpportunities(env,context,hidden,identity);
 const valid=messages.filter(message=>GMAIL.test(message?.id||'')&&message.id!==GAP_ID&&isMailOpportunityMessage(message));
 // D1's compound-SELECT limit is lower than native SQLite's. One SELECT over
 // a bounded JSON batch preserves every input without adding per-message SQL.
 if(valid.length)await run(env.GOOGLE_DB,"INSERT INTO private_mail_opportunity_inputs(owner_id,root_owner_id,profile_id,google_sub,gmail_id,payload_json,created_at,updated_at) SELECT ?,?,'arash',?,json_extract(j.value,'$.id'),j.value,?,? FROM json_each(?) j WHERE ?>=coalesce((SELECT created_at FROM private_mail_opportunity_inputs WHERE owner_id=? AND google_sub=? AND gmail_id='__history_gap__'),0) ON CONFLICT(owner_id,google_sub,gmail_id) DO UPDATE SET payload_json=excluded.payload_json,status='queued',candidate_offset=0,lease_until=CASE WHEN private_mail_opportunity_inputs.status='queued' AND private_mail_opportunity_inputs.payload_json=excluded.payload_json THEN private_mail_opportunity_inputs.lease_until ELSE 0 END,created_at=excluded.created_at,updated_at=excluded.updated_at WHERE private_mail_opportunity_inputs.status<>'source_removed' AND excluded.created_at>private_mail_opportunity_inputs.created_at",owner,root,identity.subject,observedAt,now,JSON.stringify(valid),observedAt,owner,identity.subject);
 if(hidden.length)return {queued:valid.length,processed:0,more:true,deferred:'label_invalidation'};
 if(options.deferProcessing)return {queued:valid.length,processed:0};
 const processed=await processMailOpportunityInputs(env,context,identity,options);return {queued:valid.length,...processed};
}
export async function invalidateMailOpportunities(env,context,ids,identity){
 const {owner,root}=scope(context);if(!Array.isArray(ids)||ids.length>2000||ids.some(id=>!GMAIL.test(id))||!GMAIL.test(identity?.subject||''))fail('invalid_mail_opportunity_deletions');if(!ids.length)return {removed:0};
 const now=Date.now(),observedAt=Number.isFinite(identity.observedAt)?identity.observedAt:now;
 const result=await run(env.GOOGLE_DB,"UPDATE private_mail_opportunities SET status='source_removed',notification_eligible=0,data_json=json_set(data_json,'$.observedAt',?),updated_at=? WHERE owner_id=? AND google_sub=? AND gmail_id IN(SELECT value FROM json_each(?)) AND coalesce(json_extract(data_json,'$.observedAt'),0)<=?",observedAt,now,owner,identity.subject,JSON.stringify(ids),observedAt);
 await run(env.GOOGLE_DB,"INSERT INTO private_mail_opportunity_inputs(owner_id,root_owner_id,profile_id,google_sub,gmail_id,payload_json,status,created_at,updated_at) SELECT ?,?,'arash',?,value,'{}','source_removed',?,? FROM json_each(?) WHERE true ON CONFLICT(owner_id,google_sub,gmail_id) DO UPDATE SET status='source_removed',payload_json='{}',lease_until=0,created_at=excluded.created_at,updated_at=excluded.updated_at WHERE excluded.created_at>=private_mail_opportunity_inputs.created_at",owner,root,identity.subject,observedAt,now,JSON.stringify(ids));return {removed:Number(result.meta?.changes)||0};
}
export async function invalidateMailOpportunityHistory(env,context,identity){
 const {owner,root}=scope(context);if(!GMAIL.test(identity?.subject||''))fail('google_identity_required',403);
 const now=Date.now(),observedAt=Number.isFinite(identity.observedAt)?identity.observedAt:now;
 await run(env.GOOGLE_DB,"UPDATE private_mail_opportunities SET notification_eligible=0,data_json=json_set(data_json,'$.historyGap',1,'$.observedAt',?),draft_json=json_set(coalesce(draft_json,'{}'),'$.status','needs_source_review','$.readyForReview',json('false')) WHERE owner_id=? AND google_sub=? AND coalesce(json_extract(data_json,'$.observedAt'),0)<=?",observedAt,owner,identity.subject,observedAt);
 // A tiny durable watermark blocks not-yet-known messages staged before a
 // history reset. Fresh archive observations requeue completed inputs, while
 // old leases/chunks cannot turn missing history into a fresh opportunity.
 await run(env.GOOGLE_DB,"INSERT INTO private_mail_opportunity_inputs(owner_id,root_owner_id,profile_id,google_sub,gmail_id,payload_json,status,created_at,updated_at) VALUES(?,?,'arash',?,'__history_gap__','{}','source_removed',?,?) ON CONFLICT(owner_id,google_sub,gmail_id) DO UPDATE SET created_at=excluded.created_at,updated_at=excluded.updated_at WHERE excluded.created_at>private_mail_opportunity_inputs.created_at",owner,root,identity.subject,observedAt,now);return {status:'source_recheck_required'};
}
async function ownedAccount(env,context){
 const own=scope(context),account=await first(env.GOOGLE_DB,'SELECT google_sub,email,status FROM google_accounts WHERE owner_id=? AND profile_id=?',own.owner,'arash');if(!account)fail('not_connected',409);if(account.status!=='connected')fail('reconnect_required',409);return {...own,account};
}
async function writingContext(context,cvVersionId){
 if(typeof context.rest!=='function')fail('own_profile_context_required',409);
 const root=context.rootUserId||context.userId.replace(/:secondary$/,''),suffix='&profile_id=eq.arash&user_id=eq.'+encodeURIComponent(root);
 const profileRows=await context.rest('immi_profiles','?select=data'+suffix),profiles=profileRows?.[0]?.data;if(!profiles)fail('own_profile_context_required',409);
 let selected=cvVersionId;
 if(!selected){const defaults=await context.rest('immi_cv_defaults','?select=version_id'+suffix);selected=defaults?.[0]?.version_id||null;if(selected&&!UUID.test(selected))fail('invalid_cv_version',409);}
 const query='?select=id,text,version'+suffix+(selected?'&id=eq.'+selected:'&order=version.desc&limit=1'),versions=await context.rest('immi_cv_versions',query),cv=versions?.[0];if(!cv||!UUID.test(cv.id||'')||typeof cv.text!=='string'||selected&&cv.id!==selected)fail('cv_version_required',409);
 return {profile:profiles,cvText:cv.text,cvVersionId:cv.id};
}
export async function prepareOwnedMailOpportunity(env,context,id,input={},options={}){
 if(!ID.test(id||''))fail('invalid_mail_opportunity_id');if(input.cvVersionId!==undefined&&!UUID.test(input.cvVersionId))fail('invalid_cv_version');
 if(input.generalTemplate!==undefined&&!validGeneralMailTemplate(input.generalTemplate))fail('invalid_general_mail_template');
 const {owner,root,account}=await ownedAccount(env,context),row=await first(env.GOOGLE_DB,'SELECT * FROM private_mail_opportunities WHERE id=? AND owner_id=? AND google_sub=?',id,owner,account.google_sub);if(!row)fail('mail_opportunity_not_found',404);if(['source_removed','dismissed'].includes(row.status))fail('mail_opportunity_unavailable',409);
 const replyReason=correspondenceReason(row.title);if(replyReason)fail(replyReason,409);
 const now=Math.max(options.now||Date.now(),Number(row.updated_at)+1);if(row.received_at>now+60000)fail('mail_opportunity_requires_refresh',409);
 const data=parse(row.data_json);
 if(now-row.created_at>=GENERAL_WAIT&&row.created_at>0){const research=await first(env.GOOGLE_DB,'SELECT last_read_at FROM private_mail_opportunity_research WHERE opportunity_id=? AND owner_id=? AND google_sub=?',id,owner,account.google_sub);row.last_research_at=research?.last_read_at;}
 const reviewed=assessMailOutreachEvidence(data,{now}).verified||assessGeneralMailOutreachEvidence(data,{now}).verified;
 const candidate=reviewed?data:applyBank(data,await bankMatches(env.GOOGLE_DB,root,[data],now),root,now),writing=options.writingContext||await writingContext(context,input.cvVersionId),draft=await prepareMailOpportunityDraft(candidate,writing,{now,allowGeneral:generalWaitElapsed(row,now)});
 if(draft.outreachMode==='job_application'&&now-row.received_at>MAX_AGE)fail('mail_opportunity_requires_refresh',409);
 const dataJson=JSON.stringify(candidate),draftJson=JSON.stringify(draft),updatedAt=dataJson===row.data_json&&draftJson===row.draft_json?row.updated_at:now;
 const changed=await run(env.GOOGLE_DB,"UPDATE private_mail_opportunities SET data_json=?,draft_json=?,updated_at=?,clinic_name=? WHERE id=? AND owner_id=? AND google_sub=? AND updated_at=? AND data_json=? AND draft_json IS ? AND status IN ('suggested','reviewed') AND EXISTS(SELECT 1 FROM google_accounts a WHERE a.owner_id=private_mail_opportunities.owner_id AND a.google_sub=private_mail_opportunities.google_sub AND a.status='connected')",dataJson,draftJson,updatedAt,candidate.clinicName||'',id,owner,account.google_sub,row.updated_at,row.data_json,row.draft_json);
 if(Number(changed.meta?.changes)!==1)fail('mail_opportunity_changed',409);
 const selected=selectGeneralMailTemplate(draft,input.generalTemplate);
 const proposal={id,...selected,clinicName:candidate.clinicName,mailOpportunityContext:{id,...(selected.generalTemplate?{generalTemplate:selected.generalTemplate}:{})},googleSubject:account.google_sub,sender:account.email,provenance:candidate.provenance,fit:parse(row.fit_json),private:true};
 if(options.skipOwnerEdit)return {...proposal,...(options.includeSourceState?{sourceState:{updatedAt,dataJson,draftJson}}:{})};
 return hydrateMailOpportunityEdit(env,context,proposal);
}
export async function getOwnedMailOpportunityContext(env,userId,selection,fetcher=fetch,accessProvider=getGoogleAccess,{frozenGeneral=false}={}){
 if(!env.GOOGLE_DB)fail('google_storage_required',503);if(!ID.test(selection?.id||'')||Object.keys(selection).some(k=>!['id','recipient','editedDraftId','generalTemplate'].includes(k))||selection.editedDraftId!==undefined&&selection.editedDraftId!==null&&!/^moedit_[a-f0-9]{32}$/.test(selection.editedDraftId)||selection.generalTemplate!==undefined&&!validGeneralMailTemplate(selection.generalTemplate))fail('invalid_mail_opportunity_context');
 const access=await accessProvider(env,userId,fetcher);if(!access.subject||!access.scopes?.some(s=>['https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.modify','https://mail.google.com/'].includes(s)))fail('gmail_read_scope_required',403);
 const row=await first(env.GOOGLE_DB,"SELECT * FROM private_mail_opportunities WHERE id=? AND owner_id=? AND google_sub=? AND status IN ('suggested','reviewed')",selection.id,userId,access.subject);if(!row)fail('mail_opportunity_not_found',404);
 const replyReason=correspondenceReason(row.title);if(replyReason)fail(replyReason,409);
 const now=Date.now(),data=parse(row.data_json),draft=selectGeneralMailTemplate(parse(row.draft_json),selection.generalTemplate??null),general=frozenGeneral||draft.outreachMode==='general_enquiry';
 if(!frozenGeneral&&selection.generalTemplate!==undefined&&draft.generalTemplate!==selection.generalTemplate)fail('mail_opportunity_changed_review_required',409);
 if(data.closesAt&&Date.parse(data.closesAt)<=now)fail('mail_opportunity_closed',409);
 if(mailOpportunityRestricted(data,now))fail('mail_opportunity_source_restricted',409);
 if(data.sourceUnavailable)fail('mail_opportunity_source_unavailable',409);
 if(data.historyGap||data.sourceIncomplete)fail('mail_opportunity_requires_refresh',409);
 if(general){const research=await first(env.GOOGLE_DB,'SELECT last_read_at FROM private_mail_opportunity_research WHERE opportunity_id=? AND owner_id=? AND google_sub=?',row.id,userId,access.subject);if(!generalWaitElapsed({...row,last_research_at:research?.last_read_at},now))fail('mail_opportunity_changed_review_required',409);}
 const proof=general?assessGeneralMailOutreachEvidence(data,{now}):assessMailOutreachEvidence(data,{now});
 if(!proof.verified)fail('mail_opportunity_public_evidence_required',409);
 if(!frozenGeneral){
  if(draft.outreachMode!==proof.outreachMode)fail('mail_opportunity_changed_review_required',409);
  if(draft.status!=='ready_for_review'||!draft.body||!draft.subject||!UUID.test(draft.cvVersionId||''))fail('mail_opportunity_draft_not_ready',409);
 }
 if((!general&&draft.outreachMode==='job_application'&&now-row.received_at>MAX_AGE)||row.received_at>now+60000)fail('mail_opportunity_requires_refresh',409);
 const recovery={env,owner:userId,access,accessProvider,refreshed:false};let message;try{message=normalizeMessage(await readGoogleMailJson(fetcher,access.accessToken,'messages/'+encodeURIComponent(row.gmail_id)+'?format=full',recovery));}catch(error){if(error.code==='gmail_not_found')fail('mail_opportunity_source_removed',409);throw error;}if(recovery.access.email?.toLowerCase()!==access.email?.toLowerCase())fail('connection_changed',409);
 if(message.bodyTruncated||message.linksTruncated)fail('mail_opportunity_source_incomplete',409);
 const currentReply=correspondenceReason(message.subject);if(currentReply)fail(currentReply,409);
 // Persisted reviews and schedules may still bind the first-anchor fingerprint.
 if(message.id!==row.gmail_id||!visible(message)||await fingerprint(message,{version:data.messageFingerprintVersion??1})!==data.messageFingerprint)fail('mail_opportunity_source_changed',409);
 if(/^source_published_/.test(data.contactBasis?.kind||'')){
  const at=typeof data.contactBasis.readAt==='number'?data.contactBasis.readAt:Date.parse(data.contactBasis.readAt||'');
  if(!safeURL(data.contactBasis.sourceUrl)||!Number.isFinite(at)||at>Date.now()+60000||Date.now()-at>7*DAY)fail('mail_opportunity_contact_requires_refresh',409);
 }
 const recipients=(frozenGeneral?data.recipients||[data.recipient]:draft.recipients||[]).filter(validContact),recipient=selection.recipient||recipients[0];if(!recipient||!recipients.includes(recipient))fail('mail_opportunity_recipient_changed',409);
 const sourceIdentity={id:row.id,to:recipient,recipients,googleSubject:access.subject,sourceGmailId:row.gmail_id,sourceFingerprint:data.messageFingerprint,clinicName:data.clinicName,referenceUrl:row.source_url,applicationKey:mailInitialEnquiryKey(data,{now,general})||verifiedMailApplicationURL(data)||(data.key&&!data.key.startsWith('gmail:')?data.key:'email:'+data.messageFingerprint)};
 const sourceState={updatedAt:row.updated_at,dataJson:row.data_json,draftJson:row.draft_json};
 if(frozenGeneral)return {...sourceIdentity,sourceState:{...sourceState,frozenGeneral:true}};
 const edited=await hydrateMailOpportunityEdit(env,{userId,profileId:'arash'},{...draft,id:row.id,clinicName:row.clinic_name||data.clinicName,readyForReview:true,googleSubject:access.subject,sender:access.email,provenance:data.provenance},{includeHead:true,...(selection.editedDraftId!==undefined?{editedDraftId:selection.editedDraftId}:{})});
 if(!edited.readyForReview)fail('mail_opportunity_edit_context_changed',409);
 return {...sourceIdentity,outreachMode:edited.outreachMode,...(edited.generalTemplate?{generalTemplate:edited.generalTemplate}:{}),subject:edited.subject,body:edited.body,emailBody:edited.emailBody,mailEnvelope:edited.mailEnvelope,cvVersionId:draft.cvVersionId,evidenceHash:draft.evidenceHash,editedDraftId:edited.editedDraftId||null,sourceState:{...sourceState,...(edited.editHeadRevision===undefined?{}:{ownerEditRevision:edited.editHeadRevision,ownerEditTemplate:edited.generalTemplate||''})}};
}
async function payload(request){if(Number(request.headers.get('content-length')||0)>2000)fail('payload_too_large',413);const raw=await request.text();if(raw.length>2000)fail('payload_too_large',413);try{const parsed=JSON.parse(raw||'{}');if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')fail('invalid_payload');return parsed;}catch{fail('invalid_payload');}}
export async function handleMailOpportunitiesRequest(request,env,context){
 const editing=await handleMailOpportunityEditsRequest(request,env,context);if(editing)return editing;
 const url=new URL(request.url),match=/^\/api\/google\/mail-opportunities(?:\/(mop_[a-f0-9]{32})(?:\/(prepare|read))?)?$/.exec(url.pathname);if(!match)return null;
 try{
  if(!env.GOOGLE_DB)fail('google_storage_required',503);const {owner,account}=await ownedAccount(env,context);if(url.searchParams.has('profile')&&url.searchParams.get('profile')!=='arash')fail('profile_access_denied',403);if(request.method!=='GET'&&request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)fail('origin_rejected',403);
  const id=match[1],action=match[2];
  if(request.method==='GET'&&!id){
   const limit=Number(url.searchParams.get('limit')||25),offset=Number(url.searchParams.get('offset')||0),sort=url.searchParams.get('sort')||'ready',bucket=url.searchParams.get('bucket')||'ready',source=url.searchParams.get('source')||'all';
   if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>10000)fail('invalid_pagination');if(!['relevant','ready','newest'].includes(sort))fail('invalid_sort');if(!['ready','general','research'].includes(bucket))fail('invalid_mail_opportunity_bucket');
   if(!['all','linkedin','gmail'].includes(source))fail('invalid_mail_opportunity_source');
   const now=Date.now(),active=`received_at<=${now+60000} AND coalesce(julianday(json_extract(data_json,'$.closesAt'))>julianday('now'),1)=1
    AND coalesce(json_extract(data_json,'$.sourceReviewRequired'),0)=0 AND coalesce(json_extract(data_json,'$.publicationClosed'),0)=0 AND coalesce(json_array_length(json_extract(data_json,'$.sourceRestrictions')),0)=0
    AND coalesce(json_extract(data_json,'$.sourceIncomplete'),0)=0 AND coalesce(json_extract(data_json,'$.historyGap'),0)=0 AND coalesce(json_extract(data_json,'$.fit.level1'),'')!='restricted' AND coalesce(json_extract(data_json,'$.fit.sponsorship'),'')!='restricted' AND coalesce(json_extract(data_json,'$.fit.registration'),'')!='restricted'
    AND ${MAIL_OPPORTUNITY_NEW_SOURCE_SQL}`;
   const freshProof=`json_extract(data_json,'$.research.publicEmployerVerified')=1 AND json_extract(data_json,'$.research.verification.version')=${MAIL_LEAD_DISCOVERY_VERSION}
    AND unixepoch(json_extract(data_json,'$.research.verification.checkedAt'))*1000 BETWEEN ${now-7*DAY-999} AND ${now+60000}
    AND coalesce(json_array_length(json_extract(data_json,'$.research.contactEvidence')),0)>0`;
   const mode="CASE WHEN json_extract(data_json,'$.applicationSourceVerified')=1 THEN 'job_application' ELSE 'initial_enquiry' END";
   const prepared=`coalesce((coalesce(json_extract(data_json,'$.sourceUnavailable'),0)=0 AND ${freshProof}
    AND json_extract(data_json,'$.clinicalFactBasis')='source_published_statement' AND coalesce(json_array_length(json_extract(data_json,'$.research.facts')),0)>0
    AND json_extract(draft_json,'$.readyForReview')=1 AND json_extract(draft_json,'$.status')='ready_for_review'
    AND length(trim(json_extract(draft_json,'$.body')))>0 AND length(trim(json_extract(draft_json,'$.emailBody')))>0 AND length(json_extract(draft_json,'$.cvVersionId'))=36
    AND json_extract(draft_json,'$.outreachMode')=${mode} AND (${mode}='initial_enquiry' OR (received_at>=${now-MAX_AGE} AND coalesce(json_extract(data_json,'$.notificationEligible'),1)!=0))),0)=1`;
   const readyWhere=`${active} AND (${prepared}) AND NOT (${ALL_RECIPIENTS_CONTACTED})`;
   const generalWhere=`${active} AND NOT (${prepared}) AND created_at BETWEEN 1 AND ${now-GENERAL_WAIT} AND ${LAST_RESEARCH}>0 AND NOT (${ALL_RECIPIENTS_CONTACTED})`;
   const scope="FROM private_mail_opportunities o WHERE owner_id=? AND google_sub=? AND status IN ('suggested','reviewed')";
   const fit=key=>`coalesce(json_extract(data_json,'$.fit.${key}'),json_extract(fit_json,'$.${key}'),'unknown')`;
   const level1=fit('level1'),sponsorship=fit('sponsorship'),registration=fit('registration'),pesci=fit('pesci');
   const relevantOrder=`CASE
    WHEN status NOT IN ('suggested','reviewed')
      OR coalesce(json_extract(data_json,'$.publicationClosed'),0)=1
      OR coalesce(json_extract(data_json,'$.sourceUnavailable'),0)=1
      OR coalesce(json_extract(data_json,'$.historyGap'),0)=1
      OR coalesce(json_array_length(json_extract(data_json,'$.sourceRestrictions')),0)>0
      OR julianday(json_extract(data_json,'$.closesAt'))<julianday('now')
      OR 'restricted' IN (${level1},${sponsorship},${registration}) THEN 4
    WHEN ${level1}='supported' AND ${sponsorship}='supported' THEN 0
    WHEN ${level1}='supported' THEN 1
    WHEN ${sponsorship}='supported' OR ${pesci}='supported' THEN 2
    ELSE 3 END`;
   const rank=sort==='relevant'?relevantOrder:'';
   const generalOrder=`CASE WHEN ${freshProof} AND coalesce(json_extract(data_json,'$.sourceUnavailable'),0)=0 THEN 0 ELSE 1 END,`;
   const order=(bucket==='general'?generalOrder:bucket==='research'&&sort==='ready'?`CASE WHEN ${readyWhere} THEN 0 ELSE 1 END,`:'')+(rank?rank+',':'')+'received_at DESC,id';
   const where=bucket==='general'?generalWhere:bucket==='ready'?readyWhere:'1=1';
   const sourceKind="coalesce(json_extract(data_json,'$.sourceKind'),'job_notice')";
   const sourceMatch={all:'1',linkedin:sourceKind+"='linkedin_alert'",gmail:sourceKind+"<>'linkedin_alert'"}[source];
   // Eligibility is applied before OFFSET. Exact source evidence is also
   // checked on the returned rows before exposing a drafting action.
   const rows=await all(env.GOOGLE_DB,`SELECT o.*,${bucket==='ready'?'NULL':LAST_RESEARCH} AS last_research_at,${bucket==='research'?PRIOR_CONTACT:'NULL'} AS prior_contact ${scope} AND (${where}) AND (${sourceMatch}) ORDER BY ${order} LIMIT ? OFFSET ?`,owner,account.google_sub,limit+1,offset);
   const counts=await first(env.GOOGLE_DB,`WITH states AS MATERIALIZED (SELECT read_at,(${readyWhere}) AS ready,(${sourceMatch}) AS selected_source ${scope})
    SELECT count(*) AS allCount,sum(ready) AS total,sum(ready AND read_at IS NULL) AS unread,sum(selected_source) AS matchingAll,sum(ready AND selected_source) AS matchingReady FROM states`,owner,account.google_sub);
   const generalCounts=bucket==='general'?await first(env.GOOGLE_DB,`SELECT count(*) AS total,sum(${sourceMatch}) AS matching ${scope} AND (${generalWhere})`,owner,account.google_sub):null;
   const total=bucket==='general'?generalCounts?.total:bucket==='research'?counts?.allCount:counts?.total;
   const totalMatching=bucket==='general'?generalCounts?.matching:bucket==='research'?counts?.matchingAll:counts?.matchingReady;
   return json({items:rows.slice(0,limit).map(row=>view(row,now)).filter(item=>bucket==='research'||item.bucket===bucket),bucket,sort,source,more:rows.length>limit,nextOffset:rows.length>limit?offset+limit:null,unreadCount:Number(counts?.unread)||0,total:Number(total)||0,totalMatching:Number(totalMatching)||0,allCount:Number(counts?.allCount)||0,private:true,automaticSending:false});
  }
  if(request.method==='GET'&&id&&!action){
   const row=await first(env.GOOGLE_DB,`SELECT o.*,${LAST_RESEARCH} AS last_research_at,${PRIOR_CONTACT} AS prior_contact FROM private_mail_opportunities o WHERE id=? AND owner_id=? AND google_sub=?`,id,owner,account.google_sub);if(!row)fail('mail_opportunity_not_found',404);
   const result=view(row);
   if(UUID.test(result.draft?.cvVersionId||''))result.draft=await hydrateMailOpportunityEdit(env,context,{...result.draft,id:row.id,clinicName:row.clinic_name,googleSubject:account.google_sub,sender:account.email,provenance:parse(row.data_json).provenance});
   return json(result);
  }
  if(request.method==='POST'&&action==='read'){const input=await payload(request);if(Object.keys(input).length)fail('invalid_payload');const changed=await first(env.GOOGLE_DB,"UPDATE private_mail_opportunities SET read_at=?,status=CASE WHEN status='suggested' THEN 'reviewed' ELSE status END WHERE id=? AND owner_id=? AND google_sub=? RETURNING id",Date.now(),id,owner,account.google_sub);if(!changed)fail('mail_opportunity_not_found',404);return json({id,read:true});}
  if(request.method==='POST'&&action==='prepare'){const input=await payload(request);if(Object.keys(input).some(k=>!['cvVersionId','generalTemplate'].includes(k)))fail('invalid_payload');return json(await prepareOwnedMailOpportunity(env,context,id,input));}
  return json({error:'method_not_allowed'},405);
 }catch(error){return storageFailureResponse(error,env)||json({error:/^[a-z_]{3,80}$/.test(error.code||'')?error.code:'mail_opportunities_unavailable'},error.status||503);}
}
