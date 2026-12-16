import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {GP_REVIEWED_SOURCE_DEFINITIONS as defs,normalizeReviewedGpSourceRecords as normalize} from '../cloud/gp-reviewed-source-adapter.mjs';
import {reviewedGpRecruitmentText} from '../cloud/gp-reviewed-recruitment-scope.mjs';
import {readQueuedPage} from '../cloud/public-page-worker.mjs';
import {assessFiveTier} from '../cloud/gp-workflow.mjs';
import {SOURCE_REGISTRY,normalizeSourceRecords,collectRegisteredSources} from '../cloud/source-collectors.mjs';
import {upsertOpportunityBatch} from '../cloud/opportunity-store.mjs';
const active=defs.filter(s=>s.executable),allActive=SOURCE_REGISTRY.filter(s=>s.executable);
const html=body=>'<html><head><title>Synthetic clinic careers</title></head><body>'+body+'</body></html>';
function content(source,negative=false){
 if(source.id==='reviewed-ausdocs-img-network')return html('<h2>General Expressions of Interest</h2><p>General enquiries.</p><p>Tell us about your training and we can discuss employment opportunities in our network.</p><h3>General Practitioner – International Interest</h3><p>Ausdocs Group</p><p>VIEW / APPLY</p><h3>Practice Nurse</h3><a href="mailto:nursing@example.invalid">Apply</a><h3>Career Enquiry</h3><p><a href="mailto:fixture@ausdocsgroup.com.au">fixture@ausdocsgroup.com.au</a></p>');
 if(source.id==='reviewed-rdn-rural-gp-assessment')return html('<p>Unrelated contact unrelated@example.invalid.</p><h1>Apply to Work as a Rural GP</h1><p>Rural Doctors Network (RDN) provides tailored recruitment support to eligible doctors seeking work in rural general practice in New South Wales.</p><p>Historical Programme X.</p><h3>Lodging an assessment application</h3><p>Doctors use our recruitment assessment to discuss suitability, location and practice requirements.</p><h3>More information</h3><p>Contact RDN Recruitment at <a href="mailto:recruitment@example.invalid">recruitment@example.invalid</a>.</p>');
 return html(source.id==='reviewed-hwq-wembley-level1'?'<p>Publisher headquarters email publisher@example.invalid.</p><h2>Position Highlights:</h2><p>General Practitioner opportunity for International Medical Graduates requiring Level 1-2 supervision. AMC Certificate required. Eligibility for RACGP PESCI assessment.</p><h3>Practice Contact Details:</h3><p>Practice: Wembley Rd Medical Centre Contact: Synthetic contact Phone: 07 1234 5678 Email: apply@wrmc.au Website: www.wrmc.au</p><button>APPLY NOW!</button><p>Publisher elsewhere email publisher@example.invalid.</p>':'<h1>General Practitioner employment and training</h1><p>Our practice invites GP enquiries and international medical graduates to discuss the requirements of supervised general practice.</p><p>'+(negative?'We currently do not have any positions for PESCI or Level 1 supervision.':'IMG support may be available, subject to registration requirements.')+'</p><p>Email your CV to <a href="mailto:recruit@example.invalid">our recruitment team</a>.</p>');
}
function fixture(position){
 const db=new DatabaseSync(':memory:');for(const file of ['opportunity-v2-schema.sql','source-registry-schema.sql'])db.exec(readFileSync(new URL('../cloud/'+file,import.meta.url),'utf8'));
 db.prepare("UPDATE source_collector_state SET position=? WHERE id='rotation'").run(position);
 const binding={prepare(sql){return{bind(...args){const st=db.prepare(sql);return{async first(){return st.get(...args)||null;},async all(){return{results:st.all(...args)};},async run(){return{success:true,meta:st.run(...args)};},_run(){return st.run(...args);}};}};},async batch(items){db.exec('BEGIN');try{for(const item of items)item._run();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}};return{db,env:{OPPORTUNITY_DB:binding}};
}
test('only reviewed successful collector HTTP pages activate; unavailable restriction source stays manual',()=>{
 assert.equal(active.length,18);assert.equal(new Set(defs.map(s=>s.id)).size,defs.length);assert.equal(defs.find(s=>s.id==='reviewed-ararat-level1-restriction').executable,false);
 for(const source of defs){assert.equal(new URL(source.feedUrl).protocol,'https:');assert.deepEqual(source.allowedHosts,[new URL(source.feedUrl).hostname]);assert(source.reason);assert.equal(source.evidenceQuotes,undefined);assert.equal(source.publishedContacts,undefined);assert(SOURCE_REGISTRY.some(s=>s.id===source.id));}
});
test('new first-party and workforce pages retain real text, contacts and uncertainty instead of making offers',async()=>{
 const selected=['reviewed-calwell-fmc-gp','reviewed-nqphn-alfa-cairns','reviewed-hellodr-network-eoi','reviewed-spectrum-wa-gp'];
 for(const id of selected){
  const source=defs.find(item=>item.id===id);assert(source?.executable);assert.equal(source.verifiedAt,'2026-11-21');
  const body=html('<h1>General Practitioner recruitment</h1><p>PESCI candidates are strongly encouraged to apply. Visa sponsorship is available for the right candidates.</p><p>Exact Level 1 supervision capacity must be confirmed.</p><p>Closing: 01 December 2026. Registration with AHPRA is required.</p><a href="mailto:apply@example.invalid">Contact recruitment</a>');
  const [row]=await normalizeSourceRecords(source,body);assert.equal(row.kind,source.kind);assert.equal(row.url,source.feedUrl);assert.equal(row.closingAt,null);assert.equal(row.publishedAt,null);
  assert.match(row.fullText,/right candidates/);assert.match(row.fullText,/capacity must be confirmed/);assert.match(row.fullText,/01 December 2026/);assert(row.contactEvidence.some(contact=>contact.value==='apply@example.invalid'));
  assert.equal(row.sponsorship,undefined);assert.equal(row.supervision,undefined);
 }
});
test('GPAP recruitment survives large inert publisher markup without importing hidden promises',()=>{
 const source=defs.find(item=>item.id==='reviewed-gpap-img-program-eoi');
 const body=content(source).replace('</body>','<script type="application/json">'+JSON.stringify({layout:'x'.repeat(1050000),claim:'Level 1 supervision is guaranteed. Hidden contact: invented@example.invalid'})+'</script></body>');
 assert(new TextEncoder().encode(body).length>1000000);
 const [row]=normalize(source,body);
 assert.equal(row.kind,'employment_register');assert.match(row.title,/expression of interest/);
 assert.equal(row.publishedAt,null);assert.equal(row.closingAt,null);assert.equal(row.status,undefined);
 assert.equal(row.supervision,undefined);assert.equal(row.sponsorship,undefined);
 assert.match(row.fullText,/IMG support may be available, subject to registration requirements/);
 assert(!row.fullText.includes('supervision is guaranteed'));assert(!row.fullText.includes('invented@example.invalid'));
 assert(row.contactEvidence.some(contact=>contact.value==='recruit@example.invalid'&&contact.sourceURL===source.feedUrl));
 assert(row.fullText.length<=20000);assert(row.summary.length<=2800);
});
test('reviewed HTML is bounded by the collector byte ceiling, including multibyte markup',()=>{
 const source=defs.find(item=>item.id==='reviewed-gpap-img-program-eoi');
 const shell=content(source).replace('</body>','<script type="application/json"></script></body>');
 const pad=3000000-new TextEncoder().encode(shell).length;
 const body=shell.replace('</script>','x'.repeat(pad)+'</script>');
 assert.equal(new TextEncoder().encode(body).length,3000000);
 assert.equal(normalize(source,body).length,1);
 for(const extra of ['x','é'])assert.throws(()=>normalize(source,body.replace('</script>',extra+'</script>')),e=>e.code==='reviewed_gp_source_body_too_large');
 const multibyte=shell.replace('</script>','é'.repeat(Math.ceil(pad/2)+1)+'</script>');
 assert(multibyte.length<3000000);assert(new TextEncoder().encode(multibyte).length>3000000);
 assert.throws(()=>normalize(source,multibyte),e=>e.code==='reviewed_gp_source_body_too_large');
});
test('dynamic text preserves negative requirements and ignores old research quotes and hidden claims',async()=>{
 const source=active.find(s=>s.id==='reviewed-alba-health-img');const body=content(source,true).replace('</body>','<p hidden>Level 1 supervision is available.</p><script>apply("evil@example.invalid")</script></body>');
 const [row]=await normalizeSourceRecords(source,body);assert.match(row.fullText,/do not have any positions for PESCI or Level 1/);assert(!row.fullText.includes('Level 1 supervision is available'));assert(!row.fullText.includes('evil@example.invalid'));assert(!row.fullText.includes('We can provide support and supervision to eligible'));
 assert.match(row.fullText,/recruit@example.invalid/);assert.equal(row.kind,'employment_register');assert.equal(row.closingAt,null);assert.equal(row.publishedAt,null);assert.equal(row.sponsorship,undefined);
});
test('referral adapter isolates the practice contact and retains AMC/PESCI requirements',()=>{
 const source=active[0],[row]=normalize(source,content(source));assert.match(row.fullText,/AMC Certificate required/);assert.match(row.fullText,/Level 1-2 supervision/);assert.match(row.fullText,/apply@wrmc.au/);assert(!row.fullText.includes('publisher@example.invalid'));assert.equal(row.kind,'vacancy');assert.equal(row.url,source.feedUrl);
 assert.throws(()=>normalize(source,html('General Practitioner jobs with no identifiable current practice section.')),e=>e.code==='reviewed_gp_job_section_missing');
});
test('network pages remain enquiry registers and cannot widen their host or fabricate a current vacancy',()=>{
 for(const source of active.filter(s=>s.kind==='employment_register'&&s.id!=='reviewed-queen-street-img-training')){
  const [row]=normalize({...source,feedUrl:'https://evil.invalid/',allowedHosts:['evil.invalid']},content(source));
  assert.equal(row.kind,'employment_register');assert.equal(row.url,source.feedUrl);assert.match(row.title,/expression of interest/);
  if(source.id==='reviewed-rdn-rural-gp-assessment')assert.deepEqual(row.contactEvidence,[]);
  else assert.equal(row.contactEvidence[0].sourceURL,source.feedUrl);
 }
 assert.throws(()=>normalize({...active[0],id:'unregistered'},content(active[0])));assert.throws(()=>normalize({...active[0],adapter:'other'},content(active[0])));assert.throws(()=>normalize(defs.find(s=>s.id==='reviewed-ararat-level1-restriction'),content(defs.find(s=>s.id==='reviewed-ararat-level1-restriction'))));
 for(const bad of ['Not HTML',html('Access denied'), html('General Practitioner careers — verify you are human. '+ 'This page requires a browser challenge. '.repeat(8)), 'x'.repeat(1000001)])assert.throws(()=>normalize(active[1],bad));
});
test('NSW recruitment assessment excludes older programme text and leaves eligibility open',()=>{
 const source=defs.find(s=>s.id==='reviewed-rdn-rural-gp-assessment');
 const [row]=normalize(source,content(source));
 assert.equal(row.kind,'employment_register');
 assert.match(row.fullText,/recruitment assessment/i);
 assert.doesNotMatch(row.fullText,/Historical Programme X|unrelated@example/);
 assert.equal(row.closingAt,null);
 assert.throws(()=>normalize(source,content(source).replace('Lodging an assessment application','Other services')));
});
test('mixed clinic careers page imports and re-reads only the supervised GP training enquiry',async()=>{
 const source=defs.find(s=>s.id==='reviewed-queen-street-img-training');
 const body=html('<h2>Practice Nurse</h2><p>Current AHPRA registration as a Registered Nurse required.</p><a href="mailto:nursing@example.invalid">Apply</a><h2>Training Doctors — GP Registrars</h2><p>Our training practice provides general practice experience and invites international medical graduates to enquire about GP recruitment and mentorship.</p><p>Supervision available from Level 1 to Level 4</p><a href="mailto:training@example.invalid">Apply / enquire</a><h2>Consulting Rooms for Allied Health</h2><a href="mailto:rental@example.invalid">Enquire</a>');
 const [row]=normalize(source,body);
 assert.equal(row.kind,'employment_register');assert.equal(row.closingAt,null);assert.equal(row.status,undefined);
 assert.deepEqual(row.contactEvidence.map(contact=>contact.value),['training@example.invalid']);
 assert(!/Registered Nurse|Consulting Rooms|nursing@|rental@/.test(row.fullText));
 assert.match(row.fullText,/Level 1 to Level 4/);
 const view=assessFiveTier({...row,fullText:row.fullText.replace(/\s+/g,' ')},'employment');
 assert.equal(view.matrix.find(entry=>entry.id==='level1').status,'potential');
 assert.equal(view.matrix.find(entry=>entry.id==='registration').status,'not_stated');
 assert.equal(view.matrix.find(entry=>entry.id==='sponsorship').status,'not_stated');
 const publicRead='Practice Nurse\nPESCI required\nTraining Doctors — GP Registrars\n'+('General practice training and supervision. '.repeat(5))+'\nSupervision available from Level 1 to Level 4\nSpace available\nNurse registration required';
 assert(!/PESCI required|Nurse registration/.test(reviewedGpRecruitmentText(source.feedUrl,publicRead)));
 assert.equal(reviewedGpRecruitmentText(source.feedUrl,'Generic GP advertisement'),null);
 assert.equal(reviewedGpRecruitmentText('https://another.example.invalid/',publicRead),publicRead);
 const read=await readQueuedPage({id:'queen-street',url:source.feedUrl,country:'AU',data:JSON.stringify({officialBases:source.allowedHosts})},async url=>url.endsWith('/robots.txt')?new Response(null,{status:404}):new Response(body,{headers:{'Content-Type':'text/html'}}));
 assert.equal(read.status,'read');assert(!/Registered Nurse|Consulting Rooms/.test(read.text));
 assert.deepEqual(read.enrichment.contacts.map(contact=>contact.value),['training@example.invalid']);
});
test('explicit expired and unavailable vacancy banners close only the vacancy',()=>{
 const source=defs.find(s=>s.id==='reviewed-calwell-fmc-gp');
 const body=notice=>html('<h1>General Practitioner</h1><p>'+notice+'</p><p>We are recruiting overseas general practitioners for our supervised training program and welcome PESCI applicants.</p>');
 for(const notice of ['This job is no longer available.','This vacancy has expired.','This position is no longer open.'])assert.equal(normalize(source,body(notice))[0].status,'closed');
 assert.equal(normalize(source,body('This website feature is no longer available.'))[0].status,undefined);
});
test('relocated Ausdocs publisher keeps the international enquiry and excludes other postings',async()=>{
 const source=defs.find(s=>s.id==='reviewed-ausdocs-img-network'),body=content(source),[row]=normalize(source,body);
 assert.equal(row.url,'https://ausdocsgroup.com.au/careers/');
 assert.equal(row.kind,'employment_register');
 assert.match(row.fullText,/International Interest/);
 assert(!/Practice Nurse|nursing@/.test(row.fullText));
 const read=await readQueuedPage({id:'ausdocs',url:source.feedUrl,country:'AU',data:JSON.stringify({officialBases:source.allowedHosts})},async url=>url.endsWith('/robots.txt')?new Response(null,{status:404}):new Response(body,{headers:{'Content-Type':'text/html'}}));
 assert.equal(read.status,'read');
 assert.deepEqual(read.enrichment.contacts.map(contact=>contact.value),['fixture@ausdocsgroup.com.au']);
});
test('Ausdocs careers page with embedded postings still imports only its own published GP enquiry',()=>{
 const source=defs.find(s=>s.id==='reviewed-ausdocs-img-network');
 const body=html('<h2>General Expressions of Interest</h2><p>If you’re a General Practitioner, nurse, or experienced medical administration professional, we welcome general expressions of interest.</p><p>Submit your details today and we will discuss future opportunities across our network.</p><iframe title="Ausdocs expressions of interest" src="https://ads.example.invalid/"></iframe><h2>Other roles</h2><p>A separate role offers immediate sponsorship.</p><h3>Career Enquiry</h3><p><a href="mailto:fixture@ausdocsgroup.com.au">fixture@ausdocsgroup.com.au</a></p>');
 const [row]=normalize(source,body);
 assert.equal(row.kind,'employment_register');
 assert.match(row.fullText,/welcome general expressions of interest/);
 assert.doesNotMatch(row.fullText,/sponsorship|other roles|International Interest/i);
 assert.deepEqual(row.contactEvidence.map(contact=>contact.value),['fixture@ausdocsgroup.com.au']);
 assert.throws(()=>normalize(source,body.replace('General Practitioner, nurse, or experienced medical administration professional','nurse or experienced medical administration professional')),/reviewed_gp_job_section_missing/);
});
test('registered rotation obeys robots before body fetch and keeps source/record budgets bounded',async()=>{
 const start=allActive.findIndex(s=>s.id===active[0].id),f=fixture(start),calls=[];
 const receipt=await collectRegisteredSources(f.env,async(url,options)=>{calls.push({url,options});assert.equal(options.redirect,'manual');if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nDisallow: /');throw Error('No feed should be fetched after robots deny');});
 assert.equal(receipt.sourceBudget,3);assert.equal(receipt.recordBudget,100);assert.equal(receipt.sources.length,3);assert.equal(calls.length,3);assert(receipt.sources.every(s=>s.error==='source_robots_blocked'));assert.equal(f.db.prepare('SELECT count(*) n FROM opportunity_editions').get().n,0);
});
test('fresh source pages flow through normal collection while missing HTTP pages never import',async()=>{
 const start=allActive.findIndex(s=>s.id===active[0].id),f=fixture(start),calls=[];
 const receipt=await collectRegisteredSources(f.env,async(url,options)=>{calls.push({url,options});if(url.endsWith('/robots.txt'))return new Response('',{status:404});const source=active.find(s=>s.feedUrl===url);return source.id===active[1].id?new Response('Not found',{status:404}):new Response(content(source),{headers:{etag:'"synthetic"'}});});
 assert.equal(receipt.sources.length,3);assert.equal(receipt.sourceBudget,3);assert.equal(calls.length,6);assert.equal(receipt.imported,2);assert.equal(receipt.sources[1].status,'failed');assert.equal(f.db.prepare('SELECT count(*) n FROM opportunity_editions').get().n,2);
 const rows=f.db.prepare('SELECT data FROM opportunity_editions').all().map(r=>JSON.parse(r.data));assert(rows.every(row=>row.status==='unknown'));assert(rows.some(row=>row.kind==='employment_register'));
});
test('the collector imports a large GPAP page as one uncertain enquiry within existing request budgets',async()=>{
 const source=defs.find(item=>item.id==='reviewed-gpap-img-program-eoi'),start=allActive.findIndex(s=>s.id===source.id),f=fixture(start),calls=[];
 const body=content(source).replace('</body>','<script type="application/json">'+JSON.stringify({layout:'x'.repeat(1050000)})+'</script></body>');
 const receipt=await collectRegisteredSources(f.env,async(url,options)=>{
  calls.push(url);assert.equal(options.redirect,'manual');
  if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nDisallow: /account/');
  return url===source.feedUrl?new Response(body):new Response('Not found',{status:404});
 });
 const own=receipt.sources.find(row=>row.sourceId===source.id);assert.equal(own.status,'updated');assert.equal(own.imported,1);
 assert.equal(receipt.sourceBudget,3);assert.equal(receipt.recordBudget,100);assert(calls.length<=6);
 assert(calls.indexOf('https://www.gpap.com.au/robots.txt')<calls.indexOf(source.feedUrl));
 const rows=f.db.prepare('SELECT status,data FROM opportunity_editions WHERE source_id=?').all(source.id);assert.equal(rows.length,1);assert.equal(rows[0].status,'unknown');
 const row=JSON.parse(rows[0].data);assert.equal(row.kind,'employment_register');assert.equal(row.publishedAt,null);assert.equal(row.closingAt,null);
 assert.match(row.fullText,/subject to registration requirements/);assert(!row.fullText.includes('"layout"'));
});

test('an HTTP 200 closure notice replaces the existing edition status without inventing a deadline',async()=>{
 const source=active.find(s=>s.id==='reviewed-calwell-fmc-gp'),start=allActive.findIndex(s=>s.id===source.id),f=fixture(start);
 let notice='';
 const fetcher=async url=>{
  if(url.endsWith('/robots.txt'))return new Response('User-agent: *');
  if(url!==source.feedUrl)return new Response(null,{status:404});
  return new Response(html('<h1>General Practitioner</h1>'+notice+'<p>We are recruiting overseas general practitioners for our supervised training program and welcome PESCI applicants.</p><form>Apply now</form>'));
 };
 const collect=()=>collectRegisteredSources(f.env,fetcher);
 await collect();
 const edition=f.db.prepare('SELECT id,status,closing_at FROM opportunity_editions WHERE source_id=?');
 const prior=edition.get(source.id);assert.equal(prior.status,'unknown');
 f.db.prepare("UPDATE source_collector_state SET position=? WHERE id='rotation'").run(start);
 f.db.exec('UPDATE registered_source_checks SET next_check_at=0');
 notice='<p>This job has closed. Click here for more jobs.</p>';
 await collect();
 assert.deepEqual(edition.all(source.id).map(row=>({...row})),[{...prior,status:'closed'}]);
 f.db.prepare("UPDATE source_collector_state SET position=? WHERE id='rotation'").run(start);
 f.db.exec('UPDATE registered_source_checks SET next_check_at=0');
 notice='';
 await collect();
 assert.deepEqual(edition.all(source.id).map(row=>({...row})),[{...prior,status:'closed'}]);
 const visible=f.db.prepare("SELECT count(*) n FROM opportunity_editions WHERE source_id=? AND status NOT IN ('closed','source_removed')").get(source.id);
 assert.equal(visible.n,0);
 const [unrelated]=normalize(source,html('<h1>General Practitioner recruitment</h1><p>Vaccination applications are closed, please call reception.</p><p>Our practice is hiring a full-time GP and offers a supervised role for eligible doctors.</p>'));
 assert.equal(unrelated.status,undefined);
 const repostAt=Date.now();
 await upsertOpportunityBatch(f.env.OPPORTUNITY_DB,source,[{...unrelated,publishedAt:new Date(repostAt).toISOString()}],repostAt);
 const editions=edition.all(source.id);
 assert.equal(editions.length,2);
 assert.equal(editions.find(row=>row.id===prior.id)?.status,'closed');
 assert.equal(editions.find(row=>row.id!==prior.id)?.status,'unknown');
});

test('unavailable, redirected, HTML or excessive-delay robots receipts never fetch a page',async()=>{
 const start=allActive.findIndex(s=>s.id===active[0].id);
 for(const response of [()=>new Response('Denied',{status:403}),()=>new Response(null,{status:302,headers:{Location:'https://evil.invalid'}}),()=>new Response('<html>Bot check</html>'),()=>new Response('User-agent: *\nCrawl-delay: 31')]){const f=fixture(start),calls=[];const receipt=await collectRegisteredSources(f.env,async url=>{calls.push(url);assert(url.endsWith('/robots.txt'));return response();});assert.equal(calls.length,3);assert.equal(receipt.imported,0);assert(receipt.sources.every(s=>s.status==='failed'));}
});

test('HWQ Cunnamulla preserves the vacancy reference and conditional overseas terms without claiming a named clinic',()=>{
 const source=active.find(item=>item.id==='reviewed-hwq-cunnamulla-10004352');
 const listing=html('<h1>General Practitioner | VR or Non VR | Cunnamulla QLD (10004352)</h1><p>JOB -10004352</p><p>Brisbane office office@example.invalid</p><h2>Position Highlights</h2><p>General Practitioners are invited to enquire about Level 1 supervision subject to approvals. Visa sponsorship may be available to suitable candidates overseas, subject to eligibility.</p><p>For more information contact recruitment@example.invalid.</p><p>APPLY NOW!</p><p>Unrelated other@example.invalid</p>');
 const [row]=normalize(source,listing);
 assert.match(row.fullText,/subject to eligibility/);
 assert.doesNotMatch(row.fullText,/office@|other@/);
 assert.equal(row.closingAt,null);
 assert.equal(row.supervision,undefined);
 assert.throws(()=>normalize(source,listing.replace('JOB -10004352','JOB -10004353')));
 assert.throws(()=>normalize(source,listing.replace('APPLY NOW!','')));
 assert.equal(normalize(source,listing.replace('APPLY NOW!','This job has expired.'))[0].status,'closed');
});

test('Cairns recognises onshore-only sponsorship context and excludes publisher contacts, including closed copies',()=>{
 const source=active.find(item=>item.id==='reviewed-hwq-cairns-10004270');
 const heading='<h1>General Practitioner | Cairns QLD (10004270)</h1><p>JOB -10004270</p>';
 const ad=html(heading+'<p>Position Highlights</p><p>General Practitioner with Level 1 supervision available. International medical graduates are welcome. Sponsorship opportunities available for the right candidate already residing in Australia.</p><p>APPLY NOW</p><p>Publisher office@example.invalid</p>');
 const [row]=normalize(source,ad);
 assert.doesNotMatch(row.fullText,/office@/);
 assert.equal(assessFiveTier(row).tier,1);
 assert.notEqual(assessFiveTier(normalize(source,ad.replace('already residing in Australia','in Australia or overseas'))[0]).tier,1);
 for(const notice of ['Job has Expired','Job Expired','This job is no longer available.']){
  const [closed]=normalize(source,html(heading+'<h3>'+notice+'</h3>'));
  assert.equal(closed.status,'closed');assert.deepEqual(closed.contactEvidence,[]);
 }
 assert.throws(()=>normalize(source,ad.replace('Cairns','Logan')));
});
test('explicit minimum General Registration outranks attractive supervision wording while alternatives remain visible',()=>{
 const source={country:'AU',title:'General Practitioner',summary:'Level 1 supervision available. International medical graduates are welcome. We offer visa sponsorship.'};
 assert.equal(assessFiveTier({...source,fullText:'Minimum General Registration required.'}).tier,1);
 for(const fullText of ['General Registration preferred.','General registration or limited registration required.','General registration not required.'])assert(assessFiveTier({...source,fullText}).tier>1);
});
test('non-VR supervision in a network enquiry is useful without implying Level 1 or guaranteed visa sponsorship',()=>{
 const source=active.find(item=>item.id==='reviewed-zh-doctors-dpa');
 const [row]=normalize(source,html('<h2>GP recruitment</h2><p>General practice jobs for medical practitioners in our health network.</p><p>Supervision for non-VR and overseas-trained doctors</p><p>Visa sponsorship for eligible GPs only</p>'));
 assert.equal(assessFiveTier(row).tier,3);
 assert.equal(row.kind,'employment_register');
 assert.equal(assessFiveTier({...row,summary:'',fullText:'We cannot provide supervision for overseas-trained doctors.'}).tier,1);
});
