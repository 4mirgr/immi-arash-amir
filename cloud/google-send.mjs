import {storageFailureResponse} from './storage-read-budget.mjs';
import { getGoogleAccess, GoogleError } from './google-oauth.mjs';
import { createDocx } from './docx.mjs';
import { getOwnedMailReplyContext, MailError } from './google-mail.mjs';
import { getOwnedClinicFollowUpContext } from './clinic-correspondence.mjs';
import {getOwnedMailOpportunityContext,MailOpportunityError} from './mail-opportunities.mjs';
import {buildGpApplicationAttachments,buildGpApplicationCV,buildGpApplicationEmail,GP_APPLICATION_DOCUMENT_VERSION,GpMailDocumentError} from './gp-mail-documents.mjs';

const LIMIT = 20, MAX_MIME = 1400000, MAX_DRIVE_BYTES=1000000;
const DRIVE='https://www.googleapis.com/drive/v3/files/';
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.file';
const DRIVE_TYPES=new Map([['application/pdf','pdf'],['application/vnd.openxmlformats-officedocument.wordprocessingml.document','docx'],['text/plain','txt']]);
const encoder = new TextEncoder();
const EMAIL = /^[^\s@<>;,"\\]+@[^\s@<>;,"\\]+\.[^\s@<>;,"\\]+$/;
const CLINIC = /^cl_[a-f0-9]{20}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
class SendError extends Error { constructor(status,code) {super(code);this.status=status;this.code=code;} }
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const now=()=>new Date().toISOString();
const mailbox=value=>typeof value==='string'&&EMAIL.test(value.trim())?value.trim().toLowerCase():null;
function b64(bytes){let text='';for(let offset=0;offset<bytes.length;offset+=8192)text+=String.fromCharCode(...bytes.subarray(offset,offset+8192));return btoa(text);}
const utf8b64=value=>b64(encoder.encode(value));
const lines=value=>value.match(/.{1,76}/g)?.join('\r\n')||'';
async function hash(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))),v=>v.toString(16).padStart(2,'0')).join('');}
async function digestBytes(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',value)),v=>v.toString(16).padStart(2,'0')).join('');}
async function queueKey(env){try{const raw=Uint8Array.from(atob(env.GOOGLE_TOKEN_KEY),c=>c.charCodeAt(0));if(raw.length!==32)throw Error();return await crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']);}catch{throw new SendError(503,'queue_encryption_not_configured');}}
// Only retain editable text with an encrypted, scheduled application. It is
// part of the authenticated payload but never part of the submitted MIME.
// Older queue readers reject the additional segment instead of sending it.
const editableMarker='.editable-v1';
const publicMarker='.public-v1';
async function protectDriveMime(env,owner,raw,application=false,documents=null){
 const iv=crypto.getRandomValues(new Uint8Array(12)),kind=application?'application':'drive';
 const marker=application&&documents?editableMarker:'';
 const payload=encoder.encode(marker?raw+'\0'+JSON.stringify(documents):raw);
 if(payload.byteLength>1475000)throw new SendError(413,'mail_too_large');
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(kind+marker+'-mime:'+owner)},await queueKey(env),payload);
 return kind+'-v1.'+b64(iv)+'.'+b64(new Uint8Array(cipher))+marker;
}
async function readQueuedEnvelope(env,owner,value,application=false){
 // Public source queues are reserved for their own scheduler even before
 // mail_automation_jobs is linked. This marker never goes to Gmail.
 if(value.endsWith(publicMarker))value=value.slice(0,-publicMarker.length);
 if(application&&!value.startsWith('application-v1.'))throw new SendError(409,'attachment_integrity_failed');
 if(!value.startsWith('drive-v1.')&&!value.startsWith('application-v1.'))return {raw:value};
 const marker=value.endsWith(editableMarker)?editableMarker:'';
 const parts=(marker?value.slice(0,-marker.length):value).split('.');
 if(parts.length!==3)throw new SendError(409,'attachment_integrity_failed');
 try{
  const iv=Uint8Array.from(atob(parts[1]),c=>c.charCodeAt(0)),cipher=Uint8Array.from(atob(parts[2]),c=>c.charCodeAt(0));
  if(iv.length!==12)throw Error();
  const kind=parts[0]==='application-v1'?'application':'drive';
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode(kind+marker+'-mime:'+owner)},await queueKey(env),cipher);
  const text=new TextDecoder('utf-8',{fatal:true}).decode(data);
  if(!marker)return {raw:text};
  const end=text.indexOf('\0');
  if(!application||end<1)throw Error();
  const {practiceName,coverLetter}=JSON.parse(text.slice(end+1));
  if(!validText(practiceName,200)||!validText(coverLetter,50000))throw Error();
  return {raw:text.slice(0,end),documents:{practiceName,coverLetter}};
 }catch{throw new SendError(409,'attachment_integrity_failed');}
}
export async function queuedApplicationText(env,row){
 if(!row?.owner_id||!row.raw_mime?.endsWith(editableMarker)||!queuedApplicationAttachments(row.attachment_name))return null;
 return (await readQueuedEnvelope(env,row.owner_id,row.raw_mime,true)).documents||null;
}
// Read only the two MIME shapes emitted below. Attachments, encoded envelopes,
// and routing headers never become editable text on a scheduler response.
async function queuedMimeParts(env,row){
 if(!row?.owner_id||typeof row.raw_mime!=='string'||!row.raw_mime)return null;
 const {raw}=await readQueuedEnvelope(env,row.owner_id,row.raw_mime,Boolean(queuedApplicationAttachments(row.attachment_name)));
 const split=raw.indexOf('\r\n\r\n');
 if(split<0||split>8192)return null;
 return {headers:raw.slice(0,split),content:raw.slice(split+4)};
}
export async function queuedPlainText(env,row){
 const parts=await queuedMimeParts(env,row);
 if(!parts)return null;
 const header='Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64';
 const boundary=parts.headers.match(/\r\nContent-Type: multipart\/mixed; boundary="(immi_[0-9a-f]{32})"$/i)?.[1];
 let encoded=parts.content;
 if(boundary){
  const first='--'+boundary+'\r\n'+header+'\r\n\r\n';
  const end=encoded.indexOf('\r\n--'+boundary+'\r\n',first.length);
  if(!encoded.startsWith(first)||end<0)return null;
  encoded=encoded.slice(first.length,end);
 }else if(!parts.headers.endsWith('\r\n'+header))return null;
 if(!encoded||encoded.length>220000||/[^a-z0-9+/=\r\n]/i.test(encoded))return null;
 try{
  const value=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));
  return validText(value,50000)?value:null;
 }catch{return null;}
}
export async function queuedReplyMessageId(env,row){
 if(!row?.reply_thread_id)return null;
 const parts=await queuedMimeParts(env,row);
 const id=parts?.headers.match(/\r\nIn-Reply-To: (<[^<>@\s\x00-\x1f\x7f]+@[^<>@\s\x00-\x1f\x7f]+>)\r\nReferences: \1\r\n/)?.[1];
 return id&&id.length<=998?id:null;
}
async function driveBytes(response,max){if(Number(response.headers.get('content-length')||0)>max)throw new SendError(413,'drive_attachment_too_large');if(!response.body)throw new SendError(502,'drive_attachment_invalid_response');const reader=response.body.getReader(),chunks=[];let length=0;for(;;){const {value,done}=await reader.read();if(done)break;length+=value.length;if(length>max){await reader.cancel();throw new SendError(413,'drive_attachment_too_large');}chunks.push(value);}const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;}
async function driveResponse(fetcher,url,account){let response;try{response=await fetcher(url,{headers:{Authorization:'Bearer '+account.accessToken},redirect:'manual',signal:AbortSignal.timeout(15000)});}catch{throw new SendError(502,'drive_attachment_unavailable');}if(response.redirected||response.status>=300&&response.status<400){await response.body?.cancel();throw new SendError(502,'drive_attachment_redirect_rejected');}if(response.status===404)throw new SendError(404,'drive_attachment_not_found');if(response.status===401||response.status===403)throw new SendError(403,'drive_attachment_permission_required');if(!response.ok)throw new SendError(502,'drive_attachment_unavailable');return response;}
async function driveAttachment(env,context,payload,account,fetcher){
 if(context.mailbox==='secondary'||context.userId.endsWith(':secondary'))throw new SendError(403,'drive_attachment_primary_only');
 if(typeof payload.driveFileId!=='string'||!/^[-_A-Za-z0-9]{1,200}$/.test(payload.driveFileId))throw new SendError(400,'invalid_drive_selection');
 if(!account.scopes?.includes(DRIVE_SCOPE))throw new SendError(403,'drive_attachment_permission_required');
 const url=DRIVE+encodeURIComponent(payload.driveFileId),fields='id,name,mimeType,size,trashed,capabilities(canDownload)';
 const metaResponse=await driveResponse(fetcher,url+'?fields='+encodeURIComponent(fields),account);let metadata;try{metadata=JSON.parse(new TextDecoder().decode(await driveBytes(metaResponse,65536)));}catch(e){if(e instanceof SendError)throw e;throw new SendError(502,'drive_attachment_invalid_response');}
 const size=Number(metadata.size),extension=DRIVE_TYPES.get(metadata.mimeType);
 if(metadata.id!==payload.driveFileId||metadata.trashed===true||metadata.capabilities?.canDownload===false)throw new SendError(403,'drive_attachment_permission_required');
 if(!extension||typeof metadata.name!=='string'||!Number.isSafeInteger(size)||size<1)throw new SendError(400,'drive_attachment_type_not_supported');
 if(size>MAX_DRIVE_BYTES)throw new SendError(413,'drive_attachment_too_large');
 const bytes=await driveBytes(await driveResponse(fetcher,url+'?alt=media',account),MAX_DRIVE_BYTES);
 if(bytes.length!==size)throw new SendError(409,'drive_attachment_changed_review_required');
 if(extension==='pdf'&&new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-'||extension==='docx'&&!(bytes[0]===80&&bytes[1]===75&&bytes[2]===3&&bytes[3]===4))throw new SendError(400,'drive_attachment_invalid_content');
 if(extension==='txt'){try{if(new TextDecoder('utf-8',{fatal:true}).decode(bytes).includes('\0'))throw Error();}catch{throw new SendError(400,'drive_attachment_invalid_content');}}
 const base=metadata.name.replace(/\.(pdf|docx|txt)$/i,'').replace(/[^a-zA-Z0-9._-]/g,'_').replace(/^_+|_+$/g,'').slice(0,100)||'document',name=base+'.'+extension;
 const hashValue=await hash(JSON.stringify({name,mimeType:metadata.mimeType,digest:await digestBytes(bytes)}));
 if(payload.driveAttachmentHash!==undefined&&(typeof payload.driveAttachmentHash!=='string'||payload.driveAttachmentHash!==hashValue))throw new SendError(409,'drive_attachment_changed_review_required');
 const current=await getGoogleAccess(env,context.userId,fetcher);if(current.subject!==account.subject||current.email.toLowerCase()!==account.email.toLowerCase())throw new SendError(409,'drive_attachment_account_changed');
 return {name,mimeType:metadata.mimeType,bytes,hash:hashValue,size:bytes.length,source:'google_drive'};
}
function validText(value,limit){return typeof value==='string'&&value.trim()&&value.length<=limit;}
async function body(request){if(Number(request.headers.get('Content-Length')||0)>100000)throw new SendError(413,'payload_too_large');let value;const raw=await request.text();if(encoder.encode(raw).length>100000)throw new SendError(413,'payload_too_large');try{value=JSON.parse(raw);}catch{throw new SendError(400,'invalid_payload');}if(!value||Array.isArray(value)||typeof value!=='object')throw new SendError(400,'invalid_payload');return value;}
function dbFor(env){if(!env.GOOGLE_DB)throw new SendError(503,'google_storage_not_configured');return env.GOOGLE_DB;}
function stmt(db,sql,...args){return db.prepare(sql).bind(...args);}
async function all(db,sql,...args){return (await stmt(db,sql,...args).all()).results||[];}
function queuedApplicationAttachments(value){try{const files=JSON.parse(value);return Array.isArray(files)&&files.length===2&&files.every(file=>typeof file?.name==='string'&&file.name.length<=300&&file.mimeType==='application/pdf'&&/^[a-f0-9]{64}$/.test(file.hash)&&Number.isSafeInteger(file.size)&&file.size>0)?files:null;}catch{return null;}}
function publicItem(row){const attachments=queuedApplicationAttachments(row.attachment_name);return {id:row.id,recipient:row.recipient,sender:row.google_email,subject:row.subject,status:row.status,createdAt:row.created_at,attemptedAt:row.attempted_at||null,gmailMessageId:row.gmail_message_id||null,cvVersionId:row.cv_version_id||null,attachmentName:attachments?.[0]?.name||row.attachment_name||null,...(attachments?{attachments}:{}),replyThreadId:row.reply_thread_id||null,followUp:Boolean(row.follow_up_context),mailOpportunity:Boolean(row.mail_opportunity_context)};}
function priorContact(row){return {status:row.status==='sent'&&!row.gmail_message_id?'delivery_unknown':row.status,recordedAt:row.attempted_at||row.created_at};}
export function mailOpportunityPriorContactCode(receipt){return receipt?.status==='sent'?'mail_opportunity_already_sent':receipt?.status==='queued'?'mail_opportunity_pending_dispatch':'mail_opportunity_delivery_unknown';}
function rootOwner(context){return context.rootUserId||context.userId;}
async function dispatchScheduleGuard(env,context,rows){
 const db=dbFor(env),exists=await stmt(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='mail_scheduled_approvals' LIMIT 1").first();
 const trusted=context.scheduledApprovalId!==undefined;
 if(!exists){
  if(trusted||env.MAIL_SCHEDULER_ENABLED==='true'||rows.some(scheduledOnly))throw new SendError(503,'scheduler_storage_not_configured');
  return false;
 }
 if(trusted&&(!UUID.test(context.scheduledApprovalId)||env.MAIL_SCHEDULER_ENABLED!=='true'))throw new SendError(409,'scheduled_dispatch_not_authorized');
 for(const row of rows){
  if(row.status!=='queued')continue;
  const active=await all(db,"SELECT * FROM mail_scheduled_approvals WHERE queue_id=? AND status IN ('approved','sending') LIMIT 2",row.id);
  if(!trusted){if(active.length||scheduledOnly(row))throw new SendError(409,'scheduled_queue_requires_scheduler');continue;}
  const approval=active.length===1?active[0]:null,owner=rootOwner(context),mailbox=context.userId===owner?'primary':context.userId===owner+':secondary'?'secondary':null,at=Date.now();
  if(!approval||approval.id!==context.scheduledApprovalId||approval.owner_id!==owner||approval.profile_id!==context.profileId||approval.mailbox!==mailbox||context.mailbox!==mailbox||approval.status!=='sending'||approval.send_after>at||approval.expires_at<=at||approval.google_subject!==row.google_subject||approval.sender!==row.google_email||approval.recipient!==row.recipient||approval.cv_version_id!==(row.cv_version_id??'')||approval.consent_version!=='frozen_mail_v1')throw new SendError(409,'scheduled_dispatch_not_authorized');
 }
 return true;
}
function scheduledOnly(row){try{return JSON.parse(row.mail_opportunity_context)?.scheduledOnly===true;}catch{return false;}}
const scheduledSourceHash=source=>hash(JSON.stringify([source.sourceGmailId,source.sourceFingerprint,source.clinicName]));
const followUpAttempted="owner_id=? AND google_subject=? AND reply_thread_id=? AND follow_up_context IS NOT NULL AND status IN ('sending','sent','delivery_unknown')";
function validateContext(context){if(!context?.userId||!['arash','amir'].includes(context.profileId)||typeof context.rest!=='function')throw new SendError(403,'workspace_required');}
async function access(env,userId,fetcher){const value=await getGoogleAccess(env,userId,fetcher);if(!mailbox(value.email)||!value.subject||!value.scopes?.includes('https://www.googleapis.com/auth/gmail.send'))throw new SendError(403,'gmail_send_consent_required');return value;}
function encodedSubject(subject){
  const words=[];let part='';
  for(const char of subject){if(encoder.encode(part+char).length>42){words.push('=?UTF-8?B?'+utf8b64(part)+'?=');part='';}part+=char;}
  if(part)words.push('=?UTF-8?B?'+utf8b64(part)+'?=');return words.join('\r\n ');
}
function attachmentDisposition(name){
 if(/^[\x20-\x7e]+$/.test(name)&&!/["\\\r\n]/.test(name))return `Content-Disposition: attachment; filename="${name}"`;
 const fallback=name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[–—]/g,'-').replace(/[^a-zA-Z0-9 ._-]/g,'_').replace(/\.pdf$/i,'').slice(0,56)+'.pdf';
 const encoded=Array.from(encoder.encode(name),byte=>'%'+byte.toString(16).toUpperCase().padStart(2,'0'));
 const segments=[];for(let offset=0;offset<encoded.length;offset+=18)segments.push(encoded.slice(offset,offset+18).join(''));
 // Put the extended value first: clients that keep only the first filename
 // parameter still retain Unicode; older clients can use the ASCII fallback.
 return 'Content-Disposition: attachment;\r\n '+segments.map((segment,index)=>`filename*${index}*=${index===0?"UTF-8''":''}${segment}`).join(';\r\n ')+`;\r\n filename="${fallback}"`;
}
function mime({sender,recipient,subject,text,attachment,attachments,messageId,reply}){
  const headers=[`From: ${sender}`,`To: ${recipient}`,`Subject: ${encodedSubject(subject)}`,`Message-ID: <${messageId}@immi-mail.invalid>`,'MIME-Version: 1.0'];
  if(reply)headers.push(`In-Reply-To: ${reply.rfcMessageId}`,`References: ${reply.rfcMessageId}`);
  const files=attachments|| (attachment?[attachment]:[]);
  if(!files.length)return [...headers,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',lines(utf8b64(text)),''].join('\r\n');
  const boundary='immi_'+messageId.replaceAll('-','');
  return [...headers,`Content-Type: multipart/mixed; boundary="${boundary}"`,'',`--${boundary}`,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',lines(utf8b64(text)),...files.flatMap(file=>[`--${boundary}`,`Content-Type: ${file.mimeType||'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}`,attachmentDisposition(file.name),'Content-Transfer-Encoding: base64','',lines(b64(file.bytes))]),`--${boundary}--`,''].join('\r\n');
}
async function prepare(env,context,payload,fetcher){
  const allowed=['clinicIds','presetId','subject','body','cvVersionId','replyContext','followUpContext','mailOpportunityContext','driveFileId','driveAttachmentHash'];
  if(Object.keys(payload).some(key=>!allowed.includes(key)))throw new SendError(400,'unexpected_queue_field');
  if(payload.cvVersionId&&payload.driveFileId)throw new SendError(400,'select_one_attachment');
  if(payload.driveAttachmentHash!==undefined&&!payload.driveFileId)throw new SendError(400,'invalid_drive_selection');
  const followingUp=payload.followUpContext!==undefined;
  const privateOpportunity=payload.mailOpportunityContext!==undefined;
  const replying=payload.replyContext!==undefined||followingUp;
  const applicationDocuments=context.applicationDocuments;
  const gpApplication=applicationDocuments!==undefined;
  if(gpApplication){
    if(context.profileId!=='arash')throw new SendError(403,'gp_application_workspace_required');
    if(!applicationDocuments||typeof applicationDocuments!=='object'||Array.isArray(applicationDocuments)||Object.keys(applicationDocuments).some(key=>!['practiceName','coverLetter'].includes(key))||!validText(applicationDocuments.practiceName,200)||!validText(applicationDocuments.coverLetter,50000))throw new SendError(400,'invalid_gp_application_documents');
    if(replying||payload.driveFileId||!payload.cvVersionId)throw new SendError(400,'gp_application_owned_cv_required');
  }
  if(privateOpportunity&&(replying||payload.clinicIds!==undefined||payload.presetId!==undefined||payload.driveFileId!==undefined))throw new SendError(400,'select_one_application_context');
  if(followingUp&&payload.replyContext!==undefined)throw new SendError(400,'select_one_reply_context');
  const routing=followingUp?payload.followUpContext:payload.replyContext;
  if(replying){
    if(!routing||typeof routing!=='object'||Array.isArray(routing)||Object.keys(routing).some(key=>!['messageId','threadId','to'].includes(key))||payload.clinicIds!==undefined||payload.presetId!==undefined)throw new SendError(400,'invalid_reply_context');
  }else if(!privateOpportunity&&(!Array.isArray(payload.clinicIds)||payload.clinicIds.length<1||payload.clinicIds.length>200||payload.clinicIds.some(id=>typeof id!=='string'||!CLINIC.test(id))))throw new SendError(400,'invalid_clinic_selection');
  const account=await access(env,context.userId,fetcher), db=dbFor(env);
  // Trusted application adapters may pin the identity reviewed before queueing.
  if(context.expectedGoogleIdentity&&(account.subject!==context.expectedGoogleIdentity.subject||account.email.toLowerCase()!==context.expectedGoogleIdentity.email.toLowerCase()))throw new SendError(409,'google_account_changed');
  let reply=null;
  let mailOpportunity=null;
  if(privateOpportunity){
    mailOpportunity=await getOwnedMailOpportunityContext(env,context.userId,payload.mailOpportunityContext,fetcher);
    if(mailOpportunity.googleSubject!==account.subject)throw new SendError(409,'mail_opportunity_account_changed');
    if(typeof mailOpportunity.applicationKey!=='string'||!mailOpportunity.applicationKey||mailOpportunity.applicationKey.length>5000)throw new SendError(409,'mail_opportunity_source_key_required');
    if(context.profileId==='arash'&&!gpApplication)throw new SendError(400,'gp_application_documents_required');
    const expectedBody=gpApplication?(mailOpportunity.emailBody||buildGpApplicationEmail(mailOpportunity.mailEnvelope)):mailOpportunity.body;
    if(gpApplication&&(applicationDocuments.coverLetter!==mailOpportunity.body||applicationDocuments.practiceName!==mailOpportunity.mailEnvelope?.practiceName))throw new SendError(409,'mail_opportunity_draft_changed_review_required');
    if(payload.subject!==mailOpportunity.subject||payload.body!==expectedBody||payload.cvVersionId!==mailOpportunity.cvVersionId)throw new SendError(409,'mail_opportunity_draft_changed_review_required');
    if(!mailbox(mailOpportunity.to))throw new SendError(409,'mail_opportunity_recipient_required');
  }
  if(replying){
    reply=await (followingUp?getOwnedClinicFollowUpContext:getOwnedMailReplyContext)(env,context.userId,routing,fetcher);
    if(reply.googleSubject!==account.subject)throw new SendError(409,'reply_account_changed');
    if(typeof reply.rfcMessageId!=='string'||reply.rfcMessageId.length>998||!/^<[^<>@\s\x00-\x1f\x7f]+@[^<>@\s\x00-\x1f\x7f]+>$/.test(reply.rfcMessageId))throw new SendError(400,'reply_message_header_required');
    if(!mailbox(reply.to))throw new SendError(400,'invalid_reply_recipient');
    if(followingUp&&await stmt(db,`SELECT 1 AS attempted FROM google_send_queue WHERE ${followUpAttempted} LIMIT 1`,context.userId,account.subject,reply.threadId).first())throw new SendError(409,'follow_up_already_attempted');
  }
  let subject=payload.subject, text=payload.body;
  if(payload.presetId){
    if(!UUID.test(payload.presetId)||payload.subject!==undefined||payload.body!==undefined)throw new SendError(400,'invalid_preset_selection');
    const rows=await context.rest('immi_presets',`?select=data&profile_id=eq.${context.profileId}&id=eq.${payload.presetId}`);
    if(!rows[0])throw new SendError(404,'preset_not_found');
    subject=rows[0].data.subject;text=rows[0].data.body;
  }
  if(!validText(subject,500)||/[\r\n]/.test(subject)||!validText(text,50000))throw new SendError(400,'invalid_mail_content');
  subject=subject.trim();text=text.trim();
  if(reply){
    const normalized=value=>value.replace(/^(?:\s*re\s*:\s*)+/i,'').trim().replace(/\s+/g,' ');
    if(typeof reply.subject!=='string'||normalized(subject)!==normalized(reply.subject))throw new SendError(400,'reply_subject_mismatch');
  }
  let attachment=null,attachments=null,cvHash='';
  if(payload.cvVersionId){
    if(typeof payload.cvVersionId!=='string'||!UUID.test(payload.cvVersionId))throw new SendError(400,'invalid_cv_selection');
    const rows=await context.rest('immi_cv_versions',`?select=text,version&profile_id=eq.${context.profileId}&id=eq.${payload.cvVersionId}`);
    if(!rows[0]||typeof rows[0].text!=='string'||rows[0].text.length>200000)throw new SendError(404,'cv_not_found');
    cvHash=await hash(rows[0].text);
    if(gpApplication){
      attachments=await buildGpApplicationAttachments({cvText:rows[0].text,practiceName:applicationDocuments.practiceName,coverLetter:applicationDocuments.coverLetter});
      cvHash=await hash(JSON.stringify({version:GP_APPLICATION_DOCUMENT_VERSION,cvHash,cvVersionId:payload.cvVersionId,cvVersion:Number(rows[0].version)||1,attachments:attachments.map(({bytes,...meta})=>meta)}));
    }else if((followingUp||context.outreachPdfCv===true)&&context.profileId==='arash'){
      attachment=await buildGpApplicationCV(rows[0].text);
      cvHash=(followingUp?'follow-up-pdf:':'owned-cv-pdf:')+attachment.hash;
    }else attachment={name:`cv-${context.profileId}-v${Number(rows[0].version)||1}.docx`,bytes:createDocx(rows[0].text)};
  }
  if(payload.driveFileId){attachment=await driveAttachment(env,context,payload,account,fetcher);cvHash='drive:'+attachment.hash;}
  let clinics;
  if(mailOpportunity)clinics=[{id:mailOpportunity.id,data:{email:mailOpportunity.to}}];
  else if(reply)clinics=[{id:reply.messageId,data:{email:reply.to}}];
  else{
    const ids=[...new Set(payload.clinicIds)];
    clinics=await context.rest('immi_clinics','?select=id,data&id=in.('+ids.join(',')+')');
    if(clinics.length!==ids.length)throw new SendError(400,'unknown_clinic');
  }
  const candidates=[...new Set(clinics.map(clinic=>mailbox(clinic.data.email)).filter(Boolean))];
  const rootSuppressed=new Set((await all(db,'SELECT email FROM mail_automation_suppressions WHERE owner_id=? AND email IN (SELECT value FROM json_each(?))',rootOwner(context),JSON.stringify(candidates))).map(row=>row.email));
  const recipients=new Map(),excluded=[];
  for(const clinic of clinics){
    const email=mailbox(clinic.data.email);
    if(!email){excluded.push({clinicId:clinic.id,reason:'missing_or_invalid_email'});continue;}
    if(rootSuppressed.has(email)){excluded.push({clinicId:clinic.id,reason:'suppressed'});continue;}
    if(await stmt(db,'SELECT email FROM google_send_suppressions WHERE owner_id=? AND email=?',context.userId,email).first()){excluded.push({clinicId:clinic.id,reason:'suppressed'});continue;}
    if(recipients.has(email))continue;
    const fingerprint=await hash(JSON.stringify({subject,body:text,recipient:email,cvHash,googleSubject:account.subject,googleEmail:account.email.toLowerCase(),...(reply?{reply:{messageId:reply.messageId,threadId:reply.threadId,rfcMessageId:reply.rfcMessageId}}:{}),...(followingUp?{kind:'clinic_follow_up'}:{}),...(mailOpportunity?{kind:'private_mail_opportunity',id:mailOpportunity.id,sourceGmailId:mailOpportunity.sourceGmailId}:{})}));
    const existing=await stmt(db,'SELECT * FROM google_send_queue WHERE owner_id=? AND fingerprint=?',context.userId,fingerprint).first();
    const id=existing?.id||crypto.randomUUID();
    const raw=mime({sender:account.email,recipient:email,subject,text,attachment,attachments,messageId:id,reply});
    if(encoder.encode(raw).length>MAX_MIME)throw new SendError(413,'mail_too_large');
    if(mailOpportunity&&!existing){
      const prior=await stmt(db,"SELECT status,attempted_at,created_at,gmail_message_id FROM google_send_queue WHERE owner_id IN (?,?) AND recipient=? AND (json_extract(mail_opportunity_context,'$.applicationKey')=? OR json_extract(mail_opportunity_context,'$.id')=?) AND status IN ('queued','sending','sent','delivery_unknown') ORDER BY created_at DESC LIMIT 1",rootOwner(context),rootOwner(context)+':secondary',email,await hash(mailOpportunity.applicationKey),mailOpportunity.id).first();
      if(prior){const receipt=priorContact(prior);throw Object.assign(new SendError(409,mailOpportunityPriorContactCode(receipt)),{priorContact:receipt});}
    }
    recipients.set(email,{id,email,subject,fingerprint,raw,existing,cvVersionId:payload.cvVersionId||null,attachmentName:attachments?JSON.stringify(attachments.map(({bytes,...meta})=>meta)):attachment?.name||null,replyThreadId:reply?.threadId||null,followUpContext:followingUp?JSON.stringify({messageId:reply.messageId,threadId:reply.threadId,to:reply.to}):null,mailOpportunityContext:mailOpportunity?JSON.stringify({id:mailOpportunity.id,recipient:email,bodyHash:await hash(mailOpportunity.body),rootOwner:rootOwner(context),applicationKey:await hash(mailOpportunity.applicationKey),editedDraftId:mailOpportunity.editedDraftId||null,...(mailOpportunity.generalTemplate?{generalTemplate:mailOpportunity.generalTemplate}:{}),...(context.privateMailSchedule?{scheduledOnly:true,sourceHash:await scheduledSourceHash(mailOpportunity),outreachMode:mailOpportunity.outreachMode,emailHash:await hash(text),evidenceHash:mailOpportunity.evidenceHash}:{})}):null});
  }
  const createdDay=now().slice(0,10);
  const reserved=Number((await stmt(db,'SELECT count(*) AS n FROM google_send_queue WHERE owner_id=? AND created_day=?',context.userId,createdDay).first()).n);
  return {account,recipients:[...recipients.values()],excluded,createdDay,reserved,...(attachments?{attachments:attachments.map(({bytes,...meta})=>meta)}:{}),attachment:attachment?.source==='google_drive'?{name:attachment.name,mimeType:attachment.mimeType,size:attachment.size,hash:attachment.hash,source:attachment.source}:null};
}
function preview(data){return {attachment:data.attachment,...(data.attachments?{attachments:data.attachments}:{}),sender:data.account.email,recipients:data.recipients.map(item=>({recipient:item.email,subject:item.subject,existingId:item.existing?.id||null,status:item.existing?.status||'preview',cvVersionId:item.cvVersionId,attachmentName:data.attachments?.[0]?.name||item.attachmentName,replyThreadId:item.replyThreadId,...(item.mailOpportunityContext&&(['sent','sending','delivery_unknown'].includes(item.existing?.status)||item.existing?.status==='queued'&&scheduledOnly(item.existing))?{priorContact:priorContact(item.existing)}:{})})),excluded:data.excluded,dailyLimit:LIMIT,reservedToday:data.reserved,newCount:data.recipients.filter(item=>!item.existing).length,quotaTimezone:'UTC',sendingAutomatic:false};}
async function enqueue(env,context,payload,fetcher){
  if(payload.driveFileId&&(typeof payload.driveAttachmentHash!=='string'||!/^([a-f0-9]{64})$/.test(payload.driveAttachmentHash)))throw new SendError(400,'drive_attachment_review_required');
  const db=dbFor(env),data=await prepare(env,context,payload,fetcher),items=[],excluded=[...data.excluded];
  if(data.recipients.length&&context.validateQueueReview&&!await context.validateQueueReview(preview(data)))throw new SendError(409,'manual_outreach_changed_review_required');
  for(const item of data.recipients){
    if(item.existing){
     if(context.privateMailSchedule)throw new SendError(409,item.existing.status==='queued'?'mail_opportunity_pending_dispatch':'schedule_review_required');
     items.push({...publicItem(item.existing),reused:true});continue;
    }
    // Each conditional insert reserves one daily slot atomically, including concurrent requests.
    const encryptMime=data.attachment||data.attachments||item.attachmentName?.endsWith('.pdf');
    const documents=context.privateMailSchedule||context.preserveApplicationText?context.applicationDocuments:null;
    const envelope=encryptMime?await protectDriveMime(env,context.userId,item.raw,Boolean(data.attachments),documents):item.raw;
    const storedMime=context.expectedGoogleIdentity&&payload.presetId?envelope+publicMarker:envelope;
    const insert=(guard='',args=[])=>stmt(db,`INSERT INTO google_send_queue(id,owner_id,profile_id,google_subject,google_email,fingerprint,recipient,subject,raw_mime,cv_version_id,attachment_name,reply_thread_id,follow_up_context,mail_opportunity_context,status,created_at,created_day)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',?,? WHERE (SELECT count(*) FROM google_send_queue WHERE owner_id=? AND created_day=?)<?${guard}
      ON CONFLICT DO NOTHING RETURNING *`,item.id,context.userId,context.profileId,data.account.subject,data.account.email.toLowerCase(),item.fingerprint,item.email,item.subject,storedMime,item.cvVersionId,item.attachmentName,item.replyThreadId,item.followUpContext,item.mailOpportunityContext,now(),data.createdDay,context.userId,data.createdDay,LIMIT,...args);
    if(context.privateMailSchedule){
     if(!item.mailOpportunityContext||data.recipients.length!==1)throw new SendError(409,'private_schedule_context_required');
     let reservation;
     try{reservation=await context.privateMailSchedule({db,insert,queue:{id:item.id,google_subject:data.account.subject,google_email:data.account.email.toLowerCase(),recipient:item.email,subject:item.subject,raw_mime:storedMime,cv_version_id:item.cvVersionId,mail_opportunity_context:item.mailOpportunityContext}});}
     catch(error){if(/^[a-z_]{3,80}$/.test(error?.code||'')&&Number.isInteger(error?.status))throw new SendError(error.status,error.code);throw error;}
     const {row,approval}=reservation;
     return {items:[publicItem(row)],excluded,attachments:data.attachments,approval,automaticSending:false};
    }
    const inserted=await insert().first();
    const row=inserted||await stmt(db,'SELECT * FROM google_send_queue WHERE owner_id=? AND fingerprint=?',context.userId,item.fingerprint).first();
    if(row)items.push({...publicItem(row),reused:!inserted});else excluded.push({recipient:item.email,reason:item.mailOpportunityContext?'private_application_reserved_or_quota':'daily_quota_reached'});
  }
  return {items,excluded,...(data.attachments?{attachments:data.attachments}:{}),dailyLimit:LIMIT,automaticSending:false};
}
async function dispatch(env,context,payload,fetcher){
  if(Object.keys(payload).some(key=>key!=='ids')||!Array.isArray(payload.ids)||payload.ids.length<1||payload.ids.length>5||payload.ids.some(id=>typeof id!=='string'||!UUID.test(id)))throw new SendError(400,'select_one_to_five_queue_items');
  const db=dbFor(env);let account;const results=[];
  // Verify all supplied IDs before making any external send request.
  const owned=[];
  for(const id of [...new Set(payload.ids)]){const row=await stmt(db,'SELECT * FROM google_send_queue WHERE owner_id=? AND id=?',context.userId,id).first();if(!row)throw new SendError(404,'queue_item_not_found');owned.push(row);}
  if(owned.some(row=>row.follow_up_context||row.mail_opportunity_context)&&owned.length>2)throw new SendError(400,'select_at_most_two_when_following_up');
  account=await access(env,context.userId,fetcher);
  // Validate the whole batch before any transport. The claim below repeats the
  // schedule condition atomically so approvals created meanwhile cannot be bypassed.
  const hasSchedules=await dispatchScheduleGuard(env,context,owned);
  for(const row of owned){
    try{account=await access(env,context.userId,fetcher);}catch{results.push({id:row.id,status:'blocked_google_connection'});continue;}
    if(row.google_subject!==account.subject||row.google_email!==account.email.toLowerCase()){results.push({id:row.id,status:'blocked_account_changed'});continue;}
    if(row.status!=='queued'){results.push(publicItem(row));continue;}
    let mailOpportunityGuard=null;
    if(row.mail_opportunity_context){
      try{
        const routing=JSON.parse(row.mail_opportunity_context);
        const privateSchedule=routing.scheduledOnly===true&&context.scheduledApprovalId!==undefined;
        // Older scheduled records were exclusively general enquiries. Tailored
        // proposals must still pass the regular current draft and edit checks.
        const frozenGeneral=privateSchedule&&(!routing.outreachMode||routing.outreachMode==='general_enquiry');
        const verified=await getOwnedMailOpportunityContext(env,context.userId,{id:routing.id,recipient:routing.recipient,editedDraftId:routing.editedDraftId||null,...(routing.generalTemplate?{generalTemplate:routing.generalTemplate}:{})},fetcher,undefined,{frozenGeneral});
        if(privateSchedule&&await scheduledSourceHash(verified)!==routing.sourceHash)throw new SendError(409,'mail_opportunity_changed_review_required');
        if(!frozenGeneral&&await hash(verified.body)!==routing.bodyHash)throw new SendError(409,'mail_opportunity_changed_review_required');
        if(privateSchedule&&!frozenGeneral){
          const body=verified.emailBody||buildGpApplicationEmail(verified.mailEnvelope);
          if(verified.outreachMode!==routing.outreachMode||verified.evidenceHash!==routing.evidenceHash||await hash(body.trim())!==routing.emailHash)throw new SendError(409,'mail_opportunity_changed_review_required');
        }
        if(routing.rootOwner!==rootOwner(context)||routing.applicationKey!==await hash(verified.applicationKey))throw new SendError(409,'mail_opportunity_source_changed');
        if(verified.googleSubject!==account.subject||verified.to!==row.recipient||!frozenGeneral&&(verified.subject!==row.subject||verified.cvVersionId!==row.cv_version_id))throw new SendError(409,'mail_opportunity_changed_review_required');
        mailOpportunityGuard={id:verified.id,...verified.sourceState};
        account=await access(env,context.userId,fetcher);
        if(account.subject!==row.google_subject||account.email.toLowerCase()!==row.google_email)throw new SendError(409,'mail_opportunity_account_changed');
      }catch(error){results.push({id:row.id,status:'blocked_mail_opportunity',reason:/^[a-z_]{3,80}$/.test(error?.code||error?.message||'')?(error.code||error.message):'mail_opportunity_recheck_required'});continue;}
    }
    // A reply may arrive between drafting, queueing and clicking Send. Re-read
    // the owned thread at transport time; never send an obsolete reminder.
    if(row.follow_up_context){
      try{
        const routing=JSON.parse(row.follow_up_context),verified=await getOwnedClinicFollowUpContext(env,context.userId,routing,fetcher);
        if(verified.googleSubject!==account.subject||verified.to!==row.recipient||verified.threadId!==row.reply_thread_id)throw new SendError(409,'follow_up_context_changed');
        // The read-only guard may have refreshed a rejected access token. Use
        // that renewed grant for the one send, and pin the sender again.
        account=await access(env,context.userId,fetcher);
        if(account.subject!==row.google_subject||account.email.toLowerCase()!==row.google_email)throw new SendError(409,'follow_up_context_changed');
      }catch(error){
        const code=/^[a-z_]{3,80}$/.test(error?.code||error?.message||'')?(error.code||error.message):'follow_up_recheck_required';
        // Keep transient failures retryable by the owner, but never retry a send.
        if([400,403,404,409].includes(error?.status))await stmt(db,"UPDATE google_send_queue SET status='suppressed' WHERE owner_id=? AND id=? AND status='queued'",context.userId,row.id).run();
        results.push({id:row.id,status:'blocked_follow_up',reason:code});continue;
      }
    }
    let rawMime;try{rawMime=(await readQueuedEnvelope(env,context.userId,row.raw_mime,Boolean(queuedApplicationAttachments(row.attachment_name)))).raw;}catch{await stmt(db,"UPDATE google_send_queue SET status='failed' WHERE owner_id=? AND id=? AND status='queued'",context.userId,row.id).run();results.push({id:row.id,status:'failed',reason:'attachment_integrity_failed'});continue;}
    const day=now().slice(0,10),attempted=now();
    const scheduleAt=Date.now(),scheduled=context.scheduledApprovalId!==undefined;
    const scheduleSQL=!hasSchedules?'':scheduled?` AND EXISTS(SELECT 1 FROM mail_scheduled_approvals a WHERE a.id=? AND a.owner_id=? AND a.profile_id=? AND a.queue_id=google_send_queue.id AND a.mailbox=? AND a.status='sending' AND a.send_after<=? AND a.expires_at>? AND a.google_subject=google_send_queue.google_subject AND a.sender=google_send_queue.google_email AND a.recipient=google_send_queue.recipient AND a.cv_version_id=coalesce(google_send_queue.cv_version_id,'') AND a.consent_version='frozen_mail_v1') AND NOT EXISTS(SELECT 1 FROM mail_scheduled_approvals other WHERE other.queue_id=google_send_queue.id AND other.status IN ('approved','sending') AND other.id<>?)`:` AND NOT EXISTS(SELECT 1 FROM mail_scheduled_approvals a WHERE a.queue_id=google_send_queue.id AND a.status IN ('approved','sending'))`;
    const scheduleArgs=hasSchedules&&scheduled?[context.scheduledApprovalId,rootOwner(context),context.profileId,context.mailbox,scheduleAt,scheduleAt,context.scheduledApprovalId]:[];
    // The public-source reader can change readiness while Gmail is awaited.
    // Pin the exact verified private source/draft in the transport claim itself.
    const revision=mailOpportunityGuard?.ownerEditRevision;
    const editTemplate=mailOpportunityGuard?.ownerEditTemplate;
    const editTemplateSQL=editTemplate===undefined?'':" AND coalesce(json_extract(e.selection_json,'$.generalTemplate'),'')=?";
    const editSQL=Number.isSafeInteger(revision)&&revision>=0?` AND coalesce((SELECT max(e.revision) FROM gp_letter_edits e WHERE e.owner_id=google_send_queue.owner_id AND e.opportunity_id=o.id AND json_extract(CASE WHEN json_valid(e.selection_json) THEN e.selection_json ELSE '{}' END,'$.kind')='private_mail_opportunity_v1' AND json_extract(CASE WHEN json_valid(e.selection_json) THEN e.selection_json ELSE '{}' END,'$.googleSubject')=google_send_queue.google_subject${editTemplateSQL}),0)=?`:'';
    const draftSQL=mailOpportunityGuard?.frozenGeneral?'':" AND o.draft_json=? AND json_extract(o.draft_json,'$.status')='ready_for_review'";
    const opportunitySQL=mailOpportunityGuard?` AND EXISTS(SELECT 1 FROM private_mail_opportunities o WHERE o.id=? AND o.owner_id=google_send_queue.owner_id AND o.google_sub=google_send_queue.google_subject AND o.profile_id='arash' AND o.status IN ('suggested','reviewed') AND o.updated_at=? AND o.data_json=?${draftSQL} AND (json_extract(o.data_json,'$.closesAt') IS NULL OR julianday(json_extract(o.data_json,'$.closesAt'))>julianday('now'))${editSQL})` : '';
    const opportunityArgs=mailOpportunityGuard?[mailOpportunityGuard.id,mailOpportunityGuard.updatedAt,mailOpportunityGuard.dataJson,...(draftSQL?[mailOpportunityGuard.draftJson]:[]),...(editSQL?[...(editTemplate===undefined?[]:[editTemplate]),revision]:[])]:[];
    const followUpSQL=row.follow_up_context?` AND NOT EXISTS(SELECT 1 FROM google_send_queue WHERE ${followUpAttempted})`:'';
    const followUpArgs=followUpSQL?[context.userId,account.subject,row.reply_thread_id]:[];
    const claim=await stmt(db,`UPDATE google_send_queue SET status='sending',attempted_at=?,attempt_day=? WHERE id=? AND owner_id=? AND status='queued' AND google_subject=?
      AND NOT EXISTS(SELECT 1 FROM google_send_suppressions WHERE owner_id=? AND email=google_send_queue.recipient)
      AND NOT EXISTS(SELECT 1 FROM mail_automation_suppressions WHERE owner_id=? AND email=google_send_queue.recipient)
      AND (SELECT count(*) FROM google_send_queue WHERE owner_id=? AND attempt_day=?)<?${scheduleSQL}${opportunitySQL}${followUpSQL} RETURNING *`,attempted,day,row.id,context.userId,account.subject,context.userId,rootOwner(context),context.userId,day,LIMIT,...scheduleArgs,...opportunityArgs,...followUpArgs).first();
    if(!claim){
      const alreadyFollowedUp=followUpSQL&&await stmt(db,`SELECT 1 AS attempted FROM google_send_queue WHERE ${followUpAttempted} LIMIT 1`,...followUpArgs).first();
      if(alreadyFollowedUp)await stmt(db,"UPDATE google_send_queue SET status='suppressed' WHERE id=? AND owner_id=? AND status='queued'",row.id,context.userId).run();
      results.push({id:row.id,status:alreadyFollowedUp?'blocked_follow_up':'not_claimed',reason:alreadyFollowedUp?'follow_up_already_attempted':'suppressed_quota_or_concurrent_claim'});continue;
    }
    let final='delivery_unknown',messageId=null;
    try{
      const response=await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+account.accessToken,'Content-Type':'application/json'},body:JSON.stringify({raw:utf8b64(rawMime).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''),...(claim.reply_thread_id?{threadId:claim.reply_thread_id}:{})}),signal:AbortSignal.timeout(20000),redirect:'manual'});
      if(response.ok){let result;try{result=await response.json();}catch{}if(typeof result?.id==='string'&&result.id.length<200){final='sent';messageId=result.id;}}
      // Explicit 4xx rejections are terminal failures. 5xx/timeouts remain ambiguous.
      else if(response.status>=400&&response.status<500)final='failed';
    }catch{/* The server may have accepted the message before the response was lost. Never retry. */}
    try{await stmt(db,"UPDATE google_send_queue SET status=?,gmail_message_id=? WHERE id=? AND owner_id=? AND status='sending'",final,messageId,row.id,context.userId).run();}
    catch{/* Leave 'sending' terminal and non-retryable if acknowledgment persistence failed. */final='delivery_unknown';}
    results.push({id:row.id,status:final,gmailMessageId:messageId});
  }
  return {items:results,automaticSending:false};
}
export async function handleGoogleSendRequest(request,env,context,fetcher=fetch){
  const path=new URL(request.url).pathname;
  if(!['/api/google/mail/queue','/api/google/mail/preview','/api/google/mail/dispatch','/api/google/mail/suppress'].includes(path))return null;
  try{
    validateContext(context);const db=dbFor(env);
    if(request.method==='GET'&&path==='/api/google/mail/queue'){
      const configured=await stmt(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='mail_scheduled_approvals' LIMIT 1").first();
      if(!configured&&env.MAIL_SCHEDULER_ENABLED==='true')throw new SendError(503,'scheduler_storage_not_configured');
      // Never place a pending scheduled row in a manual selection by default.
      const active=configured?`EXISTS(SELECT 1 FROM mail_scheduled_approvals a
        WHERE a.owner_id=? AND a.queue_id=q.id AND a.status IN ('approved','sending'))`:'0';
      const rows=await all(db,`SELECT q.id,q.recipient,q.google_email,q.subject,q.status,q.created_at,q.attempted_at,q.gmail_message_id,
       q.cv_version_id,q.attachment_name,q.reply_thread_id,q.follow_up_context,q.mail_opportunity_context,${active} AS scheduled,
       CASE WHEN q.status='queued' THEN q.mail_opportunity_context IS NOT NULL OR substr(q.raw_mime,-${publicMarker.length})=? ELSE 0 END AS source_bound
       FROM google_send_queue q WHERE q.owner_id=? ORDER BY q.created_at DESC LIMIT 200`,...(configured?[rootOwner(context)]:[]),publicMarker,context.userId);
      return json({items:rows.map(row=>({...publicItem(row),...(row.source_bound?{scheduleAtSource:true}:{}),...(row.status==='queued'&&(row.scheduled||scheduledOnly(row))?{scheduled:true}:{})})),automaticSending:false,dailyLimit:LIMIT});
    }
    if(request.method!=='POST')throw new SendError(405,'method_not_allowed');
    const origin=request.headers.get('Origin');if(origin&&origin!==new URL(request.url).origin)throw new SendError(403,'origin_rejected');
    const payload=await body(request);
    if(path==='/api/google/mail/preview')return json(preview(await prepare(env,context,payload,fetcher)));
    if(path==='/api/google/mail/queue')return json(await enqueue(env,context,payload,fetcher),201);
    if(path==='/api/google/mail/dispatch')return json(await dispatch(env,context,payload,fetcher));
    if(Object.keys(payload).some(key=>key!=='email')||!mailbox(payload.email))throw new SendError(400,'valid_suppression_email_required');
    const email=mailbox(payload.email);
    await db.batch([stmt(db,'INSERT INTO google_send_suppressions(owner_id,email,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING',context.userId,email,now()),stmt(db,"INSERT INTO mail_automation_suppressions(owner_id,email,reason,created_at) VALUES(?,?,?,?) ON CONFLICT(owner_id,email) DO NOTHING",rootOwner(context),email,'owner_suppressed',now()),stmt(db,"UPDATE google_send_queue SET status='suppressed' WHERE owner_id IN (?,?) AND recipient=? AND status='queued'",rootOwner(context),rootOwner(context)+':secondary',email)]);
    return json({email,suppressed:true});
  }catch(error){const known=error instanceof SendError||error instanceof GpMailDocumentError||error instanceof MailOpportunityError||error instanceof MailError||error instanceof GoogleError;return storageFailureResponse(error,env)||json({error:known?error.code:'google_mail_unavailable',...(error instanceof GpMailDocumentError&&error.document?{document:error.document}:{}),...(error instanceof SendError&&error.priorContact?{priorContact:error.priorContact}:{})},known?error.status:(Number.isInteger(error.status)&&error.status>=400&&error.status<600?error.status:503));}
}
