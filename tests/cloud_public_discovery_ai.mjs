import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {dispatchPublicDiscoveryAI,verifiedSelection} from '../cloud/public-discovery-ai.mjs';
const quote='General practitioners with level 1 supervision requirements may enquire; eligibility is not guaranteed.';
function fixture(){const db=new DatabaseSync(':memory:');for(const file of ['public-page-schema.sql','public-page-enrichment-schema.sql','public-discovery-ai-schema.sql'])db.exec(readFileSync(new URL('../cloud/'+file,import.meta.url),'utf8'));const wrap=sql=>({bind(...args){return {async first(){return db.prepare(sql).get(...args)||null;},async all(){return {results:db.prepare(sql).all(...args)};},run(){return db.prepare(sql).run(...args);}};}});const env={PUBLIC_DISCOVERY_AI_ENABLED:'true',AI_ENABLED:'true',OPPORTUNITY_DB:{prepare:wrap,async batch(items){db.exec('BEGIN');try{for(const item of items)item.run();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}},AI:{async run(model,input){assert(!JSON.stringify(input).includes('private CV'));return {response:JSON.stringify({quotes:[quote]})};}}};Object.defineProperty(env,'GOOGLE_DB',{get(){throw Error('Private DB must not be touched');}});for(let i=1;i<=6;i++){const id='p'+i,at=new Date(Date.now()-i*1000).toISOString();db.prepare("INSERT INTO public_page_queue(id,url,country,profile_scope,data,status,read_at) VALUES(?,?,'AU','both','{}','read',?)").run(id,'https://clinic.edu.au/jobs/'+i,at);db.prepare("INSERT INTO public_page_content(page_id,read_at,status,title,content_type,text,limitations) VALUES(?,?,'read','GP','text/plain',?,'[]')").run(id,at,quote);db.prepare("INSERT INTO public_page_enrichment(page_id,read_at,country,data) VALUES(?,?,'AU','{}')").run(id,at);}return {db,env};}
test('AI accepts only exact public quotes and refuses invented contacts or paraphrased promises',()=>{assert.deepEqual(verifiedSelection(JSON.stringify({quotes:[quote,'Guaranteed sponsorship and acceptance.','invented@email.invalid']}),quote),[quote]);assert.deepEqual(verifiedSelection('not JSON',quote),[]);});
test('public inference uses no private data and hard caps all attempts to four per day',async()=>{const {db,env}=fixture();let calls=0;const original=env.AI.run;env.AI.run=async(...args)=>{calls++;return original(...args);};for(let i=0;i<7;i++)await dispatchPublicDiscoveryAI(env);assert.equal(calls,4);assert.equal(db.prepare('SELECT count(*) n FROM public_discovery_ai_runs').get().n,4);assert.equal(db.prepare("SELECT count(*) n FROM public_page_enrichment WHERE json_extract(data,'$.ai.meaning')='machine_selected_verbatim_quotes_requires_review'").get().n,4);});
test('failed or invented AI output consumes reserved budget without becoming contact facts',async()=>{const {db,env}=fixture();env.AI.run=async()=>({response:JSON.stringify({quotes:['This new contact was invented by the model.']})});const result=await dispatchPublicDiscoveryAI(env);assert.equal(result.budgetReserved,true);assert.equal(db.prepare("SELECT count(*) n FROM public_page_enrichment WHERE json_extract(data,'$.ai') IS NOT NULL").get().n,0);assert.equal(db.prepare("SELECT status FROM public_discovery_ai_runs").get().status,'failed');});
test('a read changed while the model runs cannot receive stale AI evidence',async()=>{const {db,env}=fixture();env.AI.run=async()=>{db.exec("UPDATE public_page_queue SET status='fetch_failed'");return {response:JSON.stringify({quotes:[quote]})};};await dispatchPublicDiscoveryAI(env);assert.equal(db.prepare("SELECT count(*) n FROM public_page_enrichment WHERE json_extract(data,'$.ai') IS NOT NULL").get().n,0);});
test('disabled inference does not read storage or invoke a model',async()=>{const result=await dispatchPublicDiscoveryAI({PUBLIC_DISCOVERY_AI_ENABLED:'false',get OPPORTUNITY_DB(){throw Error();}});assert.deepEqual(result,{enabled:false,processed:0});});

test('after four attempts the public corpus is skipped until the next UTC day',async()=>{
 const {db,env}=fixture(),now=Date.now();
 for(let n=0;n<4;n++)assert.equal((await dispatchPublicDiscoveryAI(env,now)).processed,1);
 // The candidate ranking expression inspects every eligible text using instr.
 // Instrument the SQLite function, without changing production SQL or fixtures.
 let scans=0;
 db.function('instr',(value,phrase)=>{scans++;return value.indexOf(phrase)+1;});
 for(let n=0;n<12;n++)assert.equal((await dispatchPublicDiscoveryAI(env,now)).budgetLimited,true);
 assert.equal(scans,0);
 assert.equal((await dispatchPublicDiscoveryAI(env,now+86400000)).processed,1);
 assert(scans>0);
});
