import {interfaceLocale,useInterfaceLanguage} from './interface-locale.mjs';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FloatingSendDock} from './send-action-dock';
import {FilePenLine,BriefcaseBusiness, ExternalLink, RefreshCw, Search, ChevronLeft, ChevronRight, ChevronDown, Mail, MapPin} from 'lucide-react';
import {api} from './api';
import {opportunityGet,readOpportunityPage,opportunityReadFailure,opportunityReadMessage} from './opportunity-load-status.mjs';
import {MixedText} from './mixed-text';
import {GPDiscovery} from './gp-discovery';
import gpSources from '../cloud/gp-discovery-sources.json';
import {UniversityCatalogue} from './university-catalogue';
import {ExtractedEvidence} from './extracted-evidence';
import {OpportunityMail} from './opportunity-mail';
import {OpportunityBulkMail} from './opportunity-bulk-mail';
import {GpApplicationWorkspace,GpFitStars} from './gp-application-workspace';
import './gp-list-integration.css';
import './job-opportunities-layout.css';
import './arash-opportunity-list.css';
import './opportunity-quick-actions.css';
import {PeriodicOutreach} from './periodic-outreach';
import {ClinicBankPanel} from './clinic-bank-panel';
import {ManualOutreachButton} from './manual-outreach';
import {publicContactEmails} from './manual-outreach-contacts.mjs';
import {readCheckpoint,writeCheckpoint} from './workspace-checkpoint.mjs';

const text=value=>typeof value==='string'?value:'';
const list=value=>Array.isArray(value)?value:[];
const safeLink=value=>{try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}};
const date=value=>{const parsed=value?new Date(value):null;return parsed&&!Number.isNaN(parsed.getTime())?parsed.toLocaleString(interfaceLocale('fa-IR'),{dateStyle:'medium',timeStyle:'short'}):'اعلام نشده';};
const STATES=[['NSW','نیو ساوت ولز'],['QLD','کوئینزلند'],['VIC','ویکتوریا'],['WA','استرالیای غربی'],['SA','استرالیای جنوبی'],['TAS','تاسمانی'],['NT','قلمرو شمالی'],['ACT','قلمرو پایتخت']];
const TYPES=[['job','شغل'],['university','فرصت دانشگاهی'],['grant','گرنت'],['funding','فاند'],['scholarship','بورسیه']];
const statusLabels={open:'مهلت درخواست باز',future:'شروع انتشار در آینده',closed:'مهلت پایان یافته',source_removed:'دیگر در منبع دیده نشده',unknown:'وضعیت نیازمند بررسی'};
const reasonLabels={title_matches_interest:'عنوان با کلیدواژه‌های مسیر شما هم‌خوانی دارد',registrar_employment_grade_not_training_credit:'عنوان Registrar به‌تنهایی پذیرش آموزش تخصصی یا احتساب سابقه نیست',specialist_qualification_and_registration_require_verification:'مدرک تخصص و ثبت پزشکی باید مستقل بررسی شوند',register_not_current_specific_vacancy:'بانک متقاضی است؛ موقعیت مشخص فعلی تأیید نشده',registration_supervision_sponsorship_not_assessed:'ثبت پزشکی، supervision و sponsorship هنوز ارزیابی نشده‌اند',general_practice:'متن مرتبط با پزشکی عمومی',internal_medicine:'متن مرتبط با داخلی',medical_registrar:'متن مرتبط با Medical Registrar',supervision_mentioned:'اشاره به supervision؛ نیازمند بررسی جزئیات',sponsorship_mentioned:'اشاره به sponsorship؛ نیازمند بررسی جزئیات'};
const sourceStatusLabels={updated:'دریافت موفق',not_modified:'بررسی شد؛ بدون تغییر',active:'کلکتور فعال',executable:'کلکتور قابل اجرا',ready:'کلکتور آماده',failed:'آخرین دریافت ناموفق',blocked:'دسترسی منبع محدود شده',link_only:'فقط پیوند؛ جمع‌آوری خودکار فعال نیست',linkonly:'فقط پیوند؛ جمع‌آوری خودکار فعال نیست',feed_not_configured:'کلکتور این منبع هنوز تنظیم نشده',not_checked:'هنوز بررسی نشده',unsupported:'روش دریافت قابل اجرا تأیید نشده',cooldown:'منتظر نوبت بعدی دریافت',busy:'بررسی در حال اجرا'};
const trustLabel=item=>(item.trust||item.sourceTrust)==='unofficial'?'غیررسمی؛ نیازمند راستی‌آزمایی':(item.trust||item.sourceTrust)==='official'?'منبع رسمی':'نوع منبع تأیید نشده';
const organizationId=item=>text(item.organizationId||item.organization_id||(typeof item.organization==='object'?item.organization?.id:''));
const enrichmentOf=item=>item.enrichment||item.reading?.enrichment||{};
const organizationName=(item,fallback='نام مرکز در منبع مشخص نشده')=>{const organizations=list(enrichmentOf(item).organizations),structured=organizations.find(row=>row.method==='jsonld_jobposting'&&text(row.name)),original=text(typeof item.organization==='string'?item.organization:item.organization?.name)||text(item.organizationName);return text(structured?.name)||(!/^(unknown(?: organization)?|نامشخص|نامعلوم)$/i.test(original)?original:'')||text(organizations.find(row=>text(row?.name))?.name)||fallback;};
const manualTarget=item=>({name:organizationName(item,'')||text(item.title),recipients:publicContactEmails(item),sourceUrl:safeLink(item.url||item.sourceUrl),purpose:(item.opportunityType||item.opportunity_type||item.type||'job')==='job'?'employment':'research'});
const availableTo=(item,person)=>person==='amir'||item.country!=='IT';

