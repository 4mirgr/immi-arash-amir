import {GoogleError,googleStatus,GOOGLE_SECONDARY_MAILBOX_SUFFIX} from './google-oauth.mjs';
import {handleGoogleSendRequest} from './google-send.mjs';
import {readGpWritingProfile} from './gp-letter-composer.mjs';
import {storageDailyReadFailure,storagePauseResponse,storageReadPause} from './storage-read-budget.mjs';

const BASE='/api/google/manual-outreach/';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ADDRESS=/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const SINGLE_CV_TYPE='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const encoder=new TextEncoder();
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{
 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
}});
class OutreachError extends Error{constructor(status,code){super(code);this.code=code;this.status=status;}}
const fail=(status,code)=>{throw new OutreachError(status,code);};
const hex=result=>Array.from(new Uint8Array(result),value=>value.toString(16).padStart(2,'0')).join('');
const ownedQuery=context=>'&profile_id=eq.'+context.profileId+'&user_id=eq.'+encodeURIComponent(context.rootUserId);
const trim=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const select=(context,table,fields,suffix='')=>context.rest(table,'?select='+fields+ownedQuery(context)+suffix);

function assertWorkspace(request,context){
 if(!UUID.test(context?.rootUserId||'')||!['amir','arash'].includes(context.profileId)||!['primary','secondary'].includes(context.mailbox)||
    context.userId!==context.rootUserId+(context.mailbox==='secondary'?GOOGLE_SECONDARY_MAILBOX_SUFFIX:'')||typeof context.rest!=='function')fail(403,'workspace_required');
 const url=new URL(request.url),profile=url.searchParams.get('profile'),mailbox=url.searchParams.get('mailbox');
 if(profile&&profile!==context.profileId||mailbox&&mailbox!==context.mailbox)fail(403,'profile_access_denied');
 if(request.method!=='GET'&&request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)fail(403,'origin_rejected');
}

async function options(env,context){
 const [status,presets,presetDefaults,cvs,cvDefaults,profiles]=await Promise.all([
  googleStatus(env,context.userId,context.profileId),
  select(context,'immi_presets','id,name,revision,data','&order=revision.desc'),
  select(context,'immi_preset_defaults','preset_id'),
  select(context,'immi_cv_versions','id,version,name:data->>name','&order=version.desc'),
  select(context,'immi_cv_defaults','version_id'),
  select(context,'immi_profiles','data'),
 ]);
 const profile=profiles?.[0]?.data||{},writing=readGpWritingProfile(profile),name=trim(writing.signatureName||profile.name,150);
 return {
  account:{email:status.email,connected:status.connected,canSend:status.capabilities.gmailSend,status:status.status},
  presets:(presets||[]).filter(row=>UUID.test(row.id)&&typeof row.data?.body==='string'&&typeof row.data?.subject==='string').map(row=>({
   id:row.id,name:trim(row.data.name||row.name,160),subject:row.data.subject,body:row.data.body,isDefault:row.id===presetDefaults?.[0]?.preset_id,
  })),
  cvs:(cvs||[]).filter(row=>UUID.test(row.id)).map(row=>({
   id:row.id,name:trim(row.name,160)||'CV v'+(Number(row.version)||1),isDefault:row.id===cvDefaults?.[0]?.version_id,version:row.version,
  })),
  signature:{name:!/[\r\n<>]/.test(name)?name:'',email:writing.signatureEmail,phone:writing.signaturePhone,linkedin:writing.signatureLinkedIn},
 };
}

