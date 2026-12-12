import {SaveMailDraft,ScheduleMailAction} from './mail-actions';
import {interfaceLocale,useInterfaceLanguage} from './interface-locale.mjs';
import {googleAccountLabel} from './google-account-labels.mjs';
import React,{useEffect,useRef,useState} from 'react';
import {Mail,Eye,Send,X,ExternalLink,RefreshCw,FileText,CalendarClock,ArrowRight} from 'lucide-react';
import {api,apiResponse,storageDailyReadLimitNotice} from './api';
import {MixedText} from './mixed-text';
import {DualCalendar} from './dual-calendar';
import './opportunity-mail-compact.css';
import './send-action-dock.css';
import {FloatingSendDock} from './send-action-dock';
import {prepareRecipientBatch,sendRecipientBatch,scheduleRecipientBatch} from './opportunity-recipient-batch.mjs';

const reasons={gp_application_pdf_text_unsupported:'متن رزومه یا کاورلتر برای ساخت PDF قابل پردازش نیست؛ متن را بررسی کنید و پیش‌نمایش تازه بگیرید.',gp_application_signature_required:'نام و اطلاعات تماسِ امضای نامه را در پروفایل همین حساب تکمیل و دوباره بررسی کنید.',gp_application_template_mismatch:'قالب نامه با بستهٔ انتخاب‌شده هماهنگ نیست؛ پروندهٔ کلینیک را دوباره باز کنید.',gp_application_evidence_required:'شواهد نامه یا رزومه تغییر کرده یا ناقص است؛ بسته را دوباره آماده کنید.',invalid_gp_application:'انتخاب‌های نامهٔ اختصاصی معتبر نیست؛ پرونده را دوباره باز کنید.',published_recipient_missing:'در متن همین آگهی ایمیلی منتشر نشده است؛ از لینک درخواست رسمی استفاده کنید.',recipient_not_published:'گیرنده در نسخهٔ جاری آگهی نیست؛ دوباره بازبینی کنید.',source_observation_stale:'مشاهدهٔ منبع قدیمی است؛ ابتدا دریافت تازهٔ آگهی لازم است.',opportunity_closed_or_future:'این آگهی اکنون قابل اقدام نیست؛ مهلت و اصل منبع را بررسی کنید.',preset_and_cv_required:'قالب ایمیل و نسخهٔ رزومهٔ همین پروفایل را انتخاب کنید.',template_placeholders_require_review:'متغیرهای قالب هنوز تکمیل نشده‌اند؛ قالب را در مرکز مکاتبات ویرایش کنید.',application_changed_review_required:'قالب، رزومه، منبع یا اتصال تغییر کرده است؛ بازبینی تازه لازم است.',recipient_suppressed:'گیرنده در فهرست عدم مکاتبهٔ شماست.',daily_quota_reached:'سهمیهٔ امروز تکمیل شده است.',sender_connection_changed:'اتصال فرستنده تغییر کرده است؛ دوباره بازبینی کنید.',recipient_unavailable:'گیرنده برای آماده‌سازی در دسترس نیست.',google_connection_required:'اتصال Google همین صندوق لازم است.',preset_not_found:'قالب انتخاب‌شده دیگر در دسترس نیست.',cv_not_found:'نسخهٔ رزومهٔ انتخاب‌شده در دسترس نیست.'};
const scheduleStatuses={scheduled:'زمان‌بندی شد',approved:'زمان‌بندی شد',sending:'در حال ارسال؛ دوباره اقدام نکنید',sent:'ارسال با تأیید Gmail',delivery_unknown:'نتیجه نامشخص؛ Sent را بررسی کنید',failed:'ارسال ناموفق',blocked:'ارسال متوقف شد',cancelled:'زمان‌بندی لغو شد',expired:'زمان اجازه به پایان رسید'};
const statuses={queued:'در صف؛ هنوز ارسال نشده',sent:'Gmail ارسال را تأیید کرد',sending:'نتیجه در حال بررسی است؛ دوباره ارسال نکنید',delivery_unknown:'نتیجه نامشخص است؛ پوشهٔ Sent همین حساب را بررسی کنید',failed:'ارسال ناموفق؛ تلاش مجدد خودکار انجام نمی‌شود',suppressed:'گیرنده در فهرست عدم ارسال است',blocked_google_connection:'اتصال Google در دسترس نیست',blocked_account_changed:'حساب Google تغییر کرده است؛ ارسال متوقف شد',not_claimed:'ارسال نشد؛ وضعیت، سهمیه یا اجازه تغییر کرده است',reused:'پیام قبلی پیدا شد؛ دوباره ارسال نشد',queue_unknown:'ثبت صف تأیید نشد؛ پیش از اقدام دیگر مرکز مکاتبات را بررسی کنید',schedule_unknown:'ثبت زمان‌بندی تأیید نشد؛ وضعیت را بازخوانی کنید',cancelled:'عملیات متوقف شد',not_attempted:'این گیرنده اجرا نشد؛ عملیات پیش از رسیدن به آن متوقف شد'};
Object.assign(reasons,{source_no_longer_actionable:'این منبع اکنون شرایط ارسال زمان‌بندی‌شده را ندارد؛ تازگی و اعتبار آگهی را بررسی کنید.',existing_application_job_requires_review:'برای این فرصت پیام قبلیِ متفاوتی ثبت شده است؛ ابتدا آن را در مرکز مکاتبات بررسی کنید.',reviewed_queue_required:'پیام ثابتِ قابل زمان‌بندی آماده نشد؛ پیش‌نمایش تازه بگیرید.',schedule_approval_failed:'زمان‌بندی ثبت نشد؛ وضعیت را بازخوانی کنید.',invalid_schedule_time:'تاریخ یا ساعت انتخاب‌شده معتبر نیست.',scheduled_queue_requires_scheduler:'این پیام زمان‌بندی شده است؛ برای ارسال فوری، ابتدا زمان‌بندی آن را لغو کنید.',scheduled_dispatch_not_authorized:'اجازهٔ زمان‌بندی معتبر نیست؛ وضعیت پیام را دوباره بررسی کنید.',scheduler_storage_not_configured:'زیرساخت زمان‌بندی این حساب در دسترس نیست؛ دوباره وضعیت را بخوانید.',policy_active_approvals_require_settings:'پیام زمان‌بندی‌شدهٔ فعال دارید؛ برای بررسی آن‌ها و تغییر اجازهٔ حساب، تنظیمات را باز کنید.',scheduling_preference_not_verified:'وضعیت زمان‌بندی حساب تأیید نشد؛ دوباره وضعیت را بخوانید.',scheduler_not_enabled:'زمان‌بندی در سرور فعال نیست.',scheduled_mode_required:'برای زمان‌بندی، ابتدا اجازهٔ آن را در تنظیمات همین حساب فعال کنید.',schedule_must_be_within_next_23_5_hours:'زمان را از ۱۵ ثانیه تا ۲۳٫۵ ساعت آینده انتخاب کنید.',active_approval_exists_cancel_before_rescheduling:'برای تغییر زمان ارسال این پیام به منوی پیش‌نویس‌ها و زمان‌بندی بروید.',explicit_send_approval_required:'اجازهٔ ارسال همین پیام در زمان انتخابی را تأیید کنید.',approval_already_started_or_terminal:'ارسال شروع شده یا به نتیجه رسیده است؛ لغو ممکن نیست.',opportunity_schedule_active:'برای این درخواست زمان‌بندی فعال وجود دارد؛ ابتدا وضعیت آن را بررسی کنید.',scheduled_dispatch_only:'این پیام زمان‌بندی شده است و از این مسیر دوباره ارسال نمی‌شود.'});
const rows=value=>Array.isArray(value)?value:value?.versions||value?.items||[];
const safeURL=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
const email=value=>String(value||'').toLowerCase();
const roleLabels={application:'درخواست همکاری',organization_general:'تماس عمومی مجموعه',unknown:'نقش گیرنده روشن نیست'};
const recipientRole=(source,address)=>source?.recipientDetails?.filter(item=>email(item.value)===address).sort((a,b)=>({application:0,organization_general:1,unknown:2}[a.contactRole]??3)-({application:0,organization_general:1,unknown:2}[b.contactRole]??3))[0]?.contactRole||'unknown';
const recipientOptions=source=>[...new Set((source?.publishedRecipients||[]).map(email))].sort((a,b)=>({application:0,organization_general:1,unknown:2}[recipientRole(source,a)]??3)-({application:0,organization_general:1,unknown:2}[recipientRole(source,b)]??3));

