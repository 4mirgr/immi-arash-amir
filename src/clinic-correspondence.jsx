import React,{useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,FileText,Mail,RefreshCw,Search,Send} from 'lucide-react';
import {api,apiRetryAt,storageDailyReadLimitNotice} from './api';
import {googleAccountLabel} from './google-account-labels.mjs';
import {interfaceLocale,useInterfaceLanguage} from './interface-locale.mjs';
import {MixedText} from './mixed-text';
import {ManualOutreachButton} from './manual-outreach';
import {publicContactEmails} from './manual-outreach-contacts.mjs';
import {SaveMailDraft,ScheduleMailAction,scheduleQueue} from './mail-actions';
import './clinic-correspondence.css';

const labels={
 scheduled:['پیگیری زمان‌بندی شد. زمان و متن را از منوی زمان‌بندی‌ها بررسی کنید.','Follow-up scheduled. View the time and message in Scheduled mail.'],
 schedule_unconfirmed:['رسید زمان‌بندی دریافت نشد. پیش از تلاش دوباره، زمان‌بندی‌ها و صف را بررسی کنید.','Schedule unconfirmed. Check scheduled mail and the queue before trying again.'],
 schedule_failed:['پیگیری در صف آماده است. زمان‌بندی انجام نشد. وضعیت صف را بررسی کنید.','The follow-up is queued. Scheduling failed. Check your queue.'],
 daily_scheduled_quota_or_guard:['ظرفیت ارسال زمان‌بندی‌شده این روز کامل است. پیام آماده را در صف بررسی کنید.','The scheduling limit for this day has been reached. Check the queued message.'],
 waiting:['منتظر پاسخ','Awaiting a reply'],acknowledgement:['رسید خودکار','Automatic acknowledgement'],out_of_office:['پاسخ نبودن در محل کار','Out of office'],documents_requested:['درخواست مدارک','Documents requested'],interview:['پیشنهاد گفت‌وگو','Discussion requested'],offer_mentioned:['اشاره به پیشنهاد کار؛ نیازمند بررسی','Offer mentioned; review required'],rejected:['پاسخ منفی','Declined'],bounced:['ایمیل تحویل نشده','Delivery failed'],do_not_contact:['پیگیری نکنید','Do not contact'],
 positive:['نشانهٔ مثبت در پاسخ','Positive wording in the reply'],negative:['پاسخ منفی در این مورد','Negative wording in the reply'],unknown:['هنوز روشن نیست','Not established'],
 reply_received_stop_follow_up:['پاسخ دریافت شده؛ ابتدا آن را بررسی کنید.','A reply has arrived; review it before following up.'],ambiguous_recipients:['این رشته چند مخاطب دارد؛ گیرندهٔ درست باید مشخص شود.','This thread has several recipients; the correct recipient needs review.'],not_due:['هنوز موعد پیگیری نرسیده است.','The follow-up date has not been reached.'],due:['زمان بررسی یک پیگیری کوتاه رسیده است.','A short follow-up can now be reviewed.'],no_sent_message:['نامهٔ ارسال‌شده در محدودهٔ بررسی پیدا نشد.','No sent application was found within the reading window.'],follow_up_due:['زمان بررسی یک پیگیری کوتاه رسیده است.','A short follow-up can now be reviewed.'],review_reply:['پاسخ مرکز را بخوانید و اقدام بعدی را مشخص کنید.','Read the clinic’s reply and decide the next step.'],wait_for_reply:['فعلاً منتظر پاسخ بمانید.','Wait for a reply for now.'],stop_contact:['برای این رشته پیگیری جدید پیشنهاد نمی‌شود.','No further follow-up is suggested for this thread.'],review_recipient:['گیرندهٔ درست را بررسی کنید.','Review the intended recipient.'],
 follow_up_limit_reached:['برای این مکاتبه پیگیری قبلی ثبت شده است؛ پاسخ و نتیجهٔ آن را بررسی کنید.','A follow-up is already recorded for this conversation. Review its outcome before further contact.'],superseded_by_newer_thread:['مکاتبهٔ جدیدتری با همین مرکز وجود دارد؛ همان مکاتبه را دنبال کنید.','A newer conversation exists with this clinic. Continue with that conversation.'],thread_reading_incomplete:['خواندن این رشته هنوز کامل نشده است؛ ابتدا دریافت Gmail را ادامه دهید.','This conversation has not been read completely. Continue the Gmail review first.'],thread_refresh_required:['وضعیت پاسخ‌ها نیاز به بازخوانی دارد؛ ابتدا Gmail را دوباره بررسی کنید.','Reply information needs refreshing. Review Gmail again first.'],message_date_required:['تاریخ نامه مشخص نیست و موعد پیگیری تعیین نمی‌شود.','The message date is unavailable, so a follow-up date cannot be set.'],
 newer_application_exists:['نامهٔ جدیدتری برای همین مرکز پیدا شده است؛ مکاتبهٔ جدید را دنبال کنید.','A newer application to this clinic was found. Continue with the newer conversation.'],follow_up_limit:['در این رشته نامهٔ پیگیری فرستاده شده است؛ پیش از تماس بیشتر نتیجه را بررسی کنید.','A follow-up has already been sent in this thread. Review its outcome before further contact.'],contact_history_limit:['بررسی سابقهٔ این مخاطب کامل نیست؛ ابتدا دریافت Gmail را ادامه دهید.','This contact’s correspondence history is incomplete. Continue the Gmail review first.'],contact_stopped_do_not_contact:['این مرکز قبلاً درخواست کرده تماس بیشتری نگیرید.','This clinic has previously asked not to be contacted again.'],contact_stopped_rejected:['پاسخ منفی از همین مرکز در مکاتبهٔ دیگری پیدا شده است؛ ابتدا دلیل آن را بررسی کنید.','A decline from this clinic was found in another conversation. Review its reason first.'],contact_stopped_bounced:['ایمیل قبلی به این مخاطب تحویل نشده است؛ آدرس منتشرشدهٔ مرکز باید بررسی شود.','A previous message to this contact was not delivered. The clinic’s published address needs checking.'],
 follow_up_new_correspondence_requires_review:['مکاتبهٔ تازه‌ای از این مرکز پیدا شد؛ ابتدا Gmail را دوباره بخوانید و پاسخ را بررسی کنید. پیش‌نویس پیگیری آماده یا ارسال نشد.','New correspondence from this clinic was found. Refresh Gmail and review it first. No follow-up draft was prepared or sent.'],follow_up_signature_required:['نام و اطلاعات تماس در امضای نامه کامل نیست؛ آن را در تنظیمات نامه‌های همین پروفایل تکمیل کنید.','Your letter signature needs a name and complete contact details. Complete it in this profile’s letter settings.'],thread_manual_review_required:['این رشته طولانی است و به بررسی مستقیم در Gmail نیاز دارد.','This conversation is too long for this review and needs checking directly in Gmail.'],
 reply_received:['پاسخ مرکز','Clinic reply'],
 follow_up_reply_received:['پاسخ تازه‌ای پیدا شد. ابتدا آن را در همین رشته بررسی کنید.','A new reply was found. Review it in the conversation first.'],
 follow_up_already_attempted:['برای این رشته قبلاً برای ارسال پیگیری اقدام شده است. نتیجه را در همان رشته یا پوشهٔ Sent این Gmail بررسی کنید.','A follow-up was already attempted for this thread. Check the original conversation or this Gmail account’s Sent folder.'],
 follow_up_preview_unavailable:['پیش‌نمایش قابل تأیید نیست. گیرنده، وضعیت اتصال و اطلاعات پیوست را بررسی کنید.','This preview could not be approved. Check the recipient, connection and attachment details.'],
 follow_up_queue_exists:['این پیگیری قبلاً در صف ارسال همین حساب ثبت شده است. وضعیت آن را در صف بررسی کنید.','This follow-up already exists in this mailbox’s send queue. Check its status there.'],
 follow_up_queue_unconfirmed:['رسید ثبت در صف دریافت نشد. پیش از هر اقدام، وضعیت این پیام را در صف همین صندوق بررسی کنید.','The queue receipt was not confirmed. Check this mailbox’s send queue before taking another action.'],
 follow_up_delivery_unconfirmed:['نتیجهٔ ارسال روشن نیست. پوشهٔ Sent همین Gmail را بررسی کنید.','Delivery is unconfirmed. Check this Gmail account’s Sent folder.'],
 suppressed:['این گیرنده در فهرست عدم ارسال همین حساب است.','This recipient is on this account’s suppression list.'],
 daily_quota_reached:['سقف ارسال این صندوق برای امروز پر شده است.','This mailbox has reached its daily sending limit.'],
 review_offer_and_requirements:['متن پیشنهاد را بخوانید و ظرفیت نظارت Level 1، سوپروایزر، مدارک PESCI و اسپانسرشیپ را از کارفرما مکتوب بپرسید.','Read the offer and ask the employer to confirm Level 1 capacity, the supervisor, PESCI documentation and visa sponsorship in writing.'],
 arrange_interview:['زمان گفت‌وگو را هماهنگ کنید و سؤال‌های مربوط به نظارت و اسپانسرشیپ را آماده کنید.','Arrange the discussion and prepare your questions about supervision and sponsorship.'],
 prepare_requested_documents:['مدارک خواسته‌شده را از متن پاسخ استخراج کنید و پیش از پیوست، نسخهٔ هر مدرک را بررسی کنید.','Check the reply for the requested documents and verify each version before attaching it.'],
 read_and_respond:['پاسخ مرکز را بخوانید و در همین رشته به پرسش‌های آن پاسخ دهید.','Read the clinic’s reply and address its questions in this thread.'],
 read_acknowledgement:['رسید دریافت نامه را بررسی کنید و منتظر پاسخ مسئول جذب بمانید.','Check the acknowledgement and wait for the recruiting contact’s reply.'],
 check_return_date:['تاریخ بازگشت مخاطب را در پاسخ خودکار بررسی کنید.','Check the contact’s return date in the automatic reply.'],
};
const closed=new Set(['rejected','bounced','do_not_contact']);
const replyPriority=['offer_mentioned','interview','documents_requested','reply_received'];
const replyActions={offer_mentioned:'review_offer_and_requirements',interview:'arrange_interview',documents_requested:'prepare_requested_documents',reply_received:'read_and_respond'};
const automatic=new Set(['acknowledgement','out_of_office']);
const canFollowUp=item=>item?.status==='waiting'&&!item.contactStop&&item.followUp?.eligible===true;
const CV_ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const sameAddress=(left,right)=>typeof left==='string'&&typeof right==='string'&&left.toLowerCase()===right.toLowerCase();
function ownCvVersions(value,person,ownerId){
 const versions=Array.isArray(value)?value:Array.isArray(value?.versions)?value.versions:[];
 return versions.filter(row=>CV_ID.test(row?.id||'')&&(!row.profileId||row.profileId===person)&&(!row.profile_id||row.profile_id===person)&&(!row.userId||row.userId===ownerId)&&(!row.user_id||row.user_id===ownerId))
  .sort((a,b)=>Number(b.version||0)-Number(a.version||0)||(Date.parse(b.createdAt||b.created_at||'')||0)-(Date.parse(a.createdAt||a.created_at||'')||0));
}
const priority=item=>{
 if(item.contactStop||closed.has(item.status))return 6;
 const index=replyPriority.indexOf(item.status);
 return index>=0?index:canFollowUp(item)?4:5;
};
function matchesFilter(item,filter){
 if(filter==='waiting')return item.status==='waiting'&&!item.contactStop;
 if(filter==='due')return canFollowUp(item);
 if(filter==='reply')return replyPriority.includes(item.status)&&!item.contactStop;
 if(filter==='automatic')return automatic.has(item.status)&&!item.contactStop;
 if(filter==='closed')return Boolean(item.contactStop)||closed.has(item.status);
 return filter!=='action'||priority(item)<=4;
}
const REFRESH_INTERVAL=5*60*1000;
const dateNumber=value=>{const number=typeof value==='number'?value:Date.parse(value||'');return Number.isFinite(number)&&number>0?number:0;};
const permissionError=code=>/not_connected|reconnect_required|gmail_(?:read_)?scope|invalid_grant/.test(code);

