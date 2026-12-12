import React,{createContext,useContext,useEffect,useId,useRef,useState} from 'react';
import {CheckCircle2,ExternalLink,Eye,Mail,Send,TriangleAlert,X} from 'lucide-react';
import {api,storageDailyReadLimitNotice} from './api';
import {googleAccountLabel} from './google-account-labels.mjs';
import {useInterfaceLanguage} from './interface-locale.mjs';
import {composeOutreach,outreachTemplateChoices} from './manual-outreach-templates.mjs';
import {SaveMailDraft,ScheduleMailAction,scheduleQueue} from './mail-actions';
import './manual-outreach.css';

const Outreach=createContext(null);
const MAX_RECIPIENTS=20;
const EMAIL=/^[^\s@<>;,"\\]+@[^\s@<>;,"\\]+\.[^\s@<>;,"\\]+$/;
const ownID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const addresses=value=>[...new Set(value.trim().toLowerCase().split(/[\s,;]+/).filter(Boolean))];
const validEmail=value=>typeof value==='string'&&value.length<=254&&EMAIL.test(value);
const text=(value,max)=>typeof value==='string'?value.trim().replace(/[\r\n\u0000-\u001f]/g,' ').slice(0,max):'';
const mailboxKey=value=>value==='secondary'?'secondary':'primary';
const safeSource=value=>{try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}};
const errors={
 schedule_unconfirmed:['زمان‌بندی تأیید نشد. پیش از تلاش دوباره، فهرست زمان‌بندی‌ها و صف را بررسی کنید.','Scheduling was not confirmed. Check scheduled mail and the queue before trying again.'],
 daily_scheduled_quota_or_guard:['ظرفیت زمان‌بندی این روز تکمیل است. پیام آماده را در صف بررسی کنید.','This day’s scheduling limit is full. Check the prepared message in the queue.'],
 scheduler_not_enabled:['زمان‌بندی روی سرور فعال نیست.','Server scheduling is unavailable.'],
 not_connected:['برای ارسال، Gmail همین حساب را متصل کنید.','Connect this mailbox to send an email.'],
 gmail_send_consent_required:['مجوز ارسال Gmail این حساب فعال نیست.','This mailbox needs Gmail send permission.'],
 google_account_changed:['حساب فرستنده تغییر کرده است. پیش‌نمایش بگیرید.','The sending account changed. Preview the message again.'],
 manual_outreach_changed_review_required:['متن، پیوست یا حساب تغییر کرده است. پیش‌نمایش بگیرید.','The message, attachment or account changed. Preview again.'],
 google_connection_required:['برای ارسال، Gmail همین حساب را متصل کنید.','Connect this mailbox to send an email.'],
 invalid_manual_recipient:['نشانی گیرنده معتبر نیست.','Enter a valid recipient address.'],
 recipient_suppressed:['این نشانی در فهرست عدم تماس شماست.','This address is on your do-not-contact list.'],
 suppressed:['این نشانی در فهرست عدم تماس شماست.','This address is on your do-not-contact list.'],
 daily_quota_reached:['سهمیهٔ ارسال یا آماده‌سازی امروز تکمیل است.','Today’s sending or preparation limit has been reached.'],
 cv_not_found:['این نسخهٔ رزومه در حساب شما پیدا نشد.','This CV version was not found in your account.'],
 gp_application_pdf_text_unsupported:['ساخت PDF از متن این رزومه یا کاورلتر ممکن نشد.','A PDF could not be generated from this CV or cover letter.'],
 manual_outreach_preview_unconfirmed:['پیش‌نمایش کامل دریافت نشد. دوباره بررسی کنید.','The preview was incomplete. Review the message again.'],
 previously_sent:['همین بسته قبلاً ارسال شده است.','This exact message was sent before.'],
 queued:['همین بسته در صف قبلی این حساب موجود است.','This exact message is already in this mailbox’s queue.'],
 delivery_unknown:['نتیجهٔ ارسال روشن نیست. پوشهٔ Sent این حساب را بررسی کنید.','Delivery is unconfirmed. Check this account’s Sent folder.'],
};
const statusNames={
 scheduled:['زمان‌بندی شد','Scheduled'],schedule_unconfirmed:['زمان‌بندی نامشخص','Schedule unconfirmed'],schedule_blocked:['زمان‌بندی انجام نشد','Not scheduled'],
 sent:['ارسال شد','Sent'],previously_sent:['قبلاً ارسال شده','Previously sent'],queued:['در صف قبلی موجود است','Already in the queue'],failed:['ارسال ناموفق','Send failed'],delivery_unknown:['نتیجه نامشخص','Delivery unconfirmed'],blocked:['ارسال متوقف شد','Send blocked'],unattempted:['هنوز اقدام نشده','Unattempted'],
};

