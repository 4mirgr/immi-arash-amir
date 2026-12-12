import {isClinicalFeedTitle,isReserveTitle} from './gp-feed-titles.mjs';
// Bounded public recruitment listings. Publisher statements are not personal eligibility.
import {plainJobText} from './job-opportunities.mjs';
import {withoutHiddenMarkup} from './public-page-worker.mjs';
export const RURAL_SOURCE_DEFINITIONS=Object.freeze([
 {id:'rhw-public-gp',name:'Rural Health West public GP vacancies',country:'AU',state:'WA',trust:'official',profileScope:'both',executable:true,configurationStatus:'executable',verifiedAt:'2026-11-03',adapter:'rural_rhw_public',portalUrl:'https://ruralhealthwest.com.au/vacancies/general-practitioners/',evidenceUrl:'https://ruralhealthwest.com.au/vacancies/general-practitioners/',feedUrl:'https://ruralhealthwest.com.au/wp-admin/admin-ajax.php?action=get_jobs&page=1&pageQuery=/vacancies/general-practitioners/',allowedHosts:['ruralhealthwest.com.au'],organizationName:'Rural Health West (recruitment publisher)',organizationDomain:'ruralhealthwest.com.au',opportunityType:'job',coverageLimit:'public_gp_frontend_snapshot_only',reason:'Public GP page embeds an anonymous get_jobs GET in its visible JavaScript. No cookie, login, token, application or candidate endpoint used. Public descriptions only; employer identity, individual eligibility and deadlines remain unverified.'},
 {id:'ntphn-public-gp-rss',name:'Northern Territory PHN public GP recruitment feed',country:'AU',state:'NT',trust:'official',profileScope:'both',executable:true,configurationStatus:'executable',verifiedAt:'2026-11-03',adapter:'rural_ntphn_rss',portalUrl:'https://ntphn.org.au/health-careers/current-opportunities/',evidenceUrl:'https://ntphn.org.au/health-careers/current-opportunities/',feedUrl:'https://ntphn.org.au/?feed=job_feed',allowedHosts:['ntphn.org.au'],organizationName:'Northern Territory PHN (recruitment publisher)',organizationDomain:'ntphn.org.au',opportunityType:'job',coverageLimit:'latest_public_rss_items_only',reason:'Public WordPress Job Manager RSS; latest ten entries, physician/GP title filter. Full public descriptions retained; no wp-json or private application endpoint used. Missing closing dates stay unknown.'},
 {id:'people-project-tas-gp',name:'The People Project Tasmania public GP vacancies',country:'AU',state:'TAS',trust:'official',profileScope:'both',executable:true,configurationStatus:'executable',verifiedAt:'2026-11-03',adapter:'rural_people_html',portalUrl:'https://thepeopleproject.com.au/jobs/',evidenceUrl:'https://thepeopleproject.com.au/jobs/',feedUrl:'https://thepeopleproject.com.au/jobs/',allowedHosts:['thepeopleproject.com.au'],organizationName:'The People Project (recruitment publisher)',organizationDomain:'thepeopleproject.com.au',opportunityType:'job',coverageLimit:'first_public_html_page_only',reason:'HR+ Tasmania redirects to The People Project. Public HTML first-page GP cards only; no FacetWP/private endpoint or automatic pagination. Robots requests ten-second delay, satisfied by multi-hour collection. Cards do not state closing dates.'},
 {id:'ochre-health-public-gp',name:'Ochre Health public GP and rural generalist vacancies',country:'AU',state:'UNKNOWN',trust:'official',profileScope:'both',executable:true,configurationStatus:'executable',verifiedAt:'2026-12-09',adapter:'rural_ochre_html',portalUrl:'https://ochrehealth.com.au/gp-jobs/',evidenceUrl:'https://ochrehealth.com.au/gp-jobs/',feedUrl:'https://ochrehealth.com.au/gp-jobs/',allowedHosts:['ochrehealth.com.au'],organizationName:'Ochre Health',organizationDomain:'ochrehealth.com.au',opportunityType:'job',coverageLimit:'public_employer_board_html_only',requiresRobots:true,reason:'First-party listing cards retain their published location and role scope, including rural GP, VMO, VR and non-VR. No form is submitted. Detail pages provide the actual prerequisites, closing date and contact evidence when published.'}
].map(Object.freeze));
const SOURCES=new Map(RURAL_SOURCE_DEFINITIONS.map(s=>[s.id,s]));
const clinical=/\b(?:general practice (?:registrar|doctor)|medical officers?|medical practitioners?)\b/i;
const excluded=/\b(?:physiotherap|nurs(?:e|ing)|podiatr|psycholog|social worker|administrator|practice manager|receptionist)\b/i;
function fail(code){const e=new Error(code);e.code=code;throw e;}
function url(value,source,pattern){let u;try{u=new URL(value);}catch{fail('invalid_rural_source_url');}if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!source.allowedHosts.includes(u.hostname)||!pattern.test(u.pathname))fail('invalid_rural_source_url');return u;}
const plain=(v,max=16000)=>plainJobText(v,max);
function base(source,id,title,link){return {externalId:String(id),title,url:link,organization:source.organizationName,organizationDomain:source.organizationDomain,state:source.state,country:'AU',opportunityType:'job',kind:isReserveTitle(title)?'employment_register':'vacancy',publishedAt:null,closingAt:null,summary:'',fullText:''};}
function rhw(source,body){let data;try{data=JSON.parse(body);}catch{fail('invalid_rural_source_json');}if(!data||!Array.isArray(data.data)||data.data.length>500||!Number.isInteger(data.count)||data.count!==data.data.length||data.page!=='General Practitioners')fail('invalid_rural_source_schema');const records=[];for(const row of data.data){if(!Number.isSafeInteger(row?.id)||row.id<1||typeof row.title!=='string')fail('invalid_rural_source_identity');if(row.isPublic!==1||row.address?.countryCode!=='AU')continue;const title=plain(row.title,500);if(!isClinicalFeedTitle(title,clinical.test(title))||excluded.test(title))continue;if(!['Western Australia','WA'].includes(row.address?.state))fail('invalid_rural_source_state');const text=plain(row.publicDescription);if(!text)continue;const item=base(source,row.id,title,'https://ruralhealthwest.com.au/vacancies/general-practitioners/?id='+row.id);if(row.dateAdded!=null){if(!Number.isSafeInteger(row.dateAdded)||row.dateAdded<=0||row.dateAdded>8640000000000000)fail('invalid_rural_source_date');item.publishedAt=new Date(row.dateAdded).toISOString();}Object.assign(item,{city:plain(row.address?.city,200),location:plain([row.address?.city,row.correlatedCustomText10,'WA'].filter(Boolean).join(' · '),500),summary:text.slice(0,2500),fullText:text});records.push(item);}return records;}
function xmlField(text,key){const r=text.match(new RegExp('<'+key+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+key+'\\s*>','i'));return r?r[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1'):'';}
function ntphn(source,body){if(/<!DOCTYPE|<!ENTITY/i.test(body)||!/<rss\b/i.test(body)||!/<\/rss\s*>/i.test(body))fail('invalid_rural_source_rss');const entries=[...body.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)];if(!entries.length||entries.length>100)fail('invalid_rural_source_schema');const records=[];for(const [,entry]of entries){const title=plain(xmlField(entry,'title'),500);if(!title)fail('invalid_rural_source_identity');if(!isClinicalFeedTitle(title,clinical.test(title))||excluded.test(title))continue;const u=url(plain(xmlField(entry,'link'),2000),source,/^\/job\/[a-z0-9-]+\/$/);if(u.search)fail('invalid_rural_source_url');const id=u.pathname.match(/-(\d+)\/$/)?.[1];if(!id)fail('invalid_rural_source_identity');const rawDate=plain(xmlField(entry,'pubDate'),100),time=rawDate?Date.parse(rawDate):NaN;if(rawDate&&!Number.isFinite(time))fail('invalid_rural_source_date');const item=base(source,id,title,u.href),fullText=plain(xmlField(entry,'content:encoded'));Object.assign(item,{publishedAt:Number.isFinite(time)?new Date(time).toISOString():null,summary:plain(xmlField(entry,'description'),2500),fullText});records.push(item);}return records;}
function people(source,body){if(!/<html\b/i.test(body)||!/<\/html\s*>/i.test(body))fail('invalid_rural_source_html');const cards=[...body.matchAll(/<a\b([^>]*\bclass=["'][^"']*\bnews-item\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi)];if(!cards.length||cards.length>100)fail('invalid_rural_source_schema');const records=[];for(const [,attrs,card]of cards){const id=attrs.match(/\bid=["']post-(\d+)["']/)?.[1];if(!id)fail('invalid_rural_source_identity');if(!/\boccupations-gp(?:\s|["'-])/.test(attrs))continue;const title=plain(card.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1],500);if(!isClinicalFeedTitle(title,clinical.test(title))||excluded.test(title))continue;const link=attrs.match(/\bhref=["']([^"']+)["']/)?.[1];const u=url(link,source,/^\/jobs\/[a-z0-9-]+\/$/);if(u.search)fail('invalid_rural_source_url');const location=plain(card.match(/<p\b[^>]*class=["'][^"']*\bevent-location\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1],500);const text=plain(card);const item=base(source,id,title,u.href);Object.assign(item,{location,summary:text.slice(0,2500),fullText:text});records.push(item);}return records;}
function ochre(source,body){
 if(!/<html\b/i.test(body)||!/<\/html\s*>/i.test(body))fail('invalid_rural_source_html');
 const markup=withoutHiddenMarkup(body).replace(/<(script|style|template|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ');
 const cards=[...markup.matchAll(/<article\b[^>]*class=["'][^"']*\barticle-box\b[^"']*["'][^>]*>([\s\S]*?)<\/article\s*>/gi)];
 if(!cards.length||cards.length>160)fail('invalid_rural_source_schema');
 const records=new Map();
 for(const [,card] of cards){
  const heading=card.match(/<h3\b[^>]*>\s*<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/h3>/i);
  if(!heading)fail('invalid_rural_source_identity');
  const location=plain(card.match(/<div\b[^>]*class=["'][^"']*\barticle-meta\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1],500).replace(/^Location:\s*/i,'');
  const title=plain(heading[2],500);
  const details=plain(card.split('<ul class="inline">',1)[0],13000);
  if(!isClinicalFeedTitle(title,clinical.test(details)||/\b(?:urgent care clinic|GPs?|general practitioners?|rural generalists?)\b/i.test(details))||excluded.test(title))continue;
  const link=url(heading[1],source,/^\/gp-jobs\/[a-z0-9-]+\/$/);
  if(link.search)fail('invalid_rural_source_url');
  const state=location.match(/(?:^|,\s*)(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)$/i)?.[1].toUpperCase()||title.match(/(?:^|,\s*)(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)\b/)?.[1]||'UNKNOWN';
  const city=location.replace(/,\s*(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)$/i,'');
  const id=link.pathname.split('/')[2]+'-'+state.toLowerCase();
  if(records.has(id))continue;
  records.set(id,{...base(source,id,title,link.href),state,location,city,summary:details.slice(0,2500),fullText:details});
 }
 return [...records.values()];
}
export async function normalizeRuralSourceRecords(input,body){
 const source=SOURCES.get(input?.id);
 if(!source||input.adapter!==source.adapter)fail('rural_source_not_registered');
 if(typeof body!=='string'||new TextEncoder().encode(body).length>3000000)fail('rural_source_body_too_large');
 switch(source.adapter){
  case 'rural_rhw_public':return rhw(source,body);
  case 'rural_ntphn_rss':return ntphn(source,body);
  case 'rural_ochre_html':return ochre(source,body);
  default:return people(source,body);
 }
}
