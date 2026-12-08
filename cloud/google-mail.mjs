import {getGoogleAccess} from './google-oauth.mjs';
import {mailJobLocationAfterAnchor} from './mail-job-location.mjs';

const MAX_BODY=32768, MAX_RESPONSE=1500000, MAX_PENDING=2000;
const SUPERVISION_SUPPORT='(?:(?:level|tier)\\s*(?:1|one)\\s+)?supervision',SPONSORSHIP_SUPPORT='(?:visa\\s+)?sponsorship',AVAILABILITY_SUPPORT='(?:'+SUPERVISION_SUPPORT+'|'+SPONSORSHIP_SUPPORT+')';
const UNAVAILABLE_SUPPORT=new RegExp('\\b(?:no\\s+'+AVAILABILITY_SUPPORT+'|neither\\s+'+AVAILABILITY_SUPPORT+'\\s+nor\\s+'+AVAILABILITY_SUPPORT+')\\s+(?:(?:is|are)\\s+)?(?:currently\\s+)?available\\b','i');

const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export class MailError extends Error{constructor(status,code){super(code);this.status=status;this.code=code;}}
const clean=value=>String(value||'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
const trimBytes=(text,max=MAX_BODY)=>new TextDecoder().decode(new TextEncoder().encode(clean(text)).slice(0,max),{stream:true});
const header=(payload,name)=>clean(payload?.headers?.find(h=>String(h.name).toLowerCase()===name)?.value).slice(0,2000);
const gmailId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(value);
function requireReadScope(access){const scopes=Array.isArray(access?.scopes)?access.scopes:[];if(!['https://www.googleapis.com/auth/gmail.readonly','https://www.googleapis.com/auth/gmail.modify','https://mail.google.com/'].some(scope=>scopes.includes(scope)))throw new MailError(403,'gmail_read_scope_required');}
function decodeBody(data){try{const value=data.replaceAll('-','+').replaceAll('_','/');return new TextDecoder().decode(Uint8Array.from(atob(value),c=>c.charCodeAt(0)));}catch{return '';}}
const attachedPart=payload=>!!payload?.filename||/^attachment\b/i.test(header(payload,'content-disposition'))||payload?.mimeType==='message/rfc822';
function plainParts(payload,depth=0,coverage=null){
 if(!payload||attachedPart(payload))return '';if(depth>10){if(coverage)coverage.mimeLimited=true;return '';}
 let value=payload.mimeType==='text/plain'&&typeof payload.body?.data==='string'?decodeBody(payload.body.data):'';
 if(coverage)coverage.plainBytes+=new TextEncoder().encode(value).length;
 const parts=payload.parts||[];if(coverage&&parts.length>30)coverage.mimeLimited=true;
 for(const [index,part] of parts.slice(0,30).entries()){value+='\n'+plainParts(part,depth+1,coverage);if(new TextEncoder().encode(value).length>=MAX_BODY){if(coverage&&index<parts.length-1)coverage.mimeLimited=true;break;}}
 return trimBytes(value);
}
// HTML mail is converted to inert text. Scripts, styles, attachments and quoted
// HTML history cannot become fresh employer intent or browser markup.
function htmlParts(payload,depth=0,coverage=null){
 if(!payload||attachedPart(payload))return '';if(depth>10){if(coverage)coverage.mimeLimited=true;return '';}
 let value=payload.mimeType==='text/html'&&typeof payload.body?.data==='string'?decodeBody(payload.body.data):'';
 if(coverage)coverage.htmlBytes+=new TextEncoder().encode(value).length;
 const parts=payload.parts||[];if(coverage&&parts.length>30)coverage.mimeLimited=true;
 for(const [index,part] of parts.slice(0,30).entries()){value+='\n'+htmlParts(part,depth+1,coverage);if(new TextEncoder().encode(value).length>=MAX_BODY){if(coverage&&index<parts.length-1)coverage.mimeLimited=true;break;}}
 return trimBytes(value);
}
function decodeHtmlEntities(text){return text.replace(/&(?:nbsp|amp|lt|gt|quot|apos|#39);/gi,m=>({'&nbsp;':' ','&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'"}[m.toLowerCase()])).replace(/&#(x[0-9a-f]{1,6}|[0-9]{1,7});/gi,(m,n)=>{const code=n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n);return code>0&&code<=0x10ffff&&!(code>=0xd800&&code<=0xdfff)?String.fromCodePoint(code):' ';});}
function mailLinks(){
 const links=[],seen=new Map();let truncated=false;
 return {add(raw,label='',quoted=false,following=''){
  if(typeof raw!=='string'||raw.length>2000)return;
  let url;try{url=new URL(decodeHtmlEntities(raw).trim());}catch{return;}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return;
  const key=url.href,title=decodeHtmlEntities(clean(label)).replace(/\s+/g,' ').trim().slice(0,240);
  const jobLocation=quoted||!following?null:mailJobLocationAfterAnchor(key,title,decodeHtmlEntities(following));
  const entry={url:key,label:title,quoted,...(jobLocation?{jobLocation}:{})};
  if(seen.has(key)){
   const index=seen.get(key),previous=links[index];
   if(quoted)return;
   if(previous.quoted)links[index]=entry;
   else if(/^(?:(?:view|see|open) (?:this )?(?:job|position)|apply now)?$/i.test(previous.label)&&/\b(?:general practitioner|GP|rural generalist)\b/i.test(title))links[index]={...entry,previousLabel:previous.label};
   else if(jobLocation&&previous.label===title&&!previous.jobLocation)previous.jobLocation=jobLocation;
   return;
  }
  if(links.length>=80){truncated=true;return;}
  seen.set(key,links.length);links.push(entry);
 },get links(){return links;},get truncated(){return truncated;}};
}
function inertHtmlText(value,linkCollector=null,coverage=null){
 const html=trimBytes(value),lower=html.toLowerCase();let text='',cursor=0,anchor=null,finished=null,quoted=false;
 const finishAnchor=()=>{
  if(anchor&&linkCollector)finished={...anchor,end:text.length};
  anchor=null;
 };
 // The next anchor ends the previous label's adjacent text. Never look
 // through quoted correspondence or another job card to infer its city.
 const flushAnchor=()=>{
  if(!finished)return;
  linkCollector.add(finished.href,text.slice(finished.start,finished.end),finished.quoted,text.slice(finished.end,finished.end+320));
  finished=null;
 };
 // A single forward scan avoids repeated regex searches on malformed mail
 // containing thousands of unclosed tags. Attributes never become body text.
 while(cursor<html.length){
  const start=html.indexOf('<',cursor);if(start<0){text+=html.slice(cursor);break;}
  text+=html.slice(cursor,start);let end=start+1,quote=null;
  for(;end<html.length;end++){const char=html[end];if(quote){if(char===quote)quote=null;}else if(char==='"'||char==="'")quote=char;else if(char==='>')break;}
  if(end>=html.length)break;
  const rawTag=html.slice(start+1,end).trim(),tag=lower.slice(start+1,end).trim(),name=tag.match(/^\/?([a-z][a-z0-9-]*)\b/)?.[1],closing=tag.startsWith('/');
  if(!closing&&(name==='script'||name==='style')){
   let stop=lower.indexOf('</'+name,end+1);while(stop>=0&&!/[\s/>]/.test(lower[stop+name.length+2]||''))stop=lower.indexOf('</'+name,stop+name.length+2);if(stop<0)break;
   const stopEnd=html.indexOf('>',stop+name.length+2);if(stopEnd<0)break;cursor=stopEnd+1;continue;
  }
  if(!quoted&&!closing&&(name==='blockquote'||name==='div'&&/\bclass\s*=\s*["'][^"']*\bgmail_quote\b/.test(tag))){
   finishAnchor();flushAnchor();text+='\nOn earlier correspondence wrote:\n';quoted=true;
  }
  if(name==='a'){
   finishAnchor();
   if(!closing){
    flushAnchor();
    const href=rawTag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    if(href)anchor={href:href[1]??href[2]??href[3],start:text.length,quoted};
   }
  }
  if(name==='br'||name==='hr'||closing&&['p','div','li','tr'].includes(name))text+='\n';
  cursor=end+1;
 }
 finishAnchor();flushAnchor();const decoded=decodeHtmlEntities(text);if(coverage&&new TextEncoder().encode(decoded).length>MAX_BODY)coverage.mimeLimited=true;return trimBytes(decoded).trim();
}
export function extractEmails(text){
 const emails=new Set();
 // Check bounded tokens only: long non-email body text must not induce regex
 // backtracking on every character, especially on the free Worker CPU budget.
 for(const token of String(text).split(/\s+/)){
  if(!token.includes('@')||token.length>512)continue;
  for(const email of token.match(/[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?\.[a-zA-Z]{2,}/g)||[]){emails.add(email.toLowerCase());if(emails.size>=50)return [...emails];}
 }
 return [...emails];
}
function latestReply(text){
 const lines=String(text).split(/\r?\n/),current=[];let excludedHistory=false,excludedSignature=false;
 for(let i=0;i<lines.length;i++){
  const line=lines[i],trimmed=line.trim();
  if(/^>/.test(trimmed)){excludedHistory=true;continue;}
  // Gmail/Apple/Outlook reply boundaries; do not treat a correspondent's old
  // words, the applicant's original pitch or a forwarded thread as new intent.
  const wrappedReplyHeader=/^On\s/i.test(trimmed)&&[1,2,3].some(count=>/^On\s.{1,750}\bwrote:\s*$/i.test(lines.slice(i,i+count).join(' ').slice(0,800).trim()));
  if(wrappedReplyHeader||/^On\s.{1,750}\bwrote:\s*$/i.test(trimmed)||/^(?:-{2,}\s*(?:Original Message|Forwarded message)\s*-*|Begin forwarded message:|_{5,})$/i.test(trimmed)||(/^From:\s/i.test(trimmed)&&lines.slice(i+1,i+5).some(v=>/^(?:Sent|Date|To|Subject):\s/i.test(v.trim())))){
   excludedHistory=true;break;
  }
  if(/^--\s*$/.test(trimmed)||/^(?:sent from my (?:iphone|ipad|android)|get outlook for\b)/i.test(trimmed)||(/^(?:kind regards|best regards|regards|sincerely|yours sincerely|yours faithfully|best wishes)[,!]?$/i.test(trimmed)&&current.some(v=>v.trim()))){excludedSignature=true;break;}
  current.push(line);
 }
 return {text:current.join('\n'),excludedHistory,excludedSignature};
}
export function rankMessage(text,direction='received'){
 if(direction==='sent')return {priority:'weak',reasons:['outbound_message_not_an_employer_response']};
 const current=latestReply(text),lower=current.text.toLowerCase();
 const explained=(priority,reasons)=>({priority,reasons:[...reasons,...(current.excludedHistory?['quoted_history_excluded_from_analysis']:[]),...(current.excludedSignature?['signature_excluded_from_analysis']:[]),'rule_based_review_required']});
 const rejection=/\b(not interested|no (?:current )?(?:vacanc(?:y|ies)|positions|openings)|unsuccessful|unfortunately|we regret|cannot (?:offer|provide|sponsor)|unable to (?:offer|provide|sponsor|proceed)|not able to (?:offer|provide|sponsor)|do not (?:offer|provide|sponsor)|not (?:offer(?:ing)?|provid(?:e|ing)) (?:visa )?sponsor)/;
 const negatedInvitation=/\b(?:unable to|not able to|cannot|can't|can not|will not|won't|do not|don't|not)\s+(?:[a-z]+\s+){0,3}(?:interview(?:ing)?|offer(?:ing)?|arrange|schedule|book|call|sponsor|proceed)\b|\b(?:interview|call|meeting|job offer)\s+(?:is |are )?(?:not (?:possible|available|offered)|unavailable)\b|\bno\s+(?:interview|job offer|call|meeting)\b/;
 if(rejection.test(lower)||negatedInvitation.test(lower)||UNAVAILABLE_SUPPORT.test(lower))return explained('weak',['rejection_or_unavailable_position_signal']);
 const strong=[['interview',/\binterview\b/],['offer',/\b(?:job offer|offer of employment|employment offer)\b/],['call',/\b(?:arrange|schedule|book) (?:a |an )?(?:call|meeting)\b/],['sponsorship',/\bsponsorship (?:is )?available\b/],['supervision',/\bsupervision (?:is )?available\b/]].filter(([,pattern])=>pattern.test(lower)).map(([name])=>name);
 if(strong.length)return explained('strong',strong.map(v=>'positive_'+v+'_signal'));
 if(/\b(application (?:received|under review)|review (?:your|the) application|send (?:us )?(?:your )?(?:cv|resume)|further information|more information)\b/.test(lower))return explained('medium',['application_or_information_request_signal']);
 return explained('weak',['no_explicit_positive_signal']);
}

// Migrate only the cached false positives affected by the new availability rule.
// Most reads reuse their persisted classification; no new provider read or write.
export function refreshCachedReplyRank(message,rank=rankMessage){
 if(message?.priority!=='strong')return message;
 const text=String(message.subject||'')+'\n'+String(message.plainBody||message.snippet||'').slice(0,8000);
 if(!UNAVAILABLE_SUPPORT.test(text))return message;
 // A suspect phrase in quoted history is not current intent. Keep the same
 // latest-reply/signature exclusion used for newly received messages.
 return {...message,...rank(text,message.direction)};
}
const CONSUMER_MAIL_DOMAINS=new Set(['gmail.com','googlemail.com','yahoo.com','yahoo.co.uk','outlook.com','hotmail.com','live.com','icloud.com','aol.com']);
const PROJECT_QUERY='{PESCI AHPRA AMC RACP RACGP ACRRM "medical registration" "medical officer" "general practitioner" "physician" "registrar" "clinical fellowship" "visa sponsorship" "PhD" "scholarship" "research grant" "medical conference" "clinical research" "IELTS" "OET"} -in:spam -in:trash';
const PROJECT_TOPICS=new Set(['registration','migration','career','study','language','development','application','known_source','pesci','supervision','funding','research']);
export function classifyProjectMessage(message,{matchedEmails=[],matchedDomains=[]}={}){
 const current=latestReply((message.plainBody||message.snippet||'').slice(0,8000));
 const text=(String(message.subject||'')+'\n'+current.text).toLowerCase();
 const emails=extractEmails(String(message.from||'')+' '+String(message.replyTo||''));
 const emailSet=new Set(matchedEmails),domainSet=new Set(matchedDomains);
 const knownEmail=emails.some(email=>emailSet.has(email)),knownDomain=emails.some(email=>domainSet.has(email.split('@')[1]));
 const reasons=[],categories=[];let score=0;
 const add=(category,reason,points)=>{categories.push(category);reasons.push(reason);score+=points;};
 if(/\b(pesci|ahpra|racgp|acrrm|racp|amc\s*(?:mcq|exam|assessment)|medical (?:registration|board)|international medical graduate|limited registration|general registration)\b/.test(text))add('registration','medical_registration_or_assessment',70);
 if(/\b(visa|immigration|sponsorship|subclass\s*(?:482|186|494|189|190|491))\b/.test(text)&&/\b(australia|australian|medical|doctor|physician|job|employment|visa|immigration)\b/.test(text))add('migration','migration_or_sponsorship',45);
 const health=/\b(medic(?:al|ine)|clinical|doctor|physician|hospital|clinic|healthcare|health care|registrar|general practitioner|rural health|nurs(?:e|ing))\b/.test(text);
 const career=/\b(job|vacanc(?:y|ies)|recruit(?:ment|er|ing)?|employment|position|career|interview|application|curriculum vitae|resume|supervis(?:ion|or)|fellowship)\b/.test(text);
 if(health&&career)add('career','medical_career_or_supervision',55);
 if(/\b(phd|doctoral|postgraduate research|scholarship|studentship|research (?:grant|funding|fellowship|degree)|graduate research|research training program|rtp scholarship)\b/.test(text))add('study','research_study_or_funding',55);
 if(/\b(ielts|oet|pte academic|english (?:language|test|exam)|pesci (?:course|practice))\b/.test(text))add('language','language_or_exam_preparation',45);
 if(health&&/\b(congress|conference|webinar|workshop|course|cme|cpd|continuing professional|training|systematic review|meta-analysis|clinical audit)\b/.test(text))add('development','medical_learning_or_scientific_event',45);
 const simpleInvite=/\b(interview invitation|schedule (?:an? )?(?:interview|call|meeting)|arrange (?:an? )?(?:interview|call|meeting)|application (?:received|under review)|send (?:us )?(?:your )?(?:cv|resume))\b/.test(text)||(/^\s*(?:re:\s*)?interview(?: invitation)?\b/.test(String(message.subject||'').toLowerCase()));
 if(simpleInvite&&!categories.includes('career'))add('application','application_process_requires_context_review',35);
 if(knownEmail||knownDomain)add('known_source',knownEmail?'sender_matches_imported_clinic_email':'sender_matches_imported_clinic_website_domain',55);
 const retail=/\b(coupon|discount|black friday|flash sale|order confirmation|payment receipt|shopping|promo code|your purchase|one.time password|verification code|security alert|password reset)\b/.test(text);
 if(retail&&!categories.some(category=>['registration','study','migration','career','application','development','language'].includes(category))){score=0;reasons.push('unrelated_transactional_or_retail_content');}
 const related=score>=35;
 const special=related&&((message.labels||[]).some(label=>['STARRED','IMPORTANT'].includes(label))||message.priority==='strong'||/\b(deadline|closing date|action required|offer of employment|job offer|interview invitation)\b/.test(text));
 const topics=new Set(categories);
 // Topic labels describe the reviewed current text, never an offer/eligibility claim.
 if(/\bpesci\b/.test(text))topics.add('pesci');
 if(/\b(supervis(?:ion|or)|level\s*1|level\s*one)\b/.test(text))topics.add('supervision');
 if(/\b(scholarship|studentship|stipend|tuition waiver|research grant|research funding|funded phd|funding)\b/.test(text))topics.add('funding');
 if(/\b(research|phd|doctoral|publication|systematic review|meta-analysis|clinical audit)\b/.test(text))topics.add('research');
 return {related,score:Math.min(score,100),special,topics:[...topics],categories:[...new Set(categories)],reasons:reasons.length?reasons:['no_project_signal_in_reviewed_content'],sourceMatch:knownEmail?'email':knownDomain?'website_domain':null,reviewRequired:true,method:'rule_based_content_and_imported_sender_match'};
}
async function matchedClinicSenders(context,messages){
 if(typeof context.rest!=='function')return {matchedEmails:[],matchedDomains:[],status:'not_available'};
 const emails=[...new Set(messages.flatMap(m=>extractEmails(String(m.from||'')+' '+String(m.replyTo||''))).filter(e=>/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e)))].slice(0,100);
 const domains=[...new Set(emails.map(email=>email.split('@')[1]).filter(domain=>!CONSUMER_MAIL_DOMAINS.has(domain)))].slice(0,8);
 if(!emails.length)return {matchedEmails:[],matchedDomains:[],status:'no_sender_candidates'};
 const clauses=['data->>email.in.('+emails.map(e=>'"'+e+'"').join(',')+')',...domains.map(d=>'data->>website.ilike.*'+d+'*')];
 try{
  const rows=await context.rest('immi_clinics','?select=data&limit=300&or='+encodeURIComponent('('+clauses.join(',')+')'));
  const foundEmails=new Set(),foundDomains=new Set();
  for(const row of rows||[]){const clinic=row.data||{},email=String(clinic.email||'').toLowerCase();if(emails.includes(email))foundEmails.add(email);let website;try{website=new URL(/^https?:\/\//i.test(clinic.website||'')?clinic.website:'https://'+clinic.website);}catch{}if(website){const host=website.hostname.toLowerCase().replace(/^www\./,'');for(const domain of domains)if(host===domain||host.endsWith('.'+domain)||domain.endsWith('.'+host))foundDomains.add(domain);}}
  return {matchedEmails:[...foundEmails],matchedDomains:[...foundDomains],status:'bounded_sender_lookup',candidateEmails:emails.length,candidateDomains:domains.length};
 }catch{return {matchedEmails:[],matchedDomains:[],status:'lookup_unavailable_content_analysis_only'};}
}
export function normalizeMessage(raw){
 if(!gmailId(raw?.id))throw new MailError(502,'invalid_gmail_response');
 const labels=Array.isArray(raw.labelIds)?raw.labelIds.filter(v=>typeof v==='string').slice(0,50):[];
 const direction=labels.includes('SENT')?'sent':'received';
 const bodyCoverage={plainBytes:0,htmlBytes:0,mimeLimited:false},linkCollector=mailLinks(),from=header(raw.payload,'from'), subject=header(raw.payload,'subject'), originalPlain=plainParts(raw.payload,0,bodyCoverage).trim(), htmlText=inertHtmlText(htmlParts(raw.payload,0,bodyCoverage),linkCollector,bodyCoverage),plainBody=originalPlain||htmlText,bodyTruncated=bodyCoverage.mimeLimited||(originalPlain?bodyCoverage.plainBytes:bodyCoverage.htmlBytes)>MAX_BODY;
 const currentBody=latestReply(plainBody).text;
 for(const match of plainBody.matchAll(/https?:\/\/[^\s<>"']{1,2000}/g))linkCollector.add(match[0].replace(/[),.;!?\]]+$/,''),'',!currentBody.includes(match[0]));
 const originalId=header(raw.payload,'message-id').trim();
 const rfcMessageId=/^<[^<>\s@]+@[^<>\s@]+>$/.test(originalId)?originalId:null;
 const dateNumber=Number(raw.internalDate)||Date.parse(header(raw.payload,'date'))||0;
 const safeDate=Number.isFinite(dateNumber)&&dateNumber>0&&dateNumber<8640000000000000?dateNumber:0;
 const snippet=trimBytes(clean(raw.snippet).replace(/<[^>]*>/g,''),2000);
 return {rfcMessageId,replyTo:header(raw.payload,'reply-to'),to:header(raw.payload,'to'),cc:header(raw.payload,'cc'),bcc:header(raw.payload,'bcc'),id:raw.id,threadId:gmailId(raw.threadId)?raw.threadId:raw.id,from,subject,date:safeDate?new Date(safeDate).toISOString():null,dateTimestamp:safeDate,snippet,plainBody,hasPlainBody:!!plainBody,bodySource:originalPlain?'text_plain':plainBody?'html_as_inert_text':'snippet_only',bodyTruncated,bodyAnalysisByteLimit:MAX_BODY,links:linkCollector.links,linksTruncated:linkCollector.truncated,labels,direction,...rankMessage(subject+'\n'+(plainBody||snippet),direction),extractedEmails:extractEmails(from+'\n'+header(raw.payload,'reply-to')+'\n'+plainBody)};
}
async function googleJson(fetcher,accessToken,path,recovery=null){
 const read=async()=>{try{return await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/'+path,{headers:{Authorization:'Bearer '+(recovery?.access.accessToken||accessToken)},signal:AbortSignal.timeout(12000),redirect:'manual'});}catch{throw new MailError(502,'gmail_unavailable');}};
 let response=await read();
 // Retry only this rejected provider GET, once for the whole mailbox operation.
 // Never restart synchronization, repeat a cache write or borrow another slot.
 if(response.status===401&&recovery&&!recovery.refreshed){
  await response.body?.cancel();recovery.refreshed=true;
  const renewed=await recovery.accessProvider(recovery.env,recovery.owner,fetcher,{forceRefresh:true,rejectedAccessToken:recovery.access.accessToken});
  if(renewed.subject!==recovery.access.subject)throw new MailError(409,'connection_changed');
  requireReadScope(renewed);recovery.access=renewed;response=await read();
 }
 if(response.redirected||response.status>=300&&response.status<400){await response.body?.cancel();throw new MailError(502,'gmail_redirect_rejected');}
 if(response.status===404)throw new MailError(404,'gmail_not_found');
 if(!response.ok)throw new MailError(response.status===429?429:response.status===401?401:response.status===403?403:502,response.status===401?'reconnect_required':response.status===403?'gmail_scope_or_api_required':response.status===429?'gmail_rate_limited':'gmail_unavailable');
 const length=Number(response.headers.get('content-length')||0);if(length>MAX_RESPONSE)throw new MailError(502,'gmail_response_too_large');
 const reader=response.body?.getReader();let text='';
 if(reader){let size=0;const decoder=new TextDecoder();while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE){await reader.cancel();throw new MailError(502,'gmail_response_too_large');}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}else text=await response.text();
 try{return JSON.parse(text);}catch{throw new MailError(502,'invalid_gmail_response');}
}
// Shared GET-only provider adapter; it preserves bounded bodies and the single
// rejected-token refresh without restarting the enclosing mailbox operation.
export {googleJson as readGoogleMailJson};
const row=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
function pendingIds(raw){let values;try{values=JSON.parse(raw||'[]');}catch{throw new MailError(409,'invalid_sync_state');}if(!Array.isArray(values)||values.length>MAX_PENDING||values.some(v=>!gmailId(v)))throw new MailError(409,'invalid_sync_state');return values;}
async function readPayload(request){if(Number(request.headers.get('content-length')||0)>2000)throw new MailError(413,'payload_too_large');const raw=await request.text();if(raw.length>2000)throw new MailError(413,'payload_too_large');if(!raw)return {};let parsed;try{parsed=JSON.parse(raw);}catch{throw new MailError(400,'invalid_json');}if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new MailError(400,'object_required');return parsed;}
async function syncMailbox(db,owner,subject,accessToken,fetcher,reset,recovery){
 await run(db,'INSERT OR IGNORE INTO google_mail_sync(owner_id,google_sub) VALUES (?,?)',owner,subject);
 const now=Date.now(),lock=crypto.randomUUID();
 const acquired=await run(db,'UPDATE google_mail_sync SET lock_token=?,lock_until=? WHERE owner_id=? AND google_sub=? AND lock_until<?',lock,now+300000,owner,subject,now);
 if(!acquired.meta?.changes)throw new MailError(409,'sync_in_progress');
 try{
  const state=await row(db,'SELECT * FROM google_mail_sync WHERE owner_id=? AND google_sub=?',owner,subject);
  let ids=reset?[]:pendingIds(state.pending_ids),historyId=reset?null:state.history_id,pageToken=reset?null:state.page_token,targetHistory=reset?null:state.pending_history_id;
  let coverage=state.coverage,deleted=0,resetUsed=false;
  if(!historyId){
   const profile=await googleJson(fetcher,accessToken,'profile',recovery);
   if(typeof profile.historyId!=='string'||!/^\d+$/.test(profile.historyId))throw new MailError(502,'invalid_gmail_response');
   const list=await googleJson(fetcher,accessToken,'messages?maxResults=20&q='+encodeURIComponent(PROJECT_QUERY),recovery);
   ids=[...new Set((list.messages||[]).map(v=>v.id).filter(gmailId))].slice(0,20);historyId=profile.historyId;pageToken=null;targetHistory=null;coverage='project_recent20_initial_then_incremental';resetUsed=reset;
  }else if(!ids.length){
   let history;
   try{history=await googleJson(fetcher,accessToken,'history?startHistoryId='+encodeURIComponent(historyId)+'&maxResults=20'+(pageToken?'&pageToken='+encodeURIComponent(pageToken):''),recovery);}
   catch(error){if(error.code==='gmail_not_found'){
    await run(db,'UPDATE google_mail_sync SET history_id=NULL,page_token=NULL,pending_ids=\'[]\',pending_history_id=NULL,coverage=? WHERE owner_id=? AND google_sub=?','history_expired_reset_required',owner,subject);
    throw new MailError(409,'history_expired_retry_sync');
   }throw error;}
   const candidates=new Set(),deletedIds=new Set();
   for(const item of (history.history||[]).slice(0,20)){
    for(const message of item.messages||[])if(gmailId(message.id))candidates.add(message.id);
    for(const type of ['messagesAdded','labelsAdded','labelsRemoved'])for(const change of item[type]||[])if(gmailId(change.message?.id))candidates.add(change.message.id);
    for(const change of item.messagesDeleted||[])if(gmailId(change.message?.id))deletedIds.add(change.message.id);
   }
   if(candidates.size>MAX_PENDING||deletedIds.size>MAX_PENDING)throw new MailError(409,'sync_volume_limit_reset_required');
   for(const id of deletedIds){await run(db,'DELETE FROM google_mail_messages WHERE owner_id=? AND google_sub=? AND gmail_id=?',owner,subject,id);candidates.delete(id);deleted++;}
   ids=[...candidates];pageToken=typeof history.nextPageToken==='string'?history.nextPageToken:null;targetHistory=history.historyId||historyId;
   if(!/^\d+$/.test(targetHistory)||pageToken?.length>2000)throw new MailError(502,'invalid_gmail_response');
  }
  let synced=0;
  for(const id of ids.slice(0,20)){
   try{
    const message=normalizeMessage(await googleJson(fetcher,accessToken,'messages/'+encodeURIComponent(id)+'?format=full',recovery));
    await run(db,'INSERT INTO google_mail_messages(owner_id,google_sub,gmail_id,thread_id,message_date,priority,data,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(owner_id,google_sub,gmail_id) DO UPDATE SET thread_id=excluded.thread_id,message_date=excluded.message_date,priority=excluded.priority,data=excluded.data,updated_at=excluded.updated_at',owner,subject,message.id,message.threadId,message.dateTimestamp,message.priority,JSON.stringify(message),Date.now());synced++;
   }catch(error){if(error.code==='gmail_not_found'){await run(db,'DELETE FROM google_mail_messages WHERE owner_id=? AND google_sub=? AND gmail_id=?',owner,subject,id);deleted++;}else throw error;}
  }
  const remaining=ids.slice(20);
  if(!remaining.length&&!pageToken&&targetHistory){historyId=targetHistory;targetHistory=null;}
  await run(db,'UPDATE google_mail_sync SET history_id=?,page_token=?,pending_ids=?,pending_history_id=?,last_synced_at=?,coverage=? WHERE owner_id=? AND google_sub=? AND lock_token=?',historyId,pageToken,JSON.stringify(remaining),targetHistory,Date.now(),coverage,owner,subject,lock);
  return {synced,deleted,pendingCount:remaining.length,moreHistory:!!pageToken,coverage,resetUsed,sendingEnabled:false};
 }finally{await run(db,'UPDATE google_mail_sync SET lock_token=NULL,lock_until=0 WHERE owner_id=? AND google_sub=? AND lock_token=?',owner,subject,lock);}
}
async function searchOlderProjectMessages(db,owner,subject,accessToken,fetcher,restart,recovery){
 await run(db,'INSERT OR IGNORE INTO google_mail_project_search(owner_id,google_sub) VALUES (?,?)',owner,subject);
 const now=Date.now(),lock=crypto.randomUUID();
 const acquired=await run(db,'UPDATE google_mail_project_search SET lock_token=?,lock_until=? WHERE owner_id=? AND google_sub=? AND lock_until<?',lock,now+300000,owner,subject,now);
 if(!acquired.meta?.changes)throw new MailError(409,'sync_in_progress');
 try{
  const state=await row(db,'SELECT * FROM google_mail_project_search WHERE owner_id=? AND google_sub=?',owner,subject);
  if(state.completed&&!restart)return {synced:0,completed:true,scannedCount:state.scanned_count,more:false,note:'جست‌وجوی محدود قبلی به پایان نتایج Gmail رسیده است؛ این نتیجه تأیید کامل‌بودن تشخیص ارتباط نیست.'};
  const pageToken=restart?null:state.page_token;
  if(pageToken&&(typeof pageToken!=='string'||pageToken.length>2000))throw new MailError(409,'invalid_sync_state');
  const list=await googleJson(fetcher,accessToken,'messages?maxResults=20&q='+encodeURIComponent(PROJECT_QUERY)+(pageToken?'&pageToken='+encodeURIComponent(pageToken):''),recovery);
  if(list.messages!==undefined&&!Array.isArray(list.messages))throw new MailError(502,'invalid_gmail_response');
  const ids=[...new Set((list.messages||[]).map(v=>v.id).filter(gmailId))].slice(0,20);
  const next=typeof list.nextPageToken==='string'?list.nextPageToken:null;if(next?.length>2000)throw new MailError(502,'invalid_gmail_response');
  let synced=0;
  for(const id of ids){try{const message=normalizeMessage(await googleJson(fetcher,accessToken,'messages/'+encodeURIComponent(id)+'?format=full',recovery));await run(db,'INSERT INTO google_mail_messages(owner_id,google_sub,gmail_id,thread_id,message_date,priority,data,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(owner_id,google_sub,gmail_id) DO UPDATE SET thread_id=excluded.thread_id,message_date=excluded.message_date,priority=excluded.priority,data=excluded.data,updated_at=excluded.updated_at',owner,subject,message.id,message.threadId,message.dateTimestamp,message.priority,JSON.stringify(message),Date.now());synced++;}catch(error){if(error.code!=='gmail_not_found')throw error;}}
  const scannedCount=(restart?0:state.scanned_count)+ids.length;
  await run(db,'UPDATE google_mail_project_search SET page_token=?,completed=?,scanned_count=?,last_synced_at=? WHERE owner_id=? AND google_sub=? AND lock_token=?',next,next?0:1,scannedCount,Date.now(),owner,subject,lock);
  return {synced,completed:!next,more:!!next,scannedCount,note:next?'یک صفحهٔ محدود از جست‌وجوی مکاتبات مرتبط بررسی شد؛ ادامه با درخواست بعدی انجام می‌شود.':'این جست‌وجوی کلیدواژه‌ای به پایان نتایج رسید؛ ممکن است پیام مرتبطی خارج از کلیدواژه‌ها وجود داشته باشد.',querySource:'fixed_project_keywords',sendingEnabled:false};
 }finally{await run(db,'UPDATE google_mail_project_search SET lock_token=NULL,lock_until=0 WHERE owner_id=? AND google_sub=? AND lock_token=?',owner,subject,lock);}
}
export async function handleGoogleMailRequest(request,env,context,fetcher=fetch,accessProvider=getGoogleAccess){
 try{
  const url=new URL(request.url);
  if(!['/api/google/mail/messages','/api/google/mail/sync','/api/google/mail/project-search','/api/google/mail/extract-contact'].includes(url.pathname))return null;
  if(!context?.userId||!['arash','amir'].includes(context.profileId))throw new MailError(403,'workspace_required');
  if(!env.GOOGLE_DB)throw new MailError(503,'google_storage_required');
  const profile=url.searchParams.get('profile');if(profile&&profile!==context.profileId)throw new MailError(403,'profile_access_denied');
  if(request.method!=='GET'&&request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)throw new MailError(403,'origin_rejected');
  const access=await accessProvider(env,context.userId,fetcher);
  requireReadScope(access);
  const db=env.GOOGLE_DB,owner=context.userId,subject=access.subject;
  const recovery={env,owner,access,accessProvider,refreshed:false};
  if(!subject||!access.accessToken)throw new MailError(401,'reconnect_required');
  if(request.method==='GET'&&url.pathname==='/api/google/mail/messages'){
   const priority=url.searchParams.get('priority')||'all',q=(url.searchParams.get('q')||'').trim().toLowerCase(),scope=url.searchParams.get('scope')||'project',order=url.searchParams.get('order')||'relevant',topic=url.searchParams.get('topic')||'all';
   if(!['all','strong','medium','weak'].includes(priority)||q.length>200||!['project','all'].includes(scope)||!['recent_relevant','relevant','newest','special'].includes(order)||(topic!=='all'&&!PROJECT_TOPICS.has(topic)))throw new MailError(400,'invalid_filter');
   const limit=Number(url.searchParams.get('limit')||50),offset=Number(url.searchParams.get('offset')||0);
   if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>10000)throw new MailError(400,'invalid_pagination');
   // Owner and verified Google subject are mandatory. Relevance examines a bounded
   // recent cache window, never silently scans all imported contacts or all Gmail.
   const result=await db.prepare("SELECT data FROM google_mail_messages WHERE owner_id=? AND google_sub=? AND (?='' OR instr(lower(data),?)>0) ORDER BY message_date DESC LIMIT 500").bind(owner,subject,q,q).all();
   // Apply the current rules to already cached messages too. Filtering on the
   // persisted priority first would retain old false positives indefinitely.
   const cached=(result.results||[]).map(r=>refreshCachedReplyRank(JSON.parse(r.data))),matches=await matchedClinicSenders(context,cached);
   const reviewed=cached.map(message=>({...message,projectRelevance:classifyProjectMessage(message,matches)}));
   const filtered=reviewed.filter(message=>(priority==='all'||message.priority===priority)&&(scope==='all'||message.projectRelevance.related)&&(topic==='all'||message.projectRelevance.topics.includes(topic)));
   const byDate=(a,b)=>b.dateTimestamp-a.dateTimestamp||a.id.localeCompare(b.id);
   const byRelevance=(a,b)=>b.projectRelevance.score-a.projectRelevance.score||byDate(a,b);
   const relevanceTier=message=>{
    if(!message.projectRelevance.related)return 0;
    if(message.reasons?.includes('rejection_or_unavailable_position_signal'))return 1;
    return message.priority==='strong'||message.projectRelevance.score>=70?2:1;
   };
   const orders={
    recent_relevant:(a,b)=>relevanceTier(b)-relevanceTier(a)||byDate(a,b),
    relevant:byRelevance,
    newest:byDate,
    special:(a,b)=>Number(b.projectRelevance.special)-Number(a.projectRelevance.special)||byRelevance(a,b),
   };
   filtered.sort(orders[order]);
   const state=await row(db,'SELECT last_synced_at,coverage,pending_ids,page_token FROM google_mail_sync WHERE owner_id=? AND google_sub=?',owner,subject);
   return json({messages:filtered.slice(offset,offset+limit),sync:{lastSyncedAt:state?.last_synced_at?new Date(state.last_synced_at).toISOString():null,coverage:state?.coverage||'not_synced',pendingCount:pendingIds(state?.pending_ids).length,moreHistory:!!state?.page_token},analysis:'rule_based',scope,order,topic,reviewedCacheWindow:cached.length,cacheWindowLimit:500,matchedWithinWindow:filtered.length,more:offset+limit<filtered.length,sourceMatching:{status:matches.status,candidateEmails:matches.candidateEmails||0,candidateDomains:matches.candidateDomains||0},sendingEnabled:false,limit,offset});
  }
  if(request.method==='POST'&&url.pathname==='/api/google/mail/project-search'){
   const body=await readPayload(request);if(Object.keys(body).some(k=>k!=='restart')||('restart'in body&&typeof body.restart!=='boolean'))throw new MailError(400,'invalid_sync_payload');
   return json(await searchOlderProjectMessages(db,owner,subject,access.accessToken,fetcher,body.restart===true,recovery));
  }
  if(request.method==='POST'&&url.pathname==='/api/google/mail/sync'){
   const body=await readPayload(request);if(Object.keys(body).some(k=>k!=='reset')||('reset'in body&&typeof body.reset!=='boolean'))throw new MailError(400,'invalid_sync_payload');
   return json(await syncMailbox(db,owner,subject,access.accessToken,fetcher,body.reset===true,recovery));
  }
  if(request.method==='POST'&&url.pathname==='/api/google/mail/extract-contact'){
   const body=await readPayload(request);if(!gmailId(body.id))throw new MailError(400,'message_id_required');
   const message=await row(db,'SELECT data FROM google_mail_messages WHERE owner_id=? AND google_sub=? AND gmail_id=?',owner,subject,body.id);
   if(!message)throw new MailError(404,'message_not_found');
   const data=JSON.parse(message.data);return json({messageId:data.id,emails:data.extractedEmails,scope:'private_mailbox_only',shared:false});
  }
  return null;
 }catch(error){const status=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:500;const known=/^[a-z_]{3,80}$/.test(error.code||'');return json({error:known?error.code:'mail_request_failed'},status);}
}

/** Derive reply routing only from this account's cached original message. */
export async function getOwnedMailReplyContext(env,userId,body,fetcher=fetch,accessProvider=getGoogleAccess){
 if(!env.GOOGLE_DB)throw new MailError(503,'google_storage_required');
 if(!userId||!body||!gmailId(body.messageId))throw new MailError(400,'message_id_required');
 const access=await accessProvider(env,userId,fetcher);requireReadScope(access);
 const found=await row(env.GOOGLE_DB,'SELECT data FROM google_mail_messages WHERE owner_id=? AND google_sub=? AND gmail_id=?',userId,access.subject,body.messageId);
 if(!found)throw new MailError(404,'message_not_found');
 const message=JSON.parse(found.data);
 if(message.direction==='sent')throw new MailError(400,'cannot_reply_to_outbound_message');
 if(!gmailId(message.threadId))throw new MailError(400,'invalid_reply_thread');
 const addresses=extractEmails(message.replyTo||message.from);
 if(addresses.length!==1)throw new MailError(400,'unambiguous_reply_address_required');
 const to=addresses[0];
 if((body.threadId!==undefined&&body.threadId!==message.threadId)||(body.to!==undefined&&(typeof body.to!=='string'||body.to.trim().toLowerCase()!==to)))throw new MailError(403,'reply_context_mismatch');
 return {messageId:message.id,threadId:message.threadId,to,subject:message.subject,rfcMessageId:message.rfcMessageId||null,googleSubject:access.subject};
}
