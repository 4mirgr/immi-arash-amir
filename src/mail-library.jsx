import React,{useEffect,useRef,useState} from 'react';
import {CalendarClock,FilePenLine,RefreshCw,Trash2,Mail,Search,ChevronDown,Check,Clock3} from 'lucide-react';
import {api,apiRetryAt,storageDailyReadLimitNotice} from './api';
import {googleAccountLabel} from './google-account-labels.mjs';
import {useInterfaceLanguage} from './interface-locale.mjs';
import {ManualOutreachButton} from './manual-outreach';
import {savePanelDraft,ScheduleMailAction,mailActionError} from './mail-actions';
import './mail-library.css';

const post=(path,data)=>api(path,{method:'POST',body:JSON.stringify(data)});
const list=value=>Array.isArray(value)?value:[];
const addresses=d=>list(d.to).length?d.to:[d.replyContext?.to||d.followUpContext?.to||d.recipient].filter(Boolean);
const current=a=>a.status==='approved'||a.status==='sending';
function formatted(date,en,zone='Asia/Tehran'){
 if(!date||!Number.isFinite(Date.parse(date)))return '';
 return new Intl.DateTimeFormat(zone==='Asia/Tehran'&&!en?'fa-IR-u-ca-persian':'en-AU',{timeZone:zone,dateStyle:'medium',timeStyle:'short',hour12:false}).format(new Date(date));
}
function editable(item){
 const d={mailbox:item.mailbox,subject:item.subject||'',body:item.body||'',to:addresses(item),kind:item.kind||'composer',sourceLabel:item.sourceLabel||item.practiceName};
 for(const field of ['cvVersionId','coverLetter','replyContext','followUpContext','opportunityId','clinicIds'])if(item[field])d[field]=item[field];
 return d;
}
export function MailLibrary({person,accounts,clinics=[],onDrafts,onCompose}){
 const en=useInterfaceLanguage()==='en',t=(fa,english)=>en?english:fa;
 const [mode,setMode]=useState('drafts'),[query,setQuery]=useState(''),[slot,setSlot]=useState('all');
 const [drafts,setDrafts]=useState([]),[schedules,setSchedules]=useState([]),[more,setMore]=useState(false);
 const [unavailable,setUnavailable]=useState(null),[missed,setMissed]=useState([]);
 const [pending,setPending]=useState(''),[notice,setNotice]=useState(''),[issue,setIssue]=useState(''),[edited,setEdited]=useState(null);
 const active=useRef(true),revision=useRef(0),lock=useRef(false),editor=useRef(null);
 const path='panel-drafts?profile='+person,scheduler='mail-automation/scheduler';
 const accountName=m=>en&&!accounts[m]?.email&&person==='arash'?(m==='secondary'?'Secondary Google account':'Primary Google account'):googleAccountLabel(person,m,accounts[m]?.email);
 const recipients=item=>addresses(item).length?addresses(item):list(item.clinicIds).map(id=>{const c=clinics.find(c=>c.id===id);return c?.email||c?.name;}).filter(Boolean);
 function replace(rows){setDrafts(rows);onDrafts(rows);}
 async function load(append=false){
  if(lock.current)return;
  const n=++revision.current;
  setPending('load');setIssue('');
  const [docs,timed]=await Promise.allSettled([api(path+'&limit=100&offset='+(append?drafts.length:0)),api(scheduler+'?profile='+person+'&details=true')]);
  if(n!==revision.current||!active.current)return;
  const bad=[];
  if(Array.isArray(docs.value?.drafts)){
   const rows=docs.value.drafts.filter(d=>d.profileId===person&&d.id&&d.status==='draft');
   replace([...new Map([...(append?drafts:[]),...rows].map(d=>[d.id,d])).values()]);setMore(!!docs.value.hasMore);
  }else bad.push(t('پیش‌نویس‌ها','Drafts'));
  if(timed.value?.profileId===person&&Array.isArray(timed.value.approvals)){
   setUnavailable(null);
   setMissed(timed.value.approvals.filter(r=>['expired','blocked','delivery_unknown','failed'].includes(r.status)&&Date.parse(r.sendAfter)>Date.now()-604800000));
   setSchedules(timed.value.approvals.filter(current).sort((a,b)=>Date.parse(a.sendAfter)-Date.parse(b.sendAfter)));
  }else{
   setUnavailable(timed.reason||Error('schedule_status_unavailable'));
   if(timed.reason?.code!=='storage_daily_read_limit')bad.push(t('زمان‌بندی','Scheduled'));
  }
  if(bad.length)setIssue(bad.join(' · ')+t(' به‌روز نشد. دوباره دریافت کنید.',' could not refresh. Try again.'));
  setPending('');
 }
 useEffect(()=>{active.current=true;load();return()=>{active.current=false;revision.current++;};},[person]);
 // Refresh status only after reset, never replay a send or replace an open edit.
 useEffect(()=>{
  if(edited||pending||unavailable?.code!=='storage_daily_read_limit')return;
  const at=apiRetryAt(unavailable)||Date.parse(unavailable.retryAt||'');
  if(!at)return;
  const timer=setTimeout(()=>{if(active.current&&!lock.current)load();},Math.max(1000,at-Date.now()+1200));
  return ()=>clearTimeout(timer);
 },[unavailable,edited,pending]);
 function begin(doc){
  setEdited(doc);setMode('drafts');setQuery('');setSlot('all');
  requestAnimationFrame(()=>editor.current?.scrollIntoView({block:'nearest'}));
 }
 async function change(id,task){
  if(lock.current||pending)return;
  lock.current=true;setPending(id);setNotice('');setIssue('');
  try{await task();}catch(error){if(active.current)setIssue(mailActionError(error,en));}
  finally{lock.current=false;if(active.current)setPending('');}
 }
 async function save(){
  const saved=await savePanelDraft(person,edited);if(!active.current)return;
  replace([saved,...drafts.filter(row=>row.id!==saved.id)]);setEdited(null);
  setNotice(t('تغییرات ذخیره شد. برای ارسال یا زمان‌بندی، پیش‌نمایش را باز کنید.','Changes saved. Open the preview to send or schedule.'));
 }
 async function remove(doc){
  if(!window.confirm(t('این پیش‌نویس حذف شود؟','Delete this draft?')))return;
  const result=await post('panel-drafts/delete?profile='+person,{id:doc.id,updatedAt:doc.updatedAt});
  if(result?.deleted!==true)throw Error('delete_unconfirmed');
  if(active.current){replace(drafts.filter(row=>row.id!==doc.id));setNotice(t('پیش‌نویس حذف شد.','Draft deleted.'));}
 }
 async function reschedule(item,iso){
  const changed=await post(scheduler+'/reschedule?profile='+person,{approvalId:item.id,expectedSendAfter:item.sendAfter,sendAfter:iso,confirmSend:true});
  if(changed?.id!==item.id||changed.status!=='approved'||Date.parse(changed.sendAfter)!==Date.parse(iso))throw Error('reschedule_unconfirmed');
  if(!active.current)return;
  setSchedules(rows=>rows.map(r=>r.id===item.id?{...r,...changed}:r).sort((a,b)=>Date.parse(a.sendAfter)-Date.parse(b.sendAfter)));
  setNotice(t('زمان ارسال تغییر کرد.','Send time updated.'));setIssue('');
 }
 async function cancel(item,edit){
  if(!window.confirm(edit?t('نسخهٔ فعلی را متوقف و به پیش‌نویس تبدیل کنیم؟ پس از ویرایش باید زمان و ارسال را دوباره تأیید کنید.','Stop this send and convert it to a draft? You will need to review the edited email and schedule it again.'):t('ارسال این ایمیل لغو شود؟','Cancel this scheduled email?')))return;
  // Preserve a recoverable draft before any irreversible cancellation.
  const draft=edit?await savePanelDraft(person,editable(item)):null;
  if(!active.current)return;
  if(draft)replace([draft,...drafts.filter(d=>d.id!==draft.id)]);
  try{
   const result=await post(scheduler+'/cancel?profile='+person,{approvalId:item.id,expectedSendAfter:item.sendAfter});
   if(result?.id!==item.id||result.status!=='cancelled')throw Error('cancel_unconfirmed');
  }catch(e){
   if(active.current)setIssue(t('توقف ارسال تأیید نشد. ممکن است نسخهٔ قبلی ارسال شود. پیش از هر ارسال تازه، وضعیت را بررسی کنید.','Cancellation is unconfirmed. The previous message may still send. Check its status before sending another copy.'));
   return;
  }
  if(!active.current)return;
  setSchedules(rows=>rows.filter(r=>r.id!==item.id));
  if(draft)begin(draft);
  setNotice(draft?t('ارسال قبلی متوقف شد. متن را ویرایش و برای زمان‌بندی دوباره تأیید کنید.','Previous send cancelled. Edit the draft, review and reschedule.'):t('ارسال لغو شد.','Send cancelled.'));
 }
 const rows=mode==='drafts'?drafts:schedules;
 const shown=rows.filter(row=>(slot==='all'||row.mailbox===slot)&&[row.subject,row.sourceLabel,...recipients(row)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const frozen=!!pending||!!edited,paused=unavailable?.code==='storage_daily_read_limit';
 return <section className="panel mail-library" aria-busy={!!pending}>
  <div className="library-tabs">
   {[[FilePenLine,'drafts',t('پیش‌نویس‌ها','Drafts'),drafts.length],[CalendarClock,'timed',t('زمان‌بندی‌شده','Scheduled'),schedules.length]].map(([Icon,id,title,count])=>
    <button key={id} type="button" className="secondary" aria-pressed={mode===id} disabled={frozen} onClick={()=>{setMode(id);setNotice('');setQuery('');}}><Icon size={19}/>{title}<b>{id==='timed'&&unavailable?'—':count.toLocaleString(en?'en':'fa-IR')}{id==='drafts'&&more?'+':''}</b></button>)}
   <button className="secondary" type="button" disabled={frozen} onClick={()=>load()} aria-label={t('دریافت مجدد فهرست','Refresh messages')}><RefreshCw size={18}/></button>
  </div>
  {!edited&&<div className="library-filter"><label><Search size={17}/><input aria-label={t('جست‌وجوی پیام','Search emails')} type="search" placeholder={t('موضوع، گیرنده یا نام مرکز','Subject, recipient or centre')} value={query} onChange={e=>setQuery(e.target.value)}/></label>
   <select aria-label={t('صندوق فرستنده','Sending account')} value={slot} onChange={e=>setSlot(e.target.value)}><option value="all">{t('همهٔ صندوق‌ها','All mailboxes')}</option>{['primary','secondary'].map(m=><option key={m} value={m}>{accountName(m)}</option>)}</select></div>}
  {pending==='load'&&<p role="status">{t('در حال دریافت…','Loading…')}</p>}
  {paused&&<div className="notice" role="status">{storageDailyReadLimitNotice(unavailable,en)} <strong>{t('زمان‌بندی موقتاً در دسترس نیست. پیش‌نویس‌ها را همچنان می‌توانید ویرایش کنید.','Scheduling is paused. You can still edit drafts.')}</strong></div>}
  {mode==='timed'&&!unavailable&&missed.length>0&&<details className="library-card">
   <summary>{t('نیاز به بررسی در هفت روز گذشته','Needs attention in the past week')} ({missed.length})</summary>
   <p>{t('این موارد دوباره ارسال نمی‌شوند. پیش از هر اقدام، پوشهٔ ارسال‌شده‌های Gmail را بررسی کنید.','No automatic retries. Check Gmail Sent before taking further action.')}</p>
   {missed.map(r=><p key={r.id}><bdi>{r.recipient}</bdi> · {formatted(r.sendAfter,en)} · {({expired:t('زمان ارسال گذشت','Expired'),delivery_unknown:t('نتیجه نامشخص','Delivery unknown'),blocked:t('ارسال متوقف شد','Blocked'),failed:t('ناموفق','Failed')})[r.status]}</p>)}
  </details>}
  {issue&&<div className="notice" role="alert">{issue}</div>}
  {notice&&<div className="notice" role="status">{notice}</div>}
  {edited?<div className="library-edit" ref={editor}>
   <h3>{t('ویرایش پیش‌نویس','Edit draft')}</h3><p><bdi>{accountName(edited.mailbox)}</bdi> ← <bdi>{recipients(edited).join(', ')}</bdi></p>
   <label>{t('موضوع','Subject')}<input dir="auto" maxLength={500} value={edited.subject||''} onChange={e=>setEdited({...edited,subject:e.target.value})}/></label>
   <label>{t('متن ایمیل','Email body')}<textarea dir="auto" rows={10} maxLength={50000} value={edited.body||''} onChange={e=>setEdited({...edited,body:e.target.value})}/></label>
   {edited.coverLetter!=null&&<label>{t('کاورلتر','Cover letter')}<textarea dir="auto" rows={12} maxLength={30000} value={edited.coverLetter} onChange={e=>setEdited({...edited,coverLetter:e.target.value})}/></label>}
   <div className="library-actions"><button type="button" className="primary" disabled={!!pending} onClick={()=>change(edited.id,save)}><Check size={17}/>{t('ذخیرهٔ تغییرات','Save changes')}</button><button type="button" className="secondary" disabled={!!pending} onClick={()=>{setEdited(null);setNotice('');}}>{t('بستن ویرایش','Close editor')}</button></div>
  </div>:<>
   {!shown.length&&!pending&&!issue&&!(mode==='timed'&&unavailable)&&<p className="library-empty">{query||slot!=='all'?t('پیامی با این مشخصات پیدا نشد.','No matching messages.'):mode==='drafts'?t('هنوز پیش‌نویسی در پنل ذخیره نکرده‌اید.','No drafts saved in the panel yet.'):t('پیامی در انتظار ارسال نیست.','No emails are scheduled.')}</p>}
   {shown.map(item=>{
    const timed=mode==='timed',hasThread=item.replyContext||item.followUpContext;
    const compose=hasThread||list(item.clinicIds).length>0||(item.kind!=='manual'&&!addresses(item).length&&!item.coverLetter&&!item.opportunityId);
    const available=item.status==='approved'&&typeof item.body==='string'&&item.body.trim()&&(!item.replyThreadId||hasThread);
    return <article className="library-card" key={item.id}>
     <div className="library-row"><div className="library-title"><strong dir="auto" data-no-translate="true">{item.subject||t('بدون موضوع','No subject')}</strong>
      <div className="section-help"><bdi>{item.sender||accountName(item.mailbox)}</bdi>{recipients(item).length>0&&<> · <bdi dir="ltr">{recipients(item).join(', ')}</bdi></>}</div></div>
      {timed?<span className="library-time"><Clock3 size={15}/>{item.status==='sending'?t('در حال ارسال','Sending'):formatted(item.sendAfter,en)} · {t('تهران','Tehran')}</span>:<small>{formatted(item.updatedAt||item.createdAt,en)}</small>}
     </div>
     {timed&&<small>{t('سیدنی','Sydney')} · <bdi dir="ltr">{formatted(item.sendAfter,true,'Australia/Sydney')}</bdi></small>}
     {(item.attachmentName||item.attachments?.length>0)&&<small dir="auto">{list(item.attachments).map(a=>a.name).join(' · ')||item.attachmentName}</small>}
     {(item.body||item.coverLetter)&&<details><summary><ChevronDown size={16}/>{t('نمایش متن','Read message')}</summary><pre data-no-translate="true" dir="auto">{item.body}</pre>{item.coverLetter&&<><h4>{t('کاورلتر','Cover letter')}</h4><pre data-no-translate="true" dir="auto">{item.coverLetter}</pre></>}</details>}
     {timed&&item.status==='approved'&&!available&&<p className="section-help">{t('متن کامل یا پیام اصلی در دسترس نیست. برای تغییر محتوا به مکاتبهٔ اصلی برگردید.','The full message or thread is unavailable. Reopen the original conversation to edit.')}</p>}
     {!timed&&item.opportunityId&&<small>{t('این نسخه برای مکاتبهٔ دستی است. گیرنده و هر دو پیوست را پیش از تأیید بررسی کنید.','This is a manual enquiry copy. Verify recipients and attachments before approving.')}</small>}
     <div className="library-actions">
      {timed?!unavailable&&item.status==='approved'&&<>
       <ScheduleMailAction initialTime={item.sendAfter} label={t('تغییر زمان','Change time')} summary={<><bdi>{item.recipient}</bdi> · <bdi>{item.subject}</bdi></>} disabled={frozen} onSchedule={iso=>reschedule(item,iso)}/>
       {available&&<button type="button" className="secondary" disabled={frozen} onClick={()=>change(item.id,()=>cancel(item,true))}><FilePenLine size={16}/>{t('توقف و ویرایش','Stop & edit')}</button>}
       <button className="text-button library-delete" type="button" disabled={frozen} onClick={()=>change(item.id,()=>cancel(item,false))}>{t('لغو ارسال','Cancel send')}</button>
      </>:<>
       <button type="button" className="secondary" disabled={frozen} onClick={()=>begin(item)}><FilePenLine size={16}/>{t('ویرایش','Edit')}</button>
       {paused?<button type="button" className="secondary" disabled={frozen||!item.body} onClick={async()=>{
        try{await navigator.clipboard.writeText(item.body);setNotice(t('متن کپی شد. برای زمان‌بندی در Gmail، خودتان فرستنده، گیرنده و پیوست‌ها را بررسی کنید.','Text copied. Check sender, recipients and attachments before scheduling in Gmail.'));}
        catch{setIssue(t('متن پیام را باز کنید و دستی کپی کنید.','Open the message and copy it manually.'));}
       }}>{t('کپی متن برای Gmail','Copy body for Gmail')}</button>:compose?<button type="button" className="secondary" disabled={frozen} onClick={()=>onCompose(item)}><Mail size={16}/>{t('بازکردن در مکاتبات','Open in Mail')}</button>:<ManualOutreachButton initialDraft={item} onDraftClosed={()=>load()} disabled={frozen} label={t('بازبینی و ارسال یا زمان‌بندی','Review, send or schedule')}/>}
       <button type="button" className="text-button library-delete" disabled={frozen} onClick={()=>change(item.id,()=>remove(item))}><Trash2 size={16}/>{t('حذف','Delete')}</button>
      </>}
     </div>
    </article>;
   })}
   {mode==='drafts'&&more&&<button type="button" className="secondary" disabled={frozen} onClick={()=>load(true)}>{t('پیش‌نویس‌های بیشتر','More drafts')}</button>}
  </>}
 </section>;
}
