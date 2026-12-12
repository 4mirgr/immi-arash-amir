import React,{useEffect,useId,useRef,useState} from 'react';
import {CalendarClock,FilePenLine,Check,X} from 'lucide-react';
import {AUSTRALIA_ZONES,civilParts,dateKey,dayAnchor,zonedLocalISO} from './calendar-time.mjs';
import {DualCalendar} from './dual-calendar';
import {api,storageDailyReadLimitNotice} from './api';
import {useInterfaceLanguage} from './interface-locale.mjs';
import './mail-actions.css';

const post=(path,body)=>api(path,{method:'POST',body:JSON.stringify(body)});
const mailbox=value=>value==='secondary'?'secondary':'primary';
export function mailActionError(error,en){
 const code=error?.code||error?.message;
 const errors={
  draft_changed:['نسخهٔ جدیدتری وجود دارد. فهرست را تازه کنید.','A newer version exists. Refresh the list.'],
  invalid_draft:['موضوع یا متن را بررسی کنید.','Check the subject and message.'],
  scheduler_not_enabled:['ارسال زمان‌دار در سرور فعال نیست.','Scheduled sending is disabled on the server.'],
  schedule_changed:['زمان قبلاً تغییر کرده است. فهرست را تازه کنید.','The time has changed. Refresh the list.'],
  schedule_must_be_within_next_23_5_hours:['زمانی در ۲۳ ساعت و نیم آینده انتخاب کنید.','Choose a time within the next 23½ hours.'],
  daily_scheduled_quota_or_guard:['سقف ارسال زمان‌دار پر شده یا شرایط پیام تغییر کرده است.','The scheduled send limit was reached or the message changed.'],
  source_schedule_required:['زمان‌بندی را از کارت اصلی آگهی انجام دهید.','Schedule this application from its original listing.'],
  approval_already_started_or_terminal:['ارسال شروع شده یا زمان‌بندی دیگر فعال نیست. وضعیت را تازه کنید.','Sending has started or this schedule is no longer active. Refresh the list.'],
  sender_connection_changed:['اتصال صندوق فرستنده را بررسی کنید.','Check the original sending account.'],
  recipient_suppressed:['گیرنده در فهرست عدم تماس است.','This recipient is on your do-not-contact list.'],
  source_no_longer_actionable:['این آگهی دیگر شرایط ارسال زمان‌دار را ندارد.','This listing is no longer eligible for scheduling.'],
  active_approval_exists_cancel_before_rescheduling:['این ایمیل قبلاً زمان‌بندی شده است. در منوی پیش‌نویس‌ها زمانش را تغییر دهید.','Already scheduled. Change the time under Drafts & scheduled.']
 };
 return storageDailyReadLimitNotice(error,en)||errors[code]?.[en?1:0]||(en?'No confirmation received. Refresh Drafts & scheduled before retrying.':'تأییدیه نرسید. پیش از تکرار، فهرست پیش‌نویس‌ها و زمان‌بندی را تازه کنید.');
}
export async function scheduleQueue(person,queueId,sendAfter){
 const result=await post('mail-automation/scheduler/queue?profile='+person,{queueId,sendAfter,confirmSend:true});
 if(!result?.id||result.queueId!==queueId||result.status!=='approved'||Date.parse(result.sendAfter)!==Date.parse(sendAfter))throw Error('schedule_result_unknown');
 return result;
}
function fields(d){
 const doc={mailbox:mailbox(d.mailbox),subject:d.subject||'',body:d.body||'',to:Array.isArray(d.to)?d.to.filter(Boolean):[]};
 for(const key of ['id','updatedAt','kind','sourceLabel','cvVersionId','opportunityId','coverLetter','clinicIds'])if(d[key])doc[key]=d[key];
 if(doc.sourceLabel)doc.sourceLabel=doc.sourceLabel.replace(/[\r\n]+/g,' ').slice(0,500);
 for(const key of ['followUpContext','replyContext']){
  const ref=d[key];if(ref?.messageId)doc[key]={messageId:ref.messageId,...(ref.threadId?{threadId:ref.threadId}:{}),...(ref.to?{to:ref.to}:{})};
 }
 return doc;
}
export async function savePanelDraft(person,draft){
 const result=await post('panel-drafts?profile='+person,fields(draft));
 if(!result?.id||result.profileId!==person||result.status!=='draft'||(draft.id&&result.id!==draft.id))throw Error('draft_not_confirmed');
 return result;
}
export function SaveMailDraft({person,drafts=[],disabled=false,onSaved,label}){
 const en=useInterfaceLanguage()==='en',t=(fa,english)=>en?english:fa;
 const [saving,setSaving]=useState(false),[note,setNote]=useState(null);
 const alive=useRef(true),lock=useRef(false),saved=useRef(new Map());
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const rows=drafts.filter(d=>d&&(d.subject?.trim()||d.body?.trim())).map(fields);
 const value=JSON.stringify([person,rows]);
 async function save(){
  if(lock.current||disabled||!rows.length)return;
  lock.current=true;setSaving(true);setNote(null);
  const results=[];
  try{
   for(const [index,d] of rows.entries()){
    if(!alive.current)return;
    const key=JSON.stringify([person,d.id,d.mailbox,d.opportunityId,d.clinicIds,d.to,d.replyContext,d.followUpContext,index]);
    const prior=saved.current.get(key);
    const result=await savePanelDraft(person,prior?{...d,...prior}:d);
    saved.current.set(key,{id:result.id,updatedAt:result.updatedAt});results.push(result);
   }
   if(alive.current){setNote({value,count:results.length});onSaved?.(results);}
  }catch(error){if(alive.current)setNote({value,count:results.length,error});}
  finally{lock.current=false;if(alive.current)setSaving(false);}
 }
 const shown=note?.value===value?note:null;
 return <span className="mail-save-control">
  <button type="button" className="secondary mail-save-button" onClick={save} disabled={disabled||saving||!rows.length||Boolean(shown&&!shown.error)}>
   {shown&&!shown.error?<Check size={16}/>:<FilePenLine size={16}/>}
   {saving?t('در حال ذخیره…','Saving…'):shown&&!shown.error?t('ذخیره شد','Saved'):label||t('ذخیرهٔ پیش‌نویس','Save draft')}{rows.length>1?' ('+rows.length+')':''}
  </button>
  {shown?.error&&<small role="alert">{shown.count>0?shown.count+t(' مورد ذخیره شد. ',' saved. '):''}{mailActionError(shown.error,en)}</small>}
  {shown&&!shown.error&&<small role="status">{t('در منوی پیش‌نویس‌ها ذخیره شد.','Saved in Drafts & scheduled.')}</small>}
 </span>;
}
// Resolve local 09:00 on today's or tomorrow's weekday, including half-hour
// zones and DST. Never roll the preset outside the server's 23½-hour window.
function nextWeekdayMorning(zone,now){
 const anchor=dayAnchor(now,zone);
 for(const stamp of [anchor,anchor+86400000]){
  const day=new Date(stamp).getUTCDay();if(day===0||day===6)continue;
  const iso=zonedLocalISO(dateKey(civilParts(stamp))+'T09:00',zone);
  const ahead=Date.parse(iso)-now;
  if(ahead>60000&&ahead<=23.5*3600000)return iso;
 }
 return null;
}
function QuickTimes({zone,when,invalid,choose,en}){
 const t=(fa,english)=>en?english:fa;
 const morning=nextWeekdayMorning(zone,Date.now());
 const city=en?zone.split('/').pop():AUSTRALIA_ZONES.find(([value])=>value===zone)?.[1];
 function format(timeZone,locale){
  return new Intl.DateTimeFormat(locale,{timeZone,weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(when));
 }
 return <>
  <div className="mail-time-quick">
   {[30,60,180].map(m=><button type="button" className="secondary" key={m} onClick={()=>choose(new Date(Math.ceil(Date.now()/60000)*60000+m*60000).toISOString())}>{m===30?t('نیم ساعت دیگر','In 30 min'):m===60?t('یک ساعت دیگر','In 1 hour'):t('سه ساعت دیگر','In 3 hours')}</button>)}
   {morning&&<button type="button" className="secondary mail-time-morning" aria-pressed={when===morning} onClick={()=>choose(morning)}><CalendarClock size={16}/>{t('۹ صبح به وقت ','9 am in ')}{city}</button>}
  </div>
  {when&&!invalid&&<div className="mail-time-local" aria-live="polite">
   <div>{city}<bdi dir="ltr">{format(zone,'en-AU')}</bdi></div>
   <div>{t('تهران','Tehran')}<bdi>{format('Asia/Tehran',en?'en-AU':'fa-IR-u-ca-persian')}</bdi></div>
  </div>}
 </>;
}
const nextHour=()=>new Date(Math.ceil((Date.now()+3600000)/60000)*60000).toISOString();
export function ScheduleMailAction({onSchedule,disabled=false,label,initialTime,summary,onOpenChange}){
 const en=useInterfaceLanguage()==='en',t=(fa,english)=>en?english:fa;
 const ref=useRef(null),title=useId(),lock=useRef(false);
 const [when,setWhen]=useState(null),[zone,setZone]=useState('Australia/Sydney'),[invalid,setInvalid]=useState(false);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState(false);
 function start(){
  if(disabled||lock.current)return;
  setError('');setInvalid(false);setWhen(initialTime||nextHour());setOpen(true);ref.current.showModal();onOpenChange?.(true);
 }
 const valid=()=>!invalid&&Date.parse(when)>Date.now()+15000&&Date.parse(when)<=Date.now()+23.5*3600000;
 async function confirm(){
  if(lock.current||disabled)return;
  if(!valid()){setError(mailActionError(Error('schedule_must_be_within_next_23_5_hours'),en));return;}
  lock.current=true;setBusy(true);setError('');
  try{await onSchedule(when);ref.current?.close();}
  catch(e){setError(mailActionError(e,en));}
  finally{lock.current=false;setBusy(false);}
 }
 return <>
  <button type="button" className="secondary mail-schedule-button" aria-haspopup="dialog" disabled={disabled||busy} onClick={start}><CalendarClock size={17}/>{label||t('زمان‌بندی ارسال','Schedule send')}</button>
  <dialog className="mail-time-dialog" ref={ref} aria-labelledby={title} onCancel={e=>{if(lock.current)e.preventDefault();}} onClose={event=>{event.stopPropagation();setOpen(false);onOpenChange?.(false);}}>
   {open&&<><div className="mail-time-heading"><h3 id={title}>{label||t('زمان‌بندی ارسال','Schedule send')}</h3><button type="button" className="secondary" aria-label={t('بستن','Close')} disabled={busy} onClick={()=>ref.current?.close()}><X size={18}/></button></div>
   {summary&&<div className="mail-time-summary">{summary}</div>}
   <p className="section-help">{t('تا ۲۳ ساعت و نیم آینده می‌توانید زمان تعیین کنید. سایت در زمان مقرر با Gmail شما ارسال می‌کند، حتی وقتی پنل بسته است.','Choose a time within 23½ hours. The site uses your Gmail account even when the panel is closed.')}</p>
   <fieldset disabled={busy} className="mail-time-fields">
    <QuickTimes zone={zone} when={when} en={en} invalid={invalid} choose={iso=>{setError('');setInvalid(false);setWhen(iso);}}/>
    <details className="mail-time-custom">
     <summary>{t('انتخاب روز، ساعت یا شهر دیگر','Choose a different date, time or city')}</summary>
     <DualCalendar value={when} onChange={iso=>{setWhen(iso);setError('');}} timezone={zone} onTimezoneChange={setZone} onValidityChange={setInvalid}/>
    </details>
   </fieldset>
   {error&&<div className="notice" role="alert">{error}</div>}
   {!valid()&&!error&&<p role="status">{t('زمانی در ۲۳ ساعت و نیم آینده انتخاب کنید.','Select a future time within 23½ hours.')}</p>}
   <button type="button" className="primary mail-time-confirm" disabled={disabled||busy||!valid()||initialTime===when} onClick={confirm}><Check size={17}/>{busy?t('در حال ثبت…','Saving…'):initialTime?t('تأیید زمان جدید','Confirm time change'):t('تأیید ارسال در این زمان','Confirm scheduled send')}</button></>}
  </dialog>
 </>;
}