function normalTarget(value={}){
 const purpose=['employment','research'].includes(value.purpose)?value.purpose:'general';
 return {name:text(value.name,180),purpose,sourceUrl:safeSource(value.sourceUrl),recipients:[...new Set((Array.isArray(value.recipients)?value.recipients:[]).filter(validEmail).map(email=>email.toLowerCase()))].slice(0,MAX_RECIPIENTS)};
}

export function ManualOutreachButton({initialDraft,onDraftClosed,disabled=false,name,recipients,sourceUrl,purpose,targets,mailbox,className='',label,ariaLabel}){
 const outreach=useContext(Outreach),en=useInterfaceLanguage()==='en',batch=Array.isArray(targets);
 if(!outreach)return null;
 const caption=label||(batch?(en?'Email selected centres':'ایمیل به موارد انتخاب‌شده'):(en?'Email this centre':'ارسال ایمیل'));
 return <button type="button" className={'secondary manual-outreach-launch '+className} aria-label={ariaLabel||caption} disabled={disabled||!outreach.enabled||batch&&!targets.length} onClick={event=>{
  event.stopPropagation();
  if(initialDraft){
   outreach.open([{name:initialDraft.sourceLabel,recipients:initialDraft.to,purpose:initialDraft.coverLetter?'employment':'general'}],event.currentTarget,initialDraft.mailbox,initialDraft,onDraftClosed);
   return;
  }
  outreach.open(batch?targets:[{name,recipients,sourceUrl,purpose}],event.currentTarget,mailbox);
 }}><Mail size={16} aria-hidden="true"/>{caption}</button>;
}

export function ManualOutreachProvider({person,cloud,notify,onSettings,children}){
 const [request,setRequest]=useState(null),serial=useRef(0),origin=useRef(null);
 function open(targets,button,mailbox,initialDraft,onDraftClosed){
  if(!cloud||initialDraft?.profileId&&initialDraft.profileId!==person)return;
  origin.current=button;
  setRequest({id:++serial.current,person,initialDraft,onDraftClosed,targets:targets.slice(0,MAX_RECIPIENTS).map(normalTarget),mailbox:mailboxKey(mailbox)});
 }
 function close(){
  const button=origin.current;
  setRequest(null);
  if(button?.isConnected)request?.onDraftClosed?.();
  requestAnimationFrame(()=>{if(button?.isConnected)button.focus({preventScroll:true});});
 }
 return <Outreach.Provider value={{enabled:cloud,open}}>{children}{request?.person===person&&cloud&&<OutreachDialog key={request.id} person={person} request={request} onClose={close} notify={notify} onSettings={()=>{close();onSettings?.();}}/>}</Outreach.Provider>;
}

