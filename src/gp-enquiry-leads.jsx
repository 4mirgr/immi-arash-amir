import React from 'react';
import {ExternalLink} from 'lucide-react';
import {useInterfaceLanguage} from './interface-locale.mjs';
import {ManualOutreachButton} from './manual-outreach';

// Dated public evidence only. Keep these out of live vacancy counts and alerts.
// A recruiter is not the practice. Review the current contact in the original post.
const enquiries=[
 {state:'WA',name:'Sleek Migration',location:'Perth',source:'LinkedIn · 2026-11-13',
 url:'https://www.linkedin.com/posts/sleek-migration_generalpractitioner-gpopportunities-perth-activity-7526974647129673728-UkEG',
 fa:'برای پرت از نظارت سطح ۱، پذیرش استعلام از خارج استرالیا و احتمال حمایت ویزا گفته‌اند. محل خارج از DPA است. پیش از ارسال رزومه، مسیر دریافت شمارهٔ مدیکر و حمایت برای PESCI را بپرسید.',
 en:'Perth mentions Level 1, overseas enquiries and conditional sponsorship. This is a non-DPA site. Ask about Medicare provider number eligibility and PESCI support before sharing a CV.'},
 {state:'QLD',name:'ZH Doctors Australia',location:'Sunshine Coast / Moreton Bay',
 url:'https://zhdoctors.com.au/gp-jobs/non-vr-dpa-gp-jobs/',
 fa:'شبکه برای پزشکان خارجی نظارت و برای واجدان شرایط حمایت ویزا ذکر کرده است. از شعب بیروا و مولولا بپرسید کدام شعبه برای سطح ۱ و پیش از PESCI ظرفیت دارد.',
 en:'The group describes supervision for overseas doctors and sponsorship for eligible GPs. Ask which of Beerwah and Mooloolah can support Level 1 before PESCI.'},
 {state:'WA',name:'The Village Medical Practice',location:'Harrisdale',
 url:'https://www.village-medical.com.au/join-us/sponsored-gp/',
 fa:'کلینیک دربارهٔ آموزش با سوپروایزر و بررسی موردی ویزا توضیح داده است. مثال‌هایش مربوط به متخصصان است. ابتدا بپرسید آیا مسیر استاندارد با ثبت‌نام محدود را هم می‌پذیرند.',
 en:'Supervised teaching and case-by-case visa discussions. The examples concern specialist pathways. Ask whether they also consider the Standard Pathway with limited registration.'},
 {state:'VIC',name:'Top Tier Talentees',location:'Western Melbourne',source:'LinkedIn · 2026-09-29',
 url:'https://www.linkedin.com/posts/nisalma-hewage_gpjobs-generalpractitioner-australiagpjobs-activity-7510760920634097665-WsL6',
 fa:'نظارت سطح ۱ ذکر شده، اما اولویت با مسیر تخصصی است. ابتدا باز بودن موقعیت و پذیرش پزشک مسیر استاندارد را بپرسید.',
 en:'Level 1 is mentioned, with a preference for specialist pathway applicants. Check whether the role is still open to Standard Pathway GPs.'}
];
export function GPEnquiryLeads({state}){
 const en=useInterfaceLanguage()==='en';
 const leads=enquiries.filter(item=>state==='all'||item.state===state);
 if(!leads.length)return null;
 return <details className="gp-enquiry-leads" style={{marginBlock:12}}>
  <summary>{en?'Recruiter posts and practice contacts to check':'پست‌های استخدام و مراکز پیشنهادی برای استعلام'} ({leads.length})</summary>
  <p className="muted">{en?'Reviewed 17 Dec 2026. Separate from live search results. Check availability and the contact before writing.':'بررسی ۱۷ دسامبر ۲۰۲۶ • این فهرست مستقل از نتایج زنده است. پیش از مکاتبه، باز بودن موقعیت و نشانی تماس را بررسی کنید.'}</p>
  {leads.map(item=><article key={item.url} style={{paddingBlock:12,borderTop:'1px solid currentColor'}}>
   <strong><bdi dir="ltr">{item.name} · {item.location}, {item.state}</bdi></strong>
   <p>{en?item.en:item.fa}</p>
   <div className="form-actions" style={{flexWrap:'wrap'}}>
    <a className="secondary link" href={item.url} target="_blank" rel="noreferrer"><bdi>{item.source||(en?'Practice website':'سایت مرکز')}</bdi><ExternalLink size={14} aria-hidden="true"/></a>
    <ManualOutreachButton name={item.name} sourceUrl={item.url} purpose="general"/>
   </div>
  </article>)}
 </details>;
}