const DOCUMENT_ERRORS=[
 {codes:['gp_application_pdf_text_unsupported'],fa:'متن رزومه یا کاورلتر برای ساخت PDF قابل پردازش نیست؛ متن را بررسی و پیش‌نمایش تازه بگیرید.',en:'The CV or cover-letter text cannot be rendered as a PDF. Review it and request a fresh preview.'},
 {codes:['gp_application_signature_required','gp_application_signature_invalid'],fa:'نام و اطلاعات تماسِ امضای نامه را در پروفایل همین حساب بررسی و اصلاح کنید.',en:'Check and correct the letter signature name and contact details in this profile.'}
];
export function applicationDocumentError(value,language){const item=DOCUMENT_ERRORS.find(item=>item.codes.includes(value)||item.fa===value||item.en===value);return item?(language==='en'?item.en:item.fa):null;}

// Frozen provider previews are authoritative. A legacy record may have only its
// original email and CV name; do not invent a cover letter or another attachment.
export function ApplicationMailPreview({message={},coverLetter,attachments,legacyAttachmentName,draft=false,coverOpen=false}){
 const language=useInterfaceLanguage(),t=(fa,en)=>language==='en'?en:fa;
 const cover=typeof coverLetter==='string'&&coverLetter.trim()?coverLetter:'';
 const files=Array.isArray(attachments)?attachments.filter(file=>file&&typeof file.name==='string'):[];
 return <div className="application-document-preview" style={{minWidth:0}}>
  {message?.subject&&<h4 dir="auto" data-private><MixedText>{message.subject}</MixedText></h4>}
  {typeof message?.body==='string'&&message.body.trim()&&<><h5>{cover?t('متن کوتاه ایمیل','Short email body'):t('متن ایمیل','Email body')}</h5><pre dir="auto" className="opportunity-mail-body" data-private style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{message.body}</pre></>}
  {cover&&<details className="application-cover-preview" open={coverOpen||undefined}><summary>{t('کاورلترِ جداگانه','Separate cover letter')}</summary><p className="section-help">{t('این متن در فایل کاورلتر قرار می‌گیرد؛ متن کوتاه ایمیل، بالاتر جدا نمایش داده شده است.','This text belongs to the cover-letter document; the short email body is shown separately above.')}</p><pre dir="auto" data-private style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{cover}</pre></details>}
  {files.length>0?<div className="application-attachment-list"><h5>{t('پیوست‌های همین پیام','Attachments for this message')}</h5><ul style={{paddingInlineStart:20}}>{files.map((file,index)=><li key={index+':'+file.name} style={{marginBlock:10,overflowWrap:'anywhere'}}><strong dir="auto" data-private>{file.name}</strong><small style={{display:'block'}}><bdi dir="ltr">{typeof file.mimeType==='string'?file.mimeType:''}</bdi>{typeof file.size==='number'&&Number.isFinite(file.size)&&file.size>=0&&<> · {Number(file.size).toLocaleString(interfaceLocale('fa-IR'))} {t('بایت','bytes')}</>}</small>{typeof file.hash==='string'&&file.hash&&<details><summary>{t('شناسهٔ محتوای پیوست','Attachment content fingerprint')}</summary><code dir="ltr" style={{display:'block',overflowWrap:'anywhere',wordBreak:'break-all'}}>{file.hash}</code></details>}</li>)}</ul></div>:legacyAttachmentName?<p className="section-help"><FileText size={14}/> <span>{t('پیوست ثبت‌شده: ','Recorded attachment: ')}</span><span dir="auto" data-private>{legacyAttachmentName}</span></p>:draft&&cover?<p className="section-help">{t('نام و مشخصات PDFهای رزومه و کاورلتر در پیش‌نمایش نهایی ارسال نمایش داده می‌شوند.','The CV and cover-letter PDF names and metadata appear in the final send preview.')}</p>:null}
 </div>;
}

export function publicMailDraft({plan,preview,recipient},sourceLabel){
 return {kind:'public',opportunityId:plan.opportunityId,sourceLabel:typeof sourceLabel==='string'?sourceLabel:preview.message.subject,
  mailbox:plan.mailbox,to:[recipient],cvVersionId:plan.cvVersionId,subject:preview.message.subject,body:preview.message.body,
  coverLetter:typeof preview.coverLetter==='string'?preview.coverLetter:undefined};
}

// A preview batch may otherwise submit every remaining recipient after a
// database pause. Abort this review only, preserving the original retry time.
export function prepareOpportunityPreview({isActive,...options}){
 let paused=false;
 async function preview(...args){
  try{return await api(...args);}
  catch(error){if(error.code==='storage_daily_read_limit')paused=true;throw error;}
 }
 return prepareRecipientBatch({...options,api:preview,isActive:()=>!paused&&isActive()});
}
function unavailable(error){return {statusUnavailable:true,...(error?.code==='storage_daily_read_limit'?{pause:error}:{})};}