const CONTACT_LABELS={email:'ایمیل منتشرشده',phone:'تلفن منتشرشده',social:'شبکهٔ اجتماعی',website:'وب‌سایت مرتبط'};
const ROLE_LABELS={application:'تماس درخواست',application_contact:'تماس درخواست',job_enquiry:'پرسش دربارهٔ شغل',organization_general:'تماس عمومی مجموعه',unknown:'نقش گیرنده روشن نیست'};
function contactHref(contact){
 const value=text(contact.value);
 if(contact.type==='email')return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)&&!/[\r\n?#]/.test(value)?'mailto:'+encodeURIComponent(value):null;
 if(contact.type==='phone'){const number=value.replace(/^tel:/i,'').replace(/[\s().-]/g,'');return /^\+?\d{6,18}$/.test(number)?'tel:'+number:null;}
 return safeLink(value);
}
function OpportunityEvidence({item}){
 const enrichment=enrichmentOf(item),contacts=list(enrichment.contacts||item.contactEvidence).filter(row=>row&&CONTACT_LABELS[row.type]&&text(row.value));
 const fit=item.fit,priority={high:'شواهد بیشتر برای بررسی',clarification:'نیازمند روشن‌شدن شرایط',restricted:'محدودیت صریح در متن'};
 const fields={level1:'سطح ۱ سوپرویژن',supervision:'سوپرویژن',img:'متقاضی IMG',pesci:'PESCI',sponsorship:'اسپانسرشیپ',registration:'ثبت پزشکی'};
 const aiQuotes=list(enrichment.ai?.quotes).filter(quote=>typeof quote==='string'&&quote.trim());
 return <div className="opportunity-public-evidence" style={{marginTop:12,minWidth:0}}>
  {fit?.applicable&&<div className="notice"><strong>اولویت شواهد همین صفحه: {priority[fit.priority]||'هنوز بررسی نشده'}</strong><p className="muted">این اولویت از عبارت‌های آگهی است؛ احتمال پذیرش یا تأیید صلاحیت شما نیست.</p><details><summary>شرایط صریح، سطح ۱ و ابهام‌های درخواست</summary>{Object.entries(fit.signals||{}).map(([key,field])=><div key={key} style={{marginTop:12}}><strong><MixedText>{field.label||fields[key]||key}</MixedText></strong><span className="status amber" style={{marginInlineStart:8}}>{field.status==='supported'?'عبارت صریح در متن':field.status==='restricted'?'محدودیت یا شرط صریح':'در متن ذکر نشده'}</span>{list(field.excerpts).map((quote,index)=><blockquote key={index} dir="auto" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><MixedText>{text(quote.text)}</MixedText></blockquote>)}</div>)}{list(fit.unknowns).length>0&&<p className="muted">نیازمند پرسش از مرکز: <MixedText>{fit.unknowns.map(field=>fields[field]||field).join('، ')}</MixedText></p>}<p className="muted">سطح ۱، اجازهٔ PESCI و ثبت پزشکی از نبودن محدودیت یا صرف عنوان آگهی نتیجه نمی‌شوند.</p></details></div>}
  {fit?.profileReadiness&&fit.profileReadiness.profileId===fit.profileId&&<details className="private-readiness"><summary>بررسی مقدماتی پروندهٔ شخصی من</summary><p className="muted">رزومهٔ ثبت‌شده: {fit.profileReadiness.hasCV?'موجود':'هنوز ثبت نشده'} · این بررسی از اطلاعات همین حساب است و اعتبار مدارک را تأیید نمی‌کند.</p><ul>{list(fit.profileReadiness.gaps).map((gap,index)=><li key={index}><MixedText>{gap}</MixedText></li>)}</ul></details>}
  <details className="opportunity-contacts"><summary>راه‌های تماس و شواهد عمومی ({contacts.length.toLocaleString(interfaceLocale('fa-IR'))})</summary>
   <p className="muted">اطلاعات منتشرشده، هویت تأییدشده یا مجوز ارسال نیست. ایمیل یک صفحهٔ مرتبط لزوماً گیرندهٔ همین آگهی نیست.</p>
   {Object.entries(CONTACT_LABELS).map(([type,label])=><div key={type} style={{marginTop:12}}><strong>{label}</strong>{contacts.filter(contact=>contact.type===type).length?contacts.filter(contact=>contact.type===type).map((contact,index)=>{const href=contactHref(contact),source=safeLink(contact.sourceURL);return <div key={index} className="agent-row" style={{display:'block',overflowWrap:'anywhere'}}>{href?<a href={href} {...(href.startsWith('https:')?{target:'_blank',rel:'noreferrer'}:{})}><bdi dir="ltr">{contact.value}</bdi></a>:<bdi dir="ltr">{contact.value}</bdi>}<small style={{display:'block',marginTop:5}}>{contact.sourceRelation==='linked_page'?'از صفحهٔ مرتبط؛ گیرندهٔ آگهی تأیید نشده':'منتشرشده در همین صفحه'} · {ROLE_LABELS[contact.contactRole]||'نقش تماس نیازمند بررسی'}</small><details><summary>منشأ و نقل‌قول تماس</summary>{text(contact.quote)?<blockquote dir="auto" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><MixedText>{contact.quote}</MixedText></blockquote>:<p className="muted">نقل‌قول همراه این تماس ثبت نشده است.</p>}{source?<a href={source} target="_blank" rel="noreferrer">منبع این تماس <ExternalLink size={12}/></a>:<span className="muted">نشانی منبع معتبر ثبت نشده</span>}<p className="muted">زمان خواندن: {date(contact.readAt||enrichment.readAt||item.reading?.readAt)}</p></details></div>;}):<p className="muted">در محتوای خوانده‌شده استخراج نشده؛ نیازمند بررسی اصل صفحه یا راه رسمی درخواست.</p>}</div>)}
   {list(enrichment.organizations).length>0&&<details style={{marginTop:12}}><summary>شواهد نام مرکز</summary>{list(enrichment.organizations).map((organization,index)=><div key={index}><strong><MixedText>{text(organization.name)}</MixedText></strong><blockquote dir="auto" style={{overflowWrap:'anywhere'}}><MixedText>{text(organization.quote)}</MixedText></blockquote>{safeLink(organization.sourceURL)&&<a href={safeLink(organization.sourceURL)} target="_blank" rel="noreferrer">منبع نام مرکز</a>}</div>)}</details>}
   {aiQuotes.length>0&&<details style={{marginTop:12}}><summary>گزیدهٔ کمکی AI؛ نیازمند بررسی</summary><p className="muted">گزینش ماشینی عبارت‌های منبع است؛ صلاحیت، هویت یا شرایط جدیدی تأیید نمی‌کند.</p>{aiQuotes.map((quote,index)=><blockquote dir="auto" key={index} style={{overflowWrap:'anywhere'}}><MixedText>{quote}</MixedText></blockquote>)}{safeLink(enrichment.sourceURL)&&<a href={safeLink(enrichment.sourceURL)} target="_blank" rel="noreferrer">منبع گزیده‌ها</a>}<p className="muted">زمان: {date(enrichment.ai.readAt)}</p></details>}
   {list(enrichment.limitations).length>0&&<p className="muted">استخراج از محتوای عمومی خوانده‌شده محدود است؛ متن پویا، پیوست‌ها و صفحات دیگر ممکن است بررسی نشده باشند.</p>}
  </details>
 </div>;
}

