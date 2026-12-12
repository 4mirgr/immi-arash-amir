import {interfaceLocale,useInterfaceLanguage} from './interface-locale.mjs';
import {readCheckpoint,writeCheckpoint} from './workspace-checkpoint.mjs';
import {googleAccountLabel} from './google-account-labels.mjs';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CalendarClock as MailClock,
  LayoutDashboard,
  Linkedin,
  Search,
  Mail,
  FileText,
  GraduationCap,
  Settings,
  ChevronLeft,
  ArrowUpLeft,
  ArrowDownToLine,
  RefreshCw,
  Check,
  Plus,
  ArrowLeft,
  ExternalLink,
  MapPin,
  Clock,
  Activity,
  ShieldCheck,
  SlidersHorizontal,
  Send,
  Calendar,
  Play,
  Pause,
  Volume2,
  BriefcaseBusiness,
  BookOpen,
  CheckCircle2,
  TriangleAlert,
  Bell,
  Globe,
  Command,
  Users,
  Copy,
  X,
} from "lucide-react";
import "./workspace-style.css";
import { api,storageDailyReadLimitNotice,rememberStoragePause,apiRetryAt } from "./api";
import { CVVersions, Presets } from "./workspace-tools";
import { useGoogleConnection, GoogleConnection, GoogleInbox } from "./google-tools";
import {ClinicCorrespondence} from "./clinic-correspondence";
import {ManualOutreachButton,ManualOutreachProvider} from "./manual-outreach";
import {MailOpportunities,readMailOpportunityDeepLink} from "./mail-opportunities";
import { GoogleSendPanel } from "./google-send-panel";
import { CalendarDriveTools } from "./calendar-drive-tools";
import { ProfilePlanning } from "./profile-planning";
import { ThemeControl } from "./theme-control";
import { downloadCVPDF } from "./cv-pdf.mjs";
import { MixedText } from "./mixed-text";
import { TextSizeControl } from "./text-size-control";
import {ArashHome,ArashNavigation,WorkspaceFold,ARASH_TONES} from "./arash-workspace";
import {EmailTemplateSettings} from "./email-template-settings";
import {AmirHome,AmirNavigation,AMIR_TONES} from "./amir-workspace";
import {LanguageControl} from "./language-control";
import {WorkspaceGuidance} from "./workspace-guidance";
import {SourceMonitor} from "./source-monitor";
import {ToolsSection,ToolsWorkspace,openToolSection} from "./tools-workspace";
import {MobileWorkspaceNavigation} from "./mobile-workspace-nav";
import "./neon-notifications.css";

function deferredPanel(load,name){const Component=React.lazy(()=>load().then(module=>({default:module[name]})));return function DeferredPanel(props){return <React.Suspense fallback={<section className="panel" role="status">در حال آماده‌سازی این بخش…</section>}><Component {...props}/></React.Suspense>;};}
const MailLibrary=deferredPanel(()=>import("./mail-library"),"MailLibrary");
const AutomationHub=deferredPanel(()=>import("./automation-hub"),"AutomationHub");
const LinkedInWorkspace=deferredPanel(()=>import("./linkedin-workspace"),"LinkedInWorkspace");
const PesciPractice=deferredPanel(()=>import("./pesci-practice"),"PesciPractice");
const JobOpportunitiesPanel=deferredPanel(()=>import("./job-opportunities-panel"),"JobOpportunitiesPanel");
const ExtractedEvidence=deferredPanel(()=>import("./extracted-evidence"),"ExtractedEvidence");
const RoadmapPanel=deferredPanel(()=>import("./roadmap-panel"),"RoadmapPanel");
const ResearchFundingPanel=deferredPanel(()=>import("./research-funding-panel"),"ResearchFundingPanel");
const TeamBoard=deferredPanel(()=>import("./team-board"),"TeamBoard");
const nav = [
  ["overview", "نمای کلی", LayoutDashboard],
  ["opportunities", "رصد فرصت‌ها", Search],
  ["mail", "مرکز مکاتبات", Mail],
  ["outbox", "پیش‌نویس‌ها و زمان‌بندی", MailClock],
  ["cv", "توسعه رزومه", FileText],
  ["pesci", "آکادمی PESCI", GraduationCap],
  ["linkedin", "لینکدین و شبکه‌سازی", Linkedin],
  ["roadmap", "تحلیل مسیر و برنامه", ShieldCheck],
  ["study", "تحصیل و فاند", GraduationCap],
  ["funding", "فاند استرالیا", GraduationCap],
  ["team", "همکاری مشترک", Users],
  ["development", "مهارت‌ها و رویدادها", Calendar],
  ["sources", "منابع و مسیرها", BookOpen],
  ["automation", "اتوماسیون و AI", Command],
  ["settings", "اتصال‌ها و تنظیمات", Settings],
];
const noticeError = /oauth_|خطا|ناموفق|انجام نشد|متصل نشد|could not|failed|required|unavailable|rejected/i;

function WorkspaceNotice({notice,onDismiss,closeLabel,language}){
  const [dialogSlot,setDialogSlot]=useState(null);
  const [translateNotice,setTranslateNotice]=useState(null);
  const noticeNode=useRef(null);
  useEffect(()=>{
    if(language!=="en")return;
    let active=true;
    import("./ui-translations.mjs").then(({translateUIString})=>{
      if(active)setTranslateNotice(()=>translateUIString);
    }).catch(()=>{});
    return ()=>{active=false;};
  },[language]);
  useLayoutEffect(()=>{
    const workspace=noticeNode.current?.closest(".app");
    if(!workspace)return;
    const slot=document.createElement("div");
    slot.className="toast-dialog-slot";
    const findDialog=()=>{
      const focused=document.activeElement?.closest("dialog[open]");
      const dialogs=workspace.querySelectorAll("dialog[open]");
      const active=workspace.contains(focused)?focused:dialogs.item(dialogs.length-1);
      if(active&&slot.parentElement!==active)active.prepend(slot);
      if(!active)slot.remove();
      setDialogSlot(active?slot:null);
    };
    const observer=new MutationObserver(findDialog);
    observer.observe(workspace,{childList:true,subtree:true,attributes:true,attributeFilter:["open"]});
    findDialog();
    return ()=>{observer.disconnect();slot.remove();};
  },[]);
  const Icon=notice.error?TriangleAlert:CheckCircle2;
  const message=(language==="en"&&translateNotice)?translateNotice(notice.message):notice.message;
  const content=<div ref={noticeNode} className={"toast "+(notice.error?"toast-error ":"")+(dialogSlot?"toast-in-dialog":"")} role={notice.error?"alert":"status"} data-no-translate="true">
    <Icon size={19} aria-hidden="true"/>
    <span className="toast-message" dir="auto"><MixedText>{message}</MixedText></span>
    <button type="button" onClick={onDismiss} aria-label={closeLabel}><X size={17} aria-hidden="true"/></button>
  </div>;
  return dialogSlot?createPortal(content,dialogSlot):content;
}

