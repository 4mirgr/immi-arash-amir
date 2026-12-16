import {LinkedInJobSearches} from './linkedin-job-searches';
import React,{useState} from 'react';
import {ExternalLink,Search} from 'lucide-react';
import {LinkedInPanel} from './linkedin-panel';
import {LinkedInInsights} from './linkedin-insights';
import {NetworkTargets} from './network-targets';
const tabs=[['profile','پروفایل و محتوا'],['targets','ارتباطات هدف'],['insights','آمار و دسترسی‌ها']];
export function LinkedInWorkspace({person,notify,onLinkedInLeads}){
 const [selected,setSelected]=useState({person,tab:'profile'}),tab=selected.person===person?selected.tab:'profile';
 return <div>
  {person==='arash'&&onLinkedInLeads&&<div className="panel" style={{marginBottom:'1rem'}}>
   <div className="form-actions" style={{flexWrap:'wrap'}}>
    <button type="button" className="secondary" onClick={onLinkedInLeads}><Search size={16}/>دیدن سرنخ‌های LinkedIn در پنل</button>
    <a className="secondary link" href="https://www.linkedin.com/help/linkedin/answer/a511279" target="_blank" rel="noreferrer">راهنمای هشدار شغلی LinkedIn <ExternalLink size={14}/></a>
   </div>
   <LinkedInJobSearches/>
  </div>}
  <div className="panel" style={{marginBottom:'1rem'}}><p className="muted">اتصال هر پزشک و اجازهٔ انتشار پست برای همان حساب مستقل است. وضعیت واقعی اتصال در بخش پروفایل دیده می‌شود؛ ورود موفق، مجوز خواندن شبکه یا آمار پیشرفته نیست.</p><details><summary>برای دسترسی بیشتر چه لازم است؟</summary><p className="muted">آمار و فهرست ارتباطات به مجوزهای جداگانه و تأیید رسمی LinkedIn نیاز دارند. تا احراز آن، ثبت دستی آمار و ورود CSV در بخش «پروفایل و محتوا» قابل استفاده است؛ «ارتباطات هدف» فهرست پیگیری خصوصی شماست، نه شبکهٔ زندهٔ LinkedIn. مرور ارتباطات درجهٔ دوم و دعوت یا پیام خودکار متصل نیست.</p><p className="muted">مدیر اپ باید شرایط محصول را در پنل توسعه‌دهندگان بررسی و درخواست واقعی را ارسال کند؛ هر پزشک بعد از تأیید، رضایت حساب خودش را می‌دهد. این مرحله با اتصال Google یا تلگرام انجام نمی‌شود.</p></details><div role="tablist" aria-label="بخش‌های LinkedIn" style={{display:'flex',gap:'.6rem',flexWrap:'wrap'}}>{tabs.map(([id,title])=><button key={id} type="button" role="tab" aria-selected={tab===id} className={tab===id?'primary':'secondary'} onClick={()=>setSelected({person,tab:id})}>{title}</button>)}</div></div><div role="tabpanel" key={person+':'+tab}>{tab==='profile'?<LinkedInPanel person={person} notify={notify}/>:tab==='targets'?<NetworkTargets person={person} notify={notify}/>:<LinkedInInsights person={person} notify={notify}/>}</div>
 </div>;
}
