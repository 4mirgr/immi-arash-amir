// ACT primary-health-network public listing only. Detail-page reading is separate;
// a GP card is neither personal eligibility nor a verified supervision offer.
import {visiblePageText,withoutHiddenMarkup} from './public-page-worker.mjs';
const BOARD='https://chnact.org.au/health-professionals/careers/general-practitioner-vacancies';
export const CHN_GP_SOURCE_DEFINITIONS=Object.freeze([Object.freeze({
 id:'act-chn-public-gp',name:'Capital Health Network — ACT public GP vacancies',country:'AU',state:'ACT',trust:'official',profileScope:'both',executable:true,configurationStatus:'executable',verifiedAt:'2026-12-12',adapter:'gp_chn_listing_html',
 portalUrl:BOARD,evidenceUrl:BOARD,feedUrl:BOARD,allowedHosts:Object.freeze(['chnact.org.au']),organizationName:'Capital Health Network (recruitment publisher)',organizationDomain:'chnact.org.au',requiresRobots:true,opportunityType:'job',coverageLimit:'first_public_listing_page_only',
 reason:'Publisher canonical GP listing and explicit empty notice. GP cards retain original title and qualifications for review, including VR positions. Linked detail pages are checked separately.'
})]);
const SOURCE=CHN_GP_SOURCE_DEFINITIONS[0];
export class ChnGpSourceError extends Error{constructor(code){super(code);this.code=code;}}
const fail=code=>{throw new ChnGpSourceError(code);};
const text=html=>visiblePageText(html).text.trim();
function link(value,article){
 let u;try{u=new URL(value,SOURCE.feedUrl);}catch{fail('invalid_chn_job_url');}
 const path=article?/^\/jobs\/[a-z0-9-]+\/?$/:/^\/(?:gp_vacancies\/|health-professionals\/careers\/general-practitioner-vacancies\/)[a-z0-9-]+\/?$/;
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hostname!=='chnact.org.au'||u.search||u.hash||!path.test(u.pathname))fail('invalid_chn_job_url');
 return u;
}
function listedDay(value){
 const m=value.match(/^Date:\s*(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})$/i);
 if(!m)fail('invalid_chn_publication_date');
 const months='January February March April May June July August September October November December'.toLowerCase().split(' '),day=Number(m[1]);
 const date=`${m[3]}-${String(months.indexOf(m[2].toLowerCase())+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
 if(!Number.isFinite(Date.parse(date))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)fail('invalid_chn_publication_date');
 return date; // Published day only, not a claimed exact venue timestamp.
}
export function normalizeChnGpSourceRecords(input,body){
 if(input?.id!==SOURCE.id||input.adapter!==SOURCE.adapter)fail('chn_source_not_registered');
 if(typeof body!=='string'||new TextEncoder().encode(body).length>1000000)fail('chn_source_response_too_large');
 if(!/<html\b/i.test(body)||!/<\/html\s*>/i.test(body))fail('invalid_chn_source_html');
 const overall=visiblePageText(body);
 if(!/Capital Health Network/i.test(body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'')||!/General Practitioner Vacancies/i.test(overall.text)||/verify you are human|access denied|just a moment|sign in to continue/i.test(overall.text.slice(0,1200)))fail('chn_listing_not_readable');
 const main=withoutHiddenMarkup(body).match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1]?.replace(/<(script|style|template|form|nav|noscript|aside|footer)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi,' ');
 if(!main)fail('chn_listing_not_readable');
 const cards=[...main.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
  .filter(([,attrs,card])=>/\bclass=["'][^"']*\blisting-item\b/i.test(card))
  .map(([html,attrs,card])=>({html,attrs,card,article:false}));
 for(const [,list] of main.matchAll(/<section\b[^>]*\sid=["']jobs-list-\d+["'][^>]*>([\s\S]*?)<\/section>/gi)){
  for(const [html,card] of list.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)){
   const heading=card.match(/<h2\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/h2>/i);
   if(!heading)fail('chn_listing_schema_changed');
   cards.push({html,attrs:heading[1],card,article:true,heading:heading[2]});
  }
 }
 if(!cards.length&&/^Sorry, there are no current General Practitioner vacancies at this time\.$/im.test(text(main)))return [];
 if(!cards.length||cards.length>40)fail('chn_listing_schema_changed');
 const rows=[],seen=new Set();
 for(const {html,attrs,card,article,heading}of cards){
  const visible=text(html);if(!visible||!overall.text.includes(visible))continue;
  const title=text(heading??card.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1]??'');
  if(!title||title.length>500)fail('invalid_chn_job_title');
  if(!/\b(?:general practitioner|GP)\b/i.test(title)||/\b(?:nurs(?:e|ing)|practice manager|receptionist|physiotherap)\b/i.test(title))continue;
  const href=attrs.match(/\shref=["']([^"']+)["']/i)?.[1];if(!href)fail('invalid_chn_job_url');
  const url=link(href,article),id=url.pathname.split('/').filter(Boolean).at(-1);
  if(seen.has(id))fail('duplicate_chn_job_identity');seen.add(id);
  let location='',publishedAt=null;
  if(article){
   // CHN links both the heading and the details button to the same job.
   for(const [,target] of card.matchAll(/<a\b[^>]*\shref=["']([^"']+)["']/gi)){
    if(link(target,true).href!==url.href)fail('invalid_chn_job_url');
   }
   // The optional preferred start is not a publication or closing date.
   location=text(card.match(/<dt\b[^>]*>\s*Location:\s*<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/i)?.[1]??'');
  }else{
   const details=[...card.matchAll(/<p\b[^>]*\bclass=["'][^"']*\bdetails-row\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi)].map(([,value])=>text(value));
   const dates=details.filter(value=>/^Date:/i.test(value));if(dates.length!==1)fail('invalid_chn_publication_date');
   publishedAt=listedDay(dates[0]);location=details.find(value=>!/^Date:|^Hours:/i.test(value))||'';
  }
  const organization=title.match(/\s+[–—-]\s+(.+)$/)?.[1]?.trim()||SOURCE.organizationName;
  rows.push({externalId:id,title,url:url.href,country:'AU',state:'ACT',organization,organizationDomain:null,location,city:location,publishedAt,closingAt:null,opportunityType:'job',kind:'vacancy',summary:visible.slice(0,2800),fullText:visible.slice(0,16000)});
 }
 return rows;
}
