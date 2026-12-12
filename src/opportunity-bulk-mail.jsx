import {SaveMailDraft,ScheduleMailAction} from './mail-actions';
import {ApplicationMailPreview,applicationDocumentError,publicMailDraft,prepareOpportunityPreview} from './opportunity-mail';
import {interfaceLocale,useInterfaceLanguage} from './interface-locale.mjs';
import React,{useEffect,useRef,useState} from 'react';
import {Mail,Send,RefreshCw,FileText,X} from 'lucide-react';
import {api,apiResponse,storageDailyReadLimitNotice} from './api';
import {MixedText} from './mixed-text';
import {googleAccountLabel} from './google-account-labels.mjs';
import {sendRecipientBatch,scheduleRecipientBatch} from './opportunity-recipient-batch.mjs';
import './opportunity-bulk-mail.css';
import './send-action-dock.css';
import {FloatingSendDock} from './send-action-dock';

const rows=v=>Array.isArray(v)?v:v?.items||v?.versions||v?.presets||[];
const name=item=>typeof item.organization==='string'?item.organization:item.organization?.name||item.organizationName||item.title||'مرکز انتخاب‌شده';
const emails=values=>[...new Set((Array.isArray(values)?values:[]).filter(v=>typeof v==='string'&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v)).map(v=>v.toLowerCase()))];
const messages={gp_application_pdf_text_unsupported:'متن رزومه یا کاورلتر برای ساخت PDF قابل پردازش نیست؛ متن را بررسی و پیش‌نمایش تازه بگیرید.',gp_application_signature_required:'اطلاعات امضای نامه را در پروفایل همین حساب کامل کنید.',signature_name_required:'نام کامل آرش در پروفایل لازم است.',signature_email_required:'ایمیل تماسِ امضای نامه را در پروفایل آرش تکمیل کنید.',signature_phone_required:'تلفن تماسِ امضای نامه را در پروفایل آرش تکمیل کنید.',batch_limit_reached:'سقف هر نوبت ۲۰ پیام است؛ موارد اضافی ارسال نمی‌شوند.',duplicate_recipient:'این نشانی در آگهی دیگری هم انتخاب شده؛ فقط یک پیام برای آن آماده می‌شود.',recipient_suppressed:'این نشانی در فهرست عدم ارسال حساب شماست.',daily_quota_reached:'سقف امروز تکمیل شده است.',published_recipient_missing:'ایمیلی برای درخواست در منبع منتشر نشده است.',source_observation_stale:'دریافت منبع قدیمی است؛ منبع باید دوباره بررسی شود.',source_closed_or_future:'آگهی اکنون قابل اقدام نیست.',opportunity_closed_or_future:'آگهی اکنون قابل اقدام نیست.',application_changed_review_required:'اطلاعات نامه تغییر کرده؛ متن تازه را دوباره بررسی کنید.',sender_connection_changed:'اتصال فرستنده تغییر کرده؛ بازبینی تازه لازم است.',batch_consumed:'این نوبت قبلاً استفاده شده است؛ نتیجه‌ها را بررسی کنید.',queue_unknown:'نتیجهٔ ثبت صف روشن نیست؛ از تکرار ارسال خودداری کنید.',delivery_unknown:'نتیجهٔ ارسال روشن نیست؛ پوشهٔ Sent همین حساب را بررسی کنید.'};
const rawReason=value=>messages[value]||value||'این مورد آماده نشد؛ از پروندهٔ همان آگهی بررسی کنید.';
const statuses={sent:'ارسال تأیید شد',queued:'در صف؛ ارسال نشده',not_attempted:'هنوز اقدام نشده؛ ادامهٔ این نوبت متوقف شد',sending:'در حال بررسی نتیجه؛ دوباره ارسال نکنید',reused:'پیام قبلی؛ دوباره ارسال نشد',failed:'ارسال نشد',delivery_unknown:'نتیجهٔ ارسال نامشخص',queue_unknown:'وضعیت صف نامشخص',cancelled:'ادامه متوقف شد',blocked:'متوقف شد'};