function ClinicFollowUpForm({person,mailbox,onSchedule,state,versions,english,editable,busy,canSend,onChange,onPrepare,onReview,onSend,onSettings}){
 const t=(fa,en)=>english?en:fa,review=state.review,templateReady=state.template===state.draft.followUpTemplate,blocked=!editable||Boolean(busy)||Boolean(state.outcome);
 const {messageId,threadId,to}=state.draft.followUpContext;
 const draftValue={mailbox,kind:'followup',subject:state.draft.subject,body:state.body,to:[to],followUpContext:{messageId,threadId,to},...(state.cvId?{cvVersionId:state.cvId}:{})};
 const outcome=state.outcome==='sent'?t('Gmail ارسال پیگیری را تأیید کرد.','Gmail confirmed the follow-up was sent.'):labels[state.outcome]?.[english?1:0]||t('نتیجهٔ پیگیری را در همین صندوق بررسی کنید.','Check this follow-up’s outcome in the same mailbox.');
 return <section className="clinic-follow-up" aria-label={t('بازبینی و ارسال پیگیری','Review and send a follow-up')}>
  <div className="clinic-follow-up-fields">
   <label>{t('قالب پیگیری','Follow-up template')}<select value={state.template} disabled={blocked} onChange={event=>onChange({template:event.target.value,review:null})}><option value="brief">{t('یادآوری کوتاه','Brief check-in')}</option><option value="requirements">{t('مستقیم · نظارت و اسپانسرشیپ','Direct · supervision and sponsorship')}</option></select></label>
   <label>{t('رزومهٔ پیوست','CV attachment')}<select value={state.cvId} disabled={blocked} onChange={event=>onChange({cvId:event.target.value,review:null})}><option value="">{t('بدون پیوست','No attachment')}</option>{versions.map(cv=><option key={cv.id} value={cv.id}>{cv.name||'CV'}{(cv.isDefault||cv.is_default)?t(' · پیش‌فرض',' · Default'):''}</option>)}</select></label>
  </div>
  {!templateReady&&<button type="button" className="secondary" disabled={blocked} onClick={onPrepare}>{t('استفاده از قالب انتخاب‌شده','Use the selected template')}</button>}
  <p className="clinic-follow-up-subject"><strong>{t('موضوع','Subject')}</strong><bdi dir="ltr" data-no-translate>{state.draft.subject}</bdi></p>
  <label>{t('متن پیگیری','Follow-up message')}<textarea value={state.body} rows={7} maxLength={50000} dir="ltr" data-no-translate disabled={blocked} onChange={event=>onChange({body:event.target.value,review:null})}/></label>
  {!canSend&&!state.outcome&&<button type="button" className="secondary" onClick={onSettings}>{t('بررسی دسترسی ارسال همین Gmail','Check this Gmail account’s send permission')}</button>}
  {state.outcome&&<p className="notice" role="status">{outcome}</p>}
  {review&&<dl className="clinic-follow-up-review" aria-label={t('فرستنده، گیرنده و پیوست بازبینی‌شده','Reviewed sender, recipient and attachment')}><div><dt>{t('فرستنده','Sender')}</dt><dd><bdi dir="ltr">{review.sender}</bdi></dd></div><div><dt>{t('گیرنده','Recipient')}</dt><dd><bdi dir="ltr">{review.recipient.recipient}</bdi></dd></div><div><dt>{t('پیوست','Attachment')}</dt><dd><bdi>{review.recipient.attachmentName||t('بدون پیوست','No attachment')}</bdi></dd></div></dl>}
  {!state.outcome&&<div className="clinic-conversation-actions">
   <SaveMailDraft person={person} drafts={[draftValue]} disabled={Boolean(busy)}/>
   <ScheduleMailAction disabled={blocked||!canSend||!review} onSchedule={onSchedule} summary={review&&<><bdi dir="ltr">{review.sender} → {review.recipient.recipient}</bdi><br/><bdi>{review.payload.subject}</bdi></>}/>
   {review?<button type="button" className="primary" disabled={blocked||!canSend} onClick={onSend}>{busy==='followUpSend'?<RefreshCw size={16} className="spin"/>:<Send size={16}/>} {busy==='followUpSend'?t('در حال ارسال پیگیری…','Sending follow-up…'):t('تأیید و ارسال پیگیری از Gmail','Confirm and send follow-up with Gmail')}</button>:<button type="button" className="secondary" disabled={blocked||!canSend||!templateReady||!state.body.trim()} onClick={onReview}><FileText size={16}/>{busy==='followUpPreview'?t('در حال بازبینی…','Reviewing…'):t('بازبینی گیرنده و پیوست','Review recipient and attachment')}</button>}</div>}
 </section>;
}