export function OpportunityMail({person,opportunity,onClose=()=>{},notify=()=>{},onOpenSettings=()=>{},gpApplication=null,compact=false}){
 const language=useInterfaceLanguage(),t=(fa,en)=>language==='en'?en:fa;
 const application=person==='arash'&&gpApplication?{variant:gpApplication.variant,subjectIndex:gpApplication.subjectIndex,clinicQuote:gpApplication.clinicQuote,cvQuote:gpApplication.cvQuote,confirmCvQuote:gpApplication.confirmCvQuote,...(gpApplication.connectionId?{connectionId:gpApplication.connectionId,confirmConnection:gpApplication.confirmConnection===true}:{}),...(gpApplication.refinementId?{refinementId:gpApplication.refinementId}:{}),...(gpApplication.editedDraftId?{editedDraftId:gpApplication.editedDraftId}:{})}:null;
 const oppId=opportunity?.id||'',scope=person+':'+oppId+':'+JSON.stringify(application);
 const identity=useRef({scope,epoch:0});if(identity.current.scope!==scope)identity.current={scope,epoch:identity.current.epoch+1};
 const epoch=identity.current.epoch,alive=useRef(true),operation=useRef(0),lock=useRef(false),reviewTarget=useRef(null),fieldsTarget=useRef(null),recipientTarget=useRef(null),missingRecipientTarget=useRef(null);
 const [stored,setStored]=useState(null),[form,setForm]=useState(null),[review,setReview]=useState(null),[checked,setChecked]=useState(false),[queued,setQueued]=useState(null),[result,setResult]=useState(null),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const [policyConfirmed,setPolicyConfirmed]=useState(false),[transportUnknown,setTransportUnknown]=useState(false);
 const [when,setWhen]=useState(null),[zone,setZone]=useState('Australia/Sydney'),[invalidTime,setInvalidTime]=useState(false),[scheduleConfirmed,setScheduleConfirmed]=useState(false),[scheduleRecord,setScheduleRecord]=useState(null),[scheduleUnknown,setScheduleUnknown]=useState(false);
 const valid=()=>alive.current&&identity.current.scope===scope&&identity.current.epoch===epoch;
 const data=stored?.epoch===epoch&&stored.scope===scope?stored.data:null;
 const selection=form?.epoch===epoch&&form.scope===scope?form.value:{presetId:'',cvVersionId:'',mailbox:'primary',recipients:[]};
 const payloadKey=JSON.stringify({selection,application}),latest=useRef(payloadKey);latest.current=payloadKey;
 const preview=review?.scope===scope&&review.epoch===epoch&&review.payloadKey===payloadKey?review:null;
 const queue=queued?.scope===scope&&queued.epoch===epoch&&queued.payloadKey===payloadKey?queued:null;
 const localSchedules=scheduleRecord?.scope===scope&&scheduleRecord.epoch===epoch?scheduleRecord.approvals:[];
 const scheduleRecords=[...(data?.source?.scheduling?.approvals||[]).filter(item=>!localSchedules.some(local=>local.id===item.id)),...localSchedules];
 const activeSchedule=scheduleRecords.find(item=>['approved','sending'].includes(item.status));
 const scheduleLocked=Boolean(activeSchedule)||scheduleUnknown||transportUnknown;
 const scheduling=data?.source?.scheduling;
 const timeValue=when?Date.parse(when):NaN,timeInvalid=!Number.isFinite(timeValue)||timeValue<=Date.now()+15000||timeValue>Date.now()+23.5*3600000;
 const last=result?.scope===scope&&result.epoch===epoch?result.items:[];
 const reviewedReady=Boolean(preview?.prepared.entries.length&&preview.prepared.entries.length===selection.recipients.length&&!preview.prepared.blocked.length);
 const containsExistingQueue=Boolean(preview?.prepared.entries.some(entry=>entry.queuedExisting));
 const recipientsLocked=!!busy||!!queue||scheduleLocked;
 const sourceURL=safeURL(data?.source?.url||opportunity?.url||opportunity?.sourceUrl);
 const publishedAddresses=recipientOptions(data?.source);
 const account=data?.accounts?.[selection.mailbox],canSend=account?.connected&&account.capabilities?.gmailSend===true&&!account.statusUnavailable;
 const path=action=>'opportunities/'+encodeURIComponent(oppId)+'/mail'+(action?'/'+action:'')+'?profile='+encodeURIComponent(person);
 const message=value=>storageDailyReadLimitNotice({code:value},language==='en')||applicationDocumentError(value,language)||({batch_limit_reached:'در هر دسته حداکثر ۲۰ گیرنده قابل آماده‌سازی است.',preview_unavailable:'پیش‌نمایش این گیرنده آماده نشد.',recipient_already_queued:'پیام قبلی این گیرنده در صف است.',recipient_already_sent:'برای این گیرنده قبلاً ارسال ثبت شده است.',duplicate_recipient:'این ایمیل تکراری است و جداگانه دوباره ارسال نمی‌شود.',batch_already_consumed:'این دسته قبلاً اجرا شده است؛ نتیجهٔ همان اجرا را بررسی کنید.',recipient_batch_not_current:'انتخاب‌ها تغییر کرده‌اند؛ پیش‌نمایش تازه بگیرید.',schedule_batch_limit_reached:'زمان‌بندی فعلی حداکثر سه گیرنده در هر نوبت دارد.',schedule_recipient_limit_reached:'زمان‌بندی فعلی حداکثر سه گیرنده در هر نوبت دارد.',previous_application_exists:'برای این گیرنده پیام قبلی در صف یا در سابقهٔ ارسال ثبت شده است.',recipient_request_failed:'درخواست این گیرنده کامل نشد؛ دوباره وضعیت را بررسی کنید.',batch_context_changed:'حساب یا انتخاب‌های فرم تغییر کرده‌اند؛ عملیات متوقف شد.',batch_stopped:'عملیات پیش از این گیرنده متوقف شد.'}[value]||reasons[value]||value);
 function resetReview(){setReview(null);setChecked(false);setScheduleConfirmed(false);setQueued(null);setResult(null);}
 function change(key,value){operation.current++;setForm({scope,epoch,value:{...selection,[key]:value}});resetReview();setError('');}
 async function load(){
  if(lock.current)return;lock.current=true;const request=++operation.current;setBusy('load');setError('');resetReview();
  try{
   const [source,presets,cvs,primary,secondary]=await Promise.all([api(path('')),api('presets?profile='+encodeURIComponent(person)),api('cv/versions?profile='+encodeURIComponent(person)),api('google/status?profile='+encodeURIComponent(person)+'&mailbox=primary').catch(unavailable),api('google/status?profile='+encodeURIComponent(person)+'&mailbox=secondary').catch(unavailable)]);
   if(!valid()||request!==operation.current)return;
   const templates=rows(presets),versions=rows(cvs);if(source.scheduling&&Array.isArray(source.scheduling.approvals)){setScheduleRecord(null);setScheduleUnknown(false);}setStored({scope,epoch,data:{source,presets:templates,cvs:versions,accounts:{primary,secondary}}});
   setForm(current=>{
    const previous=current?.scope===scope&&current.epoch===epoch?current.value:null,published=recipientOptions(source);
    const defaultPreset=(application?templates.find(x=>x.name===gpApplication.templateName):templates.find(x=>x.isDefault||x.is_default))?.id||'';
    const defaultCV=(application?versions.find(x=>x.id===gpApplication.cvVersionId):versions.find(x=>x.isDefault||x.is_default))?.id||'';
    return {scope,epoch,value:{presetId:previous&&templates.some(item=>item.id===previous.presetId)?previous.presetId:defaultPreset,cvVersionId:previous&&versions.some(item=>item.id===previous.cvVersionId)?previous.cvVersionId:defaultCV,mailbox:previous&&['primary','secondary'].includes(previous.mailbox)?previous.mailbox:'primary',recipients:previous?previous.recipients.filter(address=>published.includes(address)):published}};
   });
  }catch(e){if(valid()&&request===operation.current)setError(storageDailyReadLimitNotice(e,language==='en')||message(e.message));}
  finally{if(valid()){lock.current=false;setBusy('');}}
 }
 async function refreshAccounts(){
  if(lock.current||!data)return;lock.current=true;const request=++operation.current;setBusy('accounts');setError('');setReview(null);setChecked(false);setScheduleConfirmed(false);
  const read=slot=>api('google/status?profile='+encodeURIComponent(person)+'&mailbox='+slot);
  try{const results=await Promise.allSettled([read('primary'),read('secondary')]);if(!valid()||request!==operation.current)return;const accounts={primary:results[0].status==='fulfilled'?results[0].value:unavailable(results[0].reason),secondary:results[1].status==='fulfilled'?results[1].value:unavailable(results[1].reason)};setStored({scope,epoch,data:{...data,accounts}});}
  finally{if(valid()&&request===operation.current){lock.current=false;setBusy('');}}
 }
 useEffect(()=>{alive.current=true;lock.current=false;setWhen(null);setPolicyConfirmed(false);setScheduleConfirmed(false);setScheduleRecord(null);setScheduleUnknown(false);setTransportUnknown(false);setStored(null);setForm(null);setError('');load();return()=>{alive.current=false;operation.current++;};},[scope]);
 useEffect(()=>{setScheduleConfirmed(false);},[payloadKey,when,zone]);
 async function action(kind){
  if(lock.current||scheduleLocked||!data||!selection.presetId||!selection.cvVersionId||!selection.recipients.length||!canSend||queue)return;
  if(kind!=='preview'&&(!preview||!checked||!reviewedReady))return;
  const selectedKey=payloadKey,request=++operation.current,plan={opportunityId:oppId,...selection,...(application?{application}:{})},expected=account.email;
  const fresh=()=>valid()&&operation.current===request&&latest.current===selectedKey;
  lock.current=true;setBusy(kind);setError('');
  try{
   if(kind==='preview'){
    const prepared=await prepareOpportunityPreview({person,plans:[plan],isActive:fresh});if(!fresh())return;
    if(prepared.entries.some(entry=>email(entry.sender)!==email(expected)))throw Error('sender_connection_changed');
    setReview({scope,epoch,payloadKey:selectedKey,prepared,data:prepared.entries[0]?.preview||null});setChecked(false);setQueued(null);setResult(null);return;
   }
   // A reviewed preparation is consumed before transport. Never replay a partial batch.
   setQueued({scope,epoch,payloadKey:selectedKey,consumed:true,kind});setChecked(false);setScheduleConfirmed(false);
   const sent=await sendRecipientBatch({api,person,prepared:preview.prepared,isActive:fresh,confirmReviewed:true,queueOnly:kind==='queue',onProgress:(item,items)=>{if(fresh())setResult({scope,epoch,items:[...items]});}});
   if(!fresh())return;
   setResult({scope,epoch,items:sent.results});if(sent.unknown)setTransportUnknown(true);
   const count=sent.results.filter(item=>item.status==='sent').length;
   notify(kind==='queue'?'نتیجهٔ ثبت پیام‌های انتخاب‌شده در صف آماده است؛ ایمیلی ارسال نشد.':count?`${count.toLocaleString(interfaceLocale('fa-IR'))} ایمیل ارسال شد؛ نتیجهٔ هر گیرنده را ببینید.`:'ارسال تازه‌ای تأیید نشد؛ نتیجهٔ هر گیرنده را بررسی کنید.');
  }catch(e){if(fresh()){setError(storageDailyReadLimitNotice(e,language==='en')||message(e.message));if(kind==='preview')resetReview();else setTransportUnknown(true);}}
  finally{if(valid()){lock.current=false;setBusy('');}}
 }
 async function enableSchedulePolicy(){
  if(lock.current||!policyConfirmed||!scheduling?.enabled)return;
  lock.current=true;const request=++operation.current;setBusy('policy');setError('');
  try{
   const status=await api('mail-automation/scheduler?profile='+encodeURIComponent(person));
   if(!valid()||request!==operation.current)return;
   if(!Array.isArray(status.approvals))throw Error('scheduling_preference_not_verified');
   if(status.approvals.some(item=>['approved','sending'].includes(item.status)))throw Error('policy_active_approvals_require_settings');
   await api('mail-automation/settings?profile='+encodeURIComponent(person),{method:'POST',body:JSON.stringify({mode:'automatic'})});
   if(!valid()||request!==operation.current)return;
   const source=await api(path(''));if(!valid()||request!==operation.current)return;
   setStored({scope,epoch,data:{...data,source}});setPolicyConfirmed(false);setChecked(false);setScheduleConfirmed(false);
   notify('امکان زمان‌بندی فعال شد؛ ارسال هر پیام همچنان تأیید جداگانه می‌خواهد.');
  }catch(e){if(valid()&&request===operation.current)setError(storageDailyReadLimitNotice(e,language==='en')||message(e.message));}
  finally{if(valid()){lock.current=false;setBusy('');}}
 }
 const canSchedule=Boolean(scheduling?.enabled&&scheduling?.modeReady&&scheduling?.sourceEligible!==false&&selection.recipients.length<=3);
 async function schedule(quickTime){
  const instant=quickTime||when,delta=Date.parse(instant)-Date.now();
  if(lock.current||scheduleLocked||!preview||!checked||!reviewedReady||queue||!canSend||!canSchedule||(!quickTime&&(!scheduleConfirmed||invalidTime||timeInvalid))||!Number.isFinite(delta)||delta<=15000||delta>23.5*3600000)return;
  const request=++operation.current,selectedKey=payloadKey,fixedWhen=instant;
  const fresh=()=>valid()&&operation.current===request&&latest.current===selectedKey;
  lock.current=true;setBusy('schedule');setError('');setQueued({scope,epoch,payloadKey:selectedKey,consumed:true,kind:'schedule'});setChecked(false);setScheduleConfirmed(false);
  try{
   const scheduled=await scheduleRecipientBatch({api,person,prepared:preview.prepared,isActive:fresh,confirmReviewed:true,confirmSend:true,sendAfterISO:fixedWhen,onProgress:(item,items)=>{if(fresh())setResult({scope,epoch,items:[...items]});}});
   if(!fresh())return;
   const approvals=scheduled.results.map(item=>item.approval).filter(Boolean);
   setScheduleRecord({scope,epoch,approvals});setResult({scope,epoch,items:scheduled.results});if(scheduled.unknown)setScheduleUnknown(true);
   notify(approvals.length?`${approvals.length.toLocaleString(interfaceLocale('fa-IR'))} زمان‌بندی ثبت شد؛ وضعیت هر گیرنده را ببینید.`:'زمان‌بندی تازه‌ای تأیید نشد؛ وضعیت را بازخوانی کنید.');
  }catch(e){if(fresh()){setError(storageDailyReadLimitNotice(e,language==='en')||message(e.message));setScheduleUnknown(true);}}
  finally{if(valid()){lock.current=false;setBusy('');}}
 }
 async function cancelSchedule(approval){
  if(lock.current||approval.status!=='approved')return;
  lock.current=true;const request=++operation.current;setBusy('cancel');setError('');
  try{
   const result=await api('mail-automation/scheduler/cancel?profile='+encodeURIComponent(person),{method:'POST',body:JSON.stringify({approvalId:approval.id})});
   if(!valid()||request!==operation.current)return;
   if(result.id!==approval.id||result.status!=='cancelled')throw Error('application_changed_review_required');
   setScheduleRecord({scope,epoch,approvals:[...localSchedules.filter(item=>item.id!==approval.id),{...approval,...result}]});setChecked(false);setScheduleConfirmed(false);resetReview();
   const source=await api(path(''));if(!valid()||request!==operation.current)return;
   setStored({scope,epoch,data:{...data,source}});setScheduleRecord(null);setScheduleUnknown(false);notify('زمان‌بندی لغو شد. برای ارسال دیگر، پیش‌نمایش تازه بگیرید.');
  }catch(e){if(valid()&&request===operation.current){setError(storageDailyReadLimitNotice(e,language==='en')||message(e.message));setScheduleUnknown(true);}}
  finally{if(valid()){lock.current=false;setBusy('');}}
 }
 const scheduleDate=value=>{try{return new Intl.DateTimeFormat(interfaceLocale('fa-IR-u-ca-persian'),{timeZone:'Asia/Tehran',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));}catch{return 'زمان نیازمند بررسی';}};
 async function downloadCV(){if(!selection.cvVersionId||lock.current)return;lock.current=true;setBusy('cv');const request=++operation.current;try{const response=await apiResponse('cv/export?profile='+encodeURIComponent(person)+'&id='+encodeURIComponent(selection.cvVersionId)+'&format=docx'),blob=await response.blob();if(!valid()||request!==operation.current)return;const href=URL.createObjectURL(blob),link=document.createElement('a');link.href=href;link.download=person+'-application-cv.docx';link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);}catch(e){if(valid())setError(storageDailyReadLimitNotice(e,language==='en')||message(e.message));}finally{if(valid()){lock.current=false;setBusy('');}}}
 const contacts=(data?.source?.recipientDetails||[]).filter(item=>selection.recipients.includes(email(item.value)));
 const cvLabel=data?.cvs.find(item=>item.id===selection.cvVersionId)?.name||'رزومهٔ انتخاب‌شده';
 const schedulePanel=<details className="opportunity-mail-schedule" open={Boolean(!canSchedule&&scheduling?.enabled&&!scheduling.modeReady)}><summary><CalendarClock size={17}/>{canSchedule?t('زمان‌بندی ارسال با تقویم','Schedule using the calendar'):t('تنظیمات زمان‌بندی ارسال','Schedule settings')}</summary>
  {!scheduling?.enabled?<p className="notice">زمان‌بندی در سرور فعال نیست؛ ارسال دستی در دسترس است.</p>:scheduling.sourceEligible===false?<p className="notice">این منبع هنوز شرایط زمان‌بندی خودکار را ندارد؛ تازگی و اعتبار آن باید در سرور تأیید شود. ارسال دستی پس از بازبینی در دسترس است.</p>:!scheduling.modeReady?<div className="notice"><p>زمان‌بندی برای حساب شما خاموش است. فعال‌کردن این گزینه به‌تنهایی ایمیلی ارسال نمی‌کند؛ هر پیام را جداگانه تأیید می‌کنید.</p><label className="checkline"><input type="checkbox" checked={policyConfirmed} disabled={!!busy} onChange={e=>setPolicyConfirmed(e.target.checked)}/>اجازه می‌دهم پیام‌هایی که جداگانه تأیید می‌کنم، در زمان انتخابی ارسال شوند.</label><button type="button" className="secondary" disabled={!!busy||!policyConfirmed} onClick={enableSchedulePolicy}>{busy==='policy'?'در حال فعال‌سازی…':'فعال‌کردن زمان‌بندیِ تأییدشده برای حساب من'}</button><button type="button" className="text-button" onClick={onOpenSettings}>تنظیمات زمان‌بندی</button></div>:<fieldset disabled={!!busy} className="opportunity-mail-calendar">
   <legend>چه زمانی ارسال شود؟</legend><button type="button" className="text-button" onClick={()=>setWhen(new Date(Date.now()+3600000).toISOString())}>یک ساعت دیگر</button>
   <DualCalendar value={when} onChange={setWhen} timezone={zone} onTimezoneChange={setZone} onValidityChange={setInvalidTime}/>
   {selection.recipients.length>3&&<p className="notice">زمان‌بندی فعلی حداکثر سه گیرنده در هر نوبت دارد و سقف روزانهٔ حساب هم بررسی می‌شود؛ تعداد گیرندگان را کاهش دهید.</p>}{when&&(timeInvalid||invalidTime)&&<p className="notice" role="alert">زمان را بین ۱۵ ثانیه و ۲۳٫۵ ساعت آینده انتخاب کنید.</p>}
   <p className="section-help">ارسال در نوبت سرور پس از زمان انتخابی انجام می‌شود؛ حداکثر ۳۰ دقیقه فرصت دارد.</p>
   <label className="checkline"><input type="checkbox" checked={scheduleConfirmed} disabled={!checked||timeInvalid||invalidTime||selection.recipients.length>3} onChange={e=>setScheduleConfirmed(e.target.checked)}/>اجازه می‌دهم همین متن و رزومه، از همین صندوق به گیرندگان انتخاب‌شده، در زمان انتخابی ارسال شود.</label>
   <button type="button" className="primary" disabled={!!busy||!checked||!scheduleConfirmed||timeInvalid||invalidTime||scheduleLocked||!canSend||selection.recipients.length>3} onClick={()=>schedule()}><CalendarClock size={16}/>{busy==='schedule'?'در حال ثبت…':'ثبت زمان‌بندی ایمیل‌های انتخاب‌شده'}</button>
  </fieldset>}
 </details>;
 const additionalInfo=<>
  {application&&<p className="muted">{application.editedDraftId?t('نسخهٔ ویرایش‌شدهٔ همین درخواست، همراه با شواهد مرکز و رزومه بررسی می‌شود. برای تغییر دوباره، به ویرایشگر نامه برگردید.','This application’s edited version is checked against the clinic evidence and selected CV. Return to the letter editor to make further changes.'):t('متن از شواهد همین کلینیک و نسخهٔ رزومهٔ انتخاب‌شده ساخته شده است؛ برای تغییر آن، به ویرایشگر نامه برگردید.','The letter uses this clinic’s evidence and the selected CV. Return to the letter editor to make changes.')}{data&&!selection.presetId&&' قالب A/B/C مرتبط در حساب پیدا نشد؛ آن را از تنظیمات اضافه کنید.'}</p>}
  {data?.source.trust!=='official'&&<p className="muted">منبع رسمی تأیید نشده است؛ هویت مرکز را پیش از ارسال بررسی کنید.</p>}
  {contacts.map(contact=><div key={contact.value} className="opportunity-mail-contact"><bdi dir="ltr">{contact.value}</bdi><p>{contact.sourceRelation==='linked_page'?'ایمیل از صفحهٔ مرتبط مجموعه استخراج شده است.':'ایمیل از همین صفحهٔ آگهی استخراج شده است.'} {contact.contactRole==='application'?'برای درخواست همکاری منتشر شده است.':contact.contactRole==='organization_general'?'راه تماس عمومی مجموعه است.':'نقش گیرنده هنوز روشن نیست.'}</p><blockquote dir="auto"><MixedText>{contact.quote}</MixedText></blockquote>{safeURL(contact.sourceURL)&&<a href={safeURL(contact.sourceURL)} target="_blank" rel="noreferrer">منبع ایمیل انتخابی <ExternalLink size={12}/></a>}</div>)}
  <p className="muted">عنوان، گیرنده، متن و فایل رزومه را بررسی کنید؛ انتشار ایمیل به‌تنهایی هویت گیرنده را تأیید نمی‌کند.</p>
  {preview?.data&&<p className="muted">سقف روزانه: {preview.data.dailyLimit} · استفاده‌شده: {preview.data.reservedToday||0} · مبنا UTC</p>}
 </>;
 // Missing setup leads to the relevant control. Only an in-flight or consumed
 // operation disables this action; the transport still enforces every guard.
 const quickSchedule=preview&&!queue&&!scheduleLocked&&canSchedule&&<ScheduleMailAction
  key={preview.prepared.entries.map(e=>e.preview.reviewHash).join(':')} onSchedule={schedule}
  disabled={!!busy||!checked||!reviewedReady||!canSend}
  summary={<><bdi>{account?.email}</bdi> → <bdi>{selection.recipients.join(', ')}</bdi></>}/>;
 const sendDisabled=!!busy||!!queue||scheduleLocked||containsExistingQueue;
 const scheduledCount=last.filter(item=>item.status==='scheduled').length,scheduledAll=queue?.kind==='schedule'&&scheduledCount===selection.recipients.length&&!busy;
 const sentCount=last.filter(item=>item.status==='sent').length,unknownOutcome=transportUnknown||last.some(item=>['delivery_unknown','queue_unknown','sending'].includes(item.status));
 const sentAll=Boolean(queue&&queue.kind==='send'&&!busy&&selection.recipients.length&&sentCount===selection.recipients.length&&!unknownOutcome),outcome=scheduledAll?'scheduled':busy==='send'?'sending':sentAll?'sent':unknownOutcome?'unknown':queue?'partial':'ready';
 const sendLabel=queue?.kind==='schedule'?(busy?t('در حال زمان‌بندی…','Scheduling…'):scheduledAll?t('زمان‌بندی شد','Scheduled'):t('نتیجهٔ زمان‌بندی را بررسی کنید','Check scheduling results')):busy==='send'?t('در حال ارسال…','Sending…'):busy?t('در حال آماده‌سازی…','Preparing…'):sentAll?t('ارسال شد','Sent'):queue?queue.kind==='queue'?t('در صف؛ ارسال نشده','Queued; not sent'):t('نتیجهٔ ارسال را بررسی کنید','Review the send results'):preview&&checked&&reviewedReady?t('تأیید و ارسال ایمیل و رزومه','Confirm and send email and CV'):t('ارسال ایمیل و رزومه','Send email and CV');
 const missingRecipients=Boolean(data&&!data.source.publishedRecipients?.length);
 const pauseNotice=storageDailyReadLimitNotice(account?.pause,language==='en');
 const sendHint=pauseNotice|| (scheduledAll?t('زمان‌بندی شد. برای تغییر ساعت به پیش‌نویس‌ها و زمان‌بندی بروید.','Scheduled. Change the time in Drafts & scheduled.'):queue?'نتیجهٔ این نوبت پایین نمایش داده می‌شود.':scheduleLocked?'ابتدا وضعیت ارسال یا زمان‌بندی قبلی را بررسی کنید.':containsExistingQueue?'پیام قبلی در صف است؛ آن را در مرکز مکاتبات بررسی کنید.':!data?(busy?'در حال دریافت…':'اطلاعات آماده نشد؛ برای دریافت دوباره، ارسال را بزنید.'):missingRecipients?'ایمیل منتشرشده هنوز پیدا نشده است؛ لینک درخواست مرکز را ببینید.':account?.statusUnavailable?'وضعیت Gmail دریافت نشد؛ ابتدا وضعیت فرستنده را دوباره بررسی کنید.':!canSend?'ابتدا Gmail همین حساب را متصل کنید یا فرستندهٔ متصل را انتخاب کنید.':!selection.presetId||!selection.cvVersionId?reasons.preset_and_cv_required:!selection.recipients.length?'حداقل یک گیرنده از فهرست همین آگهی انتخاب کنید.':!preview?'۱. پیش‌نمایش را باز کنید؛ ۲. متن و رزومه را تأیید کنید؛ ۳. ارسال نهایی را بزنید.':!reviewedReady?'گیرندگان مسدودشده را بردارید و پیش‌نمایش تازه بگیرید.':!checked?'متن و رزومه را بخوانید و تیک بازبینی را بزنید.':'آمادهٔ ارسال از صندوق انتخاب‌شده به گیرندگان همین آگهی.');
 function focusStep(target,control){const node=target.current;node?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});(control?node?.querySelector(control):node)?.focus({preventScroll:true});}
 function primarySend(){
  if(sendDisabled)return;
  if(!data){load();return;}
  if(missingRecipients){focusStep(missingRecipientTarget);return;}
  if(account?.statusUnavailable){refreshAccounts();return;}
  if(!canSend){if(Object.values(data.accounts).some(item=>item.connected&&item.capabilities?.gmailSend===true))focusStep(fieldsTarget,'select[data-mail-sender]');else onOpenSettings();return;}
  if(!selection.presetId||!selection.cvVersionId){if(application){if(!selection.cvVersionId)onClose();else onOpenSettings();}else if(!selection.presetId&&!data.presets.length||!selection.cvVersionId&&!data.cvs.length)onOpenSettings();else focusStep(fieldsTarget,!selection.presetId?'select[data-mail-preset]':'select[data-mail-cv]');return;}
  if(!selection.recipients.length||preview&&!reviewedReady){focusStep(recipientTarget,'input');return;}
  if(!preview){action('preview');return;}
  if(!checked){focusStep(reviewTarget,'input[type="checkbox"]');return;}
  action('send');
 }
 return <section className={'opportunity-mail panel'+(compact?' opportunity-mail-compact':'')} aria-label="مکاتبه دربارهٔ همین فرصت" dir="rtl">
  <div className="section-head"><h3><Mail size={19}/>{compact?'ارسال یا زمان‌بندی':'درخواست برای همین فرصت'}</h3><button type="button" className={compact?'text-button':'icon'} onClick={onClose} aria-label={compact?'بازگشت به متن':'بستن مکاتبه'}>{compact?<><ArrowRight size={16}/>بازگشت به متن</>:<X size={18}/>}</button></div>
  <FloatingSendDock><div className="send-action-dock send-action-dock-inline" aria-label="اقدام ارسال همین آگهی"><div><strong>{preview?t('۲ · تأیید و ارسال برای همین آگهی','2 · Confirm and send for this advertisement'):t('ارسال برای همین آگهی','Send for this advertisement')}</strong><small id={'send-hint-'+oppId} role="status">{sendHint}</small>{queue&&<span className="send-progress-summary" data-outcome={outcome} role="status">{queue.kind==='schedule'?t('زمان‌بندی شد ','Scheduled '):t('ارسال تأییدشده: ','Confirmed sends: ')}{(queue.kind==='schedule'?scheduledCount:sentCount).toLocaleString(interfaceLocale('fa-IR'))}{t(' از ',' of ')}{selection.recipients.length.toLocaleString(interfaceLocale('fa-IR'))}{unknownOutcome&&t('؛ بعضی نتیجه‌ها نامشخص است','; some outcomes are unknown')}</span>}</div><div className="mail-dock-controls"><button type="button" className="primary send-execute-button" data-delivery-state={outcome} disabled={sendDisabled} aria-busy={Boolean(busy)} aria-describedby={'send-hint-'+oppId} onClick={primarySend}>{busy?<RefreshCw size={17} className="spin"/>:<Send size={17}/>}<span>{sendLabel}</span></button>{quickSchedule}</div></div></FloatingSendDock>
  {!compact&&<p><MixedText>{data?.source?.title||opportunity?.title||'فرصت انتخاب‌شده'}</MixedText></p>}
  <div className="opportunity-mail-actions opportunity-mail-context-actions">{sourceURL&&<a href={sourceURL} target="_blank" rel="noreferrer">اصل آگهی <ExternalLink size={14}/></a>}<button type="button" className="text-button" onClick={onOpenSettings}>تنظیمات حساب</button><button type="button" className="text-button" disabled={!!busy} onClick={load}><RefreshCw size={14}/> بازخوانی وضعیت</button></div>
  {error&&<p className="notice" role="alert"><MixedText>{message(error)}</MixedText></p>}
  {transportUnknown&&<p className="notice" role="status">نتیجهٔ بخشی از ارسال روشن نیست. این دسته دوباره اجرا نمی‌شود؛ وضعیت را در مرکز مکاتبات و پوشهٔ Sent بررسی کنید.</p>}
  {scheduleUnknown&&<p className="notice" role="status">نتیجهٔ زمان‌بندی روشن نیست. پیش از اقدام دیگر، «بازخوانی وضعیت» را بزنید.</p>}
  {!data?<p className="muted">{busy?'در حال آماده‌کردن درخواست…':'اطلاعات آماده نشد؛ دوباره وضعیت را بخوانید.'}</p>:<>
   {compact?<details className="opportunity-mail-extra"><summary>منبع و جزئیات بررسی</summary>{additionalInfo}</details>:additionalInfo}
   {scheduleRecords.length>0&&<div className="opportunity-mail-scheduled" aria-label="وضعیت زمان‌بندی همین فرصت">{scheduleRecords.map(approval=><div key={approval.id}>
    <strong>{scheduleStatuses[approval.status]||approval.status}</strong><p>تهران · {scheduleDate(approval.sendAfter)}</p><p className="muted"><bdi dir="ltr">{approval.sender}</bdi> ← <bdi dir="ltr">{approval.recipient}</bdi></p>
    {approval.message&&<details><summary>متن و پیوست برنامه‌ریزی‌شده</summary><ApplicationMailPreview message={approval.message} coverLetter={approval.coverLetter} attachments={approval.attachments} legacyAttachmentName={approval.attachmentName||(!approval.attachments?.length?t('نسخهٔ رزومهٔ ثبت‌شده با این پیام','CV version frozen with this message'):null)}/></details>}
    {approval.status==='approved'&&<button type="button" className="secondary" disabled={!!busy} onClick={()=>cancelSchedule(approval)}>{busy==='cancel'?'در حال لغو…':'لغو زمان‌بندی همین ایمیل'}</button>}
   </div>)}</div>}
   {!data.source.publishedRecipients?.length?<div className="notice opportunity-mail-missing-recipient" ref={missingRecipientTarget} tabIndex={-1}><p>{reasons.published_recipient_missing}</p>{sourceURL&&<a href={sourceURL} target="_blank" rel="noreferrer">بازکردن درخواست رسمی مرکز <ExternalLink size={14}/></a>}<p className="section-help">به نشانی حدسی ایمیل نمی‌فرستیم؛ اطلاعات تماس تازه پس از بررسی منبع در همین پرونده ثبت می‌شود.</p></div>:<>
    <div className="opportunity-mail-fields two-col" ref={fieldsTarget}>
     {(!compact||!application)&&<><label>قالب ایمیل<select data-mail-preset value={selection.presetId} disabled={!!busy||!!queue||!!application||scheduleLocked} onChange={e=>change('presetId',e.target.value)}><option value="">قالب را انتخاب کنید</option>{data.presets.map(x=><option key={x.id} value={x.id}>{x.name||x.subject||'قالب'}{x.isDefault?' · پیش‌فرض':''}</option>)}</select></label>
     <label>رزومهٔ پیوست<select data-mail-cv value={selection.cvVersionId} disabled={!!busy||!!queue||!!application||scheduleLocked} onChange={e=>change('cvVersionId',e.target.value)}><option value="">رزومه را انتخاب کنید</option>{data.cvs.map(x=><option key={x.id} value={x.id}>{x.name||'رزومه'}{x.isDefault?' · پیش‌فرض':''}</option>)}</select></label></>}
     <label>فرستنده<select data-mail-sender value={selection.mailbox} disabled={!!busy||!!queue||scheduleLocked} onChange={e=>change('mailbox',e.target.value)}><option value="primary">{googleAccountLabel(person,'primary',data?.accounts?.primary?.email)}</option><option value="secondary">{googleAccountLabel(person,'secondary',data?.accounts?.secondary?.email)}</option></select></label>
     <fieldset className="opportunity-recipient-picker" ref={recipientTarget} disabled={recipientsLocked}><legend>گیرندگان · {selection.recipients.length.toLocaleString(interfaceLocale('fa-IR'))} انتخاب‌شده</legend><div className="opportunity-recipient-actions"><button type="button" className="text-button" onClick={()=>change('recipients',publishedAddresses)}>انتخاب همه</button><button type="button" className="text-button" onClick={()=>change('recipients',[])}>برداشتن همه</button></div><div className="opportunity-recipient-list">{publishedAddresses.map(address=><label key={address} className="checkline"><input type="checkbox" checked={selection.recipients.includes(address)} onChange={e=>change('recipients',e.target.checked?[...selection.recipients,address]:selection.recipients.filter(item=>item!==address))}/><span><bdi dir="ltr">{address}</bdi><small className="recipient-role">{roleLabels[recipientRole(data.source,address)]||roleLabels.unknown}</small></span></label>)}</div><p className="section-help">همهٔ ایمیل‌های منتشرشده ابتدا انتخاب‌اند؛ برای هر گیرنده ایمیل جدا فرستاده می‌شود.</p></fieldset>
    </div>
    {compact&&application&&<p className="opportunity-mail-attachment"><FileText size={15}/><MixedText>{cvLabel}</MixedText><button type="button" className="text-button" disabled={!!busy||!selection.cvVersionId} onClick={downloadCV}>دریافت رزومه</button></p>}
    {pauseNotice?<p className="notice">{pauseNotice}</p>:account?.statusUnavailable?<p className="notice">وضعیت Gmail دریافت نشد؛ این خطا به معنی قطع اتصال نیست. <button type="button" className="text-button" disabled={!!busy} onClick={refreshAccounts}>بررسی دوبارهٔ وضعیت Gmail</button></p>:!canSend&&<p className="notice">اتصال و اجازهٔ ارسال Gmail همین صندوق لازم است. <button type="button" className="text-button" onClick={onOpenSettings}>اتصال Gmail برای ارسال</button></p>}
    {account?.error&&<p className="notice"><MixedText>{account.error}</MixedText></p>}
    {!selection.presetId&&<p className="notice">{application?'قالب A/B/C انتخاب‌شده در این حساب موجود نیست؛ از «تنظیمات حساب» قالب‌های آرش را اضافه کنید.':'قالب ایمیل را انتخاب کنید؛ اگر فهرست خالی است، از تنظیمات حساب قالب بسازید.'}</p>}
    {!selection.cvVersionId&&<p className="notice">{application?'به متن نامه برگردید و نسخهٔ رزومه را انتخاب کنید.':'نسخهٔ رزومهٔ پیوست را انتخاب کنید.'}</p>}
    {!scheduleLocked&&<div className="opportunity-mail-actions">{!compact&&<button type="button" className="secondary" disabled={!!busy||!selection.cvVersionId} onClick={downloadCV}><FileText size={15}/> دریافت همین رزومه برای بازبینی</button>}<button type="button" className="secondary" disabled={!!busy||!!queue||!canSend||!selection.presetId||!selection.cvVersionId||!selection.recipients.length} onClick={()=>action('preview')}><Eye size={15}/>{busy==='preview'?'در حال بررسی…':compact?'پیش‌نمایش نهایی ایمیل':'نمایش ایمیل و پیوست پیش از ارسال'}</button></div>}
    {preview&&<div className="opportunity-mail-review send-preview" ref={reviewTarget} tabIndex={-1}>
     {preview.prepared.blocked.length>0&&<div className="notice" role="alert"><strong>بعضی گیرندگان آمادهٔ ارسال نیستند؛ تیک آن‌ها را بردارید و دوباره پیش‌نمایش بگیرید.</strong>{preview.prepared.blocked.map((item,index)=><p key={item.recipient+':'+index}><bdi dir="ltr">{item.recipient}</bdi> · <MixedText>{message(item.reason)}</MixedText></p>)}</div>}
     {containsExistingQueue&&<p className="notice">برای بعضی گیرندگان پیام قبلی در صف است؛ ارسال دستی دوباره انجام نمی‌شود. برای اقدام روی آن پیام، مرکز مکاتبات را باز کنید یا پس از لغو برنامهٔ قبلی، زمان‌بندی تازه تعیین کنید.</p>}{preview.prepared.entries.map((entry,index)=><details className="opportunity-recipient-preview" key={entry.id} open={index===0}><summary><bdi dir="ltr">{entry.recipient}</bdi> · متن و پیوست</summary><div className="opportunity-mail-envelope"><span>از <bdi dir="ltr">{entry.sender}</bdi></span></div><ApplicationMailPreview message={entry.preview.message} coverLetter={entry.preview.coverLetter} attachments={entry.preview.attachments} legacyAttachmentName={!entry.preview.attachments?.length?entry.preview.recipients[0]?.attachmentName:null}/></details>)}
     {!queue&&!scheduleLocked&&<><label className="checkline"><input type="checkbox" checked={checked} disabled={!!busy||!reviewedReady} onChange={e=>{setChecked(e.target.checked);setScheduleConfirmed(false);}}/>{t('گیرندگان، متن ایمیل و همهٔ پیوست‌های نمایش‌داده‌شده را بررسی کردم.','I reviewed the recipients, email body and every attachment shown.')}
</label><div className="opportunity-mail-send-actions"><button type="button" className="primary" disabled={!!busy||!checked||!reviewedReady||containsExistingQueue} onClick={()=>action('send')}><Send size={16}/>{busy==='send'?'در حال ارسال…':'ارسال ایمیل و رزومه به گیرندگان انتخاب‌شده'}</button>
      {quickSchedule}
      {preview.prepared.entries.length>0&&<SaveMailDraft person={person} disabled={!!busy} drafts={preview.prepared.entries.map(entry=>publicMailDraft(entry,opportunity?.title))}/>}
      {!compact&&<button type="button" className="text-button" disabled={!!busy||!checked||!reviewedReady||containsExistingQueue} onClick={()=>action('queue')}>فقط ذخیره در صف؛ بدون ارسال</button>}</div>{schedulePanel}</>}
    </div>}
    {(queue||last.length>0)&&<div className="notice opportunity-mail-queued" aria-label="نتیجهٔ ارسال برای هر گیرنده"><strong>نتیجهٔ هر گیرنده</strong>{last.length?last.map((item,index)=><p key={item.id||item.recipient+':'+index}><bdi dir="ltr">{item.recipient}</bdi> · {statuses[item.status]||scheduleStatuses[item.status]||message(item.reason)||item.status}{item.reason&&<small className="recipient-result-reason"><MixedText>{message(item.reason)}</MixedText></small>}</p>):<p>در حال ثبت نتیجه…</p>}{!busy&&selection.recipients.filter(address=>!last.some(item=>item.recipient===address)).map(address=><p key={address}><bdi dir="ltr">{address}</bdi> · این گیرنده اجرا نشد؛ عملیات پیش از رسیدن به آن متوقف شد.</p>)}<p className="section-help">این دسته دوباره اجرا نمی‌شود. برای موارد نامشخص، مرکز مکاتبات و پوشهٔ Sent را بررسی کنید.</p></div>}

   </>}
  </>}
 </section>;
}
