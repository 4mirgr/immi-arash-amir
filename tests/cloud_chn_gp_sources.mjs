import test from 'node:test';import assert from 'node:assert/strict';
import {CHN_GP_SOURCE_DEFINITIONS,normalizeChnGpSourceRecords}from'../cloud/chn-gp-source-adapter.mjs';
const source=CHN_GP_SOURCE_DEFINITIONS[0];
const card=({slug='synthetic-gp',title='General Practitioner - Synthetic Practice',date='9 November 2026',attrs='',location='North Canberra - Synthetic Suburb'}={})=>`<a href="https://chnact.org.au/gp_vacancies/${slug}/" ${attrs}><div class="listing-item"><h3>${title}</h3><p class="details-row"><span>Date: ${date}</span></p><p class="details-row"><span>${location}</span></p><p class="details-row"><span>Hours: Negotiable</span></p></div></a>`;
const page=content=>`<html><head><title>Capital Health Network | General Practitioner Vacancies</title></head><body><main><h1>General Practitioner Vacancies</h1>${content}</main><footer>Other clinical jobs not in the listing</footer></body></html>`;
test('source-published cards keep clinic name, date-only publication and unknown closing/supervision',()=>{const rows=normalizeChnGpSourceRecords(source,page(card()));assert.equal(rows.length,1);const a=rows[0];assert.equal(a.organization,'Synthetic Practice');assert.equal(a.organizationDomain,null);assert.equal(a.publishedAt,'2026-11-09');assert.equal(a.closingAt,null);assert.equal(a.state,'ACT');assert.equal(a.kind,'vacancy');assert.equal(a.externalId,'synthetic-gp');assert(!Object.hasOwn(a,'supervision'));assert(!Object.hasOwn(a,'sponsorship'));assert.equal(source.requiresRobots,true);});
test('VR and non-VR roles retain their actual requirements for review while nonmedical cards stay excluded',()=>{const rows=normalizeChnGpSourceRecords(source,page(card({slug:'vr',title:'VR General Practitioner - Example'})+card({slug:'nonvr',title:'Non-VR General Practitioner - Example'})+card({slug:'nurse',title:'Nurse General Practitioner Assistant - Example'})));assert.deepEqual(rows.map(row=>row.externalId),['vr','nonvr']);assert.match(rows[0].fullText,/VR General Practitioner/);});
test('hidden cards and scripts are not source evidence',()=>{const rows=normalizeChnGpSourceRecords(source,page(card({slug:'hidden',attrs:'hidden'})+'<section hidden>'+card({slug:'hidden-parent',title:'General Practitioner - Hidden Unique Practice'})+'</section>'+card({slug:'visible'})+'<script>'+card({slug:'scripted'})+'</script>'));assert.deepEqual(rows.map(x=>x.externalId),['visible']);});
test('malformed dates, foreign hosts, URL credentials, duplicate identities and missing listing fail closed',()=>{for(const html of [page(card({date:'31 February 2026'})),page(card()).replace('https://chnact.org.au/gp_vacancies/','https://evil.example/gp_vacancies/'),page(card()).replace('https://chnact.org.au/gp_vacancies/','https://user@chnact.org.au/gp_vacancies/'),page(card()+card()),page('<p>No parsed cards</p>')])assert.throws(()=>normalizeChnGpSourceRecords(source,html));assert.throws(()=>normalizeChnGpSourceRecords({...source,id:'forged'},page(card())));});
test('migrated canonical ACT page recognizes the explicit publisher empty notice',()=>{
 assert.equal(source.feedUrl,'https://chnact.org.au/health-professionals/careers/general-practitioner-vacancies');
 const notice='Sorry, there are no current General Practitioner vacancies at this time.';
 assert.deepEqual(normalizeChnGpSourceRecords(source,page('<p>'+notice+'</p>')),[]);
 assert.throws(()=>normalizeChnGpSourceRecords(source,page('<p hidden>'+notice+'</p>')));
 assert.throws(()=>normalizeChnGpSourceRecords(source,page('<script>'+JSON.stringify(notice)+'</script>')));
});
const article=(slug,title,withStart=false)=>`<article><div><h2><a href="/jobs/${slug}">${title}</a></h2>
 <dl>${withStart?'<div><dt>Preferred start:</dt><dd>3 December 2026</dd></div>':''}
 <div><dt>Location:</dt><dd>City, (Inner metro) North Canberra</dd></div>
 <div><dt>Hours:</dt><dd>Negotiable</dd></div></dl></div><a href="/jobs/${slug}">See details</a></article>`;
const jobList=cards=>page('<section id="jobs-list-2073">'+cards+'</section>');
test('ACT jobs articles preserve the clinic branch, location and preferred start without inventing publication dates',()=>{
 const first=article('part-time-gp','Part-time General Practitioner (GP) – Example Practice',true);
 const second=article('general-practitioner','General Practitioner – Sample Clinic - South Branch');
 const ignored=article('extra','GP – Other Clinic');
 const rows=normalizeChnGpSourceRecords(source,jobList(first+second+'<section hidden>'+ignored+'</section><script>'+ignored+'</script>'+article('nurse','Practice Nurse at GP – Sample')));
 assert.deepEqual(rows.map(x=>x.organization),['Example Practice','Sample Clinic - South Branch']);
 assert.equal(rows[0].url,'https://chnact.org.au/jobs/part-time-gp');
 assert.equal(rows[0].location,'City, (Inner metro) North Canberra');
 assert.match(rows[0].summary,/Preferred start:\s*3 December 2026/);
 assert.ok(rows.every(x=>x.publishedAt===null&&x.closingAt===null));
});
test('ACT jobs articles reject ambiguous identities, wrong publishers and unrelated article markup',()=>{
 const original=article('gp','General Practitioner – Example');
 for(const html of [jobList(original+original),jobList(original.replace('/jobs/gp','https://foreign.invalid/jobs/gp')),
  jobList(original.replace('/jobs/gp','/jobs/other')),jobList(original.replaceAll('/jobs/gp','/jobs/gp?extra')),
  jobList(original).replace('Capital Health Network','Unknown publisher'),page(original)]){
  assert.throws(()=>normalizeChnGpSourceRecords(source,html));
 }
});
