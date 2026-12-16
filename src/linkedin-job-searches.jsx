import React,{useState} from 'react';
import {ExternalLink} from 'lucide-react';
import {useInterfaceLanguage} from './interface-locale.mjs';

// Each link is a manual search. Never put mailbox contents, a profile or
// contact details into these URLs. Keep the broader search available too.
export function LinkedInJobSearches({location='Australia',includeBroad=true}){
 const en=useInterfaceLanguage()==='en',t=(fa,english)=>en?english:fa;
 const [period,setPeriod]=useState('week');
 const range=period==='day'?'r86400':period==='week'?'r604800':'';
 const jobs=keywords=>'https://www.linkedin.com/jobs/search/?'+new URLSearchParams({keywords,location,sortBy:'DD',...(range?{f_TPR:range}:{})});
 const gp='("general practitioner" OR "GP")';
 const posts='https://www.google.com/search?'+new URLSearchParams({
  q:'site:linkedin.com/posts '+gp+' ("hiring" OR "supervision" OR "sponsorship") '+location.replaceAll(', ', ' '),
  ...(range?{tbs:period==='day'?'qdr:d':'qdr:w'}:{})
 });
 const searches=[
  ...(includeBroad?[[t('همهٔ آگهی‌های GP','All GP jobs'),jobs('General Practitioner')]]:[]),
  [t('نظارت سطح ۱','Level 1 supervision'),jobs(gp+' AND ("level 1" OR "level one" OR "supervised practice")')],
  [t('اسپانسر ویزای کار','Visa sponsorship'),jobs(gp+' AND ("visa sponsorship" OR "employer sponsored" OR "482")')],
  [t('مسیر ثبت‌نام و PESCI','Registration pathways and PESCI'),jobs(gp+' AND ("limited registration" OR "PESCI" OR "non-VR")')],
  [t('پست‌های عمومی استخدام در وب','Public hiring posts on the web'),posts]
 ];
 return <div className="linkedin-job-searches" style={{marginBlock:'0.75rem'}}>
  <div className="form-actions" style={{flexWrap:'wrap',justifyContent:'space-between'}}>
   <strong>{t('جست‌وجوی کار در LinkedIn','Search LinkedIn for GP roles')}</strong>
   <select aria-label={t('بازهٔ جست‌وجوی LinkedIn','LinkedIn search period')} style={{width:'auto',maxWidth:'100%'}} value={period} onChange={event=>setPeriod(event.target.value)}>
    <option value="day">{t('۲۴ ساعت اخیر','Past 24 hours')}</option>
    <option value="week">{t('۷ روز اخیر','Past week')}</option>
    <option value="any">{t('بدون محدودیت زمانی','Any time')}</option>
   </select>
  </div>
  <div className="form-actions" style={{flexWrap:'wrap',marginBlockStart:'0.6rem'}}>
   {searches.map(([label,href])=><a key={label} className="secondary link" href={href} target="_blank" rel="noreferrer">{label}<ExternalLink size={14} aria-hidden="true"/></a>)}
  </div>
  {includeBroad&&<p className="section-help">{t('برای دیدن سرنخ‌ها در پنل، در LinkedIn Jobs دریافت روزانهٔ آگهی‌ها با ایمیل را فعال کنید. پنل آن‌ها را از Gmail متصل می‌خواند. شرایط نظارت و ویزا را از کارفرما بپرسید.','To see leads in the panel, enable daily email alerts in LinkedIn Jobs. The panel reads them from your connected Gmail. Confirm supervision and visa support with each employer.')}</p>}
 </div>;
}