const fallbackStation = {
  id: "PESCI-001",
  title: "Chest pain in a rural clinic",
  case: "A 54-year-old man presents to a rural general practice with 40 minutes of central chest pain, sweating and nausea. He has hypertension and smokes. Describe your immediate assessment, management, escalation and transfer plan.",
  prompts: [
    "Initial assessment and red flags",
    "Immediate management and escalation",
    "Communication and safe transfer",
  ],
};
export default function App({ cloud = false, initialPerson = "arash", workspaceOwnerId, onSignOut }) {
  const interfaceLanguage=useInterfaceLanguage();
  const t=(fa,en)=>interfaceLanguage==="en"?en:fa;
  const [tab, setTab] = useState(() => {
    if (readMailOpportunityDeepLink(globalThis.location?.href).id || (cloud && initialPerson === "arash")) return "mail";
    const saved = readCheckpoint(workspaceOwnerId, initialPerson, "navigation")?.tab;
    return nav.some(item => item[0] === saved) ? saved : initialPerson === "arash" ? "opportunities" : "overview";
  }),
    [person, setPerson] = useState(initialPerson),
    [data, setData] = useState({ clinics: [], profiles: [], stations: [] }),
    [online, setOnline] = useState(false),
    [last, setLast] = useState(null),
    [query, setQuery] = useState(""),
    [state, setState] = useState("all"),
    [selected, setSelected] = useState([]),
    [toast, setToast] = useState(null),
    [subject, setSubject] = useState(
      "Expression of interest — Medical Practitioner",
    ),
    [body, setBody] = useState(""),
    [drafts, setDrafts] = useState([]),
    [seconds, setSeconds] = useState(480),
    [running, setRunning] = useState(false),
    [rate, setRate] = useState("1"),
    [policy, setPolicy] = useState("auto_after_connection"),
    [loading, setLoading] = useState(false),
    [page, setPage] = useState(1);
  const [restoredDraft,setRestoredDraft]=useState(null);
  const [automationTab,setAutomationTab]=useState("operations");
  const [loadProblem,setLoadProblem]=useState(null);
  const [policySaving,setPolicySaving]=useState(false);
  const googleConnection = useGoogleConnection(person, cloud);
  const secondaryGoogleConnection = useGoogleConnection(person, cloud, "secondary");
  const [composeSelection,setComposeSelection] = useState({owner:person,mailbox:"primary"});
  const composeMailbox=composeSelection.owner===person?composeSelection.mailbox:"primary";
  const setComposeMailbox=mailbox=>setComposeSelection({owner:person,mailbox});
  const mailConnection = composeMailbox === "secondary" ? secondaryGoogleConnection : googleConnection;
  const [replyContext, setReplyContext] = useState(null);
  const [followUpContext, setFollowUpContext] = useState(null);
  const [mailOpportunityFocus,setMailOpportunityFocus]=useState(()=>readMailOpportunityDeepLink(globalThis.location?.href));
  const [linkedInMailShortcut,setLinkedInMailShortcut]=useState(false);
  const openLinkedInMailLeads=()=>{
    setMailOpportunityFocus({id:null,mailbox:"primary"});
    setLinkedInMailShortcut(true);
    setTab("mail");
  };
  useEffect(()=>{if(tab!=="mail")setLinkedInMailShortcut(false);},[tab]);
  const [mailNotificationState,setMailNotificationState]=useState({scope:null,counts:{}});
  const mailNotificationScope=JSON.stringify([workspaceOwnerId||'',person,googleConnection.state.email||'',secondaryGoogleConnection.state.email||'']);
  const mailNotificationCount=mailNotificationState.scope===mailNotificationScope?Object.values(mailNotificationState.counts).reduce((sum,value)=>sum+(Number(value)||0),0):0;
  const reportMailUnread=useCallback((count,mailbox)=>setMailNotificationState(previous=>{
    const counts=previous.scope===mailNotificationScope?previous.counts:{};
    return counts[mailbox]===count?previous:{scope:mailNotificationScope,counts:{...counts,[mailbox]:count}};
  }),[mailNotificationScope]);
  const budgetProblem=loadProblem?.person===person&&loadProblem.error?.code==='storage_daily_read_limit'?loadProblem.error:null;
  const toastScope=JSON.stringify([workspaceOwnerId||"",person]);
  const notify=useCallback(value=>{
    if(!value)return;
    const message=String(value);
    setToast({message,error:noticeError.test(message),scope:toastScope});
  },[toastScope]);
  useEffect(()=>{
    if(!toast||toast.error)return;
    const timer=setTimeout(()=>setToast(current=>current===toast?null:current),4500);
    return ()=>clearTimeout(timer);
  },[toast]);
  const currentPerson = useRef({ person, epoch: 0 });
  if (currentPerson.current.person !== person)
    currentPerson.current = { person, epoch: currentPerson.current.epoch + 1 };
  const requestEpoch = currentPerson.current.epoch;
  const alive = useRef(true);
  const revision = useRef({ profile: person, value: null });
  const polling = useRef(null),refreshFlight=useRef(null),pollRetry=useRef({person,failures:0,after:0});
  useEffect(()=>{writeCheckpoint(workspaceOwnerId,person,"navigation",{tab});},[workspaceOwnerId,person,tab]);
  useEffect(()=>{
    const navigate=()=>{const next=readMailOpportunityDeepLink(location.href);setMailOpportunityFocus(next);if(next.id)setTab("mail");};
    window.addEventListener('popstate',navigate);return()=>window.removeEventListener('popstate',navigate);
  },[]);
  useEffect(()=>{
    if(!cloud||person!=="arash"||tab==="mail")return;let active=true,inFlight=false,after=0;
    const load=async()=>{if(inFlight||Date.now()<after||document.visibilityState!=="visible"||navigator.onLine===false||document.hasFocus?.()===false)return;inFlight=true;const mailboxes=['primary',...(secondaryGoogleConnection.state.connected?['secondary']:[])];
      try{const results=await Promise.allSettled(mailboxes.map(mailbox=>api(`google/mail-opportunities?profile=${person}&mailbox=${mailbox}&sort=newest&limit=1`)));if(!active)return;if(results.some(result=>result.status!=='fulfilled')){after=Math.max(0,...results.filter(result=>result.status==='rejected').map(result=>Date.parse(result.reason?.retryAt||'')||0));return;}setMailNotificationState({scope:mailNotificationScope,counts:Object.fromEntries(results.map((result,index)=>[mailboxes[index],Number(result.value.unreadCount)||0]))});}
      finally{inFlight=false;}
    };load();const timer=setInterval(load,300000);return()=>{active=false;clearInterval(timer);};
  },[cloud,person,tab==="mail",mailNotificationScope,secondaryGoogleConnection.state.connected]);
  const isCurrent = () =>
    alive.current &&
    currentPerson.current.person === person &&
    currentPerson.current.epoch === requestEpoch;
  useEffect(()=>setPolicySaving(false),[person]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function refresh() {
    if (!isCurrent()) return false;
    if(pollRetry.current.person===person&&pollRetry.current.reason==='storage_daily_read_limit'&&Date.now()<pollRetry.current.after)return false;
    if(refreshFlight.current?.person===person&&refreshFlight.current.epoch===requestEpoch)return refreshFlight.current.promise;
    const flight={person,epoch:requestEpoch,promise:null};refreshFlight.current=flight;
    flight.promise=(async()=>{
    setLoading(true);
    try {
      const d = await api("bootstrap?profile=" + person);
      if (!isCurrent()) return;
      rememberStoragePause(d.storagePause);
      revision.current = { profile: person, value: d.revision ?? null };
      setData({ clinics: [], profiles: [], stations: [], ...d });
      setOnline(true);
      setLast(new Date());
      setLoadProblem(null);
      if (d.settings?.emailPolicy) setPolicy(d.settings.emailPolicy);
      pollRetry.current={person,failures:0,after:0};return true;
    } catch (e) {
      if (!isCurrent()) return;
      setOnline(false);
      setLoadProblem({person,error:e});
      if(e.status===401||e.status===403){setData({clinics:[],profiles:[],stations:[]});setLast(null);revision.current={profile:person,value:null};}
      const failures=(pollRetry.current.person===person?pollRetry.current.failures:0)+1;
      pollRetry.current={person,failures,reason:e.code||e.message,after:Math.max(Date.parse(e.retryAt||'')||0,Date.now()+Math.min(60000,10000*2**Math.min(failures-1,3)))};
      return false;
    } finally {
      if (isCurrent()) setLoading(false);
      if(refreshFlight.current===flight)refreshFlight.current=null;
    }
    })();return flight.promise;
  }
  async function heartbeat() {
    if (!cloud) return refresh();
    if (!isCurrent() || polling.current?.person===person&&polling.current.epoch===requestEpoch || pollRetry.current.person===person&&Date.now()<pollRetry.current.after) return;
    const flight={person,epoch:requestEpoch};polling.current = flight;
    try {
      const update = await api("updates?profile=" + person);
      if (!isCurrent()) return;
      if (update.revision == null) throw Error("Missing revision");
      if (
        revision.current.profile !== person ||
        revision.current.value !== update.revision ||
        pollRetry.current.reason==='storage_daily_read_limit'
      )
        await refresh();
      else {
        setOnline(true);
        setLast(new Date());
        pollRetry.current={person,failures:0,after:0};
      }
    } catch (e) {
      if (isCurrent()){if(e.status===401||e.status===403){setData({clinics:[],profiles:[],stations:[]});setLast(null);revision.current={profile:person,value:null};}setOnline(false);const failures=(pollRetry.current.person===person?pollRetry.current.failures:0)+1;pollRetry.current={person,failures,after:Date.now()+Math.min(60000,10000*2**Math.min(failures-1,3))};}
    } finally {
      if(polling.current===flight)polling.current = null;
    }
  }
  useEffect(() => {
    revision.current = { profile: person, value: null };
    pollRetry.current={person,failures:0,after:0};setOnline(false);setLast(null);setLoadProblem(null);
    setData({ clinics: [], profiles: [], stations: [] });
    refresh();
    setBody("");
    setReplyContext(null);
    setFollowUpContext(null);
    setSubject("Expression of interest — Medical Practitioner");
    setRestoredDraft(null);setDrafts([]);
    let active = true;
    api("drafts?profile=" + person)
      .then((d) => {
        if (active && isCurrent()) setDrafts(Array.isArray(d) ? d : []);
      })
      .catch(() => {});
    const interval = setInterval(()=>{if(document.visibilityState==="visible")heartbeat();}, 10000);
    const resume=()=>{if(document.visibilityState==="visible"){
      if(pollRetry.current.reason==='storage_daily_read_limit'&&Date.now()<pollRetry.current.after)return;
      pollRetry.current={person,failures:0,after:0};heartbeat();
    }};
    window.addEventListener("online",resume);document.addEventListener("visibilitychange",resume);
    return () => {
      active = false;
      clearInterval(interval);window.removeEventListener("online",resume);document.removeEventListener("visibilitychange",resume);
    };
  }, [person, cloud]);
  useEffect(() => {
    setPage(1);
  }, [query, state, person]);
  useEffect(() => {
    if (!running || seconds <= 0) return;
    const i = setInterval(() => setSeconds((s) => s - 1), 1000);
    return () => clearInterval(i);
  }, [running, seconds]);
  const arash = person === "arash",
    name = arash ? "دکتر آرش انتظار" : "دکتر امیرهوشنگ گرامی";
  const clinics = Array.isArray(data.clinics) ? data.clinics : [];
  const label = (c) =>
    c.name || c.clinic_name || c.clinic || c.organization || "مرکز بدون نام";
  const filtered = useMemo(
    () =>
      clinics.filter(
        (c) =>
          (state === "all" || c.state === state) &&
          JSON.stringify(c).toLowerCase().includes(query.toLowerCase()),
      ),
    [clinics, state, query],
  );
  const states = [...new Set(clinics.map((c) => c.state).filter(Boolean))];
  const station = data.stations?.[0] || fallbackStation;
  const profile = Array.isArray(data.profiles)
    ? data.profiles.find((p) => p.id === person)
    : data.profiles?.[person];
  function download(format = "txt") {
    if (!profile) {
      notify("اطلاعات رزومه هنوز از سرور دریافت نشده است");
      return;
    }
    if (!profile.cvText) {
      notify("متن رزومهٔ این پروفایل هنوز تکمیل نشده است");
      return;
    }
    const text = profile.cvText;
    if(format === "pdf"){
      try{const result=downloadCVPDF({name:person === "amir" ? "Amir Houshang Gerami" : "Arash Entezar",cvText:text,filename:person+"-profile.pdf"});notify(result.requiresPrint?"برای حفظ متن فارسی، نمای چاپ باز شد؛ مقصد Save as PDF را انتخاب کنید.":"PDF رزومه دریافت شد؛ محتوا را پیش از ارسال بازبینی کنید.");}catch(e){notify(e.message);}return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
    );
    a.download = person + "-profile.txt";
    a.click();
    URL.revokeObjectURL(a.href);
    notify(
      "اطلاعات ثبت‌شدهٔ پروفایل دانلود شد؛ خروجی CV نهایی نیازمند بازبینی است",
    );
  }
  function restoreDraft(d){
    if(d.profileId!==person)return;
    setRestoredDraft(d);
    setSelected(d.replyContext||d.followUpContext?[]:(d.clinicIds||[]).filter(id=>clinics.some(clinic=>clinic.id===id)));
    setComposeMailbox(d.mailbox==='secondary'?'secondary':'primary');
    if(d.mailbox==='secondary')secondaryGoogleConnection.refresh();
    setReplyContext(d.replyContext||null);setFollowUpContext(d.followUpContext||null);
    setSubject(d.subject||'');setBody(d.body||'');
    setTab("mail");
    requestAnimationFrame(()=>document.getElementById('subject')?.scrollIntoView({block:'center'}));
  }
  async function saveDraft() {
    if (!subject.trim() || !body.trim()) {
      notify("موضوع و متن ایمیل را تکمیل کنید");
      return;
    }
    try {
      const d = await api("drafts", {
        method: "POST",
        body: JSON.stringify({
          profileId: person,
          profile_id: person,
          subject,
          body,
          clinicIds: selected,
          clinic_ids: selected,
          mailbox:composeMailbox,
          ...(replyContext ? {replyContext:{messageId:replyContext.messageId,...(replyContext.threadId?{threadId:replyContext.threadId}:{})}} : {}),
          ...(followUpContext ? {followUpContext:{messageId:followUpContext.messageId,threadId:followUpContext.threadId,to:followUpContext.to}} : {}),
          to: clinics
            .filter((c) => selected.includes(c.id))
            .map((c) => c.email)
            .filter(Boolean),
        }),
      });
      if (!isCurrent()) return;
      setDrafts((x) => [d, ...x]);
      notify("پیش‌نویس ذخیره شد؛ هیچ ایمیلی ارسال نشده است");
    } catch (e) {
      notify(e.message);
    }
  }
  function speak() {
    if (!("speechSynthesis" in window)) {
      notify("مرورگر شما از خواندن متن پشتیبانی نمی‌کند");
      return;
    }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(
      station.prompt ||
        station.case ||
        station.scenario ||
        station.description ||
        fallbackStation.case,
    );
    u.lang = "en-AU";
    u.rate = Number(rate);
    speechSynthesis.speak(u);
  }
  function select(id) {
    setReplyContext(null);setFollowUpContext(null);
    setSelected((x) =>
      x.includes(id) ? x.filter((v) => v !== id) : [...x, id],
    );
  }
  const sourceLinks = [
    [
      "Medical Board of Australia",
      "مسیرهای رسمی ثبت پزشکی",
      "https://www.medicalboard.gov.au/Registration/International-Medical-Graduates.aspx",
    ],
    [
      "RACGP",
      "آزمون PESCI و ارزیابی بالینی",
      "https://www.racgp.org.au/education/imgs",
    ],
    [
      "RACP",
      "ارزیابی پزشکان متخصص",
      "https://www.racp.edu.au/overseas-trained-physicians/international-medical-graduates/standard-specialist-assessment-pathway",
    ],
    [
      "Department of Health",
      "نیاز مناطق و طبقه‌بندی جغرافیایی",
      "https://www.health.gov.au/topics/rural-health-workforce",
    ],
  ];
  return (
    <div className={"app " + (!arash ? "amir amir-workspace neon-"+AMIR_TONES[tab] : "arash-workspace neon-"+ARASH_TONES[tab])} data-section={tab}>
      <ManualOutreachProvider key={String(workspaceOwnerId||'')+':'+person} person={person} cloud={cloud} notify={notify} onSettings={()=>setTab("settings")}>
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(e) => e.preventDefault()}>
          <span className="brand-icon"><img src="/brand-aa-64.png" alt="AA" width="42" height="42" style={{borderRadius:10}}/></span>
          <div>
            مسیــر<span>MEDICAL CAREER OS</span>
          </div>
        </a>
        <div className="workspace-label">فضای کاری شخصی</div>
        <button
          className="profile"
          onClick={() => {
            if (cloud) return;
            setPerson(arash ? "amir" : "arash");
            setSelected([]);
            setTab("overview");
          }}
        >
          <div className="avatar">{arash ? "AE" : "AG"}</div>
          <div>
            <strong>{name}</strong>
            <small>
              {arash
                ? "پزشک عمومی · مسیر استرالیا"
                : profile?.planning?.training?.currentStatus === "internal_medicine_resident" ? "رزیدنت داخلی · مسیر استرالیا" : "مسیر تخصص داخلی · استرالیا"}
            </small>
          </div>
          {!cloud && <span className="switch">⇄</span>}
        </button>
        <div className="demo-label">
          {cloud
            ? "ورود امن · دسترسی محدود به حساب شما"
            : "تعویض نمای آزمایشی · ورود امن هنوز متصل نیست"}
        </div>
        <div className="desktop-workspace-navigation">{arash ? <ArashNavigation items={nav} tab={tab} onNavigate={setTab}/> : <AmirNavigation items={nav} tab={tab} onNavigate={setTab}/>}</div>
        <MobileWorkspaceNavigation key={person} person={person} items={nav} tab={tab} onNavigate={setTab} tones={arash?ARASH_TONES:AMIR_TONES}/>
        <div className="sidebar-bottom">
          <div className="connection">
            <span className={"dot " + (online ? "green" : "amber")} />
            {online
              ? cloud
                ? "فضای ابری متصل"
                : "سرور محلی متصل"
              : last ? "دریافت تازه موقتاً قطع است" : "در انتظار اتصال سرور"}
          </div>
          <small>هر قدم، نزدیک‌تر به استرالیا</small>
          <div className="mini-logo">
            AU <span>→</span> YOUR NEXT CHAPTER
          </div>
        </div>
      </aside>
      <main>
        <header className="workspace-toolbar">
          <div className="breadcrumb">
            فضای کاری <ChevronLeft size={14} />
            <span>{nav.find((n) => n[0] === tab)?.[1]}</span>
          </div>
          <div className="header-actions">
            <LanguageControl personId={person} />
            <TextSizeControl personId={person} />
            <ThemeControl personId={person} />
            {cloud && (
              <button className="secondary" onClick={onSignOut}>
                خروج امن
              </button>
            )}
            <span className="timezone">
              <Globe size={14} /> Australia / Sydney
            </span>
            <button
              className={"icon"+(arash?" mail-opportunity-toolbar-control":"")}
              aria-label={arash?(interfaceLanguage==='en'?`Email opportunities; ${mailNotificationCount} unread`:`فرصت‌های ایمیلی؛ ${mailNotificationCount.toLocaleString('fa-IR')} مورد تازه`):"اطلاعیه‌ها"}
              onClick={() => {if(arash){setTab("mail");setTimeout(()=>document.getElementById('mail-opportunities')?.scrollIntoView({behavior:'smooth',block:'start'}),100);}else notify("اعلان جدیدی از سرویس‌های خارجی دریافت نشده است");}}
            >
              <Bell size={19} />
              {arash&&mailNotificationCount>0&&<span className="mail-opportunity-toolbar-badge">{mailNotificationCount.toLocaleString(interfaceLocale('fa-IR'))}</span>}
            </button>
            <div className="small-avatar">{arash ? "AE" : "AG"}</div>
          </div>
        </header>
        <div className={"page"+(arash && ["opportunities", "mail"].includes(tab) ? " arash-opportunity-focus" : "")} >{!(arash && tab === "opportunities") && <WorkspaceGuidance/>}
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                <span className="dot green" /> مسیر حرفه‌ای شما، یک‌جا
              </div>
              <h1>
                {tab === "overview" ? (
                  <>
                    سلام، دکتر {arash ? "انتظار" : "گرامی"}{" "}
                    <span className="wave">✦</span>
                  </>
                ) : (
                  nav.find((n) => n[0] === tab)?.[1]
                )}
              </h1>
              <p>
                {({outbox:t("پیش‌نویس را ویرایش کنید، زمان ارسال را تغییر دهید یا ارسال را لغو کنید.","Edit a draft, change the send time or cancel a scheduled email."),overview:"مسیر کاری یا تحصیلی خودتان را انتخاب کنید و قدم بعدی را پیش ببرید.",opportunities:"آگهی‌ها را فیلتر کنید؛ شرایط، اطلاعات تماس و روش درخواست هر مورد را ببینید.",mail:"ایمیل‌های مرتبط را بخوانید و با قالب و رزومهٔ خودتان پاسخ یا درخواست آماده کنید.",cv:"اطلاعات رزومه را مرور کنید، نسخه ذخیره کنید و فایل مناسب درخواست را بگیرید.",roadmap:"شرایط مسیر را با پروندهٔ خودتان مقایسه کنید و کارهای لازم را مشخص کنید.",funding:"بورس‌های پژوهشی استرالیا و مدارک لازم را بررسی کنید؛ برنامهٔ آمادگی شما خصوصی است.",team:"فقط کارهایی که آگاهانه منتشر می‌کنید مشترک هستند؛ حساب‌های شخصی جدا می‌مانند.",study:"فرصت‌های تحصیلی و پژوهشی را با شرایط پذیرش، مهلت و کمک‌هزینه بررسی کنید.",development:"دوره‌ها و رویدادهایی را پیدا کنید که به هدف حرفه‌ای شما کمک می‌کنند.",linkedin:"پروفایل، متن پست‌ها و ارتباطات هدف را مدیریت کنید؛ نوع دسترسی هر بخش مشخص است.",pesci:"کیس بالینی انتخاب کنید و ارائهٔ انگلیسی و خودبازبینی را تمرین کنید.",sources:"ببینید آگهی‌ها و راهنمای مسیر از کدام منابع آمده‌اند و آخرین بررسی چه بوده است.",automation:"وضعیت سرویس‌ها، اعلان تلگرام و ابزارهای کمکی همین حساب را مدیریت کنید.",settings:"حساب‌ها را متصل کنید و قالب‌های ایمیل، رزومهٔ پیش‌فرض و برنامه‌هایتان را تنظیم کنید."})[tab]}
              </p>
            </div>
            <button className="secondary" onClick={refresh}>
              <RefreshCw size={16} className={loading ? "spin" : ""} />{" "}
              تازه‌سازی داده‌ها
            </button>
          </div>
          {!online && !(tab==="opportunities"&&budgetProblem) && (
            <div className="notice">
              {loadProblem?.person===person&&storageDailyReadLimitNotice(loadProblem.error,interfaceLanguage==='en')|| (cloud
                ? last ? "دریافت تازه موقتاً انجام نشد؛ اطلاعات آخرین دریافت و مرحلهٔ کار شما حفظ شده‌اند. اتصال خودکار دوباره بررسی می‌شود." : "هنوز داده‌ای از سرور دریافت نشده است؛ ارتباط خودکار دوباره بررسی می‌شود."
                : "نسخهٔ پایه · سرور داده در دسترس نیست. برای دریافت اطلاعات واقعی، API را اجرا کنید.")}
            </div>
          )}
          {tab === "overview" && arash && <ArashHome onNavigate={setTab} online={online} googleMailboxes={[["primary",googleConnection.state],["secondary",secondaryGoogleConnection.state]]} leadCount={clinics.length} draftCount={drafts.length} hasCV={!!profile?.cvText}/>}
          {tab === "overview" && !arash && <AmirHome onNavigate={setTab}/>}
          {tab === "opportunities" && <JobOpportunitiesPanel key={person} onOpenDrafts={cloud?()=>setTab("outbox"):undefined} pauseUntil={apiRetryAt(budgetProblem||data.storagePause)} workspaceOwnerId={workspaceOwnerId} person={person} notify={notify} onOpenSettings={()=>setTab("settings")} onLinkedInLeads={arash&&cloud?openLinkedInMailLeads:undefined}/>}
          {tab === "opportunities" && (
            <WorkspaceFold title="بانک مراکز و انتخاب مخاطب" hint="سرنخ‌های تماس واردشده؛ مستقل از آگهی‌های شغلی" tone="amber"><section className="panel opportunities">
              <div className="section-head">
                <div>
                  <span className="eyebrow">OPPORTUNITY RADAR</span>
                  <h3>
                    {tab === "overview"
                      ? "بانک مراکز؛ نقطهٔ شروع ارتباط"
                      : "رصد فرصت‌ها و بانک مراکز"}{" "}
                    <span className="count">
                      {clinics.length.toLocaleString(interfaceLocale("fa"))}
                    </span>
                  </h3>
                </div>
                <span className="sync">
                  <span className={"dot " + (online ? "green" : "amber")} />
                  {last
                    ? "به‌روزرسانی " + last.toLocaleTimeString(interfaceLocale("fa-IR"))
                    : "منتظر داده"}
                </span>
              </div>
              <div className="filters">
                <div className="search">
                  <Search size={17} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="جست‌وجوی مرکز، شهر، ایمیل یا سوپروایزر…"
                  />
                </div>
                <select
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  aria-label="ایالت"
                >
                  <option value="all">همهٔ ایالت‌ها</option>
                  {states.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <button
                  className="secondary"
                  onClick={() => {
                    setQuery("");
                    setState("all");
                  }}
                >
                  <SlidersHorizontal size={16} /> پاک‌کردن فیلتر
                </button>
              </div>
              <div className="data-note">
                اطلاعات فایل‌های واردشده، سرنخ تماس هستند؛ اسپانسرشیپ، ظرفیت
                استخدام، MMM و پذیرش نیازمند تأیید مستقل است.
              </div>
              {selected.length > 0 && (
                <div className="bulk">
                  <span>
                    {selected.length.toLocaleString(interfaceLocale("fa"))} مورد انتخاب شده
                  </span>
                  <button className="primary" onClick={() => setTab("mail")}>
                    ساخت پیش‌نویس گروهی <Mail size={15} />
                  </button>
                  {cloud&&<ManualOutreachButton targets={clinics.filter(centre=>selected.includes(centre.id)).map(centre=>({name:label(centre),recipients:[centre.email],sourceUrl:centre.website||centre.url,purpose:'employment'}))}/>}
                  <button
                    className="text-button"
                    onClick={() => setSelected([])}
                  >
                    لغو انتخاب
                  </button>
                </div>
              )}
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="انتخاب موارد نمایان"
                          checked={
                            filtered.length > 0 &&
                            filtered
                              .slice(
                                tab === "overview" ? 0 : (page - 1) * 25,
                                tab === "overview" ? 5 : page * 25,
                              )
                              .every((c) => selected.includes(c.id))
                          }
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? filtered
                                    .slice(
                                      tab === "overview" ? 0 : (page - 1) * 25,
                                      tab === "overview" ? 5 : page * 25,
                                    )
                                    .map((c) => c.id)
                                : [],
                            )
                          }
                        />
                      </th>
                      <th>مرکز / سازمان</th>
                      <th>موقعیت</th>
                      <th>راه ارتباط</th>
                      <th>وضعیت اعتبارسنجی</th>
                      <th>اقدام</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered
                      .slice(
                        tab === "overview" ? 0 : (page - 1) * 25,
                        tab === "overview" ? 5 : page * 25,
                      )
                      .map((c, i) => (
                        <tr key={c.id || i}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={"انتخاب " + label(c)}
                              checked={selected.includes(c.id)}
                              onChange={() => select(c.id)}
                            />
                          </td>
                          <td>
                            <div className="clinic">
                              <span className="clinic-icon">
                                <BriefcaseBusiness size={17} />
                              </span>
                              <div>
                                <strong>{label(c)}</strong>
                                <small>{c.id}</small>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="location">
                              <MapPin size={13} />
                              {[c.city, c.state].filter(Boolean).join("، ") ||
                                "ثبت نشده"}
                            </span>
                          </td>
                          <td dir="ltr" className="email">
                            {c.email || "—"}
                          </td>
                          <td>
                            <span className="status amber">نیازمند بررسی</span>
                          </td>
                          <td>
                            {cloud&&<ManualOutreachButton name={label(c)} recipients={[c.email]} sourceUrl={c.website||c.url} purpose="employment"/>}
                            <button
                              className="icon"
                              aria-label="تهیه پیش‌نویس"
                              onClick={() => {
                                setReplyContext(null);setFollowUpContext(null);
                                setSelected([c.id]);
                                setTab("mail");
                              }}
                            >
                              <ArrowUpLeft size={17} />
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                {!filtered.length && (
                  <div className="empty">
                    <Search size={29} />
                    <h3>
                      {clinics.length
                        ? "موردی با این فیلتر پیدا نشد"
                        : "بانک مراکز هنوز بارگذاری نشده"}
                    </h3>
                    <p>
                      {clinics.length
                        ? "عبارت جست‌وجو یا فیلتر ایالت را تغییر دهید."
                        : "پس از اجرای API، اطلاعات فایل‌های واردشده در این بخش نمایش داده می‌شود."}
                    </p>
                  </div>
                )}
              </div>
              {tab === "overview" && (
                <button
                  className="view-all"
                  onClick={() => setTab("opportunities")}
                >
                  مشاهدهٔ همهٔ مراکز <ArrowLeft size={16} />
                </button>
              )}
              {filtered.length > 25 && tab !== "overview" && (
                <div className="form-actions">
                  <button
                    className="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    صفحهٔ قبل
                  </button>
                  <span className="muted">
                    صفحهٔ {page.toLocaleString(interfaceLocale("fa"))} از{" "}
                    {Math.ceil(filtered.length / 25).toLocaleString(interfaceLocale("fa"))} ·{" "}
                    {filtered.length.toLocaleString(interfaceLocale("fa"))} نتیجه
                  </span>
                  <button
                    className="secondary"
                    disabled={page >= Math.ceil(filtered.length / 25)}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    صفحهٔ بعد
                  </button>
                </div>
              )}
            </section></WorkspaceFold>
          )}
          {tab === "outbox" && <MailLibrary clinics={clinics} key={String(workspaceOwnerId)+person} person={person} accounts={{primary:googleConnection.state,secondary:secondaryGoogleConnection.state}} onDrafts={setDrafts} onCompose={restoreDraft}/>}
          {tab === "mail" && (
            <>{arash&&<MailOpportunities person={person} ownerId={workspaceOwnerId} connection={googleConnection} secondaryConnection={secondaryGoogleConnection} cloud={cloud} focus={mailOpportunityFocus} startWithLinkedInLeads={linkedInMailShortcut} onSettings={()=>setTab("settings")} notify={notify} onUnreadCount={reportMailUnread}/>}{!arash&&mailOpportunityFocus.id&&<p className="notice">{interfaceLanguage==='en'?'This private opportunity link is unavailable in this workspace. Sign in to its owner’s account.':'این پیوند خصوصی در این فضای کاری در دسترس نیست. با حساب مالک آن وارد شوید.'}</p>}<ClinicCorrespondence person={person} ownerId={workspaceOwnerId} connection={googleConnection} secondaryConnection={secondaryGoogleConnection} cloud={cloud} onSettings={()=>setTab("settings")} notify={notify} onReply={message=>{
              setRestoredDraft(null);setSelected([]);setFollowUpContext(null);
              const mailbox=message.mailbox === "secondary" ? "secondary" : "primary";
              setComposeMailbox(mailbox);if(mailbox === "secondary")secondaryGoogleConnection.refresh();
              setReplyContext({messageId:message.id,threadId:message.threadId,to:message.replyTo||message.from||"",mailbox});
              setSubject(/^re:/i.test(message.subject||"")?message.subject:"Re: "+(message.subject||""));
              setBody("\n\n"+(message.plainBody||message.body||message.snippet||"").split("\n").map(line=>"> "+line).join("\n"));
              requestAnimationFrame(()=>document.getElementById("body")?.focus());
            }} onPrepare={draft=>{
              setRestoredDraft(null);setSelected([]);setComposeMailbox(draft.mailbox);if(draft.mailbox === "secondary")secondaryGoogleConnection.refresh();
              setReplyContext(draft.replyContext||null);setFollowUpContext(draft.followUpContext||null);setSubject(draft.subject||"");setBody(draft.body||"");
              requestAnimationFrame(()=>document.getElementById("body")?.focus());
            }}/><div className="two-col compose-grid">
              <section className="panel">
                <div className="section-head">
                  <h3>پیش‌نویس مکاتبه</h3>
                  <span className="tag">{mailConnection.state.connected ? "Gmail همین حساب متصل است" : "Gmail متصل نیست"}</span>
                </div>
                {<label>صندوق فرستندهٔ همین پیش‌نویس<select value={composeMailbox} onChange={e=>{setRestoredDraft(null);setComposeMailbox(e.target.value);setReplyContext(null);setFollowUpContext(null);if(e.target.value==='secondary')secondaryGoogleConnection.refresh();}}><option value="primary">{googleAccountLabel(person,'primary',googleConnection.state.email)}</option><option value="secondary">{googleAccountLabel(person,'secondary',secondaryGoogleConnection.state.email)}</option></select></label>}
                {replyContext && <div className="notice">پاسخ به پیام همین صندوق: <span dir="ltr">{replyContext.to}</span><button className="text-button" onClick={()=>setReplyContext(null)}>حذف زمینهٔ پاسخ</button><small>این مرحله فقط متن پیش‌نویس را آماده می‌کند؛ ارسال هنوز انجام نمی‌شود.</small></div>}
                {followUpContext && <div className="notice"><span>{interfaceLocale('fa-IR').startsWith('en')?'Follow-up in this mailbox: ':'پیگیری نامهٔ همین صندوق: '}</span><bdi>{followUpContext.to}</bdi><button type="button" className="text-button" onClick={()=>setFollowUpContext(null)}>{interfaceLocale('fa-IR').startsWith('en')?'Remove follow-up context':'حذف زمینهٔ پیگیری'}</button><small>{interfaceLocale('fa-IR').startsWith('en')?'Gmail is checked again before this follow-up is prepared and sent. Review the text and recipient first.':'پیش از آماده‌سازی و ارسال، آخرین وضعیت پاسخ در Gmail دوباره بررسی می‌شود. متن و گیرنده را بازبینی کنید.'}</small></div>}
                <label>مخاطبان انتخاب‌شده</label>
                <div className="recipient-list">
                  {replyContext||followUpContext?<span><bdi>{replyContext?.to||followUpContext?.to}</bdi></span>:selected.length
                    ? clinics
                        .filter((c) => selected.includes(c.id))
                        .map((c) => (
                          <span key={c.id}>
                            {label(c)}{" "}
                            <button
                              onClick={() => select(c.id)}
                              aria-label="حذف مخاطب"
                            >
                              ×
                            </button>
                          </span>
                        ))
                    : "ابتدا از بانک مراکز، مخاطبان را انتخاب کنید."}
                </div>
                <label>قالب آماده</label>
                <select
                  onChange={(e) =>
                    setBody(
                      e.target.value === "intro"
                        ? `Dear Hiring Team,\n\nI am writing to express my interest in suitable medical practitioner opportunities at your practice. Please let me know your current requirements, supervision arrangements and whether sponsorship is available.\n\nKind regards,\n${arash ? "Dr Arash Entezar" : "Dr Amir Houshang Gerami"}`
                        : "",
                    )
                  }
                >
                  <option value="">انتخاب قالب…</option>
                  <option value="intro">معرفی اولیه و استعلام شرایط</option>
                </select>
                <label htmlFor="subject">موضوع</label>
                <input
                  id="subject"
                  dir="ltr"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
                <label htmlFor="body">متن ایمیل</label>
                <textarea
                  id="body"
                  dir="ltr"
                  rows="12"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write your message…"
                />
                <div className="form-actions">
                  {cloud?<button type="button" className="secondary" onClick={()=>setTab("outbox")}><MailClock size={16}/>{t("پیش‌نویس‌ها و زمان‌بندی","Drafts & scheduled")}</button>:<button className="primary" onClick={saveDraft}>
                    <FileText size={16} /> ذخیرهٔ پیش‌نویس
                  </button>}
                  <button
                    className="secondary"
                    onClick={() => {
                      navigator.clipboard?.writeText(body);
                      notify("متن برای کپی آماده شد");
                    }}
                  >
                    <Copy size={16} /> کپی متن
                  </button>
                </div>
                <p className="muted">
                  پیوست و ارسال واقعی، پس از راه‌اندازی OAuth و انتخاب CV
                  تأییدشده فعال می‌شود.
                </p>
                <GoogleSendPanel restoredDraft={restoredDraft} restoredCvId={restoredDraft?restoredDraft.cvVersionId||null:undefined} person={person} selected={selected} subject={subject} body={body} connection={mailConnection} mailbox={composeMailbox} replyContext={replyContext} followUpContext={followUpContext} notify={notify} onOpenSettings={()=>setTab("settings")}/>
                <Presets
                  person={person}
                  subject={subject}
                  body={body}
                  onChoose={(v) => {
                    setSubject(v.subject);
                    setBody(v.body);
                  }}
                  notify={notify}
                />
              </section>
              <section className="panel">
                <GoogleInbox person={person} connection={googleConnection} onSettings={()=>setTab("settings")} notify={notify} onReply={message=>{
                  setRestoredDraft(null);setSelected([]);setFollowUpContext(null);
                  const mailbox=message.mailbox === "secondary" ? "secondary" : "primary";
                  setComposeMailbox(mailbox);if(mailbox === "secondary")secondaryGoogleConnection.refresh();
                  setReplyContext({messageId:message.id,threadId:message.threadId,to:message.from||"",mailbox});
                  setSubject(/^re:/i.test(message.subject||"")?message.subject:"Re: "+(message.subject||""));
                  setBody("\n\n"+(message.plainBody||message.body||message.snippet||"").split("\n").map(line=>"> "+line).join("\n"));
                }}/>
                {cloud?<button type="button" className="secondary" onClick={()=>setTab("outbox")}><MailClock size={17}/>{t("پیش‌نویس‌ها و زمان‌بندی","Drafts & scheduled")}</button>:<><h3>پیش‌نویس‌های این پروفایل</h3>
                {drafts.map((d, i) => (
                  <div className="agent-row" key={i}>
                    <FileText size={16} />
                    <MixedText>{d.subject || subject}</MixedText>
                    <span className="status">ذخیره شد</span>
                    <button type="button" className="text-button" onClick={()=>{
                      setSelected(d.replyContext||d.followUpContext?[]:(Array.isArray(d.clinicIds)?d.clinicIds.filter(id=>clinics.some(clinic=>clinic.id===id)):[]));setComposeMailbox(d.mailbox==='secondary'?'secondary':'primary');
                      setReplyContext(d.replyContext||null);setFollowUpContext(d.followUpContext||null);
                      setSubject(d.subject||'');setBody(d.body||'');
                      document.getElementById('subject')?.scrollIntoView({behavior:'smooth',block:'center'});
                    }}>{interfaceLocale('fa-IR').startsWith('en')?'Open draft':'بازکردن پیش‌نویس'}</button>
                  </div>
                ))}</>}
              </section>
            </div></>
          )}
          {tab === "cv" && (
            <>
              <ProfilePlanning profile={profile} />
              <section className="upgrade-banner">
                <div>
                  <div className="eyebrow">YOUR NEXT PROFESSIONAL EDGE</div>
                  <h2>یک قدم حرفه‌ای‌تر، هر روز.</h2>
                  <p>
                    پیشنهاد دوره و دستاورد باید با منبع معتبر و پس از تأیید شما
                    وارد رزومه شود.
                  </p>
                </div>
                <GraduationCap size={65} />
              </section>
              <div className="two-col">
                <section className="panel">
                  <div className="section-head">
                    <h3>پروفایل و رزومهٔ حرفه‌ای</h3>
                    <FileText size={21} />
                  </div>
                  <h2>{name}</h2>
                  <p>
                    {arash
                      ? "پزشک عمومی · متقاضی فرصت‌های استرالیا"
                      : profile?.planning?.training?.currentStatus === "internal_medicine_resident" ? "پزشک در حال آموزش تخصصی داخلی · بررسی مسیر استرالیا" : "بررسی مسیر تخصص داخلی در استرالیا"}
                  </p>
                  <div className="cv-details">
                    <span>وضعیت اطلاعات</span>
                    <b>
                      {profile?.cvText
                        ? "واردشده از اسناد اولیه"
                        : "نیازمند تکمیل"}
                    </b>
                    <span>وضعیت خروجی نهایی</span>
                    <b>نیازمند بازبینی انسانی</b>
                    <span>همگام‌سازی خودکار دستاوردها</span>
                    <b>در انتظار اتصال منابع</b>
                  </div>
                  <button className="primary" onClick={()=>download("txt")}>
                    <ArrowDownToLine size={16} /> دریافت TXT پروفایل
                  </button>
                  <button className="secondary" onClick={()=>download("pdf")}><ArrowDownToLine size={16}/> دریافت PDF پروفایل</button>
                  <p className="muted">
                    نسخه‌های نام‌گذاری‌شده و خروجی DOCX از بخش پایین در
                    دسترس‌اند؛ خروجی PDF هنوز فعال نیست.
                  </p>
                </section>
                <section className="panel">
                  <h3>گام‌های ارتقای رزومه</h3>
                  {[
                    "تأیید تاریخ و نتیجهٔ آزمون زبان و AMC",
                    "بررسی اعتبار و تاریخ دوره‌های احیا و مهارت بالینی",
                    "تطبیق سوابق شغلی با الزامات موقعیت هدف",
                  ].map((x, i) => (
                    <div className="step" key={x}>
                      <span className="step-num">{i + 1}</span>
                      <div>
                        <strong>{x}</strong>
                        <small>
                          پیشنهاد اولیه؛ مدرک یا واجدشرایط‌بودن تأیید نشده است
                        </small>
                      </div>
                    </div>
                  ))}
                  <button
                    className="secondary"
                    onClick={() => setTab("sources")}
                  >
                    بررسی منابع رسمی <ExternalLink size={15} />
                  </button>
                </section>
              </div>
              <CVVersions person={person} notify={notify} />
            </>
          )}
          {tab === "pesci" &&
            (arash ? (
              <PesciPractice person={person} notify={notify}/>
            ) : (
              <RoadmapPanel person={person} category="pathways" notify={notify} cloud={cloud}/>
            ))}
          {tab === "funding" && person === "amir" && <ResearchFundingPanel key={person} person={person} notify={notify}/>}
          {tab === "team" && <TeamBoard key={person} person={person} notify={notify}/>}
          {tab === "linkedin" && <LinkedInWorkspace person={person} notify={notify} onLinkedInLeads={arash&&cloud?openLinkedInMailLeads:undefined}/> }
          {tab === "cv" && <ExtractedEvidence person={person} section="development" country="AU"/>}
          {tab === "roadmap" && <><RoadmapPanel key={person+":pathways"} person={person} category="pathways" notify={notify} cloud={cloud} /><ExtractedEvidence person={person} section="pathway" country="AU"/>{person==="amir"&&<ExtractedEvidence person={person} section="pathway" country="IT"/>}</>}
          {tab === "study" && person === "amir" && <><RoadmapPanel key={person+":study"} person={person} category="study" notify={notify} cloud={cloud} /><ExtractedEvidence person={person} section="study" country="IT"/><ExtractedEvidence person={person} section="study" country="AU"/></>}
          {tab === "development" && <><RoadmapPanel key={person+":development"} person={person} category="development" notify={notify} cloud={cloud} /><ExtractedEvidence person={person} section="development" country="AU"/>{person==="amir"&&<ExtractedEvidence person={person} section="development" country="IT"/>}</>}
          {tab === "sources" && <ToolsWorkspace key={person+":sources"} title={t("منابع و شواهد","Sources and evidence")} hint={t("وضعیت دریافت آگهی، نتیجهٔ خواندن منابع و مراجع رسمی را جدا باز کنید.","Open collection status, extracted evidence or official references when you need them.")} actions={<button type="button" className="secondary" onClick={()=>setTab("opportunities")}><Search size={16}/>{t("دیدن فرصت‌ها","View opportunities")}</button>}>
            <ToolsSection id="source-monitor" title={t("وضعیت جست‌وجوی منابع","Source collection status")} hint={t("ببینید هر منبع چه زمانی خوانده شده و دریافت آن موفق بوده یا نیاز به بررسی دارد.","See when each source was read and whether collection succeeded or needs attention.")} icon={Activity}><SourceMonitor key={person} person={person} onOpportunities={()=>setTab("opportunities")}/></ToolsSection>
            <ToolsSection id="source-evidence-au" title={t("اطلاعات استخراج‌شدهٔ استرالیا","Australian source findings")} hint={t("متن‌های خوانده‌شده، نکته‌های مرتبط با شما و تاریخ بررسی هر شاهد.","Read source findings, their relevance to your plan and the date each was checked.")} icon={FileText}><ExtractedEvidence person={person} section="all" country="AU"/></ToolsSection>
            {person==="amir"&&<ToolsSection id="source-evidence-it" title={t("اطلاعات استخراج‌شدهٔ ایتالیا","Italian source findings")} hint={t("شرایط دانشگاه‌ها و فرصت‌های تحصیلی مربوط به برنامهٔ شما.","University requirements and study opportunities relevant to your plan.")} icon={GraduationCap}><ExtractedEvidence person={person} section="all" country="IT"/></ToolsSection>}
            <ToolsSection id="source-official" title={t("مراجع رسمی ثبت پزشکی و مهاجرت","Official reference links")} hint={t("برای بررسی شرایط جاری، مرجع رسمی مرتبط را انتخاب کنید.","Choose the relevant official authority to check its current requirements.")} icon={Globe}>
              <p className="section-help">{t("شرایط را هنگام اقدام دوباره از مرجع رسمی بررسی کنید. تحلیل متناسب با پروندهٔ شما در بخش مسیر و برنامه قرار دارد.","Recheck official requirements when applying. Your personalised analysis is in the pathway and planning section.")} <button className="text-button" onClick={()=>setTab("roadmap")}>{t("دیدن تحلیل مسیر من","View my pathway analysis")}</button></p>
              <div className="source-grid">{sourceLinks.map(([a,b,url])=><a className="panel source-card" key={a} href={url} target="_blank" rel="noreferrer"><Globe size={23}/><h3 dir="ltr">{a}</h3><p>{b}</p><span>{t("مشاهدهٔ مرجع رسمی","Open official reference")} <ExternalLink size={15}/></span></a>)}</div>
            </ToolsSection>
          </ToolsWorkspace>}
          {tab === "automation" && <AutomationHub key={person+":"+automationTab} person={person} initialTab={automationTab} onNavigate={setTab} notify={notify}/>}
          {tab === "settings" && <ToolsWorkspace key={person+":settings"} className="settings-workspace" title={t("اتصال‌ها و تنظیمات من","My connections and settings")} hint={t("وضعیت اصلی اینجاست؛ برای تغییر هر مورد، بخش مربوط را باز کنید.","Your main connection status is shown here. Open a section only when you want to change it.")}>
            <div className="tools-connection-summary" aria-label={t("خلاصهٔ اتصال‌های همین حساب","This account’s connection summary")}>
              {[["primary",googleConnection],["secondary",secondaryGoogleConnection]].map(([slot,connection])=>{const state=connection.state||{},attention=state.status==="reconnect_required"||slot==="primary"&&!state.loading&&!state.connected;return <button type="button" key={slot} className={"tools-account-summary"+(attention?" needs-attention":"")} onClick={()=>openToolSection("service-connections")}><Mail size={21}/><span><strong><bdi>{state.email?googleAccountLabel(person,slot,state.email):slot==="primary"?t("حساب Google اصلی","Primary Google account"):t("حساب Google دیگر من","My other Google account")}</bdi></strong><small>{state.loading?t("در حال بررسی وضعیت…","Checking status…"):state.stale?t("وضعیت تازه دریافت نشد؛ جزئیات را باز کنید.","The latest status is unavailable; open the details."):state.status==="reconnect_required"?t("نیاز به تأیید دوبارهٔ Google","Google permission needs renewal"):state.connected?t("مجوز ثبت شده؛ برای بررسی جزئیات باز کنید.","Permission is saved; open to check the details."):slot==="secondary"?t("اختیاری؛ برای افزودن حساب خودتان باز کنید.","Optional; open to add another account of your own."):t("برای اتصال یا بررسی مجوز باز کنید.","Open to connect or check permission.")}</small></span><ChevronLeft size={16}/></button>;})}
              <button type="button" className="tools-account-summary" onClick={()=>{setAutomationTab("telegram");setTab("automation");}}><Bell size={21}/><span><strong>{t("اعلان‌های تلگرام","Telegram notifications")}</strong><small>{data.integrations?.telegram?.connected?(data.integrations.telegram.enabled?t("اتصال ثبت شده؛ اعلان روشن","Connection saved; notifications on"):t("اتصال ثبت شده؛ اعلان خاموش","Connection saved; notifications off")):t("برای دیدن وضعیت و تنظیم اعلان باز کنید.","Open to check status and set up notifications.")}</small></span><ChevronLeft size={16}/></button>
            </div>
            {[googleConnection,secondaryGoogleConnection].some(connection=>connection.state?.status==="reconnect_required")&&<div className="tools-attention" role="status"><TriangleAlert size={19}/><span>{t("یکی از حساب‌های Google به تأیید دوباره نیاز دارد. بخش حساب‌ها را باز کنید و همان حساب را دوباره متصل کنید.","A Google account needs renewed permission. Open accounts and reconnect that same account.")}</span><button type="button" className="secondary" onClick={()=>openToolSection("service-connections")}>{t("بررسی حساب‌ها","Review accounts")}</button></div>}
            <nav className="tools-shortcuts settings-shortcuts" aria-label={t("دسترسی سریع تنظیمات","Settings shortcuts")}><button type="button" className="secondary" onClick={()=>openToolSection("service-connections")}>{t("حساب‌های Google","Google accounts")}</button><button type="button" className="secondary" onClick={()=>openToolSection("email-templates")}>{t("قالب‌های ایمیل","Email templates")}</button><button type="button" className="secondary" onClick={()=>openToolSection("cv-defaults")}>{t("رزومهٔ پیش‌فرض","Default CV")}</button><button type="button" className="secondary" onClick={()=>openToolSection("calendar-documents")}>{t("تقویم و فایل‌ها","Calendar and files")}</button></nav>
            <ToolsSection id="service-connections" title={t("حساب‌های Google","Google accounts")} hint={t("اتصال یا بررسی Gmail، تقویم و Drive هر یک از حساب‌های خودتان.","Connect or check Gmail, Calendar and Drive for each of your own accounts.")} icon={Mail}><div className="settings-connection-grid"><GoogleConnection person={person} connection={googleConnection} notify={notify}/><GoogleConnection person={person} mailbox="secondary" connection={secondaryGoogleConnection} notify={notify}/></div></ToolsSection>
            <ToolsSection id="email-templates" title={t("قالب‌های ایمیل","Email templates")} hint={t("ساخت، ویرایش و انتخاب قالب پیش‌فرض برای نامه‌های همین حساب.","Create, edit and choose this account’s default email template.")} icon={FileText}><EmailTemplateSettings key={person} person={person} notify={notify}/></ToolsSection>
            <ToolsSection id="cv-defaults" title={t("نسخه‌های رزومه و انتخاب پیش‌فرض","CV versions and default")} hint={t("نسخه‌های ذخیره‌شده را ببینید و رزومهٔ مناسب ارسال را انتخاب کنید.","Review saved versions and choose the CV to use for applications.")} icon={GraduationCap}><CVVersions key={person} person={person} notify={notify}/></ToolsSection>
            <ToolsSection id="correspondence-policy" title={t("ترجیح ارسال ایمیل","Email sending preference")} hint={t("روش پیشنهادی مکاتبه؛ هر ارسال همچنان به شرایط و تأیید مربوط به خودش نیاز دارد.","Your preferred workflow; every send still needs its own checks and approval.")} icon={ShieldCheck}>
              <section className="panel">
                <h3>سیاست مکاتبات</h3>
                <label className="policy">
                  <input
                    type="radio"
                    name="policy"
                    disabled={policySaving}
                    checked={policy === "approval_required"}
                    onChange={() => setPolicy("approval_required")}
                  />
                  <span>
                    <strong>تأیید پیش از ارسال</strong>
                    <small>فرصت‌ها اعلام شوند؛ تصمیم ارسال با شما باشد.</small>
                  </span>
                </label>
                <label className="policy">
                  <input
                    type="radio"
                    name="policy"
                    disabled={policySaving}
                    checked={policy === "auto_after_connection"}
                    onChange={() => setPolicy("auto_after_connection")}
                  />
                  <span>
                    <strong>{t("ترجیح استفاده از قالب پیش‌فرض","Prefer the default template")}</strong>
                    <small>{t("قالب را هنگام بازبینی انتخاب کنید. ارسال هر ایمیل به تأیید شما نیاز دارد.","Choose a template when reviewing the application. Each email needs your approval.")}</small>
                  </span>
                </label>
                <button
                  type="button"
                  className="primary"
                  disabled={policySaving}
                  onClick={async () => {
                    if(policySaving)return;
                    setPolicySaving(true);
                    try {
                      await api("settings?profile=" + person, {
                        method: "PUT",
                        body: JSON.stringify({emailPolicy:policy}),
                      });
                      if(isCurrent())notify(t("ترجیح مکاتبه ذخیره شد.","Correspondence preference saved."));
                    } catch (e) {
                      if(isCurrent())notify(t("تأیید ذخیره از سرور نرسید. ترجیح را دوباره بررسی کنید.","The server did not confirm the save. Check the preference again.")+(e.status?' ('+e.status+')':''));
                    } finally {
                      if(isCurrent())setPolicySaving(false);
                    }
                  }}
                >
                  {policySaving?t("در حال ذخیره…","Saving…"):t("ذخیرهٔ ترجیح","Save preference")} <Check size={17} />
                </button>
                <div className="agent-note">
                  {cloud
                    ? "دسترسی این حساب در سمت سرور و پایگاه داده کنترل می‌شود؛ انتخاب پروفایل دیگر در این نما فعال نیست."
                    : "تعویض پروفایل در نسخهٔ محلی، احراز هویت نیست. پیش از انتشار داده‌های خصوصی، ورود امن و کنترل دسترسی باید فعال شود."}
                </div>
              </section>
            </ToolsSection>
            <ToolsSection id="calendar-documents" title={t("تقویم، دوره‌ها و فایل‌های من","My calendar and files")} hint={t("برنامه‌های حساب‌های خودتان، مدارک شخصی و ابزارهای Google را مدیریت کنید.","Manage your own calendars, personal documents and Google tools.")} icon={Calendar}><div className="settings-calendar-wide"><CalendarDriveTools key={person+":"+Boolean(googleConnection.state.connected)+":"+(googleConnection.state.email||"")} person={person} notify={notify}/></div></ToolsSection>
            <ToolsSection id="other-account-tools" title={t("تلگرام، جست‌وجو و ابزارهای کمکی","Other account tools")} hint={t("دسترسی به تنظیم اعلان، وضعیت منابع، کمک نگارشی و پشتیبان خصوصی.","Open notification settings, collection status, writing help and private backups.")} icon={Settings}><div className="settings-tool-actions"><button className="secondary" onClick={()=>{setAutomationTab("telegram");setTab("automation");}}>{t("تنظیم اعلان تلگرام","Telegram notification settings")}</button><button className="secondary" onClick={()=>setTab("sources")}>{t("وضعیت و جزئیات منابع","Source status and details")}</button><button className="secondary" onClick={()=>{setAutomationTab("ai");setTab("automation");}}>{t("کمک برای تحلیل و نوشتن","Help with analysis and writing")}</button><button className="secondary" onClick={()=>{setAutomationTab("backup");setTab("automation");}}>{t("پشتیبان اطلاعات من","Back up my information")}</button></div></ToolsSection>
          </ToolsWorkspace>}
          <footer>
            <span>مسیر · فضای یکپارچهٔ مهاجرت پزشکی</span>
            <span>
              ساخته‌شده برای قدم‌های واقعی <span className="dot green" />
            </span>
          </footer>
        </div>
      </main>
      {toast?.scope===toastScope&&<WorkspaceNotice notice={toast} closeLabel={t("بستن اعلان","Dismiss notification")} language={interfaceLanguage} onDismiss={()=>setToast(null)}/>}
      </ManualOutreachProvider>
    </div>
  );
}
function Stat({ icon: Icon, value, title, sub }) {
  return (
    <section className="stat">
      <div className="stat-top">
        <span>{title}</span>
        <Icon size={20} />
      </div>
      <strong>{value}</strong>
      <small>{sub}</small>
    </section>
  );
}