async function messageInput(request,context,action){
 if(Number(request.headers.get('content-length')||0)>100000)fail(413,'payload_too_large');
 const raw=await request.text();
 if(encoder.encode(raw).length>100000)fail(413,'payload_too_large');
 let value;
 try{value=JSON.parse(raw);}catch{fail(400,'invalid_payload');}
 if(!value||typeof value!=='object'||Array.isArray(value)||
   Object.keys(value).some(key=>!['recipient','subject','body','cvVersionId','practiceName','coverLetter','reviewHash','confirmSend'].includes(key)))fail(400,'invalid_manual_outreach');
 const recipient=typeof value.recipient==='string'?value.recipient.trim().toLowerCase():'';
 if(recipient.length>254||recipient.indexOf('@')>64||!ADDRESS.test(recipient))fail(400,'invalid_manual_recipient');
 const subject=typeof value.subject==='string'?value.subject.trim():'',body=typeof value.body==='string'?value.body.trim():'';
 if(!subject||subject.length>500||/[\x00-\x1f\x7f]/.test(value.subject)||!body||body.length>50000||/\0/.test(body))fail(400,'invalid_mail_content');
 const cvVersionId=value.cvVersionId||null;
 if(value.cvVersionId!==undefined&&value.cvVersionId!==null&&(typeof value.cvVersionId!=='string'||!UUID.test(value.cvVersionId)))fail(400,'invalid_cv_selection');
 if(value.practiceName!==undefined&&typeof value.practiceName!=='string')fail(400,'invalid_manual_outreach');
 const practiceName=typeof value.practiceName==='string'?value.practiceName.trim():'';
 if(practiceName.length>200||/[\x00-\x1f\x7f]/.test(practiceName))fail(400,'invalid_manual_outreach');
 if(value.coverLetter!==undefined&&typeof value.coverLetter!=='string')fail(400,'invalid_manual_outreach');
 const coverLetter=typeof value.coverLetter==='string'?value.coverLetter.trim():'';
 if(coverLetter&&(context.profileId!=='arash'||!cvVersionId||!practiceName||coverLetter.length>50000||/\0/.test(coverLetter)))fail(400,'manual_cover_letter_documents_required');
 if(action!=='preview'&&(value.confirmSend!==true||typeof value.reviewHash!=='string'||!/^[a-f0-9]{64}$/.test(value.reviewHash)))fail(409,'explicit_review_required');
 return {recipient,subject,body,cvVersionId,practiceName,coverLetter,reviewHash:value.reviewHash};
}

async function signReview(env,value){
 let key;
 try{
  const bytes=Uint8Array.from(atob(env.GOOGLE_TOKEN_KEY),c=>c.charCodeAt(0));
  if(bytes.length!==32)throw Error();
  key=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 }catch{fail(503,'queue_encryption_not_configured');}
 return hex(await crypto.subtle.sign('HMAC',key,encoder.encode(JSON.stringify(value))));
}