export function JobOpportunitiesPanel({person,notify,onOpenSettings,onLinkedInLeads,onOpenDrafts,pauseUntil=0,workspaceOwnerId=null}){
 const language=useInterfaceLanguage(),t=(fa,en)=>language==='en'?en:fa;
 const checkpoint=useMemo(()=>readCheckpoint(workspaceOwnerId,person,'opportunities'),[workspaceOwnerId,person]);
 const draftCheckpoint=useRef(checkpoint||{}),restorePending=useRef(Boolean(checkpoint?.openOpportunityId)),checkpointReady=useRef(!checkpoint?.openOpportunityId),lastPerson=useRef(person);
 const [restoredNotice,setRestoredNotice]=useState('');
 const [bulkSelected,setBulkSelected]=useState([]),[bulkOpen,setBulkOpen]=useState(false),[bulkBusy,setBulkBusy]=useState(false);
 const bulkIds=useMemo(()=>new Set(bulkSelected.map(item=>item.id)),[bulkSelected]);
 const [items,setItems]=useState([]),[sources,setSources]=useState([]),[automation,setAutomation]=useState(null);
 const [query,setQuery]=useState(''),[submittedQuery,setSubmittedQuery]=useState('');
 const [clinicalFocus,setClinicalFocus]=useState(checkpoint?.clinicalFocus||(person==='arash'?'medical':'all')),[ruralOnly,setRuralOnly]=useState(checkpoint?.ruralOnly??false),[sort,setSort]=useState(checkpoint?.sort||(person==='arash'?'fit':'newest'));
 const [country,setCountry]=useState(checkpoint?.country||'AU'),[state,setState]=useState(checkpoint?.state||'all'),[kind,setKind]=useState(checkpoint?.kind||'all');
 const [official,setOfficial]=useState(checkpoint?.official??true),[unofficial,setUnofficial]=useState(checkpoint?.unofficial??(person==='arash')),[types,setTypes]=useState(checkpoint?.types||(person==='arash'?['job']:TYPES.map(([id])=>id))),[includeClosed,setIncludeClosed]=useState(checkpoint?.includeClosed??false);
 const [page,setPage]=useState(checkpoint?.page||0),[total,setTotal]=useState(0),[busy,setBusy]=useState(false),[checking,setChecking]=useState(false),[error,setError]=useState(null),[sourceError,setSourceError]=useState(null),[checkNote,setCheckNote]=useState(''),[expanded,setExpanded]=useState(null);
 const [arashRowKey,setArashRowKey]=useState(null),arashPendingFocus=useRef(null);
 const [mailOpportunity,setMailOpportunity]=useState(null),[gpOpportunity,setGpOpportunity]=useState(null),[gpSelection,setGpSelection]=useState(null),[gpGoalMode,setGpGoalMode]=useState('pesci_readiness');
 useEffect(()=>{
  const target=arashPendingFocus.current;arashPendingFocus.current=null;
  if(person!=='arash'||!target)return;
  const node=document.getElementById(target.id);
  const destination=target.heading?(node?.querySelector('h4,h3,h2')||node):node;
  if(destination){if(target.heading)destination.setAttribute('tabindex','-1');destination.focus({preventScroll:true});}
 },[person,arashRowKey,mailOpportunity?.id,gpOpportunity?.id]);
 useEffect(()=>{if(person!=='arash'&&gpOpportunity){const node=document.getElementById('gp-application-workspace');node?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});node?.focus({preventScroll:true});}},[gpOpportunity?.id]);
 useEffect(()=>{if(person!=='arash'&&mailOpportunity){const node=document.getElementById('opportunity-mail-workspace');node?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});node?.focus({preventScroll:true});}},[mailOpportunity?.id]);
 const [history,setHistory]=useState({}),[historyOpen,setHistoryOpen]=useState(null),[historyBusy,setHistoryBusy]=useState(null),[historyError,setHistoryError]=useState('');
 const owner=useRef(person);owner.current=person;
 const limit=25,effectiveCountry=person==='amir'?country:'AU';
 const effectiveState=effectiveCountry==='AU'&&(state==='all'||STATES.some(([id])=>id===state))?state:'all';
 const trust=official&&unofficial?'all':official?'official':unofficial?'unofficial':null;
 const noSelection=!trust||!types.length;
 const ownerScope=JSON.stringify([workspaceOwnerId,person]);
 const requestScope=JSON.stringify([workspaceOwnerId,person,effectiveCountry,effectiveState,kind,submittedQuery,includeClosed,page,trust,types,clinicalFocus,ruralOnly,sort]);
 const sourceScope=JSON.stringify([workspaceOwnerId,person,effectiveCountry]);
 useEffect(()=>{setOfficial(checkpoint?.official??true);setUnofficial(checkpoint?.unofficial??(person==='arash'));},[person,checkpoint]);
 const [sourcesOpen,setSourcesOpen]=useState(false),[localPause,setLocalPause]=useState(null);
 const pauseDeadline=Math.max(pauseUntil,localPause?.scope===ownerScope?localPause.until:0);
 const [,setRetryCheck]=useState(0);
 const waitingForReset=pauseDeadline>Date.now();
 const deadlineRef=useRef(pauseDeadline);deadlineRef.current=pauseDeadline;
 const [readyScope,setReadyScope]=useState(null),snapshots=useRef(new Map()),sourceSnapshot=useRef(null);
 const flight=useRef(null),sourceFlight=useRef(null),readHealth=useRef({scope:null}),sourceHealthRef=useRef({scope:null}),smallReadsUntil=useRef(0);
 const listFailure=error?.scope===requestScope?error.failure:null,sourceFailure=sourceError?.scope===sourceScope?sourceError.failure:null;
 const listReady=readyScope===requestScope;
 const load=useCallback(async({background=false}={})=>{
  const now=Date.now();
  if(flight.current||readHealth.current.scope===requestScope&&(now<readHealth.current.retryAt||background&&now<readHealth.current.next))return;
  const cached=snapshots.current.get(requestScope);
  if(cached){setItems(cached.items);setTotal(cached.total);setReadyScope(requestScope);}
  else{setItems([]);setTotal(0);setReadyScope(null);}
  if(!noSelection&&now<deadlineRef.current){setBusy(false);return;}
  const token=new AbortController();flight.current=token;
  const current=()=>flight.current===token&&!token.signal.aborted;
  if(!background)setBusy(true);
  const params=new URLSearchParams({profile:person,country:effectiveCountry,state:effectiveState,kind,q:submittedQuery,includeClosed:String(includeClosed),limit:String(limit),offset:String(page*limit),clinicalFocus,ruralOnly:String(ruralOnly),sort});
  if(trust)params.set('trust',trust);
  params.set('types',types.join(','));
  try{
   const {data,small}=noSelection?{data:{opportunities:[],total:0}}:await readOpportunityPage(params,token.signal,{small:smallReadsUntil.current>now});
   if(!current())return;
   const rows=Array.isArray(data)?data:data?.opportunities;
   if(!Array.isArray(rows))throw new SyntaxError('Invalid opportunity response');
   if(small&&now>=smallReadsUntil.current)smallReadsUntil.current=now+5*60*1000;
   const records=rows.filter(item=>availableTo(item,person)),count=Number.isFinite(data?.total)?data.total:records.length;
   snapshots.current.delete(requestScope);snapshots.current.set(requestScope,{items:records,total:count});
   if(snapshots.current.size>8)snapshots.current.delete(snapshots.current.keys().next().value);
   readHealth.current={scope:requestScope,failures:0,next:Date.now()+300000,retryAt:0};
   setReadyScope(requestScope);setItems(records);setTotal(count);setError(null);
   if(person==='arash'&&['pesci_readiness','employment'].includes(data?.goalMode))setGpGoalMode(data.goalMode);
  }catch(reason){
   if(!current())return;
   const failure=opportunityReadFailure(reason,Boolean(cached)),terminal=failure.type==='auth';
   if(failure.type==='budget'&&failure.retryAt>now)setLocalPause({scope:ownerScope,until:failure.retryAt});
   if(terminal){snapshots.current.clear();setItems([]);setTotal(0);setReadyScope(null);closeArashRow();}
   const failures=(readHealth.current.scope===requestScope?readHealth.current.failures||0:0)+1;
   readHealth.current={scope:requestScope,failures,retryAt:failure.retryAt,next:Date.now()+Math.min(300000,30000*2**Math.min(failures,4))};
   setError({scope:requestScope,failure:terminal?{...failure,cached:false}:failure});
  }finally{if(current()){flight.current=null;setBusy(false);}}
 },[person,requestScope,ownerScope,effectiveCountry,effectiveState,kind,submittedQuery,includeClosed,page,trust,types,noSelection,clinicalFocus,ruralOnly,sort]);
 const loadSources=useCallback(async({background=false}={})=>{
  const now=Date.now();
  if(sourceFlight.current||sourceHealthRef.current.scope===sourceScope&&(now<sourceHealthRef.current.retryAt||background&&now<sourceHealthRef.current.next))return;
  const cached=sourceSnapshot.current?.scope===sourceScope?sourceSnapshot.current:null;
  setSources(cached?.sources||[]);setAutomation(cached?.automation||null);
  if(now<deadlineRef.current||!sourcesOpen)return;
  const token=new AbortController();sourceFlight.current=token;
  const current=()=>sourceFlight.current===token&&!token.signal.aborted;
  try{
   const data=await opportunityGet('opportunities/sources?'+new URLSearchParams({profile:person,country:effectiveCountry}),token.signal);
   if(!current())return;
   if(!Array.isArray(data?.sources))throw new SyntaxError('Invalid source status response');
   const sources=data.sources.filter(source=>availableTo(source,person)),automation=data.automation||null;
   sourceSnapshot.current={scope:sourceScope,sources,automation};setSourceError(null);
   sourceHealthRef.current={scope:sourceScope,retryAt:0,next:Date.now()+3*60*1000};
   setSources(sources);setAutomation(automation);
  }catch(reason){
   if(!current())return;
   const failure=opportunityReadFailure(reason,Boolean(cached),'sources');
   if(failure.type==='budget'&&failure.retryAt>now)setLocalPause({scope:ownerScope,until:failure.retryAt});
   if(failure.type==='auth'){sourceSnapshot.current=null;setSources([]);setAutomation(null);}
   sourceHealthRef.current={scope:sourceScope,retryAt:failure.retryAt,next:Date.now()+60000};
   setSourceError({scope:sourceScope,failure:failure.type==='auth'?{...failure,cached:false}:failure});
  }finally{if(current())sourceFlight.current=null;}
 },[person,sourceScope,ownerScope,sourcesOpen,effectiveCountry]);
 const loadCurrent=useRef(load);loadCurrent.current=load;
 const loadCurrentSources=useRef(loadSources);loadCurrentSources.current=loadSources;
 useEffect(()=>{load();return()=>{flight.current?.abort();flight.current=null;};},[load]);
 useEffect(()=>{if(sourcesOpen)loadSources({background:true});return()=>{sourceFlight.current?.abort();sourceFlight.current=null;};},[loadSources,sourcesOpen]);
 useEffect(()=>{
  const tick=()=>{
   if(document.visibilityState!=='visible'||navigator.onLine===false||Date.now()<pauseDeadline)return;
   loadCurrent.current({background:true});
   loadCurrentSources.current({background:true});
  };
  const wake=()=>{if(readHealth.current.failures)readHealth.current.next=0;tick();};
  const timer=setInterval(tick,60000);
  window.addEventListener('online',wake);document.addEventListener('visibilitychange',wake);
  return()=>{clearInterval(timer);window.removeEventListener('online',wake);document.removeEventListener('visibilitychange',wake);};
 },[pauseDeadline]);
 useEffect(()=>{
  if(!pauseDeadline||pauseDeadline<=Date.now())return;
  const timer=setTimeout(()=>{
   // Only reload read endpoints. The refresh command may start a collection,
   // so it must always require a separate user action.
   setRetryCheck(value=>value+1);
   readHealth.current.next=0;sourceHealthRef.current.next=0;
   if(document.visibilityState==='visible'&&navigator.onLine!==false){
    loadCurrent.current();loadCurrentSources.current();
   }
  },Math.max(0,pauseDeadline-Date.now())+100);
  return()=>clearTimeout(timer);
 },[pauseDeadline]);
 useEffect(()=>{if(lastPerson.current===person)return;lastPerson.current=person;restorePending.current=false;checkpointReady.current=true;draftCheckpoint.current={};snapshots.current.clear();sourceSnapshot.current=null;readHealth.current={scope:null};sourceHealthRef.current={scope:null};smallReadsUntil.current=0;setReadyScope(null);setError(null);setSourceError(null);setMailOpportunity(null);setGpOpportunity(null);setGpSelection(null);setGpGoalMode('pesci_readiness');setItems([]);setSources([]);setAutomation(null);setQuery('');setSubmittedQuery('');setPage(0);setCountry('AU');setState('all');setKind('all');setClinicalFocus(person==='arash'?'medical':'all');setTypes(person==='arash'?['job']:TYPES.map(([id])=>id));setRuralOnly(false);setSort(person==='arash'?'fit':'newest');setExpanded(null);setHistory({});setHistoryOpen(null);setHistoryBusy(null);setHistoryError('');setCheckNote('');setChecking(false);},[person]);
 function closeArashRow(){if(person!=='arash')return;setArashRowKey(null);setGpOpportunity(null);setMailOpportunity(null);setGpSelection(null);}
 const previousListScope=useRef(null);
 const arashListScope=[person,effectiveCountry,effectiveState,kind,submittedQuery,includeClosed,page,trust,types.join(','),clinicalFocus,ruralOnly,sort].join(':');
 useEffect(()=>{setBulkSelected([]);setBulkOpen(false);setBulkBusy(false);},[arashListScope]);
 useEffect(()=>{if(previousListScope.current&&previousListScope.current!==arashListScope){restorePending.current=false;checkpointReady.current=true;}previousListScope.current=arashListScope;closeArashRow();},[arashListScope]);
 useEffect(()=>{
  if(person!=='arash'||!arashRowKey)return;
  const selected=gpOpportunity||mailOpportunity;
  const visible=arashRowKey.startsWith('history:')?list(history[historyOpen]):items;
  if(!selected||(arashRowKey.startsWith('history:')&&!visible.some(item=>item.id===selected.id)))closeArashRow();
 },[items,historyOpen,history,person]);
 useEffect(()=>{
  if(!restorePending.current||!items.length||person!=='arash')return;
  const selected=items.find(item=>item.id===checkpoint?.openOpportunityId);
  restorePending.current=false;if(!selected)checkpointReady.current=true;
  if(selected){setArashRowKey(selected.id);setGpOpportunity(selected);setRestoredNotice('آگهی و انتخاب‌های قبلی باز شدند؛ برای ارسال، متن و گیرنده را دوباره بررسی کنید.');}
 },[items,person,checkpoint]);
 const persistView=useCallback((draft={})=>{
  if(!checkpointReady.current){if(restorePending.current||arashRowKey!==checkpoint?.openOpportunityId)return;checkpointReady.current=true;}
  const selected=gpOpportunity||mailOpportunity,openId=arashRowKey&&!arashRowKey.startsWith('history:')?selected?.id:null;
  if(draft.opportunityId&&draft.opportunityId!==selected?.id)return;
  const same=draftCheckpoint.current.openOpportunityId===openId;
  const value={country:effectiveCountry,state:effectiveState,kind,clinicalFocus,ruralOnly,sort,official,unofficial,types,includeClosed,page,...(same?draftCheckpoint.current:{}),openOpportunityId:openId,step:mailOpportunity?'mail':'letter',...draft};
  // Live controls take precedence over older filter coordinates.
  Object.assign(value,{country:effectiveCountry,state:effectiveState,kind,clinicalFocus,ruralOnly,sort,official,unofficial,types,includeClosed,page});
  draftCheckpoint.current=value;writeCheckpoint(workspaceOwnerId,person,'opportunities',value);
 },[workspaceOwnerId,person,effectiveCountry,effectiveState,kind,clinicalFocus,ruralOnly,sort,official,unofficial,types,includeClosed,page,arashRowKey,gpOpportunity?.id,mailOpportunity?.id]);
 useEffect(()=>{persistView();},[persistView]);
 const selectedOpportunity=gpOpportunity||mailOpportunity;
 const retainedOpportunity=person==='arash'&&arashRowKey&&!arashRowKey.startsWith('history:')&&selectedOpportunity&&!items.some(item=>item.id===selectedOpportunity.id)?{...selectedOpportunity,_readingSnapshot:true}:null;
 const groups=useMemo(()=>{const result=new Map();for(const item of items){const id=organizationId(item),key=id||'ungrouped';if(!result.has(key))result.set(key,{id,name:id?organizationName(item):'فرصت‌های بدون ارتباط تأییدشده با یک مجموعه',items:[]});result.get(key).items.push(item);}return [...result.values()];},[items]);
 function changeFilter(setter,value){setPage(0);setHistoryOpen(null);setter(value);}
 function toggleType(id){setPage(0);setTypes(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]);}
 async function refreshSources(){
  if(waitingForReset||checking||busy)return;
  const requestedOwner=person;setChecking(true);setCheckNote('');try{const result=await api('opportunities/refresh?'+new URLSearchParams({profile:person,country:effectiveCountry}),{method:'POST',body:'{}'});if(owner.current!==requestedOwner)return;const message=result.status==='failed'?'دریافت تازه ناموفق بود؛ وضعیت هر منبع را بررسی کنید.':result.status==='cooldown'?'منبع هنوز در فاصلهٔ مجاز دریافت است؛ دادهٔ ذخیره‌شده نمایش داده می‌شود.':'درخواست بررسی منابع ثبت شد؛ نتیجه و زمان هر منبع جداگانه نمایش داده می‌شود.';setCheckNote(message);notify?.(message);await Promise.all([loadCurrent.current(),loadCurrentSources.current()]);}catch(e){
   if(owner.current!==requestedOwner)return;
   const failure=opportunityReadFailure(e,Boolean(sourceSnapshot.current),'sources');
   if(failure.type==='budget'&&failure.retryAt>Date.now())setLocalPause({scope:ownerScope,until:failure.retryAt});
   else setCheckNote(opportunityReadMessage(failure,language==='en'));
  }finally{if(owner.current===requestedOwner)setChecking(false);}
 }
 async function toggleHistory(id){if(historyOpen===id){setHistoryOpen(null);return;}setHistoryOpen(id);setHistoryError('');if(history[id])return;const requestedOwner=person;setHistoryBusy(id);try{const data=await api('opportunities/organizations/'+encodeURIComponent(id)+'?'+new URLSearchParams({profile:person,country:effectiveCountry}));if(owner.current!==requestedOwner)return;setHistory(current=>({...current,[id]:list(data?.opportunities||data?.editions||data?.history||(Array.isArray(data)?data:[])).filter(item=>availableTo(item,person))}));}catch(e){if(owner.current===requestedOwner)setHistoryError(e.message||'تاریخچهٔ این مجموعه در دسترس نیست.');}finally{if(owner.current===requestedOwner)setHistoryBusy(null);}}
 async function copyQuestions(item){const prompts=['Could you confirm whether this position is currently accepting applications from international medical graduates?', 'Is visa sponsorship available for the successful applicant?', 'What registration pathway and supervision level does this position require?'];if(person==='arash')prompts.push('Can the position support the relevant PESCI process, and what conditions must be met before an offer is made?');try{await navigator.clipboard.writeText(['Regarding: '+text(item.title),...prompts.map((q,i)=>(i+1)+'. '+q),safeLink(item.url)||''].join('\n'));notify?.('پرسش‌های بررسی شرایط کپی شد؛ پیامی ارسال نشد.');}catch{notify?.('کپی انجام نشد؛ اجازهٔ Clipboard مرورگر را بررسی کنید.');}}
 const bulkEligible=item=>Boolean(item?.id)&&!['closed','source_removed','future'].includes(item.status);
 const applicationBulkItems=bulkSelected.filter(bulkEligible);
 const visibleBulkItems=items.filter(item=>item?.id).slice(0,20);
 const allVisibleBulk=visibleBulkItems.length>0&&visibleBulkItems.every(item=>bulkIds.has(item.id));
 function openBulk(){if(bulkBusy)return;closeArashRow();setMailOpportunity(null);setBulkOpen(true);}
 useEffect(()=>{if(bulkOpen){const frame=requestAnimationFrame(()=>document.querySelector('.opportunity-bulk-mail')?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));return()=>cancelAnimationFrame(frame);}},[bulkOpen]);
 function toggleBulk(item,checked){if(bulkBusy||!item?.id)return;setBulkOpen(false);setBulkSelected(current=>checked?(current.some(row=>row.id===item.id)||current.length>=20?current:[...current,item]):current.filter(row=>row.id!==item.id));}
 function bulkCheckbox(item){return <div className="opportunity-bulk-choice"><label className="checkline"><input type="checkbox" aria-label="انتخاب این آگهی برای ارسال دسته‌ای" checked={bulkIds.has(item.id)} disabled={bulkBusy||!item?.id||(!bulkIds.has(item.id)&&bulkSelected.length>=20)} onChange={event=>toggleBulk(item,event.target.checked)}/>ارسال دسته‌ای</label></div>;}
 function renderScreening(item){const screening=item.screening;if(!screening?.applicable)return null;return <details style={{marginTop:12}}><summary>بررسی شرایط از متن آگهی؛ صلاحیت شخصی هنوز ارزیابی نشده</summary><p className="muted">این بررسی فقط متن دریافت‌شده را می‌خواند. «عبارت صریح» تأیید شرایط شما نیست؛ شرط ثبت پزشکی یا PESCI باید جدا بررسی شود.</p>{Object.entries(screening.fields||{}).map(([key,field])=><div className="agent-row" key={key} style={{display:'block'}}><strong><MixedText>{field.label}</MixedText></strong><span className="status amber" style={{marginInlineStart:10}}>{field.status==='restricted'?'شرط یا محدودیت در متن':field.status==='supported'?'عبارت صریح در آگهی':'در متن دریافتی ذکر نشده'}</span>{list(field.excerpts).map((excerpt,i)=><blockquote key={i} dir="auto" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',margin:'10px 0'}}>{text(excerpt.text)}</blockquote>)}</div>)}<p className="muted">متن کامل و ضمیمهٔ شرح شغل ممکن است شرایط دیگری داشته باشد. سطح سوپرویژن، مجوز آزمون و امکان اسپانسرشیپ از عنوان یا نبودن شرط استنباط نمی‌شوند.</p><button type="button" className="secondary" onClick={()=>copyQuestions(item)}>کپی پرسش‌های لازم از این مرکز</button></details>;}
 function renderCompactArashItem(item,isHistory=false){
  const id=text(item.id)||text(item.editionId),rowKey=(isHistory?'history:':'')+id;
  const open=arashRowKey===rowKey,mailOpen=open&&mailOpportunity?.id===id;
  const contacts=[...list(item.contactEvidence),...list(enrichmentOf(item).contacts)].filter(c=>c?.type==='email'&&text(c.value));
  const emails=[...new Set(contacts.map(c=>c.value))],location=[text(item.city),text(item.state)].filter(Boolean).join(' · ')||text(item.location)||'مکان اعلام نشده';
  const closed=['closed','source_removed','future'].includes(item.status),panelId='arash-row-'+rowKey.replace(/[^a-zA-Z0-9_-]/g,'-');
  const closeWithFocus=()=>{arashPendingFocus.current={id:panelId+'-toggle'};closeArashRow();};
  const backToLetter=()=>{arashPendingFocus.current={id:panelId,heading:true};setMailOpportunity(null);setGpOpportunity(item);};
  const toggle=()=>{if(open){closeWithFocus();return;}setArashRowKey(rowKey);setGpSelection(null);setMailOpportunity(null);setGpOpportunity(item);};
  return <article key={rowKey} className={'arash-opportunity-row'+(open?' is-open':'')+(closed?' is-unavailable':'')}>
   {bulkCheckbox(item)}
   <button id={panelId+'-toggle'} className="arash-opportunity-toggle" type="button" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
    <div className="arash-opportunity-identity"><strong dir="auto"><MixedText>{organizationName(item)}</MixedText></strong><span className="arash-opportunity-job" dir="auto"><MixedText>{text(item.title)||'آگهی شغلی'}</MixedText></span><span className="arash-opportunity-meta"><span><MapPin size={13}/><MixedText>{location}</MixedText></span>{emails.length?<bdi dir="ltr">{emails[0]}{emails.length>1?' +'+(emails.length-1).toLocaleString(interfaceLocale('fa-IR')):''}</bdi>:<span>{item.contactDiscovery?.status==='blocked'?'دسترسی تماس محدود':'ایمیل ثبت نشده'}</span>}</span></div>
    <div className="arash-opportunity-row-status"><GpFitStars assessment={item.gpApplicationPriority} compact/><span className={'arash-opportunity-state '+(closed?'is-closed':'')}>{item._readingSnapshot?'در حال مطالعه':closed?statusLabels[item.status]:item.kind==='employment_register'?'اعلام علاقه‌مندی':item.status==='open'?'مهلت باز':'قابل بررسی'}</span></div>
    <span className="arash-opportunity-open-label"><Mail size={15}/>{open?'بستن':'جزئیات و نامه'}<ChevronDown size={17}/></span>
   </button>
   <div className="arash-row-quick-actions">
    {!closed&&<button type="button" className="primary send-execute-button" disabled={bulkBusy} aria-controls={panelId} onClick={()=>{setBulkOpen(false);setArashRowKey(rowKey);if(gpSelection?.opportunityId===id){setMailOpportunity(item);setGpOpportunity(null);}else{setGpOpportunity(item);setMailOpportunity(null);setGpSelection(null);}arashPendingFocus.current={id:panelId,heading:true};}}><Mail size={16}/>{t('ارسال ایمیل و رزومه','Send email and CV')}</button>}
    <ManualOutreachButton {...manualTarget(item)} className={closed?'primary':'secondary'}/>
   </div>
   {open&&<div id={panelId} className="arash-opportunity-inline" role="region" tabIndex={-1} aria-label={'نامه و درخواست برای '+organizationName(item)}>
    {item._readingSnapshot&&<p className="section-help" role="status">این آگهی در نتایج تازهٔ همین صفحه نیست؛ برای ادامهٔ کار باز مانده است. شرایط و امکان ارسال هنگام اقدام دوباره بررسی می‌شوند.</p>}
    <div className="arash-opportunity-inline-tools"><span>درخواست برای همین آگهی</span>{safeLink(item.url)&&<a href={safeLink(item.url)} target="_blank" rel="noreferrer">اصل آگهی <ExternalLink size={13}/></a>}{mailOpen&&<button type="button" className="text-button" onClick={backToLetter}>ویرایش نامه و رزومه</button>}</div>
    {mailOpen?<OpportunityMail key={person+':'+id+':mail'} compact person={person} opportunity={item} gpApplication={gpSelection?.opportunityId===id?gpSelection.application:null} onClose={backToLetter} notify={notify} onOpenSettings={onOpenSettings}/>:<GpApplicationWorkspace key={person+':'+id+':letter'} compact initialSelection={gpSelection?.opportunityId===id?gpSelection.application:draftCheckpoint.current.openOpportunityId===id?draftCheckpoint.current:null} onDraftChange={persistView} person={person} opportunity={item} notify={notify} onClose={closeWithFocus} onOpenSettings={onOpenSettings} onGoalChanged={result=>{if(['pesci_readiness','employment'].includes(result?.goalMode))setGpGoalMode(result.goalMode);loadCurrent.current();}} onWorkflowChanged={()=>loadCurrent.current()} onOpenMail={selection=>{arashPendingFocus.current={id:panelId,heading:true};setGpSelection({opportunityId:id,application:selection});setMailOpportunity(item);setGpOpportunity(null);}}/>}
    <details className="arash-opportunity-more"><summary>متن آگهی، شرایط و منبع اطلاعات</summary><div className="arash-opportunity-more-body"><p className="section-help">{trustLabel(item)} · آخرین مشاهده: {date(item.lastSeenAt||item.last_seen_at)} · مهلت: {date(item.closingAt||item.closing_at)}</p>{item.kind==='employment_register'&&<p className="notice">این مورد اعلام علاقه‌مندی است؛ جای خالی مشخص تأیید نشده است.</p>}<p dir="auto" className="arash-opportunity-full-text"><MixedText>{text(item.fullText)||text(item.summary)||'متن کامل در منبع آگهی است.'}</MixedText></p><OpportunityEvidence item={item}/>{renderScreening(item)}</div></details>
   </div>}
  </article>;
 }
 function renderItem(item,isHistory=false){if(person==='arash')return renderCompactArashItem(item,isHistory);const id=text(item.id)||text(item.editionId),detailKey=(isHistory?'history:':'')+id,type=item.opportunityType||item.opportunity_type||item.type||'job';return <article className={'inbox-message opportunity-result-card '+(person==='arash'?'arash-job-card neon-cyan':'neon-green')} key={detailKey}>
  {bulkCheckbox(item)}
  <div className="section-head opportunity-result-heading"><div style={{minWidth:0,flex:1}}><h4 dir="auto" style={{margin:'0 0 8px',overflowWrap:'anywhere'}}>{text(item.title)||'عنوان اعلام نشده'}</h4><small><MixedText>{organizationName(item)}</MixedText> · {item.country==='IT'?'ایتالیا':text(item.state)||'استرالیا'}</small></div><div className="opportunity-result-badges"><span className="status">{TYPES.find(([key])=>key===type)?.[1]||'نوع نیازمند بررسی'}</span><span className="status amber">{trustLabel(item)}</span><span className="status">{statusLabels[item.status]||'وضعیت نیازمند بررسی'}</span></div></div>
  {item.kind==='employment_register'&&<p className="notice">این مورد بانک متقاضی / اعلام علاقه‌مندی است؛ جای خالی مشخص تأیید نشده است.</p>}
  <dl className="opportunity-result-dates"><div><dt>انتشار</dt><dd>{date(item.publishedAt||item.published_at)}</dd></div><div><dt>مهلت درخواست</dt><dd>{date(item.closingAt||item.closing_at)}</dd></div><div><dt>آخرین مشاهده</dt><dd>{date(item.lastSeenAt||item.last_seen_at)}</dd></div></dl>
  {item.reading&&<p className="notice">{item.reading.status==='before_current_edition'?'متن خوانده‌شده مربوط به قبل از این نوبت انتشار است؛ برای شرایط تازه کافی نیست.':item.reading.status==='after_current_edition'?'متن فعلی نشانی مربوط به نوبت انتشار بعدی است و برای این سابقه استفاده نشده.':!['read','read_partial'].includes(item.reading.status)?'رسید خواندن این نسخه قابل تأیید نیست؛ متن دریافت‌شده به این آگهی نسبت داده نشد.':item.reading.status==='read_partial'?'بخشی از متن اصلی خوانده شده؛ محدودیت محتوا و اصل منبع را بررسی کنید.':'متن اصلی این صفحه خوانده و شواهد آن استخراج شده است؛ صلاحیت شخصی هنوز ارزیابی نشده.'} زمان: {date(item.reading.readAt)}</p>}
  <p className="message-snippet" dir="auto">{text(item.summary)}</p>
  <p className="muted">اسپانسرشیپ: {item.sponsorship===true?'ذکرشده؛ نیازمند تأیید':'تأیید نشده'} · supervision: {item.supervision===true?'ذکرشده؛ نیازمند تأیید':'تأیید نشده'} · ثبت پزشکی، شرایط تحصیلی و MMM/DPA نیازمند بررسی مستقل‌اند.</p>
  {person==='arash'&&item.country==='AU'&&item.gpSignals&&<p className="muted"><MixedText>{'MMM در متن: '+(item.gpSignals.monashMentioned?.length?item.gpSignals.monashMentioned.join('، '):'ذکر نشده')+' · '+(item.gpSignals.ruralWording?'اشارهٔ متنی به rural/regional/remote':'منطقهٔ rural تأیید نشده')+'؛ طبقه‌بندی جغرافیایی باید مستقل بررسی شود.'}</MixedText></p>}
  {<OpportunityEvidence item={item}/>}{renderScreening(item)}
  {person==='arash'&&item.gpApplicationPriority&&<div className={'gp-list-priority gp-list-tier-'+item.gpApplicationPriority.tier}><div><strong>تناسب با مسیر آرش</strong><GpFitStars assessment={item.gpApplicationPriority} compact/><span>{text(item.gpApplicationPriority.label)}</span></div><p>{text(item.gpApplicationPriority.nextSteps?.[0])||'برای روشن‌شدن شرایط با مرکز تماس بگیرید.'}</p><small>بر اساس شواهد کلینیک؛ تعداد ستاره‌ها احتمال پذیرش نیست.</small></div>}
  <div className="form-actions" style={{flexWrap:'wrap'}}>
   {bulkEligible(item)&&<button type="button" className="primary send-execute-button" disabled={bulkBusy} onClick={()=>{setGpSelection(null);setMailOpportunity(item);}}>{t('ارسال ایمیل و رزومه','Send email and CV')}</button>}
   <ManualOutreachButton {...manualTarget(item)} className={bulkEligible(item)?'secondary':'primary'}/>
   {safeLink(item.url)&&<a className="secondary link" href={safeLink(item.url)} target="_blank" rel="noreferrer">اصل فرصت <ExternalLink size={14}/></a>}
   <button className="text-button" onClick={()=>setExpanded(expanded===detailKey?null:detailKey)}>{expanded===detailKey?'بستن جزئیات':'جزئیات و منشأ انتشار'}</button>
  </div>
  {expanded===detailKey&&<div className="message-details"><div className="cv-details"><span>منبع</span><b>{text(item.sourceId||item.source_id)||'نامعلوم'}</b><span>نسخه / نوبت انتشار</span><b>{text(item.editionKey||item.edition_key)||'اعلام نشده'}</b><span>نخستین مشاهده</span><b>{date(item.firstSeenAt||item.first_seen_at)}</b><span>نشانهٔ تطابق متن</span><b>{Number.isFinite(item.match?.score)?item.match.score.toLocaleString(interfaceLocale('fa-IR')):'ارزیابی نشده'}؛ احتمال پذیرش نیست</b></div><ul>{list(item.match?.reasons).map((reason,index)=><li key={index}>{reasonLabels[reason]||'نشانهٔ متنی برای بررسی؛ شرایط نهایی از اصل منبع تأیید شود.'}</li>)}</ul>{text(item.fullText)&&<p dir="auto" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{text(item.fullText)}</p>}{safeLink(item.sourceUrl)&&<a className="text-button" href={safeLink(item.sourceUrl)} target="_blank" rel="noreferrer">دادهٔ ناشر <ExternalLink size={13}/></a>}</div>}
 </article>;}
 const arash=person==='arash';
 const coverageNotice=(<div className="notice">دادهٔ منبع، پیشنهاد کار قطعی یا تأیید شرایط شما نیست. پوشش فعال هر منبع در فهرست زیر مشخص است؛ وجود نام یک ایالت یا دانشگاه به معنی فعال‌بودن جمع‌آوری خودکار آن نیست.{person==='amir'?' فرصت‌های دانشگاهی ایتالیا فقط در این پنل در دسترس‌اند.':''}</div>);
 const automationStatus=(<div className="notice" aria-label="وضعیت اجرای خودکار جست‌وجو"><strong>جست‌وجوی خودکار روی سرور</strong><p>بررسی نوبتی منابع هر ساعت؛ چرخهٔ معمول هر منبع {automation?.typicalSourceCycleHours?.length?('حدود '+automation.typicalSourceCycleHours[1].toLocaleString(interfaceLocale('fa-IR'))+' ساعت است؛ در خطا طولانی‌تر می‌شود.'):'به تعداد منابع و فاصلهٔ مجاز دریافت وابسته است.'} {t('بررسی منابع روی سرور ادامه دارد. این صفحه هر دقیقه از دادهٔ ذخیره‌شده تازه می‌شود.','Source checks continue on the server. This view refreshes from stored listings every minute.')}</p>{automation?.observed?<p role="status">آخرین شروع اجرای زمان‌بندی‌شده: {date(automation.lastStartedAt)} · پایان: {date(automation.lastFinishedAt)} · {automation.status==='completed'?'اجرا پایان یافت':automation.status==='partial_failure'?'بخشی از منابع با خطا روبه‌رو شدند':automation.status==='running'?'در حال اجرا':'اجرای اخیر ناموفق بود'}{automation.overdue?' · رسید اجرای تازه بیش از ۲٫۵ ساعت ثبت نشده؛ نیازمند بررسی سرور':''}</p>:<p className="muted">هنوز رسید اجرای زمان‌بندی‌شده دریافت نشده است؛ تاریخ دریافت هر منبع به‌تنهایی اثبات اجرای cron نیست.</p>}</div>);
 const readNotice=(failure,reload)=>failure&&<div className="notice opportunity-read-error" role="alert"><span>{opportunityReadMessage(failure,language==='en')}</span>{(failure.status||failure.code)&&<small><bdi dir="ltr">{[failure.status?'HTTP '+failure.status:null,failure.code].filter(Boolean).join(' · ')}</bdi></small>}<button type="button" className="text-button" disabled={busy||failure.retryAt>Date.now()} onClick={()=>reload()}>{t('دریافت دوباره','Retry')}</button></div>;
 const sourceHealth=(<details style={{marginTop:14}}><summary>پوشش و سلامت منابع ({sources.length.toLocaleString(interfaceLocale('fa-IR'))})</summary>
  {!waitingForReset&&readNotice(sourceFailure,loadSources)}{sources.length?sources.map((source,index)=>{
   const status=text(source.collectorStatus||source.configurationStatus||source.status)||'not_checked';
   const reason=text(source.reason||source.configurationReason||source.lastErrorCode||source.last_error_code||source.note);
   const href=safeLink(source.portalUrl||source.evidenceUrl||source.url);
   return <div className="agent-row" key={text(source.id)||index} style={{flexWrap:'wrap',gap:8,alignItems:'start'}}>
    <div style={{flex:1,minWidth:180}}>
     <strong>{text(source.name)||'منبع'}</strong>
     <small style={{display:'block',marginTop:6}}>{text(source.country)||'AU'} · {text(source.state)||list(source.states).join('،')||'پوشش نیازمند بررسی'} · {trustLabel(source)}</small>
     <small style={{display:'block',marginTop:6}}>بررسی: {date(source.lastCheckAt||source.lastAttemptAt||source.last_attempt_at||source.verifiedAt)} · دریافت موفق: {date(source.lastSuccessAt||source.last_success_at)} · زودترین نوبت مجاز: {date(source.nextCheckAt)}</small>
     {reason&&<p className="muted" style={{overflowWrap:'anywhere'}}>{reason}</p>}
    </div>
    <span className="status amber">{sourceStatusLabels[status]||status}</span>
    {href&&<a className="text-button" href={href} target="_blank" rel="noreferrer">مشاهدهٔ منبع <ExternalLink size={13}/></a>}
    <ManualOutreachButton name={source.name} recipients={publicContactEmails(source)} sourceUrl={href}/>
   </div>;
  }):<p className="muted">وضعیت منبعی دریافت نشده است؛ پوشش خودکار تأیید نشده.</p>}
 </details>);
 const clinicalControls=(person==='arash'&&<div className="inbox-filters opportunity-clinical-controls"><label>تمرکز کاری<select aria-label="تمرکز کاری آرش" value={clinicalFocus} onChange={e=>changeFilter(setClinicalFocus,e.target.value)}><option value="all">همهٔ فرصت‌ها</option><option value="gp">GP و Rural Generalist</option><option value="medical">GP و Medical Officer</option></select></label><label className="checkline"><input type="checkbox" checked={ruralOnly} onChange={e=>changeFilter(setRuralOnly,e.target.checked)}/>اشاره به rural / regional / remote در متن</label><small className="muted">این فیلتر، MMM یا DPA را تأیید نمی‌کند.</small></div>);
 const sortingControl=(<label className="opportunity-sort-control">چینش نتایج <select aria-label="چینش نتایج فرصت‌ها" value={sort} onChange={e=>changeFilter(setSort,e.target.value)}><option value="newest">تازه‌ترین مشاهده در سیستم</option><option value="deadline">نزدیک‌ترین مهلت اعلام‌شده</option>{arash&&<option value="fit">اولویت پیگیری همین صفحه</option>}</select></label>);
 const searchControls=(<form className="inbox-filters opportunity-search-controls" onSubmit={event=>{event.preventDefault();setPage(0);setSubmittedQuery(query.trim());}}><label className="inbox-search"><Search size={17}/><input aria-label="جست‌وجو در فرصت‌ها" value={query} onChange={event=>setQuery(event.target.value)} placeholder={person==='arash'?'نام کلینیک، حومه یا متن آگهی در بانک منابع…':'عنوان، مجموعه، دانشگاه یا متن فرصت…'} maxLength={200}/></label>{person==='amir'&&<select aria-label="کشور فرصت" value={effectiveCountry} onChange={event=>{changeFilter(setCountry,event.target.value);setState('all');}}><option value="AU">استرالیا</option>{person==='amir'&&<option value="IT">ایتالیا · دانشگاه‌ها</option>}</select>}{effectiveCountry==='AU'&&<select aria-label="ایالت فرصت" value={effectiveState} onChange={event=>changeFilter(setState,event.target.value)}><option value="all">همهٔ ایالت‌ها و قلمروها</option>{STATES.map(([id,name])=><option value={id} key={id}>{name} · {id}</option>)}</select>}{person==='amir'&&<select aria-label="قالب آگهی" value={kind} onChange={event=>changeFilter(setKind,event.target.value)}><option value="all">آگهی و بانک متقاضی</option><option value="vacancy">آگهی موقعیت مشخص</option><option value="employment_register">بانک متقاضی / علاقه‌مندی</option></select>}<button className="secondary" type="submit" disabled={busy}>جست‌وجو</button></form>);
 const trustControls=(<div className="opportunity-check-controls"><label className="checkline"><input type="checkbox" checked={official} onChange={event=>changeFilter(setOfficial,event.target.checked)}/>منابع رسمی</label><label className="checkline"><input type="checkbox" checked={unofficial} onChange={event=>changeFilter(setUnofficial,event.target.checked)}/>منابع غیررسمی</label><label className="checkline"><input type="checkbox" checked={includeClosed} onChange={event=>changeFilter(setIncludeClosed,event.target.checked)}/>موارد بسته‌شده نیز</label></div>);
 const opportunityTypes=(<fieldset className="opportunity-types-control"><legend>هدف فرصت</legend><div style={{display:'flex',flexWrap:'wrap',gap:16}}>{TYPES.map(([id,label])=><label className="checkline" key={id}><input type="checkbox" checked={types.includes(id)} onChange={()=>toggleType(id)}/>{label}</label>)}</div></fieldset>);
 const careerKind=(<label className="opportunity-sort-control">{t('نوع فرصت','Opportunity type')}
  <select aria-label={t('نوع فرصت','Opportunity type')} value={kind} onChange={event=>changeFilter(setKind,event.target.value)}>
   <option value="all">{t('آگهی‌ها و گزینه‌های رزرو','Vacancies and backup options')}</option>
   <option value="vacancy">{t('آگهی‌های استخدام','Job listings')}</option>
   <option value="employment_register">{t('گزینه‌های رزرو و ثبت علاقه‌مندی','Backup options and expressions of interest')}</option>
  </select>
 </label>);
 return <section className={'panel opportunity-workspace '+(arash?'arash-opportunities':'amir-opportunities')+(bulkSelected.length&&!bulkOpen?' has-batch-selection':'')} aria-label="فرصت‌های منتشرشده در منابع رسمی و غیررسمی">
  <div className="section-head" style={{flexWrap:'wrap',gap:12}}><div><span className="eyebrow">{arash?'GP • IMG • RURAL':'SOURCE EVIDENCE • OPPORTUNITY HISTORY'}</span><h3><BriefcaseBusiness size={19}/>{arash?'فرصت‌های کاری آرش':'فرصت‌ها و نوبت‌های انتشار هر مجموعه'}</h3></div><button className="secondary" disabled={checking||busy||waitingForReset} onClick={refreshSources}><RefreshCw size={15} className={checking?'spin':''}/>{checking?'در حال بررسی…':'بررسی تازهٔ منابع'}</button></div>
  {!arash&&<p className="section-help">ابتدا محدودهٔ جست‌وجو را انتخاب کنید؛ نتایج زیر این بخش نمایش داده می‌شوند. آگهی، پیشنهاد کار قطعی یا تأیید شرایط شما نیست.</p>}
  {waitingForReset&&<div className="notice opportunity-read-error opportunity-quota" role="status" data-no-translate="true">
   <strong>{t('دریافت آگهی‌های تازه موقتاً متوقف است','Listing updates are paused')}</strong>
   <span>{opportunityReadMessage({type:'budget',retryAt:pauseDeadline,cached:listReady},language==='en')}</span>
   {onOpenDrafts&&<button type="button" className="secondary" onClick={onOpenDrafts}><FilePenLine size={17}/>{t('ویرایش پیش‌نویس‌ها','Edit drafts')}</button>}
  </div>}
  <fieldset disabled={bulkBusy||waitingForReset} style={{minWidth:0}} className="opportunity-control-panel neon-cyan" aria-label="جست‌وجو و تنظیم نمایش فرصت‌ها">
   {!arash&&<h4>جست‌وجو و تنظیم نمایش</h4>}
   {searchControls}
   <div className="opportunity-secondary-controls">{arash&&careerKind}{sortingControl}</div>
   <details className="arash-fold neon-amber"><summary>{arash?'فیلترهای بیشتر':'فیلترهای بیشتر؛ نوع آگهی و منبع'}</summary><div className="arash-fold-body">{arash&&clinicalControls}{trustControls}{opportunityTypes}{arash&&<p className="section-help">جست‌وجو در بانک منابع ثبت‌شده است. ستاره‌ها تناسب با شواهدند، نه احتمال پذیرش. هدف پیگیری: {gpGoalMode==='employment'?'استخدام':'آمادگی PESCI'}.</p>}</div></details>
  </fieldset>
  {restoredNotice&&<p className="section-help" role="status">{restoredNotice}</p>}{!waitingForReset&&checkNote&&<div className="notice" role="status">{checkNote}</div>}
  {!waitingForReset&&readNotice(listFailure,load)}
  <div className="opportunity-results-heading"><h4>نتایج جست‌وجو</h4><p className="muted" role="status">{!noSelection&&(busy&&!listReady?t('در حال دریافت آگهی‌ها…','Loading listings…'):listReady?total.toLocaleString(interfaceLocale('fa-IR'))+' '+(listFailure||waitingForReset?t('نتیجه در آخرین دریافت','results from the last refresh'):t('نتیجه با فیلتر فعلی','results for the current filters')):listFailure?t('نتیجه هنوز دریافت نشده است','Results are unavailable'):null)}{!arash&&' · رتبه‌بندی احتمال پذیرش نیست.'}</p></div>
  <div className="opportunity-bulk-toolbar" aria-label="انتخاب آگهی‌ها برای ارسال دسته‌ای">
   <label className="checkline"><input type="checkbox" aria-label="انتخاب موارد این صفحه برای ارسال دسته‌ای" checked={allVisibleBulk} disabled={bulkBusy||!visibleBulkItems.length} onChange={event=>{setBulkOpen(false);setBulkSelected(event.target.checked?visibleBulkItems:[]);}}/><span>{t('انتخاب این صفحه','Select page')}</span></label>
   <p className="section-help"><strong className="opportunity-selected-count"><bdi dir="ltr">{bulkSelected.length.toLocaleString(interfaceLocale('fa-IR'))}</bdi>{t(' آگهی انتخاب شده',bulkSelected.length===1?' listing selected':' listings selected')}</strong><span className="opportunity-selection-help">{t('هر نوبت تا ۲۰ آگهی؛ انتخاب گیرنده در مرحلهٔ بعد.','Choose up to 20 listings, then select recipients.')}</span></p>
   {bulkSelected.length>0&&<>
    <button type="button" className="text-button" disabled={bulkBusy} onClick={()=>{setBulkSelected([]);setBulkOpen(false);}}>{t('برداشتن انتخاب‌ها','Clear selection')}</button>
    <ManualOutreachButton targets={bulkSelected.map(manualTarget)} className="secondary"/>
    {applicationBulkItems.length>0&&<button type="button" className="primary" aria-label={t('نامه و ارسال دسته‌ای','Review and send')+' ('+applicationBulkItems.length.toLocaleString(interfaceLocale('fa-IR'))+')'} disabled={bulkBusy} onClick={openBulk}><span>{t('نامه و ارسال دسته‌ای','Review and send')} (<bdi dir="ltr">{applicationBulkItems.length.toLocaleString(interfaceLocale('fa-IR'))}</bdi>)</span></button>}
   </>}
  </div>
  {bulkSelected.length>0&&!bulkOpen&&<FloatingSendDock><div className="opportunity-batch-launcher" role="region" aria-label="دسترسی سریع ارسال دسته‌ای"><span className="opportunity-selected-count"><bdi dir="ltr">{bulkSelected.length.toLocaleString(interfaceLocale('fa-IR'))}</bdi>{t(' آگهی انتخاب شده',bulkSelected.length===1?' listing selected':' listings selected')}</span>{applicationBulkItems.length>0?<button type="button" className="primary send-execute-button" disabled={bulkBusy} onClick={openBulk}><Mail size={17}/><span>{t('ارسال برای ','Send for ')}<bdi dir="ltr">{applicationBulkItems.length.toLocaleString(interfaceLocale('fa-IR'))}</bdi>{t(' آگهی',applicationBulkItems.length===1?' listing':' listings')}</span></button>:<ManualOutreachButton targets={bulkSelected.map(manualTarget)} className="primary"/>}</div></FloatingSendDock>}
  {bulkOpen&&applicationBulkItems.length>0&&<OpportunityBulkMail key={person+':'+applicationBulkItems.map(item=>item.id).join(',')} person={person} opportunities={applicationBulkItems} onClose={()=>setBulkOpen(false)} onOpenSettings={onOpenSettings} onBusyChange={setBulkBusy} notify={notify}/>}
  {noSelection&&<div className="notice">برای نمایش نتایج، دست‌کم یک نوع منبع و یک هدف فرصت را انتخاب کنید.</div>}
  {listReady&&!busy&&!items.length&&!listFailure&&!noSelection&&<div className="empty"><BriefcaseBusiness size={28}/><h3>موردی با این فیلتر ثبت نشده است</h3><p>منابعِ فقط پیوند یا تنظیم‌نشده، آگهی فعال محسوب نمی‌شوند. بانک تماس‌ها مستقل از این فهرست است.</p></div>}
  {arash?<div className="arash-opportunity-list">{retainedOpportunity&&renderItem(retainedOpportunity)}{items.map(item=>renderItem(item))}</div>:<>
  {groups.map(group=><div key={group.id||'ungrouped'} className="opportunity-result-group"><div className="section-head" style={{flexWrap:'wrap',gap:8}}><h4>{group.name}</h4>{group.id&&<button className="secondary" onClick={()=>toggleHistory(group.id)}>{historyOpen===group.id?'بستن تاریخچهٔ مجموعه':'نوبت‌های انتشار این مجموعه'}</button>}</div>{group.items.map(item=>renderItem(item))}{group.id&&historyOpen===group.id&&<div className="panel" aria-label="تاریخچهٔ انتشار مجموعه"><h4>فرصت‌های جداگانه و نسخه‌های انتشار این مجموعه</h4>{historyBusy===group.id?<p>در حال دریافت تاریخچه…</p>:historyError?<p role="alert">{historyError}</p>:history[group.id]?.length?history[group.id].map(item=>renderItem(item,true)):<p className="muted">تاریخچهٔ قابل‌نمایشی دریافت نشد.</p>}</div>}</div>)}
  </>}
  {arash&&groups.some(group=>group.id)&&<details className="arash-opportunity-archive"><summary>آگهی‌های قبلی مراکز</summary>{groups.filter(group=>group.id).map(group=><div key={group.id}><button className="text-button" onClick={()=>{closeArashRow();toggleHistory(group.id);}}>{group.name} · {historyOpen===group.id?'بستن':'دیدن سابقه'}</button>{historyOpen===group.id&&(historyBusy===group.id?<p role="status">در حال دریافت…</p>:historyError?<p role="alert">{historyError}</p>:<div className="arash-opportunity-list">{list(history[group.id]).map(item=>renderItem(item,true))}</div>)}</div>)}</details>}

  {total>limit&&<div className="form-actions" style={{marginTop:18}}><button className="secondary" disabled={bulkBusy||busy||waitingForReset||page===0} onClick={()=>{closeArashRow();setPage(value=>Math.max(0,value-1));}}><ChevronRight size={15}/>قبلی</button><span className="muted">صفحهٔ {(page+1).toLocaleString(interfaceLocale('fa-IR'))} از {Math.ceil(total/limit).toLocaleString(interfaceLocale('fa-IR'))}</span><button className="secondary" disabled={bulkBusy||busy||waitingForReset||(page+1)*limit>=total} onClick={()=>{closeArashRow();setPage(value=>value+1);}}>بعدی<ChevronLeft size={15}/></button></div>}
  {!arash&&mailOpportunity&&<div id="opportunity-mail-workspace" tabIndex={-1}><OpportunityMail key={person+":"+mailOpportunity.id} person={person} opportunity={mailOpportunity} gpApplication={gpSelection?.opportunityId===mailOpportunity.id?gpSelection.application:null} onClose={()=>setMailOpportunity(null)} notify={notify} onOpenSettings={onOpenSettings}/></div>}
  {!arash&&<div className="opportunity-supporting-panels">
   <details className="arash-fold neon-cyan" onToggle={event=>setSourcesOpen(event.currentTarget.open)}><summary>وضعیت جست‌وجوی خودکار و پوشش منابع</summary><div className="arash-fold-body">{automationStatus}{sourceHealth}{coverageNotice}</div></details>
   <details className="arash-fold neon-violet"><summary>متن‌های خوانده‌شده و شواهد تکمیلی</summary><div className="arash-fold-body"><ExtractedEvidence key={person+':'+effectiveCountry} person={person} section={effectiveCountry==='IT'?'study':'jobs'} country={effectiveCountry}/>{effectiveCountry==='IT'&&<UniversityCatalogue key={person} person={person}/>}</div></details>
  </div>}
  {arash&&<div className="arash-job-extras">
   <PeriodicOutreach key={person} person={person} defaultOpen={false} disabled={bulkBusy} onOpen={item=>{if(bulkBusy)return;setBulkOpen(false);setArashRowKey(item.id);setGpSelection(null);setMailOpportunity(null);setGpOpportunity(item);arashPendingFocus.current={id:'arash-row-'+item.id,heading:true};}} onBatch={suggestions=>{if(bulkBusy)return;setBulkSelected(suggestions.slice(0,20));openBulk();}}/>
   <ClinicBankPanel person={person} ownerId={workspaceOwnerId} onSearch={value=>{if(bulkBusy)return;if(waitingForReset){document.querySelector('.opportunity-quota')?.scrollIntoView({block:'center'});return;}setQuery(value);setSubmittedQuery(value);setPage(0);closeArashRow();document.querySelector('.opportunity-control-panel')?.scrollIntoView({block:'start'});}}/>
   <details className="arash-fold neon-cyan"><summary>کاوش بیشتر؛ کلینیک، مناطق rural و شبکه‌ها</summary><div className="arash-fold-body"><GPDiscovery sources={gpSources} notify={notify} onLinkedInLeads={onLinkedInLeads}/></div></details>
   <details className="arash-fold neon-violet"><summary>شواهد و متن‌های تکمیلی</summary><div className="arash-fold-body"><ExtractedEvidence key={person+':'+effectiveCountry} person={person} section="jobs" country="AU"/></div></details>
   <details className="arash-fold neon-amber" onToggle={event=>setSourcesOpen(event.currentTarget.open)}><summary>وضعیت جست‌وجوی خودکار و پوشش منابع</summary><div className="arash-fold-body">{automationStatus}{sourceHealth}{coverageNotice}</div></details>
  </div>}
 </section>;
}
