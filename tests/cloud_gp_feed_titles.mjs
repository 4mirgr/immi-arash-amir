import test from 'node:test';
import assert from 'node:assert/strict';
import {SOURCE_REGISTRY,normalizeSourceRecords} from '../cloud/source-collectors.mjs';

const roles=['GP / VMO','Family Doctor','Rural Generalist','General Practitioners','Primary Care Physician','Family Physician','Medical Officer','GP talent pool'];
const unrelated=['GPA','VMO','General Practice','GP Practice Manager','GP Nurse','GP Assistant','Family Physician Assistant','General Practitioner Liaison Officer','General Practitioner Receptionist','GP Support Officer','Family Doctor Administrator','GP Pharmacist','GP Coordinator','GP Recruitment Consultant','Rural Generalist Physiotherapist','GP Non-Clinical Advisor'];
const titles=[...roles,...unrelated];
const fixtures={
 'people-project-tas-gp':'<html>'+titles.map((title,i)=>`<a class="news-item occupations-gp" id="post-${i+1}" href="https://thepeopleproject.com.au/jobs/synthetic-${i+1}/"><h3>${title}</h3></a>`).join('')+'</html>',
 'ochre-health-public-gp':'<html>'+titles.map((title,i)=>`<article class="article-box"><h3><a href="https://ochrehealth.com.au/gp-jobs/synthetic-${i+1}/">${title}</a></h3></article>`).join('')+'</html>',
 'tas-pageup-759':JSON.stringify(titles.map((Title,i)=>({Title,Id:String(i+1),CategoryList:['Medical']}))),
 'nt-health-public-search':JSON.stringify({success:true,data:titles.map((jobTitle,i)=>({jobTitle,rtfId:i+1,agency:'Department of Health'}))}),
 'rhw-public-gp':JSON.stringify({page:'General Practitioners',count:titles.length,data:titles.map((title,i)=>({title,id:i+1,isPublic:1,address:{countryCode:'AU',state:'WA'},publicDescription:'Synthetic GP practice.'}))}),
 'ntphn-public-gp-rss':'<rss><channel>'+titles.map((title,i)=>`<item><title>${title}</title><link>https://ntphn.org.au/job/synthetic-gp-${i+1}/</link></item>`).join('')+'</channel></rss>',
 'nsw-health-jmo-public-html':'<html>'+titles.map((title,i)=>`<div id="job_list_${i+1}" class="job_list_row"><a class="job_link" href="https://jobs.health.nsw.gov.au/JMO-ex/jobs/synthetic-${i+1}">${title}</a></div>`).join('')+'</html>',
 'qld-smartjobs-medical-html':'<ol class="search-results jobs">'+titles.map((title,i)=>`<li><h3><a href="jncustomsearch.viewFullSingle?in_organid=14904&amp;in_jnCounter=${i+1}"><span class="result-title"><strong>${title}</strong></span></a></h3><div>Synthetic.</div></li>`).join('')+'</ol>'
};
for(const [id,body] of Object.entries(fixtures)){
 test(id+' accepts GP aliases, keeps reserve status and excludes support roles',async()=>{
  const rows=await normalizeSourceRecords(SOURCE_REGISTRY.find(s=>s.id===id),body);
  assert.deepEqual(rows.map(r=>r.title),roles);
  assert.equal(rows.at(-1).kind,'employment_register');
  assert.equal(rows[0].kind,'vacancy');
  assert.equal(rows[0].supervision,undefined);
 });
}