export function OpportunityBulkMail(props){
 // An owner/advertisement change starts a separate draft session immediately;
 // old content must not remain visible until a replacement request settles.
 const scope=props.person+':'+props.opportunities.map(item=>item.id).join(',');
 return <ScopedOpportunityBulkMail key={scope} {...props}/>;
}
function ScopedOpportunityBulkMail({person,opportunities,onClose,onOpenSettings,onBusyChange,notify=()=>{}}){
 const language=useInterfaceLanguage(),t=(fa,en)=>language==='en'?en:fa;
 const reason=value=>storageDailyReadLimitNotice({code:value},language==='en')||applicationDocumentError(value,language)||rawReason(value);
 const scope=person+':'+opportunities.map(item=>item.id).join(','),identity=useRef(scope),mounted=useRef(true),operation=useRef(0),lock=useRef(false),draftTarget=useRef(null),finalTarget=useRef(null),settingsTarget=useRef(null),preparationAbort=useRef(null);
 if(identity.current!==scope){identity.current=scope;operation.current++;}
 const active=seq=>mounted.current&&identity.current===scope&&operation.current===seq;
 const [data,setData]=useState(null),[cvId,setCvId]=useState(''),[presetId,setPresetId]=useState(''),[variant,setVariant]=useState('auto'),[mailbox,setMailbox]=useState('primary');
 const [drafts,setDrafts]=useState([]),[prepared,setPrepared]=useState(null),[reviewed,setReviewed]=useState(false),[results,setResults]=useState([]),[busy,setBusy]=useState(''),[error,setError]=useState(''),[consumed,setConsumed]=useState(false);
 const [scheduleAttempt,setScheduleAttempt]=useState(false);
 const account=data?.accounts?.[mailbox],canSend=account?.connected&&account.capabilities?.gmailSend===true&&!account.statusUnavailable;
 useEffect(()=>{onBusyChange?.(Boolean(busy));return()=>onBusyChange?.(false);},[busy,onBusyChange]);
 useEffect(()=>{mounted.current=true;loadSetup();return()=>{mounted.current=false;operation.current++;lock.current=false;preparationAbort.current?.abort();};},[scope]);
 function clearReview(){setScheduleAttempt(false);setPrepared(null);setReviewed(false);setResults([]);setConsumed(false);}
 function change(setter,value){operation.current++;setter(value);setDrafts([]);clearReview();setError('');}
 async function loadSetup(){
  if(lock.current)return;lock.current=true;const seq=++operation.current;setBusy('setup');setError('');
  try{
   const [cvs,presets,primary,secondary]=await Promise.all([api('cv/versions?profile='+person),api('presets?profile='+person),readAccount('primary'),readAccount('secondary')]);
   if(!active(seq))return;const versions=rows(cvs),templates=rows(presets);setData({cvs:versions,presets:templates,accounts:{primary,secondary}});setCvId(versions.find(item=>item.isDefault||item.is_default)?.id||versions[0]?.id||'');setPresetId(templates.find(item=>item.isDefault||item.is_default)?.id||'');
  }catch(e){if(active(seq))setError(storageDailyReadLimitNotice(e,language==='en')||reason(e.message));}finally{if(active(seq)){setBusy('');lock.current=false;}}
 }
 async function readAccount(slot){
  try{return await api('google/status?profile='+person+'&mailbox='+slot);}
  catch(error){return {statusUnavailable:true,...(error?.code==='storage_daily_read_limit'?{pause:error}:{})};}
 }
 async function refreshAccounts(){
  if(lock.current||consumed)return;lock.current=true;const seq=++operation.current;setBusy('accounts');setError('');clearReview();
  try{const [primary,secondary]=await Promise.allSettled([readAccount('primary'),readAccount('secondary')]);if(!active(seq))return;setData(current=>current?{...current,accounts:{primary:primary.status==='fulfilled'?primary.value:{statusUnavailable:true},secondary:secondary.status==='fulfilled'?secondary.value:{statusUnavailable:true}}}:null);}
  finally{if(active(seq)){setBusy('');lock.current=false;}}
 }
 async function downloadCV(){
  if(lock.current||!cvId)return;lock.current=true;const seq=++operation.current;setBusy('cv');setError('');
  try{const response=await apiResponse('cv/export?'+new URLSearchParams({profile:person,id:cvId,format:'docx'})),blob=await response.blob();if(!active(seq))return;const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=person+'-application-cv.docx';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){if(active(seq))setError(storageDailyReadLimitNotice(e,language==='en')||reason(e.message));}finally{if(active(seq)){lock.current=false;setBusy('');}}
 }
 async function readDraft(path,parentSignal){
  const controller=new AbortController(),stop=()=>controller.abort();
  if(parentSignal.aborted)stop();else parentSignal.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,20000);
  try{return await api(path,{signal:controller.signal});}
  finally{clearTimeout(timer);parentSignal.removeEventListener('abort',stop);}
 }
 async function prepareDrafts(){
  if(lock.current||!cvId||!canSend||(person!=='arash'&&!presetId))return;
  lock.current=true;const seq=++operation.current,controller=new AbortController();preparationAbort.current=controller;setBusy('drafts');setError('');clearReview();setDrafts([]);const next=new Array(opportunities.length);let cursor=0;
  try{
   async function worker(){for(;;){
    if(!active(seq)||controller.signal.aborted)return;const index=cursor++;if(index>=opportunities.length)return;const opportunity=opportunities[index];
    try{
     // Two independent GETs per clinic, with at most two clinics in flight.
     // Transport, review hashes and final send remain strictly sequential.
     const responses=await Promise.allSettled([readDraft('opportunities/'+opportunity.id+'/mail?profile='+person,controller.signal),person==='arash'?readDraft('gp-applications/'+opportunity.id+'/package?'+new URLSearchParams({profile:person,variant,cvVersionId:cvId}),controller.signal):Promise.resolve(null)]);
     if(!active(seq)||controller.signal.aborted)return;
     if(responses[0].status!=='fulfilled')throw responses[0].reason;const source=responses[0].value;
     if(source.opportunityId!==opportunity.id)throw Error('شناسهٔ آگهی دریافت‌شده همخوان نیست.');
     const recipients=emails(source.publishedRecipients);
     if(!recipients.length)throw Error('published_recipient_missing');
     if(source.scheduling?.approvals?.some(item=>['approved','sending'].includes(item.status)))throw Error('این آگهی زمان‌بندی فعال دارد؛ ابتدا وضعیت آن را در پروندهٔ آگهی بررسی کنید.');
     let pack=null;
     if(person==='arash'){
      if(responses[1].status!=='fulfilled')throw responses[1].reason;pack=responses[1].value;
      if(pack.profileId!=='arash'||pack.opportunityId!==opportunity.id||pack.cvVersionId!==cvId||!pack.previewBody||!pack.suggestedSelection?.clinicQuote||!pack.suggestedSelection?.cvQuote||!['A','B','C'].includes(pack.variant))throw Error('نامهٔ منبع‌دار این مرکز کامل نیست؛ پروندهٔ آگهی را باز کنید.');
      const blocker=(Array.isArray(pack.missingFields)?pack.missingFields:[]).find(code=>!['clinic_quote_required','cv_quote_required','cv_confirmation_required','template_placeholders_require_review'].includes(code));if(blocker)throw Error(blocker);
      if(!data.presets.some(item=>item.name===pack.templateName))throw Error('قالب A/B/C این حساب موجود نیست؛ از تنظیمات حساب آن را اضافه کنید.');
     }
     next[index]={opportunity,source,pack,recipients,reviewed:false,error:''};
    }catch(e){if(!active(seq)||controller.signal.aborted)return;
     if(e?.code==='storage_daily_read_limit'){
      controller.abort();
      setError(storageDailyReadLimitNotice(e,language==='en'));return;
     }
     next[index]={opportunity,recipients:[],reviewed:false,error:reason(e.message)};}
    if(active(seq))setDrafts(next.filter(Boolean));
   }}
   await Promise.allSettled(Array.from({length:Math.min(2,opportunities.length)},()=>worker()));
  }finally{if(preparationAbort.current===controller)preparationAbort.current=null;if(active(seq)){setBusy('');lock.current=false;}}
 }
 function cancelDraftPreparation(){
  if(busy!=='drafts')return;operation.current++;preparationAbort.current?.abort();preparationAbort.current=null;lock.current=false;setBusy('');setError('آماده‌سازی متوقف شد؛ نامه‌های آماده حفظ شدند و هنوز هیچ ایمیلی ارسال نشده است.');
 }
 function chooseRecipients(id,recipients){if(lock.current||consumed)return;setDrafts(current=>current.map(item=>item.opportunity.id===id?{...item,recipients:emails(recipients),reviewed:false}:item));clearReview();}
 function approveDraft(id,value){setDrafts(current=>current.map(item=>item.opportunity.id===id?{...item,reviewed:value}:item));clearReview();}
 async function finalPreview(){
  const ready=drafts.filter(item=>!item.error&&item.recipients.length);
  if(lock.current||!ready.length||ready.some(item=>!item.reviewed)||!canSend)return;
  lock.current=true;const seq=++operation.current;setBusy('preview');setError('');setPrepared(null);setReviewed(false);setResults([]);setConsumed(false);
  try{
   const plans=[];
   for(const draft of ready){
    if(!active(seq))return;let application,selectedPreset=presetId;
    if(person==='arash'){
     const pack=draft.pack;application={variant:pack.variant,subjectIndex:0,clinicQuote:pack.suggestedSelection.clinicQuote,cvQuote:pack.suggestedSelection.cvQuote,confirmCvQuote:true};
     const canonical=await api('gp-applications/'+draft.opportunity.id+'/package?profile='+person,{method:'POST',body:JSON.stringify({...application,cvVersionId:cvId})});if(!active(seq))return;
     if(!canonical.readyForReview||canonical.profileId!==person||canonical.opportunityId!==draft.opportunity.id||canonical.cvVersionId!==cvId||canonical.body!==pack.previewBody||canonical.subjects?.[0]!==pack.subjects?.[0]||canonical.templateName!==pack.templateName)throw Error('application_changed_review_required');
     selectedPreset=data.presets.find(item=>item.name===canonical.templateName)?.id;
    }
    plans.push({opportunityId:draft.opportunity.id,presetId:selectedPreset,cvVersionId:cvId,mailbox,recipients:draft.recipients,...(application?{application}:{})});
   }
   const result=await prepareOpportunityPreview({person,plans,isActive:()=>active(seq)});if(active(seq))setPrepared(result);
  }catch(e){if(active(seq))setError(storageDailyReadLimitNotice(e,language==='en')||reason(e.message));}finally{if(active(seq)){setBusy('');lock.current=false;}}
 }
 const schedulePolicies=prepared?.entries.map(entry=>drafts.find(draft=>draft.opportunity.id===entry.opportunityId)?.source?.scheduling)||[];
 const scheduleRestriction=prepared?.entries.length>3?t('برای زمان‌بندی حداکثر سه گیرنده انتخاب کنید.','Choose up to three recipients to schedule.')
  :schedulePolicies.some(policy=>!policy?.enabled)?t('زمان‌بندی در سرور فعال نیست.','Scheduled sending is disabled on the server.')
  :schedulePolicies.some(policy=>policy.sourceEligible===false)?t('یکی از آگهی‌ها شرایط زمان‌بندی را ندارد. آن را جداگانه بررسی کنید.','One listing is ineligible for scheduled sending. Review it separately.')
  :schedulePolicies.some(policy=>!policy.modeReady)?t('زمان‌بندی را در تنظیمات حساب فعال کنید و آگهی‌ها را دوباره باز کنید.','Enable scheduling in account settings and reopen the listings.'):'';
 const send=()=>deliver();
 async function deliver(sendAfter){
  const scheduling=typeof sendAfter==='string';
  if(lock.current||!canSend||!prepared?.entries?.length||!reviewed||consumed||scheduling&&scheduleRestriction)return;
  lock.current=true;const seq=++operation.current;setBusy(scheduling?'schedule':'send');setScheduleAttempt(scheduling);setError('');setConsumed(true);setReviewed(false);setResults([]);
  try{
   const input={api,person,prepared,isActive:()=>active(seq),confirmReviewed:true,onProgress:(item,all)=>{if(active(seq))setResults([...all]);}};
   const result=scheduling?await scheduleRecipientBatch({...input,confirmSend:true,sendAfter}):await sendRecipientBatch(input);
   if(active(seq)){setResults(result.results||result.items||[]);notify('نتیجهٔ هر نشانی در همین بخش نمایش داده شد.');}
  }catch(e){if(active(seq))setError(storageDailyReadLimitNotice(e,language==='en')||reason(e.message));}finally{if(active(seq)){setBusy('');lock.current=false;}}
 }
 const readyDrafts=drafts.filter(item=>!item.error&&item.recipients.length),count=readyDrafts.reduce((sum,item)=>sum+item.recipients.length,0);
 const quickSchedule=prepared?.entries.length>0&&!consumed&&!scheduleRestriction&&<ScheduleMailAction
  disabled={!!busy||!reviewed||!canSend} onSchedule={deliver}
  summary={<><bdi>{account?.email}</bdi> → <bdi>{prepared.entries.map(entry=>entry.recipient).join(', ')}</bdi></>}/>;
 const bulkDisabled=!!busy||consumed;
 const scheduledCount=results.filter(item=>item.status==='scheduled').length,scheduledAll=Boolean(scheduleAttempt&&!busy&&scheduledCount&&scheduledCount===prepared?.entries.length);
 const sentCount=results.filter(item=>item.status==='sent').length,unknownOutcome=results.some(item=>['delivery_unknown','queue_unknown','sending','schedule_unknown'].includes(item.status)),sentAll=Boolean(consumed&&!busy&&prepared?.entries?.length&&sentCount===prepared.entries.length&&!unknownOutcome),outcome=busy==='schedule'?'scheduling':scheduledAll?'scheduled':busy==='send'?'sending':sentAll?'sent':unknownOutcome?'unknown':consumed?'partial':'ready';
 const selectedAdCount=prepared?new Set(prepared.entries.map(item=>item.opportunityId)).size:opportunities.length;
 const bulkLabel=scheduleAttempt?(busy?t('در حال زمان‌بندی…','Scheduling…'):scheduledAll?t('زمان‌بندی شد','Scheduled'):t('نتیجهٔ زمان‌بندی را بررسی کنید','Check scheduling results')):busy==='send'?t('در حال ارسال…','Sending…'):busy?t('در حال آماده‌سازی…','Preparing…'):sentAll?t('ارسال شد','Sent'):consumed?t('نتیجهٔ ارسال را بررسی کنید','Review the send results'):prepared&&reviewed?t('تأیید و ارسال برای ','Confirm and send for ')+selectedAdCount.toLocaleString(interfaceLocale('fa-IR'))+t(' آگهی',' advertisements'):t('ارسال برای ','Send for ')+opportunities.length.toLocaleString(interfaceLocale('fa-IR'))+t(' آگهی',' advertisements');
 const pauseNotice=storageDailyReadLimitNotice(account?.pause,language==='en');
 const bulkHint=pauseNotice|| (consumed?'نتیجهٔ این نوبت پایین نمایش داده می‌شود.':!data?(busy?'در حال دریافت…':'اطلاعات آماده نشد؛ برای دریافت دوباره، ارسال گروهی را بزنید.'):account?.statusUnavailable?'وضعیت Gmail دریافت نشد؛ ابتدا وضعیت فرستنده را دوباره بررسی کنید.':!canSend?'ابتدا Gmail همین حساب را متصل کنید یا فرستندهٔ متصل را انتخاب کنید.':!cvId?'رزومهٔ پیوست را برای این گروه انتخاب کنید.':person!=='arash'&&!presetId?'قالب ایمیل را برای این گروه انتخاب کنید.':!drafts.length?'۱. نامه‌های اختصاصی را آماده کنید؛ ۲. هر نامه را بررسی کنید؛ ۳. ارسال نهایی گروهی را بزنید.':!readyDrafts.length?'برای این انتخاب‌ها گیرندهٔ آماده‌ای پیدا نشد؛ موارد را بررسی کنید.':!prepared?(readyDrafts.some(item=>!item.reviewed)?'نامه و گیرنده‌های هر مرکز را باز کنید و تیک بازبینی آن را بزنید.':'نامه‌ها بازبینی شده‌اند؛ پیش‌نمایش نهایی را باز کنید.'):!reviewed?'پیش‌نمایش نهایی را بخوانید و تأیید ارسال را بزنید.':'فقط پیام‌های بازبینی‌شده از صندوق انتخاب‌شده ارسال می‌شوند.');
 function focusStep(target,control){const node=target.current;node?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});(control?node?.querySelector(control):node)?.focus({preventScroll:true});}
 function primaryBulkSend(){
  if(bulkDisabled)return;
  if(!data){loadSetup();return;}
  if(account?.statusUnavailable){refreshAccounts();return;}
  if(!canSend){if(Object.values(data.accounts).some(item=>item.connected&&item.capabilities?.gmailSend===true))focusStep(settingsTarget,'select[data-bulk-sender]');else onOpenSettings?.();return;}
  if(!cvId||person!=='arash'&&!presetId){if(!cvId&&!data.cvs.length||person!=='arash'&&!presetId&&!data.presets.length)onOpenSettings?.();else focusStep(settingsTarget,!cvId?'select[data-bulk-cv]':'select[data-bulk-preset]');return;}
  if(!drafts.length){prepareDrafts();return;}
  if(!readyDrafts.length||readyDrafts.some(item=>!item.reviewed)){draftTarget.current?.querySelectorAll('details.bulk-mail-draft').forEach(node=>{node.open=true;});focusStep(draftTarget);return;}
  if(!prepared){finalPreview();return;}
  if(!reviewed){focusStep(finalTarget,'input[type="checkbox"]');return;}
  send();
 }
 return <section className="opportunity-bulk-mail panel opportunity-bulk-mail-with-dock" aria-label="ارسال دسته‌ای برای آگهی‌های منتخب" dir="rtl">
  <div className="section-head"><div><h3><Mail size={18}/> ارسال برای آگهی‌های منتخب</h3><p className="section-help">برای هر مرکز نامهٔ خودش و برای هر نشانی یک ایمیل جدا آماده می‌شود؛ گیرنده‌ها آدرس یکدیگر را نمی‌بینند.</p></div><button type="button" className="icon" aria-label="بستن ارسال دسته‌ای" disabled={!!busy} onClick={onClose}><X size={17}/></button></div>
  <p className="section-help">{opportunities.length.toLocaleString(interfaceLocale('fa-IR'))} آگهی · سقف هر نوبت ۲۰ پیام و سقف واقعی همان حساب است. انتخاب پیش‌فرض همهٔ ایمیل‌های منتشرشدهٔ هر آگهی است؛ ارسال فقط پس از بازبینی و تأیید شما انجام می‌شود.</p>
  <FloatingSendDock><div className="send-action-dock send-action-dock-floating" aria-label="اقدام ارسال گروهی"><div><strong>{t('ارسال گروهی ایمیل‌ها','Send application emails as a batch')}</strong><small id="bulk-send-hint" role="status">{bulkHint}</small>{consumed&&<span className="send-progress-summary" data-outcome={outcome} role="status">{scheduleAttempt?t('زمان‌بندی شد ','Scheduled '):t('ارسال تأییدشده: ','Confirmed sends: ')}{(scheduleAttempt?scheduledCount:sentCount).toLocaleString(interfaceLocale('fa-IR'))}{t(' از ',' of ')}{(prepared?.entries?.length||count).toLocaleString(interfaceLocale('fa-IR'))}{unknownOutcome&&t('؛ بعضی نتیجه‌ها نامشخص است','; some outcomes are unknown')}</span>}</div><div className="mail-dock-controls"><button type="button" className="primary send-execute-button" data-delivery-state={outcome} aria-busy={Boolean(busy)} aria-describedby="bulk-send-hint" disabled={bulkDisabled} onClick={primaryBulkSend}>{busy?<RefreshCw size={17} className="spin"/>:<Send size={17}/>}<span>{bulkLabel}</span></button>{quickSchedule}</div></div></FloatingSendDock>
  {error&&<p className="notice" role="alert"><MixedText>{reason(error)}</MixedText></p>}
  {!data?<button className="secondary" disabled={!!busy} type="button" onClick={loadSetup}><RefreshCw size={15}/>{busy?'در حال دریافت…':'دریافت دوبارهٔ تنظیمات'}</button>:<>
   <div className="bulk-mail-settings" ref={settingsTarget}>
    <label>رزومهٔ پیوست<select data-bulk-cv aria-label="رزومهٔ ارسال دسته‌ای" value={cvId} disabled={!!busy||consumed} onChange={e=>change(setCvId,e.target.value)}><option value="">رزومه را انتخاب کنید</option>{data.cvs.map(item=><option key={item.id} value={item.id}>{item.name||'رزومه'}{item.isDefault?' · پیش‌فرض':''}</option>)}</select></label>
    <label>فرستنده<select data-bulk-sender aria-label="فرستندهٔ ارسال دسته‌ای" value={mailbox} disabled={!!busy||consumed} onChange={e=>change(setMailbox,e.target.value)}><option value="primary">{googleAccountLabel(person,'primary',data.accounts.primary?.email)}</option><option value="secondary">{googleAccountLabel(person,'secondary',data.accounts.secondary?.email)}</option></select></label>
    {person==='arash'?<label>سبک نامه<select aria-label="سبک نامهٔ دسته‌ای" value={variant} disabled={!!busy||consumed} onChange={e=>change(setVariant,e.target.value)}><option value="auto">متناسب با هر مرکز</option><option value="A">A · شبکهٔ درمانی</option><option value="B">B · کلینیک مستقل</option><option value="C">C · منطقهٔ روستایی</option></select></label>:<label>قالب ایمیل<select data-bulk-preset aria-label="قالب ارسال دسته‌ای" value={presetId} disabled={!!busy||consumed} onChange={e=>change(setPresetId,e.target.value)}><option value="">قالب را انتخاب کنید</option>{data.presets.map(item=><option key={item.id} value={item.id}>{item.name||item.subject||'قالب'}</option>)}</select></label>}
   </div>
   {cvId&&<button type="button" className="text-button" disabled={!!busy} onClick={downloadCV}><FileText size={14}/>دریافت همین رزومه برای بازبینی</button>}
   {pauseNotice?<p className="notice">{pauseNotice}</p>:account?.statusUnavailable?<p className="notice">وضعیت Gmail دریافت نشد؛ این خطا به معنی قطع اتصال نیست. <button type="button" className="text-button" disabled={!!busy||consumed} onClick={refreshAccounts}>بررسی دوبارهٔ وضعیت Gmail</button></p>:!canSend&&<p className="notice">اتصال و مجوز ارسال Gmail همین صندوق لازم است. <button type="button" className="text-button" onClick={onOpenSettings}>تنظیمات حساب</button></p>}
   <button className="secondary" type="button" disabled={!!busy||!cvId||!canSend||consumed||(person!=='arash'&&!presetId)} onClick={prepareDrafts}><FileText size={15}/>{busy==='drafts'?'در حال آماده‌سازی مرکزها…':'آماده‌کردن نامه‌ها و گیرنده‌ها'}</button>
   {busy==='drafts'&&<div className="bulk-preparation-status"><p className="section-help" role="status">نامه‌های دو مرکز هم‌زمان آماده می‌شوند؛ نتیجه‌ها به‌ترتیب انتخاب شما نمایش داده می‌شوند.</p><button type="button" className="secondary" onClick={cancelDraftPreparation}>توقف آماده‌سازی نامه‌ها</button></div>}
   {drafts.length>0&&<div className="bulk-mail-drafts" ref={draftTarget} tabIndex={-1}>{drafts.map(draft=><details key={draft.opportunity.id} className="bulk-mail-draft"><summary><MixedText>{name(draft.opportunity)}</MixedText><span>{draft.error?'نیازمند بررسی':draft.recipients.length.toLocaleString(interfaceLocale('fa-IR'))+' گیرنده'}</span></summary>
    {draft.error?<p className="notice"><MixedText>{draft.error}</MixedText></p>:<>
     <fieldset disabled={!!busy||consumed} className="bulk-mail-recipients"><legend>گیرنده‌های همین آگهی</legend><div><button type="button" className="text-button" onClick={()=>chooseRecipients(draft.opportunity.id,draft.source.publishedRecipients)}>انتخاب همه</button><button type="button" className="text-button" onClick={()=>chooseRecipients(draft.opportunity.id,[])}>برداشتن همه</button></div>{emails(draft.source.publishedRecipients).map(address=><label className="checkline" key={address}><input type="checkbox" checked={draft.recipients.includes(address)} onChange={e=>chooseRecipients(draft.opportunity.id,e.target.checked?[...draft.recipients,address]:draft.recipients.filter(value=>value!==address))}/><bdi dir="ltr">{address}</bdi></label>)}</fieldset>
     {draft.pack?.writingStatus?.issues?.length>0&&<div className="notice"><strong>پیش از ارسال، {draft.pack.writingStatus.issues.length.toLocaleString(interfaceLocale('fa-IR'))} نکتهٔ رزومه و نامه را بررسی کنید.</strong><details><summary>دیدن اختلاف‌ها و نکته‌های پرونده</summary><ul>{draft.pack.writingStatus.issues.map((issue,index)=><li key={issue.code||index}><MixedText>{issue.message||issue.code}</MixedText></li>)}</ul></details></div>}
     {draft.pack&&<><ApplicationMailPreview draft message={{subject:draft.pack.subjects?.[0],body:draft.pack.emailBody||''}} coverLetter={draft.pack.previewBody||draft.pack.body} attachments={draft.pack.attachments}/>
      {!prepared&&!consumed&&<SaveMailDraft person={person} disabled={!!busy} drafts={[{
       kind:'public',opportunityId:draft.opportunity.id,sourceLabel:name(draft.opportunity),mailbox,to:draft.recipients,
       subject:draft.pack.subjects?.[0],body:draft.pack.emailBody||'',coverLetter:draft.pack.previewBody||draft.pack.body,cvVersionId:cvId
      }]}/>}
      <details className="bulk-mail-evidence"><summary>جمله‌های منبع و رزومه که در نامه استفاده می‌شوند</summary><blockquote dir="auto"><MixedText>{draft.pack.suggestedSelection.clinicQuote}</MixedText></blockquote><blockquote dir="auto"><MixedText>{draft.pack.suggestedSelection.cvQuote}</MixedText></blockquote></details></>}
     <label className="checkline"><input type="checkbox" checked={draft.reviewed} disabled={!!busy||consumed||!draft.recipients.length} onChange={e=>approveDraft(draft.opportunity.id,e.target.checked)}/>{person==='arash'?'متن این مرکز، جملهٔ رزومه و گیرنده‌ها را بررسی کردم.':'گیرنده‌های این مرکز را بررسی کردم؛ متن نهایی را در مرحلهٔ بعد می‌خوانم.'}</label>
    </>}
   </details>)}</div>}
   {readyDrafts.length>0&&!consumed&&<div className="bulk-mail-actions"><span>{count.toLocaleString(interfaceLocale('fa-IR'))} گیرندهٔ انتخاب‌شده</span><button type="button" className="secondary" disabled={!!busy||readyDrafts.some(item=>!item.reviewed)} onClick={finalPreview}>{busy==='preview'?'در حال بررسی نهایی…':'پیش‌نمایش نهایی منتخب‌ها'}</button></div>}
   {prepared&&<div className="bulk-mail-final" ref={finalTarget} tabIndex={-1}><h4>بازبینی نهایی؛ {prepared.entries.length.toLocaleString(interfaceLocale('fa-IR'))} پیام</h4>{prepared.entries.map(entry=><details key={entry.id||entry.opportunityId+entry.recipient}><summary><bdi dir="ltr">{entry.recipient}</bdi><MixedText>{name(opportunities.find(item=>item.id===entry.opportunityId)||{})}</MixedText></summary><p className="section-help">از <bdi dir="ltr">{entry.sender}</bdi></p><ApplicationMailPreview message={entry.preview.message} coverLetter={entry.preview.coverLetter} attachments={entry.preview.attachments} legacyAttachmentName={!entry.preview.attachments?.length?entry.preview.recipients?.[0]?.attachmentName:null}/></details>)}
    {(prepared.blocked?.length>0||prepared.duplicates?.length>0)&&<details><summary>مواردی که ارسال نمی‌شوند</summary>{[...(prepared.blocked||[]),...(prepared.duplicates||[])].map((item,index)=><p key={index} className="section-help"><bdi dir="ltr">{item.recipient||'—'}</bdi> · <MixedText>{reason(item.reason)}</MixedText></p>)}</details>}
    {!consumed&&prepared.entries.length>0&&<><label className="checkline"><input type="checkbox" disabled={!!busy} checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>{t('متن ایمیل، گیرنده و همهٔ پیوست‌های هر پیام را بررسی کردم؛ فقط همین پیام‌های آماده ارسال شوند.','I reviewed each email body, recipient and all attachments; send only these prepared messages.')}</label>
     <div className="bulk-mail-delivery-actions">
      <button type="button" className="primary" disabled={!!busy||!reviewed||!canSend} onClick={send}><Send size={16}/>{busy==='send'?'در حال ارسال و دریافت نتیجه…':'ارسال پیام‌های بازبینی‌شده'}</button>
      <ScheduleMailAction onSchedule={deliver} summary={prepared.entries.map(entry=>entry.recipient).join(', ')} disabled={!!busy||!reviewed||!canSend||!!scheduleRestriction}/>
      <SaveMailDraft person={person} disabled={!!busy} drafts={prepared.entries.map(entry=>publicMailDraft(entry,name(opportunities.find(item=>item.id===entry.opportunityId)||{})))}/>
     </div>
     {scheduleRestriction&&<p className="section-help">{scheduleRestriction}</p>}
    </>}
   </div>}
   {results.length>0&&<div className="bulk-mail-results" role="status"><h4>نتیجهٔ همین نوبت</h4>{results.map((item,index)=><p key={item.id||item.recipient+':'+index}><bdi dir="ltr">{item.recipient||'—'}</bdi><span>{item.status==='scheduled'?t('زمان‌بندی شد','Scheduled'):item.status==='schedule_unknown'?t('نتیجه روشن نیست. فهرست زمان‌بندی را بررسی کنید.','Outcome unknown. Check scheduled emails.'):statuses[item.status]||reason(item.reason)||item.status}</span></p>)}</div>}
   {consumed&&<p className="section-help">این نوبت مصرف شد؛ پیام قبلی یا نتیجهٔ نامشخص خودکار دوباره ارسال نمی‌شود. وضعیت هر نشانی را پیش از اقدام تازه بررسی کنید.</p>}
  </>}
 </section>;
}