function OutreachDialog({person,request,onClose,notify,onSettings}){
 const en=useInterfaceLanguage()==='en',t=(fa,english)=>en?english:fa;
 const dialog=useRef(null),nextSection=useRef(null),active=useRef(true),operation=useRef(null),heading=useId();
 const restored=request.initialDraft;
 const [mailbox,setMailbox]=useState(request.mailbox),[attempt,setAttempt]=useState(0),[options,setOptions]=useState(null);
 const [cvId,setCvId]=useState(''),[cursor,setCursor]=useState(0),[drafts,setDrafts]=useState([]);
 const [busy,setBusy]=useState(''),[error,setError]=useState(null),[reviews,setReviews]=useState(null),[confirmed,setConfirmed]=useState(false),[results,setResults]=useState(null);
 const scopeOptions=options?.mailbox===mailbox?options.value:null;
 const cvs=Array.isArray(scopeOptions?.cvs)?scopeOptions.cvs.filter(row=>ownID.test(row?.id||'')):[];
 const presets=Array.isArray(scopeOptions?.presets)?scopeOptions.presets.filter(row=>ownID.test(row?.id||'')):[];
 const account=scopeOptions?.account,canSend=account?.connected===true&&account.canSend===true&&validEmail(account.email);
 const query='?'+new URLSearchParams({profile:person,mailbox});
 const target=drafts[cursor];
 const senderLabel=slot=>en&&person==='arash'&&(mailbox!==slot||!account?.email)?(slot==='primary'?'Primary Gmail':'Secondary Gmail'):googleAccountLabel(person,slot,mailbox===slot?account?.email:null);
 const templateLabel={direct:t('مستقیم · نظارت و اسپانسرشیپ','Direct · supervision and sponsorship'),community:t('همکاری بلندمدت','Long-term fit'),research:t('فرصت پژوهشی و فاند','Research and funding'),general:t('استعلام حرفه‌ای','Professional enquiry')};
 const chooseTemplate=(draft,template,signature,hasCv,preset)=>{
  const message=composeOutreach(template,{name:draft.name,person,signature,preset,hasCv});
  return {...draft,template,edited:false,...message,includeCover:Boolean(draft.includeCover)&&(!hasCv||Boolean(message.coverLetter))};
 };
 const clearReview=()=>{setReviews(null);setConfirmed(false);setError(null);};
 useEffect(()=>{
  active.current=true;
  dialog.current?.showModal();
  return()=>{active.current=false;};
 },[]);
 useEffect(()=>{
  let live=true;
  const mailboxAtOpen=mailbox;
  setError(null);
  api('google/manual-outreach/options'+query).then(value=>{
   if(!live||!active.current)return;
   setOptions({mailbox:mailboxAtOpen,value});
   const available=Array.isArray(value.cvs)?value.cvs.filter(row=>ownID.test(row?.id||'')):[];
   const preferred=available.find(row=>row.isDefault)||available[0];
   setDrafts(previous=>{
    if(previous.length)return previous;
    if(restored)return request.targets.map(seed=>({...seed,template:'saved',edited:true,addressInput:(restored.to||[]).join(', '),included:true,subject:restored.subject||'',body:restored.body||'',coverLetter:restored.coverLetter||'',includeCover:Boolean(restored.coverLetter)}));
    return request.targets.map(seed=>chooseTemplate({...seed,addressInput:seed.recipients.join(', '),included:request.targets.length===1||seed.recipients.length>0,includeCover:person==='arash'&&seed.purpose==='employment'&&!!seed.name},outreachTemplateChoices(person,seed.purpose)[0],value.signature,Boolean(preferred)));
   });
   if(!drafts.length)setCvId(restored?restored.cvVersionId||'':preferred?.id||'');
  }).catch(caught=>{if(live&&active.current)setError(caught);});
  return()=>{live=false;};
 },[mailbox,attempt,person,query]);
 useEffect(()=>{
  if(reviews||results)nextSection.current?.scrollIntoView({block:'start'});
 },[reviews,Boolean(results)]);
 function revise(update){
  setDrafts(rows=>rows.map((entry,i)=>i===cursor?{...entry,...update}:entry));
  clearReview();
 }
 function changeCv(id){
  setCvId(id);
  setDrafts(rows=>rows.map(entry=>entry.edited?entry:chooseTemplate(entry,entry.template,scopeOptions?.signature,Boolean(id),presets.find(preset=>preset.id===entry.template))));
  clearReview();
 }
 function changeTemplate(template){
  revise(chooseTemplate(target,template,scopeOptions?.signature,Boolean(cvId),presets.find(preset=>preset.id===template)));
 }
 const included=drafts.filter(row=>row.included),visibleCv=cvs.some(row=>row.id===cvId)?cvId:'';
 const missingCv=Boolean(scopeOptions&&cvId&&!visibleCv);
 const draftValues=included.map(row=>({kind:'manual',mailbox,subject:row.subject,body:row.body,to:addresses(row.addressInput),
  ...(row.name?{sourceLabel:row.name}:{}),...(visibleCv?{cvVersionId:visibleCv}:{}),...(row.includeCover&&visibleCv&&row.coverLetter?{coverLetter:row.coverLetter}:{}),
  ...(restored?.id?{id:restored.id,updatedAt:restored.updatedAt}:{})}));
 const invalid=missingCv||included.some(row=>!row.subject.trim()||!row.body.trim()||!addresses(row.addressInput).length||addresses(row.addressInput).some(email=>!validEmail(email))||row.includeCover&&visibleCv&&(!row.name.trim()||!row.coverLetter.trim()));
 const candidates=included.flatMap(row=>addresses(row.addressInput).map(recipient=>({name:row.name,recipient,payload:{recipient,subject:row.subject.trim(),body:row.body.trim(),...(visibleCv?{cvVersionId:visibleCv}:{}),...(row.includeCover&&visibleCv&&row.name?{practiceName:row.name,coverLetter:row.coverLetter.trim()}:{} )}})));
 const uniqueCandidates=[...new Map(candidates.map(row=>[row.recipient,row])).values()];
 const duplicateCount=candidates.length-uniqueCandidates.length;
 const post=(path,payload)=>api('google/manual-outreach/'+path+query,{method:'POST',body:JSON.stringify(payload)});
 const messageFor=(caught,fallback)=>{
  const raw=typeof caught==='string'?caught:caught?.code||caught?.message;
  const reason=typeof raw==='string'&&/^[a-z][a-z0-9_]{2,75}$/.test(raw)?raw:null;
  const limited=storageDailyReadLimitNotice(caught,en);
  return limited||(reason&&errors[reason]?errors[reason][en?1:0]:null)||fallback+(reason?' ('+reason+')':'');
 };
 async function preview(){
  if(operation.current||!canSend||invalid||!uniqueCandidates.length||uniqueCandidates.length>MAX_RECIPIENTS||results)return;
  operation.current='preview';setBusy('preview');clearReview();
  const ready=[],blocked=[];
  try{
   for(const candidate of uniqueCandidates){
    if(!active.current)return;
    try{
     const value=await post('preview',candidate.payload);
     if(typeof value.reviewHash!=='string'||!/^[a-f0-9]{64}$/.test(value.reviewHash)||value.sender?.toLowerCase()!==account.email.toLowerCase()||value.recipient?.toLowerCase()!==candidate.recipient||value.message?.subject!==candidate.payload.subject||value.message?.body!==candidate.payload.body||(value.cvVersionId||'')!==(candidate.payload.cvVersionId||'')||(value.coverLetter||'')!==(candidate.payload.coverLetter||''))throw Error('manual_outreach_preview_unconfirmed');
     if(['sent','sending','delivery_unknown','queued'].includes(value.priorStatus)){
      blocked.push({recipient:candidate.recipient,error:value.priorStatus==='sent'?'previously_sent':value.priorStatus==='queued'?'queued':'delivery_unknown'});
     }else ready.push({...candidate,value});
    }catch(caught){blocked.push({recipient:candidate.recipient,error:caught});}
   }
   if(active.current)setReviews({ready,blocked});
  }finally{operation.current=null;if(active.current)setBusy('');}
 }
 async function schedule(iso){
  if(operation.current||!active.current||!confirmed||!canSend||!reviews?.ready.length||reviews.ready.length>3||results)return;
  const pending=reviews.ready;
  operation.current='schedule';setBusy('schedule');setConfirmed(false);setError(null);
  const outcomes=[];
  let pause=false;
  try{
   for(const row of pending){
    if(!active.current)return;
    if(pause){outcomes.push({recipient:row.recipient,status:'unattempted'});continue;}
    try{
     const queued=await post('queue',{...row.payload,reviewHash:row.value.reviewHash,confirmSend:true});
     if(!active.current)return;
     if(queued.reused||!ownID.test(queued.id)||queued.status!=='queued'||queued.sender?.toLowerCase()!==account.email.toLowerCase()||queued.recipient?.toLowerCase()!==row.recipient)throw Error('schedule_unconfirmed');
     const approval=await scheduleQueue(person,queued.id,iso);
     if(!active.current)return;
     if(approval.sender?.toLowerCase()!==account.email.toLowerCase()||approval.recipient?.toLowerCase()!==row.recipient||approval.mailbox!==mailbox)throw Error('schedule_unconfirmed');
     outcomes.push({recipient:row.recipient,status:'scheduled',at:approval.sendAfter});
    }catch(caught){
     const uncertain=!caught.actionNotStarted&&(!caught.status||caught.status>=500);
     outcomes.push({recipient:row.recipient,status:uncertain?'schedule_unconfirmed':'schedule_blocked',reason:uncertain?'schedule_unconfirmed':caught.code||caught.message});
     pause=true;
    }
   }
   if(active.current)setResults(outcomes);
  }finally{operation.current=null;if(active.current)setBusy('');}
 }
 async function send(){
  if(operation.current||!confirmed||!reviews?.ready.length||results)return;
  const pending=reviews.ready;
  operation.current='send';setBusy('send');setConfirmed(false);setError(null);
  const outcomes=[];
  let pause=false;
  try{
   for(const item of pending){
    if(!active.current)return;
    if(pause){outcomes.push({recipient:item.recipient,status:'unattempted'});continue;}
    try{
     const response=await post('send',{...item.payload,reviewHash:item.value.reviewHash,confirmSend:true});
     if(response.recipient?.toLowerCase()!==item.recipient)throw Error('delivery_unknown');
     const status=response.status==='sent'?(response.reused?'previously_sent':response.sent===true?'sent':'delivery_unknown'):response.status==='sending'?'delivery_unknown':['not_claimed','suppressed','blocked_google_connection','blocked_account_changed'].includes(response.status)?'blocked':Object.hasOwn(statusNames,response.status)?response.status:'delivery_unknown';
     outcomes.push({recipient:item.recipient,status,reason:response.reason});
     pause=status==='delivery_unknown';
    }catch(caught){
     const unknown=!caught.actionNotStarted&&(!caught.status||caught.status>=500);
     outcomes.push({recipient:item.recipient,status:unknown?'delivery_unknown':'blocked',reason:unknown?'delivery_unknown':caught.code});
     pause=unknown||caught.actionNotStarted===true||[401,403,429].includes(caught.status);
    }
    if(active.current)setResults([...outcomes]);
   }
   if(active.current){setResults(outcomes);const sent=outcomes.filter(row=>row.status==='sent').length;if(sent)notify?.(t('ارسال ایمیل در Gmail ثبت شد.','Email sending was recorded in Gmail.'));}
  }finally{operation.current=null;if(active.current)setBusy('');}
 }
 const title=t('نوشتن ایمیل','Write an email');
 const closeDialog=()=>{if(!operation.current)onClose();};
 return <dialog className="manual-outreach-dialog" ref={dialog} aria-labelledby={heading} onCancel={event=>{event.preventDefault();closeDialog();}} data-no-translate="true">
  <header className="manual-outreach-heading"><h3 id={heading}><Mail size={20}/>{title}</h3><button type="button" className="icon" aria-label={t('بستن','Close')} onClick={closeDialog} disabled={Boolean(busy)}><X size={20}/></button></header>
  {error&&<p className="notice" role="alert">{messageFor(error,t('دریافت گزینه‌های ایمیل انجام نشد.','Could not load email options.'))} <button type="button" className="text-button" onClick={()=>setAttempt(value=>value+1)}>{t('دریافت دوباره','Try again')}</button></p>}
  {results&&<section className="manual-outreach-results" ref={nextSection} aria-live="polite"><h4>{results.some(row=>row.status.startsWith('schedule'))?t('نتیجهٔ زمان‌بندی','Scheduling results'):t('نتیجهٔ ارسال','Send results')}</h4>{results.map(row=><div key={row.recipient}><bdi dir="ltr">{row.recipient}</bdi><strong data-status={row.status}>{statusNames[row.status][en?1:0]}</strong>{row.at&&<small>{new Date(row.at).toLocaleString(en?'en-AU':'fa-IR',{timeZone:'Asia/Tehran'})} · {t('تهران','Tehran')}</small>}{row.reason&&<small>{messageFor(row.reason,row.status.startsWith('schedule')?t('زمان‌بندی انجام نشد. صف و زمان‌بندی‌ها را بررسی کنید.','Scheduling did not complete. Check the queue and scheduled mail.'):t('ارسال انجام نشد.','Sending did not complete.'))}</small>}</div>)}</section>}
  {!results&&<>
   <div className="manual-outreach-grid">
    <label>{t('فرستنده Gmail','Gmail sender')}<select value={mailbox} disabled={Boolean(busy)} onChange={event=>{clearReview();setMailbox(event.target.value);}}><option value="primary">{senderLabel('primary')}</option><option value="secondary">{senderLabel('secondary')}</option></select></label>
    <label>{t('رزومهٔ پیوست','CV attachment')}<select value={missingCv?cvId:visibleCv} disabled={Boolean(busy)||!scopeOptions} onChange={event=>changeCv(event.target.value)}>{missingCv&&<option value={cvId} disabled>{t('رزومهٔ ذخیره‌شده در دسترس نیست، دوباره انتخاب کنید','Saved CV unavailable, choose again')}</option>}<option value="">{t('بدون پیوست رزومه','No CV attachment')}</option>{cvs.map(row=><option key={row.id} value={row.id}>{row.name||'CV'}</option>)}</select></label>
   </div>
   {!scopeOptions&&!error&&<p role="status">{t('در حال دریافت حساب و قالب‌ها…','Loading your mailbox and templates…')}</p>}
   {scopeOptions&&!canSend&&<p className="notice" role="status">{t('برای ارسال از این صندوق، اتصال Gmail و مجوز ارسال را بررسی کنید.','Check this mailbox’s Gmail connection and sending permission.')} <button type="button" className="text-button" onClick={onSettings}>{t('تنظیمات اتصال','Connection settings')}</button></p>}
   {target&&<section className="manual-outreach-compose" aria-label={t('ویرایش ایمیل','Edit email')}>
    {drafts.length>1&&<div className="manual-outreach-grid"><label>{t('مرکز برای ویرایش','Centre to edit')}<select value={cursor} disabled={Boolean(busy)} onChange={event=>setCursor(Number(event.target.value))}>{drafts.map((row,index)=><option value={index} key={index}>{row.name||t('مرکز ','Centre ')+(index+1)} {row.included?'✓':''}</option>)}</select></label><label className="checkline"><input type="checkbox" checked={target.included} disabled={Boolean(busy)} onChange={event=>revise({included:event.target.checked})}/>{t('این مرکز در پیش‌نمایش باشد','Include this centre in the preview')}</label></div>}
    <div className="manual-outreach-target">{target.name&&<h4><bdi>{target.name}</bdi></h4>}{target.sourceUrl&&<a href={target.sourceUrl} target="_blank" rel="noreferrer">{t('باز کردن منبع','Open source')}<ExternalLink size={14}/></a>}</div>
    <div className="manual-outreach-grid">
     <label>{t('ایمیل گیرنده','Recipient email')}<input aria-label={t('ایمیل گیرنده','Recipient email')} dir="ltr" type="text" inputMode="email" placeholder="name@example.com" value={target.addressInput} disabled={Boolean(busy)} maxLength={5200} onChange={event=>revise({addressInput:event.target.value})}/><small>{t('نشانی‌ها را با ویرگول جدا کنید و قبل از ارسال بررسی کنید.','Separate addresses with commas and review them before sending.')}</small></label>
     <label>{t('قالب ایمیل','Email template')}<select value={target.template} disabled={Boolean(busy)||!scopeOptions} onChange={event=>changeTemplate(event.target.value)}>{target.template==='saved'&&<option value="saved" disabled>{t('متن ذخیره‌شده','Saved text')}</option>}{outreachTemplateChoices(person,target.purpose).map(key=><option key={key} value={key}>{templateLabel[key]}</option>)}{presets.map(row=><option key={row.id} value={row.id}>{row.name||row.subject}</option>)}</select></label>
    </div>
    <label>{t('موضوع','Subject')}<input dir="auto" value={target.subject} disabled={Boolean(busy)} maxLength={500} onChange={event=>revise({subject:event.target.value,edited:true})}/></label>
    <label>{t('متن ایمیل','Email body')}<textarea aria-label={t('متن ایمیل','Email body')} dir="auto" value={target.body} disabled={Boolean(busy)} rows={7} maxLength={50000} onChange={event=>revise({body:event.target.value,edited:true})}/></label>
    {restored?.coverLetter&&!restored.sourceLabel&&visibleCv&&<label>{t('نام مرکز برای کاورلتر','Practice name for the cover letter')}<input dir="auto" maxLength={180} value={target.name} disabled={Boolean(busy)} onChange={event=>revise({name:event.target.value})}/></label>}
    {person==='arash'&&visibleCv&&target.name&&<details className="manual-outreach-cover"><summary>{t('کاورلتر PDF','PDF cover letter')}</summary><label className="checkline"><input type="checkbox" checked={target.includeCover} disabled={Boolean(busy)} onChange={event=>revise({includeCover:event.target.checked})}/>{t('کاورلتر را پیوست کن','Attach the cover letter')}</label>{target.includeCover&&<label>{t('متن قابل ویرایش کاورلتر','Editable cover letter')}<textarea dir="auto" value={target.coverLetter} rows={7} maxLength={50000} disabled={Boolean(busy)} onChange={event=>revise({coverLetter:event.target.value,edited:true})}/></label>}</details>}
   </section>}
   {duplicateCount>0&&<p className="section-help" role="status">{t('نشانی تکراری در این نوبت یک بار در پیش‌نمایش می‌آید.','Each shared address is previewed once in this batch.')}</p>}
   {!!drafts.length&&drafts.length>1&&<p className="section-help" role="status">{included.length.toLocaleString(en?'en':'fa-IR')+' '+t('مرکز و ','centres and ')+uniqueCandidates.length.toLocaleString(en?'en':'fa-IR')+' '+t('نشانی برای بازبینی انتخاب شده‌اند.','addresses selected for review.')}</p>}
   {uniqueCandidates.length>MAX_RECIPIENTS&&<p className="notice" role="alert">{t('در هر نوبت حداکثر ۲۰ گیرنده انتخاب کنید.','Select up to 20 recipients per batch.')}</p>}
   {reviews&&<section className="manual-outreach-preview" ref={nextSection} aria-label={t('پیش‌نمایش ارسال','Send preview')}>
    <h4>{t('پیش‌نمایش ارسال','Send preview')}</h4>
    {reviews.blocked.map(row=><p className="notice" role="alert" key={row.recipient}><bdi dir="ltr">{row.recipient}</bdi> · {messageFor(row.error,t('پیش‌نمایش آماده نشد.','Could not prepare this preview.'))}</p>)}
    {reviews.ready.map((row,index)=><details key={row.recipient} open={reviews.ready.length===1||index===0}><summary><bdi dir="ltr">{row.recipient}</bdi> · <bdi>{row.name}</bdi></summary><p>{t('فرستنده','Sender')} · <bdi dir="ltr">{row.value.sender}</bdi></p><strong dir="auto">{row.value.message.subject}</strong><p className="manual-outreach-text" dir="auto">{row.value.message.body}</p>{row.value.attachments?.length>0&&<ul>{row.value.attachments.map(item=><li key={item.name}><bdi>{item.name}</bdi></li>)}</ul>}{row.value.coverLetter&&<details><summary>{t('متن کاورلتر','Cover letter text')}</summary><p className="manual-outreach-text" dir="auto">{row.value.coverLetter}</p></details>}</details>)}
    {reviews.ready.length>0&&<label className="checkline"><input type="checkbox" checked={confirmed} disabled={Boolean(busy)} onChange={event=>setConfirmed(event.target.checked)}/>{t('فرستنده، گیرندگان آماده، متن و پیوست‌ها را بررسی کردم.','I reviewed the sender, ready recipients, text and attachments.')}</label>}
   </section>}
  </>}
  <footer className="manual-outreach-footer">
   {!results&&target&&<>
    {reviews?.ready.length>3&&<small>{t('برای زمان‌بندی، حداکثر سه گیرنده انتخاب کنید.','Select up to three recipients to schedule.')}</small>}
    <SaveMailDraft person={person} drafts={draftValues} disabled={Boolean(busy)||missingCv||!scopeOptions||!included.length}/>
    <ScheduleMailAction disabled={Boolean(busy)||!confirmed||!reviews?.ready.length||reviews.ready.length>3} onSchedule={schedule} summary={reviews?.ready.map(row=><div key={row.recipient}><bdi dir="ltr">{row.value.sender} → {row.recipient}</bdi><br/><bdi>{row.payload.subject}</bdi></div>)}/>
   </>}
   {results?<button type="button" className="secondary" disabled={Boolean(busy)} onClick={closeDialog}>{t('بستن','Close')}</button>:reviews?.ready.length?<button type="button" className="primary" disabled={!confirmed||Boolean(busy)} onClick={send}><Send size={17}/>{busy==='send'?t('در حال ارسال…','Sending…'):t('تأیید و ارسال','Confirm and send')}{' · '+reviews.ready.length.toLocaleString(en?'en':'fa-IR')}</button>:<button type="button" className="primary" disabled={!canSend||!uniqueCandidates.length||invalid||uniqueCandidates.length>MAX_RECIPIENTS||Boolean(busy)} onClick={preview}><Eye size={17}/>{busy==='preview'?t('در حال بررسی…','Preparing preview…'):t('پیش‌نمایش ایمیل','Preview email')}</button>}</footer>
 </dialog>;
}