/** Private, cached conversation summaries. Reading never grants send approval. */
export function ClinicCorrespondence({person,ownerId,connection,secondaryConnection,onReply,onPrepare,onSettings,notify,cloud=true}){
 const language=useInterfaceLanguage(),english=language==='en',t=(fa,en)=>english?en:fa;
 const selectionOwner=JSON.stringify([ownerId||'',person]),[mailSelection,setMailSelection]=useState({owner:selectionOwner,mailbox:'primary'}),mailbox=mailSelection.owner===selectionOwner?mailSelection.mailbox:'primary',setMailbox=value=>setMailSelection({owner:selectionOwner,mailbox:value});
 const [filter,setFilter]=useState('all'),[query,setQuery]=useState(''),[limit,setLimit]=useState(10),[page,setPage]=useState(0);
 const activeConnection=mailbox==='secondary'?secondaryConnection:connection,google=activeConnection?.state||{};
 const accountScope=JSON.stringify([ownerId||'',person,mailbox,google.email||'']),generation=useRef({key:accountScope,id:0});
 if(generation.current.key!==accountScope)generation.current={key:accountScope,id:generation.current.id+1};
 const scope=JSON.stringify([accountScope,generation.current.id]);
 const scopeRef=useRef(scope),flight=useRef(null),mounted=useRef(true),retry=useRef({scope:null,until:0});scopeRef.current=scope;
 const [snapshot,setSnapshot]=useState(null),[busy,setBusy]=useState(null),[error,setError]=useState(null),[lastRead,setLastRead]=useState(null),snapshotRef=useRef(null);snapshotRef.current=snapshot;
 const [followUps,setFollowUps]=useState({scope:null,items:{}}),[cvChoices,setCvChoices]=useState({scope:null,items:[]});
 const currentFollowUps=followUps.scope===scope?followUps.items:{},versions=cvChoices.scope===scope?cvChoices.items:[];
 const sameScope=()=>mounted.current&&scopeRef.current===scope;
 const canSend=google.connected&&google.capabilities?.gmailSend===true;
 const current=snapshot?.scope===scope?snapshot.data:null,busyHere=busy?.scope===scope?busy.kind:'',requestError=error?.scope===scope?error:null,errorHere=requestError?.code;
 const onCooldown=()=>retry.current.scope===scope&&retry.current.until>Date.now();
 const coolingDown=onCooldown();
 function reportError(kind,e){
  if(!mounted.current||scopeRef.current!==scope)return;
  const until=apiRetryAt(e);
  if(until>Date.now())retry.current={scope,until};
  setError({scope,kind,code:e.code||e.message||'temporary_failure',retryAt:until?new Date(until).toISOString():undefined});
 }
 const path=`google/clinic-correspondence?profile=${encodeURIComponent(person)}&mailbox=${mailbox}&limit=50`;
 const mailboxQuery=`?profile=${encodeURIComponent(person)}&mailbox=${mailbox}`;
 const post=(path,input)=>api(path+mailboxQuery,{method:'POST',body:JSON.stringify(input)});
 function updateFollowUp(item,update){
  if(!sameScope())return;
  setFollowUps(previous=>{
   const items=previous.scope===scope?previous.items:{};
   return {scope,items:{...items,[item.id]:{...items[item.id],...update}}};
  });
 }
 const named=code=>labels[code]?.[english?1:0]||t('نیازمند بررسی متن مکاتبه','Review the correspondence');
 const date=value=>{const number=dateNumber(value);return number?new Date(number).toLocaleString(interfaceLocale('fa-IR'),{timeZone:'Asia/Tehran',dateStyle:'medium',timeStyle:'short'}):t('زمان ثبت نشده','Date unavailable');};
 const load=useCallback(async()=>{
  if(!cloud||!google.connected||flight.current?.scope===scope||onCooldown())return;
  const operation={scope};flight.current=operation;setBusy({scope,kind:'load'});
  try{
   const requestedPages=snapshotRef.current?.scope===scope?Math.min(4,snapshotRef.current.pages||1):1;
   let result=null,offset=0,pages=0,loadedMessages=0;const loaded=new Map();
   for(let index=0;index<requestedPages;index++){
    result=await api(path+'&offset='+offset);if(!mounted.current||scopeRef.current!==scope)return;
    for(const item of result.items||[])loaded.set(item.id,item);loadedMessages+=Number(result.coverage?.loadedMessages||0);pages++;
    if(!result.hasMore||!Number.isInteger(result.nextOffset)||result.nextOffset<=offset)break;offset=result.nextOffset;
   }
   setSnapshot({scope,pages,data:{...result,items:[...loaded.values()],coverage:{...result.coverage,...(loadedMessages?{loadedMessages}:{})}}});setLastRead({scope,time:Date.now()});setError(previous=>previous?.scope===scope&&previous.kind==='sync'?previous:null);
  }
  catch(e){reportError('load',e);}
  finally{if(flight.current===operation)flight.current=null;if(mounted.current&&scopeRef.current===scope)setBusy(null);}
 },[cloud,google.connected,scope,path]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{setFilter('all');setQuery('');setPage(0);setError(null);setBusy(null);load();},[scope,load]);
 useEffect(()=>{if(!cloud||!google.connected)return;const refresh=()=>{if(document.visibilityState==='visible'&&navigator.onLine!==false)load();};const timer=setInterval(refresh,REFRESH_INTERVAL);return()=>clearInterval(timer);},[cloud,google.connected,load]);
 async function synchronize(){
  if(flight.current?.scope===scope||onCooldown())return;const operation={scope};flight.current=operation;setBusy({scope,kind:'sync'});setError(null);
  try{await api(`google/clinic-correspondence/sync?profile=${encodeURIComponent(person)}&mailbox=${mailbox}`,{method:'POST',body:'{}'});if(!mounted.current||scopeRef.current!==scope)return;}
  catch(e){reportError('sync',e);}
  finally{if(flight.current===operation)flight.current=null;if(mounted.current&&scopeRef.current===scope){setBusy(null);await load();}}
 }
 async function prepare(item){
  if(flight.current?.scope===scope||onCooldown()||!canFollowUp(item))return;
  const previous=currentFollowUps[item.id],inline=person==='arash',template=previous?.template||'brief',operation={scope};flight.current=operation;setBusy({scope,kind:item.id});setError(null);
  try{
   const draftRequest=post('google/clinic-correspondence/draft',{threadId:item.threadId,...(inline?{followUpTemplate:template}:{})});
   const [draft,cvs]=await Promise.all([draftRequest,inline&&cvChoices.scope!==scope?api(`cv/versions?profile=${encodeURIComponent(person)}`).then(value=>ownCvVersions(value,person,ownerId)):Promise.resolve(versions)]);
   if(!sameScope())return;
   if(!inline){onPrepare?.({...draft,mailbox});notify?.(t('پیش‌نویس پیگیری آماده شد. متن و پیوست را پیش از ارسال بازبینی کنید.','The follow-up draft is ready. Review the text and attachment before sending.'));return;}
   if(draft.threadId!==item.threadId||draft.followUpTemplate!==template||draft.followUpContext?.threadId!==item.threadId||!draft.followUpContext?.messageId||!sameAddress(draft.followUpContext?.to,item.recipient)||!sameAddress(draft.recipient,item.recipient)||typeof draft.subject!=='string'||typeof draft.body!=='string')throw Error('follow_up_preview_unavailable');
   setCvChoices({scope,items:cvs});
   const preferred=cvs.find(cv=>cv.isDefault||cv.is_default)||cvs[0];
   updateFollowUp(item,{template,draft,body:draft.body,cvId:previous?.cvId??preferred?.id??'',review:null,outcome:null});
  }
  catch(e){reportError('prepare',e);}
  finally{if(flight.current===operation)flight.current=null;if(mounted.current&&scopeRef.current===scope)setBusy(null);}
 }
 async function previewFollowUp(item){
  const draft=currentFollowUps[item.id];
  if(flight.current?.scope===scope||onCooldown()||!canSend||!canFollowUp(item)||!draft?.body?.trim()||draft.outcome||draft.template!==draft.draft?.followUpTemplate)return;
  const operation={scope};flight.current=operation;setBusy({scope,kind:'followUpPreview'});setError(null);
  updateFollowUp(item,{review:null});
  try{
   const {messageId,threadId,to}=draft.draft.followUpContext;
   const payload={followUpContext:{messageId,threadId,to},subject:draft.draft.subject,body:draft.body.trim(),...(draft.cvId?{cvVersionId:draft.cvId}:{})};
   const value=await post('google/mail/preview',payload);
   if(!sameScope())return;
   const recipient=value.recipients?.length===1?value.recipients[0]:null;
   if(!recipient)throw Error(value.excluded?.[0]?.reason||'follow_up_preview_unavailable');
   if(!sameAddress(value.sender,google.email)||!sameAddress(recipient.recipient,item.recipient)||recipient.replyThreadId!==item.threadId||recipient.subject!==payload.subject||(recipient.cvVersionId||'')!==draft.cvId||draft.cvId&&typeof recipient.attachmentName!=='string')throw Error('follow_up_preview_unavailable');
   if(recipient.existingId)throw Error(recipient.status==='queued'?'follow_up_queue_exists':'follow_up_already_attempted');
   updateFollowUp(item,{review:{payload,sender:value.sender,recipient}});
  }catch(e){
   const outcome=e.code||e.message;
   if(['follow_up_already_attempted','follow_up_queue_exists'].includes(outcome))updateFollowUp(item,{outcome});
   reportError('followUp',e);
  }
  finally{if(flight.current===operation)flight.current=null;if(sameScope())setBusy(null);}
 }
 async function sendFollowUp(item,iso){
  const state=currentFollowUps[item.id],review=state?.review;
  if(flight.current?.scope===scope||onCooldown()||!canSend||!canFollowUp(item)||!review||state.outcome||review.payload.body!==state.body.trim())return;
  const operation={scope};flight.current=operation;setBusy({scope,kind:'followUpSend'});setError(null);
  let dispatchStarted=false,scheduling=false;
  try{
   const receipt=await post('google/mail/queue',review.payload);
   if(!sameScope())return;
   const queued=receipt.items?.length===1?receipt.items[0]:null;
   if(!queued)throw Object.assign(Error(receipt.excluded?.[0]?.reason||'follow_up_queue_unconfirmed'),{status:receipt.excluded?.length?409:503});
   if(queued.reused)throw Object.assign(Error(queued.status==='queued'?'follow_up_queue_exists':'follow_up_already_attempted'),{status:409});
   if(!CV_ID.test(queued.id||'')||queued.status!=='queued'||!sameAddress(queued.sender,review.sender)||!sameAddress(queued.recipient,review.recipient.recipient)||queued.subject!==review.payload.subject||(queued.cvVersionId||'')!==state.cvId||queued.replyThreadId!==item.threadId)throw Error('follow_up_queue_unconfirmed');
   if(iso){
    scheduling=true;
    const approval=await scheduleQueue(person,queued.id,iso);
    if(!sameScope())return;
    if(!sameAddress(approval.sender,review.sender)||!sameAddress(approval.recipient,review.recipient.recipient)||approval.mailbox!==mailbox)throw Error('schedule_unconfirmed');
    updateFollowUp(item,{review:null,outcome:'scheduled'});
    return;
   }
   dispatchStarted=true;
   const delivery=await post('google/mail/dispatch',{ids:[queued.id]});
   if(!sameScope())return;
   const outcome=delivery.items?.find(result=>result.id===queued.id);
   if(outcome?.status==='sent'&&outcome.gmailMessageId)updateFollowUp(item,{review:null,outcome:'sent'});
   else if(!outcome||['sending','delivery_unknown','sent'].includes(outcome.status))updateFollowUp(item,{review:null,outcome:'follow_up_delivery_unconfirmed'});
   else updateFollowUp(item,{review:null,outcome:outcome.reason||outcome.status||'follow_up_delivery_unconfirmed'});
  }catch(e){
   if(!sameScope())return;
   const uncertain=!Number.isInteger(e.status)||e.status>=500&&!e.actionNotStarted;
   if(scheduling){
    const code=uncertain?'schedule_unconfirmed':e.code==='daily_scheduled_quota_or_guard'?e.code:'schedule_failed';
    updateFollowUp(item,{review:null,outcome:code});
    reportError('followUp',{code,retryAt:e.retryAt,retryAfterSeconds:e.retryAfterSeconds});
    return;
   }
   const code=uncertain?(dispatchStarted?'follow_up_delivery_unconfirmed':'follow_up_queue_unconfirmed'):(e.code||e.message||'follow_up_preview_unavailable');
   updateFollowUp(item,{review:null,...(uncertain||dispatchStarted||['follow_up_already_attempted','follow_up_queue_exists'].includes(code)?{outcome:code}:{})});
   reportError('followUp',{code,retryAt:e.retryAt,retryAfterSeconds:e.retryAfterSeconds});
  }finally{if(flight.current===operation)flight.current=null;if(sameScope())setBusy(null);}
 }
 async function loadMore(){
  const previous=snapshotRef.current;if(previous?.scope!==scope||!previous.data.hasMore||previous.pages>=4||!Number.isInteger(previous.data.nextOffset)||flight.current?.scope===scope||onCooldown())return;
  const operation={scope};flight.current=operation;setBusy({scope,kind:'more'});setError(null);
  try{const result=await api(path+'&offset='+previous.data.nextOffset);if(!mounted.current||scopeRef.current!==scope)return;const combined=new Map((previous.data.items||[]).map(item=>[item.id,item]));for(const item of result.items||[])combined.set(item.id,item);setSnapshot({scope,pages:previous.pages+1,data:{...result,items:[...combined.values()],coverage:{...result.coverage,loadedMessages:Number(previous.data.coverage?.loadedMessages||0)+Number(result.coverage?.loadedMessages||0)}}});}
  catch(e){reportError('load',e);}
  finally{if(flight.current===operation)flight.current=null;if(mounted.current&&scopeRef.current===scope)setBusy(null);}
 }
 const items=Array.isArray(current?.items)?current.items:[],coverage=current?.coverage||{},reader=coverage.reader||coverage.history||coverage;
 const fullReader=typeof reader.scannedMessageCount==='number'||reader.coverage==='all_mail_progressive_related_threads';
 const unreadableCount=Number(reader.unreadableMessageCount??reader.unreadableCount??0),historyPendingCount=Number(reader.historyPendingCount||0),threadPendingCount=Number(reader.pendingThreadMessageCount||0),failedThreadCount=Number(reader.failedThreadCount||0);
 const archiveComplete=reader.archiveComplete===true,historyGap=reader.historyGapRequiresReview===true,historyRecovery=reader.historyRecoveryActive===true,historyCurrent=reader.historyCaughtUp===true&&!historyGap&&!historyRecovery&&!historyPendingCount;
 const fullReadingComplete=reader.fullReadingComplete===true&&archiveComplete&&historyCurrent&&!unreadableCount&&!threadPendingCount&&!failedThreadCount&&!Number(reader.pendingMessageCount||0);
 const needsAttention=items.filter(item=>priority(item)<=4).length;
 const matching=items.filter(item=>matchesFilter(item,filter))
  .filter(item=>[item.clinicLabel,item.recipient,item.subject].filter(Boolean).join(' ').toLowerCase().includes(query.toLowerCase().trim()))
  .sort((a,b)=>priority(a)-priority(b)||dateNumber(b.updatedAt||b.lastReceivedAt||b.lastSentAt)-dateNumber(a.updatedAt||a.lastReceivedAt||a.lastSentAt));
 const nextStep=item=>{
  if(item.contactStop)return named('contact_stopped_'+item.contactStop);
  if(closed.has(item.status))return named('stop_contact');
  if(replyActions[item.status])return named(replyActions[item.status]);
  if(item.status==='acknowledgement')return named('read_acknowledgement');
  if(item.status==='out_of_office')return named('check_return_date');
  if(canFollowUp(item))return named('due');
  return named(labels[item.followUp?.reason]?item.followUp.reason:'wait_for_reply');
 };
 const visiblePage=Math.min(page,Math.max(0,Math.ceil(matching.length/limit)-1)),visible=matching.slice(visiblePage*limit,(visiblePage+1)*limit);
 const knownCode=String(errorHere||''),reportCode=/^[a-z0-9_/-]{1,100}$/i.test(knownCode)?knownCode:'request_failed',needsConsent=permissionError(knownCode),actionError=labels[knownCode]||labels[knownCode.replace(/^follow_up_/,'')];
 const activityIsNewer=!dateNumber(reader.lastSyncedAt)||!dateNumber(coverage.activity?.checkedAt)||dateNumber(coverage.activity.checkedAt)>=dateNumber(reader.lastSyncedAt);
 const backgroundError=String(reader.lastError||(activityIsNewer?coverage.activity?.code:'')||''),backgroundNeedsConsent=permissionError(backgroundError),backgroundReportCode=/^[a-z0-9_/-]{1,100}$/i.test(backgroundError)?backgroundError:'background_review_failed';
 return <section className="panel clinic-correspondence" aria-label={t('پیگیری مکاتبات کلینیک‌ها','Clinic correspondence')}>
  <div className="clinic-correspondence-heading"><div><h3><Mail size={20}/>{t('مکاتبه با کلینیک‌ها؛ از اولین نامه تا پاسخ','Clinic conversations, from application to reply')}</h3><p className="section-help">{t('پیام‌های همین Gmail به‌تدریج بررسی می‌شوند؛ اینجا فقط مکاتبات مرتبط با کلینیک‌ها، پاسخ آن‌ها و قدم بعدی هر مرکز را می‌بینید. فهرست کامل صندوق شخصی در این بخش نمایش داده نمی‌شود.','Messages from this Gmail account are reviewed gradually. This section shows clinic-related conversations, replies and the next step for each clinic, rather than the full personal mailbox.')}</p></div><button type="button" className="secondary" disabled={Boolean(busyHere)||coolingDown||!cloud||!google.connected} onClick={synchronize}><RefreshCw size={15} className={busyHere==='sync'?'spin':''}/>{busyHere==='sync'?t('در حال خواندن بخشی از سابقه…','Reading the next part of the history…'):t('خواندن و ادامهٔ بررسی Gmail','Read and continue the Gmail review')}</button></div>
  <div className="clinic-correspondence-controls">
   <label>{t('صندوق مکاتبات','Mailbox')}<select value={mailbox} onChange={e=>setMailbox(e.target.value)} aria-label={t('صندوق مکاتبات کلینیک‌ها','Clinic correspondence mailbox')}><option value="primary">{googleAccountLabel(person,'primary',connection?.state.email)}</option><option value="secondary">{googleAccountLabel(person,'secondary',secondaryConnection?.state.email)}</option></select></label>
   <label>{t('نمایش مکاتبات','Show conversations')}<select aria-label={t('نمایش مکاتبات','Show conversations')} value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="all">{t('همهٔ وضعیت‌ها','All statuses')}</option><option value="action">{t('نیازمند رسیدگی','Needs attention')}</option><option value="waiting">{t('فقط بی‌پاسخ‌ها','Unanswered only')}</option><option value="due">{t('موعد پیگیری رسیده','Follow-up due')}</option><option value="reply">{t('پاسخ کلینیک','Clinic reply')}</option><option value="automatic">{t('رسید و پاسخ خودکار','Automatic acknowledgement or reply')}</option><option value="closed">{t('پاسخ منفی، بسته یا عدم پیگیری','Declined, closed or do not contact')}</option></select></label>
   <label>{t('تعداد نمایش','Show up to')}<select aria-label={t('تعداد نمایش','Show up to')} value={limit} onChange={e=>{setLimit(Number(e.target.value));setPage(0);}}>{[10,25,50].map(n=><option key={n} value={n}>{n.toLocaleString(interfaceLocale('fa-IR'))}</option>)}</select></label>
   <label className="clinic-correspondence-search">{t('پیداکردن مرکز','Find a clinic')}<span><Search size={16}/><input aria-label={t('پیداکردن مرکز','Find a clinic')} value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}} placeholder={t('نام، ایمیل یا موضوع نامه','Name, email or subject')}/></span></label>
  </div>
  {current&&needsAttention>0&&<button type="button" className="secondary" aria-pressed={filter==='action'} title={t('شمار مکاتبات بارشدهٔ همین صندوق','Count of loaded conversations in this mailbox')} onClick={()=>{setFilter(filter==='action'?'all':'action');setPage(0);}}>{t('نیازمند رسیدگی','Needs attention')} · {needsAttention.toLocaleString(interfaceLocale('fa-IR'))}</button>}
  {google.email&&<p className="clinic-correspondence-account"><bdi data-no-translate>{google.email}</bdi><small>{t('فقط مکاتبات همین حساب','Only this account’s correspondence')}</small></p>}
  {backgroundError&&<div className="notice" role="alert" data-background-review-error><p>{backgroundNeedsConsent?t('بررسی خودکار Gmail به رسیدگی به دسترسی همین صندوق نیاز دارد. مکاتبات قبلی همچنان نمایش داده می‌شوند؛ از تنظیمات، اتصال و مجوز خواندن را بررسی کنید.','The automatic Gmail review needs attention to this mailbox’s access. Previously read conversations remain visible; check its connection and reading permission in settings.'):t('آخرین نوبت بررسی خودکار Gmail کامل نشد. مکاتبات خوانده‌شده حفظ شده‌اند؛ این اختلال به معنی قطع اتصال Google نیست و نوبت بعدی دوباره بررسی می‌شود.','The last automatic Gmail review did not complete. Previously read conversations are preserved. This failure does not establish that Google is disconnected; a later run will check again.')}</p><small>{t('کد قابل گزارش: ','Report code: ')}<bdi>{backgroundReportCode}</bdi></small>{backgroundNeedsConsent&&<button type="button" className="secondary" onClick={onSettings}>{t('بررسی اتصال همین حساب','Check this account’s connection')}<ArrowLeft size={15}/></button>}</div>}
  {!google.connected&&!google.stale&&<div className="notice"><p>{t('برای خواندن سابقه، Gmail متعلق به همین کاربر باید متصل باشد. حساب پزشک دیگر جایگزین آن نمی‌شود.','Connect this user’s own Gmail to read its history. The other doctor’s account is never used as a substitute.')}</p><button type="button" className="secondary" onClick={onSettings}>{t('بررسی اتصال همین حساب','Check this account’s connection')}<ArrowLeft size={15}/></button></div>}
  {errorHere==='storage_daily_read_limit'&&<p className="notice" role="status">{storageDailyReadLimitNotice(requestError,english)}</p>}
  {errorHere&&errorHere!=='storage_daily_read_limit'&&<div className="notice" role="alert"><p>{actionError?actionError[english?1:0]:needsConsent?t('Google برای این صندوق تأیید مجوز می‌خواهد. از تنظیمات، اتصال همین صندوق را بررسی کنید.','Google requires permission for this mailbox. Check this mailbox’s connection in settings.'):t('اطلاعات تازه دریافت نشد؛ مکاتبات قبلی همین حساب حفظ شده‌اند. کمی بعد دوباره بررسی کنید.','The latest information could not be loaded. Previously loaded conversations for this account are preserved; try again shortly.')}</p><small>{t('کد قابل گزارش: ','Report code: ')}<bdi>{reportCode}</bdi></small>{needsConsent&&<button type="button" className="secondary" onClick={onSettings}>{t('بررسی مجوز Gmail','Check Gmail permission')}</button>}</div>}
  {current&&<details className="clinic-correspondence-coverage"><summary>{t('چه مقدار از سابقه بررسی شده؟','How much history has been reviewed?')}</summary>
   {fullReader?<>
    <p data-reader-state={fullReadingComplete?'complete':'incomplete'}><strong>{fullReadingComplete?t('بررسی این نوبت تکمیل شد؛ تغییرات تازه در نوبت‌های بعدی بررسی می‌شوند.','This reading pass is complete. New changes are checked in subsequent runs.'):t('بررسی کامل این نوبت هنوز تأیید نشده است.','Full reading for this pass has not been confirmed yet.')}</strong></p>
    <p>{t('مرور شامل صندوق ورودی، ارسال‌شده‌ها، بایگانی و پوشه‌های Spam و Trash است. پیش‌نویس‌ها و پیام‌های Spam و Trash، مبنای پیشنهاد پیگیری یا ارسال قرار نمی‌گیرند.','The review includes Inbox, Sent, Archive, Spam and Trash. Drafts and messages labelled Spam or Trash are excluded from follow-up and sending suggestions.')}</p>
    <p>{t('کل پیام‌های مرورشده: ','All messages reviewed: ')}<bdi data-reader-count="all">{Number(reader.scannedMessageCount||0).toLocaleString(interfaceLocale('fa-IR'))}</bdi></p>
    <p>{t('دریافتی و غیرارسالی: ','Received / non-sent messages: ')}<bdi data-reader-count="received">{Number(reader.scannedReceivedCount||0).toLocaleString(interfaceLocale('fa-IR'))}</bdi>{t(' · ارسال‌شده: ',' · Sent messages: ')}<bdi data-reader-count="sent">{Number(reader.scannedSentCount||0).toLocaleString(interfaceLocale('fa-IR'))}</bdi></p>
    <p className="section-help">{t('این اعداد، شمارندهٔ مرور پیام‌ها در این نوبت‌اند و تعداد کل صندوق را نشان نمی‌دهند.','These counters describe message readings in this pass, not the total size of the mailbox.')}</p>
    <p>{t('پیام‌های مرتبط با پروژه: ','Project-related messages: ')}{Number(reader.relatedMessageCount??reader.matchedSentCount??0).toLocaleString(interfaceLocale('fa-IR'))}{t(' · کنارگذاشته‌شده از پیشنهاد مکاتبه: ',' · Excluded from correspondence suggestions: ')}{Number(reader.ignoredLabelCount||0).toLocaleString(interfaceLocale('fa-IR'))}</p>
    <p data-reader-progress="archive">{archiveComplete?t('پیمایش سابقهٔ موجود در این نوبت پایان یافته است؛ این به‌تنهایی به معنی خواندن کامل همهٔ پیام‌ها و تغییرات نیست.','The existing-mail history pass has finished. This alone does not establish that all messages and changes were read completely.'):t('پیمایش پیام‌های قدیمی‌تر ادامه دارد؛ نوبت بعد از محل ذخیره‌شده دنبال می‌شود.','Older messages are still being reviewed. The next run resumes from the saved position.')}</p>
    <p data-reader-progress="history">{historyGap?historyRecovery?t('بخشی از تغییرات قبلی نیازمند تطبیق دوباره است؛ بازخوانی آن بازه در حال انجام است.','Some earlier changes still need reconciliation; the affected period is being read again.'):t('بخشی از تغییرات قبلی باید دوباره خوانده شود؛ پوشش کامل تغییرات هنوز تأیید نشده است.','Some earlier changes need to be read again. Complete change coverage has not been confirmed.'):historyCurrent?t('تغییرات تازه تا آخرین نوبت بررسی، تطبیق داده شده‌اند.','Changes have been reconciled through the last review run.'):t('بررسی تغییرات تازه هنوز ادامه دارد.','Review of recent changes is still in progress.')}</p>
    {historyPendingCount>0&&<p>{t('تغییرات در انتظار بررسی: ','Changes awaiting review: ')}{historyPendingCount.toLocaleString(interfaceLocale('fa-IR'))}</p>}
    {unreadableCount>0&&<p data-reader-progress="unreadable">{t('پیام‌های خوانده‌نشده یا ناقص: ','Unreadable or partially analysed messages: ')}<bdi>{unreadableCount.toLocaleString(interfaceLocale('fa-IR'))}</bdi>{t('؛ بعضی پیام‌ها دریافت نشده‌اند یا بررسی متن و لینک‌هایشان کامل نیست. تا تعیین تکلیف آن‌ها، بررسی کامل تأیید نمی‌شود.','; some messages could not be retrieved or their body/link analysis is incomplete. Full reading is not confirmed while these remain unresolved.')}</p>}
    {failedThreadCount>0&&<p>{t('رشته‌های نیازمند بازخوانی: ','Conversations needing another read: ')}{failedThreadCount.toLocaleString(interfaceLocale('fa-IR'))}</p>}
    {reader.lastHistorySyncedAt&&<small>{t('آخرین بررسی تغییرات Gmail: ','Gmail changes last checked: ')}{date(reader.lastHistorySyncedAt)}</small>}
   </>:<>
    <p>{t('این رسید قدیمی فقط مرور نامه‌های ارسال‌شده را نشان می‌دهد؛ خواندن کامل سایر پیام‌های Gmail از آن نتیجه نمی‌شود.','This older receipt covers sent-message readings only. It does not establish that the rest of Gmail has been read.')}</p>
    {reader.scannedSentCount!==undefined&&<p>{t('نامه‌های ارسال‌شدهٔ مرورشده: ','Sent-message readings: ')}{Number(reader.scannedSentCount).toLocaleString(interfaceLocale('fa-IR'))}</p>}
   </>}
   <p>{t('این فهرست از پیام‌های بررسی‌شده ساخته می‌شود؛ نبودن یک مرکز به معنی مکاتبه‌نکردن با آن نیست.','This list is built from reviewed messages. An absent clinic does not establish that it has never been contacted.')}</p>
   <p>{t('پیام‌های موجود در محدودهٔ نمایش مکاتبات: ','Messages in the displayed conversation window: ')}{Number(coverage.cachedMessages||coverage.loadedMessages||0).toLocaleString(interfaceLocale('fa-IR'))}{coverage.limited&&t('؛ سابقهٔ بیشتری خارج از این نما وجود دارد.','; additional history lies outside this view.')}</p>
   {threadPendingCount>0&&<p>{t('پیام‌های در انتظار خواندن در رشته‌های مرتبط: ','Messages awaiting reading in related threads: ')}{threadPendingCount.toLocaleString(interfaceLocale('fa-IR'))}</p>}
   {lastRead?.scope===scope&&<small>{t('آخرین دریافت پنل: ','Panel last refreshed: ')}{date(lastRead.time)}</small>}
   <p className="section-help">{t('نشانه‌های سوپرویژن، اسپانسرشیپ و PESCI جداگانه از متن پاسخ برآورد می‌شوند و تأیید رسمی نیستند. پیگیری فقط پس از بازبینی و انتخاب دکمهٔ ارسال انجام می‌شود.','Supervision, visa sponsorship and PESCI signals are assessed separately from reply text and are not formal confirmations. A follow-up is sent only after review and an explicit send action.')}</p>
  </details>}
  {current&&!matching.length&&<p className="clinic-correspondence-empty">{items.length?t('مکاتبه‌ای با این فیلتر پیدا نشد.','No conversations match these filters.'):t('هنوز رشتهٔ مکاتبه‌ای در پیام‌های بررسی‌شده پیدا نشده است. برای ادامه، دکمهٔ خواندن Gmail را بزنید؛ این وضعیت به معنی خالی‌بودن پوشهٔ ارسال‌شده‌ها نیست.','No clinic conversation has been identified in the reviewed messages yet. Continue the Gmail review; this does not mean the Sent folder is empty.')}</p>}
  {!current&&google.connected&&!busyHere&&!errorHere&&<p className="clinic-correspondence-empty">{t('برای دریافت وضعیت مکاتبات، بررسی را آغاز کنید.','Start the review to load your clinic conversations.')}</p>}
  {busyHere==='load'&&!current&&<p role="status">{t('در حال دریافت مکاتبات همین حساب…','Loading this account’s conversations…')}</p>}
  <div className="clinic-correspondence-list">{visible.map(item=><details key={scope+':'+item.id} className={'clinic-conversation clinic-conversation-'+item.status}>
   <summary><div><strong dir="auto" data-no-translate><MixedText>{item.clinicLabel||item.recipient||item.subject}</MixedText></strong><small dir="auto" data-no-translate><MixedText>{item.subject||''}</MixedText></small></div><span className={'status '+(item.contactStop||closed.has(item.status)?'red':canFollowUp(item)?'':'amber')}>{named(item.contactStop||item.status)}</span><span className="clinic-conversation-chevron" aria-hidden="true">⌄</span></summary>
   <div className="clinic-conversation-content"><div className="clinic-conversation-dates"><span>{t('آخرین ارسال: ','Last sent: ')}{date(item.lastSentAt)}</span><span>{t('آخرین پاسخ: ','Last reply: ')}{item.lastReceivedAt?date(item.lastReceivedAt):t('پاسخی در محدودهٔ بررسی پیدا نشد','No reply found in the reviewed history')}</span></div>
    <div className="clinic-conversation-signals">{[['level1',t('سوپرویژن Level 1','Level 1 supervision')],['sponsorship',t('اسپانسرشیپ ویزای کار','Work visa sponsorship')],['pesci',t('مدارک و موقعیت PESCI','PESCI position and documents')]].map(([key,title])=>{const signal=item.signals?.[key]||{};return <div key={key} className={'clinic-conversation-signal signal-'+(signal.status||'unknown')}><strong>{title}</strong><span>{named(signal.status||'unknown')}</span>{signal.excerpt&&<small dir="auto" data-no-translate><MixedText>{signal.excerpt}</MixedText></small>}</div>;})}</div>
    <div className="clinic-conversation-next"><strong>{t('قدم بعدی','Next step')}</strong><p>{nextStep(item)}</p>{item.status==='waiting'&&item.followUp?.dueAt&&<small>{t('موعد پیشنهادی پیگیری: ','Suggested follow-up date: ')}{date(item.followUp.dueAt)}</small>}<div className="clinic-conversation-actions">{canFollowUp(item)&&!currentFollowUps[item.id]?.draft&&<button type="button" className="primary" disabled={Boolean(busyHere)||coolingDown||!google.connected} onClick={()=>prepare(item)}>{busyHere===item.id?t('در حال بررسی آخرین پاسخ…','Checking the latest reply…'):t('آماده‌کردن پیگیری برای بازبینی','Prepare a follow-up for review')}<ArrowLeft size={15}/></button>}{item.replyMessage&&item.status!=='waiting'&&!closed.has(item.status)&&!item.contactStop&&<button type="button" className="secondary" disabled={Boolean(busyHere)||!google.connected} onClick={()=>onReply?.({...item.replyMessage,mailbox})}>{t('نوشتن پاسخ در همین رشته','Write a reply in this thread')}<ArrowLeft size={15}/></button>}
    {item.status!=='do_not_contact'&&item.contactStop!=='do_not_contact'&&<ManualOutreachButton name={item.clinicLabel||item.recipient||item.subject} recipients={item.status==='bounced'||item.contactStop==='bounced'?[]:publicContactEmails({email:item.recipient})} mailbox={mailbox} purpose="employment" label={t('ایمیل تازه به مرکز','New email to this centre')}/>}
    </div>
    {currentFollowUps[item.id]?.draft&&<ClinicFollowUpForm person={person} mailbox={mailbox} onSchedule={iso=>sendFollowUp(item,iso)} state={currentFollowUps[item.id]} versions={versions} english={english} editable={canFollowUp(item)&&!coolingDown} busy={busyHere} canSend={canSend} onChange={change=>updateFollowUp(item,change)} onPrepare={()=>prepare(item)} onReview={()=>previewFollowUp(item)} onSend={()=>sendFollowUp(item)} onSettings={onSettings}/>}</div>
    {item.timelineLimited&&<p className="section-help">{t('برای جمع‌وجور ماندن این نما، تنها ۴۰ پیام آخر این رشته نمایش داده می‌شود.','To keep this view compact, only the last 40 messages in this conversation are shown.')}</p>}
    <ol className="clinic-conversation-timeline" aria-label={t('سابقهٔ نامه و پاسخ','Application and reply history')}>{(item.timeline||[]).map(message=><li key={message.id} className={'clinic-timeline-'+message.direction}><div><span>{message.direction==='sent'?t('ارسال‌شده','Sent'):t('دریافت‌شده','Received')}</span><time>{date(message.date)}</time></div><small dir="auto" data-no-translate><MixedText>{message.direction==='sent'?message.to:message.from}</MixedText></small><p dir="auto" data-no-translate><MixedText>{message.excerpt||message.snippet||''}</MixedText></p></li>)}</ol>
   </div>
  </details>)}</div>
  {matching.length>limit&&<nav className="clinic-correspondence-pagination" aria-label={t('صفحه‌های مکاتبات','Conversation pages')}><button type="button" className="secondary" disabled={Boolean(busyHere)||visiblePage===0} onClick={()=>setPage(visiblePage-1)}>{t('صفحهٔ قبل','Previous page')}</button><span>{t('صفحهٔ ','Page ')}{(visiblePage+1).toLocaleString(interfaceLocale('fa-IR'))}{t(' از ',' of ')}{Math.ceil(matching.length/limit).toLocaleString(interfaceLocale('fa-IR'))}</span><button type="button" className="secondary" disabled={Boolean(busyHere)||(visiblePage+1)*limit>=matching.length} onClick={()=>setPage(visiblePage+1)}>{t('صفحهٔ بعد','Next page')}</button></nav>}
  {current?.hasMore&&(snapshot?.pages||1)<4&&<button type="button" className="secondary" disabled={Boolean(busyHere)||coolingDown||!google.connected} onClick={loadMore}>{busyHere==='more'?t('در حال دریافت مکاتبات بیشتر…','Loading more conversations…'):t('دریافت ۵۰ رشتهٔ قدیمی‌تر از حافظه','Load 50 older threads from the cache')}</button>}
  {current?.hasMore&&(snapshot?.pages||1)>=4&&<p className="section-help">{t('این نما حداکثر ۲۰۰ رشتهٔ اخیر را بررسی می‌کند. سابقهٔ Gmail همچنان به‌تدریج خوانده می‌شود؛ این سقف به معنی پایان مکاتبات نیست.','This view covers up to 200 recent threads. Gmail history continues to be read gradually; this display limit does not mean there are no older conversations.')}</p>}
 </section>;
}