export async function handleManualOutreachRequest(request,env,context,fetcher=fetch){
 const url=new URL(request.url);
 if(!url.pathname.startsWith(BASE))return null;
 const endpoint=url.pathname.slice(BASE.length);
 if(!['options','preview','send','queue'].includes(endpoint))return null;
 let transportStarted=false;
 try{
  assertWorkspace(request,context);
  if(endpoint==='options'&&request.method==='GET')return json(await options(env,context));
  if(endpoint==='options'||request.method!=='POST')fail(405,'method_not_allowed');
  if(!env.GOOGLE_DB)fail(503,'google_storage_not_configured');
  const message=await messageInput(request,context,endpoint),{recipient,subject,body,cvVersionId,practiceName,coverLetter}=message;
  const identity=await env.GOOGLE_DB.prepare('SELECT google_sub,email,status FROM google_accounts WHERE owner_id=? AND profile_id=?').bind(context.userId,context.profileId).first();
  if(identity?.status!=='connected'||!identity.email||!identity.google_sub)fail(409,'google_connection_required');
  const cv=cvVersionId?(await select(context,'immi_cv_versions','id,text,version','&id=eq.'+encodeURIComponent(cvVersionId)))?.[0]:null;
  if(cvVersionId&&(cv?.id!==cvVersionId||typeof cv.text!=='string'))fail(404,'cv_not_found');
  const clinicId='cl_'+hex(await crypto.subtle.digest('SHA-256',encoder.encode(recipient))).slice(0,20);
  const frozen={...context,preserveApplicationText:endpoint==='queue',expectedGoogleIdentity:{subject:identity.google_sub,email:identity.email},outreachPdfCv:context.profileId==='arash',
   ...(coverLetter?{applicationDocuments:{practiceName,coverLetter}}:{}),
   rest:async(table,query)=>{
    if(table==='immi_cv_versions')return cv?[cv]:[];
    if(table==='immi_clinics')return [{id:clinicId,data:{email:recipient}}];
    return context.rest(table,query);
   },
  };
  const payload={clinicIds:[clinicId],subject,body,...(cvVersionId?{cvVersionId}:{})};
  const call=async(action,input=payload)=>{
   const response=await handleGoogleSendRequest(new Request(url.origin+'/api/google/mail/'+action,{method:'POST',headers:{Origin:url.origin,'Content-Type':'application/json'},body:JSON.stringify(input)}),env,frozen,fetcher);
   return {ok:response.ok,status:response.status,data:await response.json()};
  };
  const receipt=async preview=>{
   const selected=preview.recipients?.[0];
   if(preview.recipients?.length!==1||selected.recipient!==recipient)fail(409,preview.excluded?.[0]?.reason==='suppressed'?'recipient_suppressed':'recipient_unavailable');
   const attachments=preview.attachments||(selected.attachmentName?[{name:selected.attachmentName,mimeType:frozen.outreachPdfCv?'application/pdf':SINGLE_CV_TYPE}]:[]);
   const reviewHash=await signReview(env,['manual-outreach-v1',context.rootUserId,context.profileId,context.userId,identity.google_sub,preview.sender,
    recipient,subject,body,cvVersionId,cv?.version,cv?.text,practiceName,coverLetter,attachments]);
   return {sender:preview.sender,recipient,message:{subject,body},cvVersionId,attachments,...(coverLetter?{coverLetter}:{}),reviewHash,priorStatus:selected.existingId?selected.status:null,sent:false};
  };
  if(endpoint==='preview'){
   const checked=await call('preview');
   return checked.ok?json(await receipt(checked.data)):json(checked.data,checked.status);
  }
  frozen.validateQueueReview=async preview=>(await receipt(preview)).reviewHash===message.reviewHash;
  const queuing=await call('queue');
  if(!queuing.ok)return json({...queuing.data,sent:false},queuing.status);
  const queued=queuing.data.items?.[0];
  if(!queued){
   const reason=queuing.data.excluded?.[0]?.reason;
   fail(409,reason==='suppressed'?'recipient_suppressed':reason||'manual_outreach_queue_unavailable');
  }
  // An existing receipt is never dispatched again through this composed action.
  if(queued.reused!==false||queued.status!=='queued')return json({recipient,
   status:queued.status==='sent'&&!queued.gmailMessageId?'delivery_unknown':queued.status,sent:false,reused:true,automaticRetry:false});
  if(endpoint==='queue')return json({id:queued.id,sender:queued.sender,recipient,status:'queued',sent:false,reused:false,automaticRetry:false},201);
  transportStarted=true;
  const delivery=await call('dispatch',{ids:[queued.id]});
  const item=delivery.data.items?.find(row=>row.id===queued.id);
  const status=item?.status||'delivery_unknown';
  return json({recipient,status,reason:item?.reason||delivery.data.error||null,sent:status==='sent'&&Boolean(item.gmailMessageId),reused:false,automaticRetry:false});
 }catch(error){
  if(storageDailyReadFailure(error)){
   if(transportStarted)return json({error:'storage_daily_read_limit',status:'delivery_unknown',sent:false,automaticRetry:false},503);
   return storagePauseResponse(storageReadPause(env,{failure:true}));
  }
  const known=error instanceof OutreachError||error instanceof GoogleError;
  return json({error:known?error.code:'manual_outreach_unavailable',...(transportStarted?{status:'delivery_unknown',automaticRetry:false}:{}),sent:false},known?error.status:503);
 }
}
