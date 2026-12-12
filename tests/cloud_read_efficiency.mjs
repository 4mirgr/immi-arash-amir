import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {nextCorrespondenceThread} from '../cloud/google-mail-correspondence-reader.mjs';
import {hasOptionalTable} from '../cloud/optional-table.mjs';

test('thread polling reads the first due index entry, including nulls, without a mailbox-wide sort',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync('cloud/google-mail-correspondence-schema.sql','utf8'));
 const now=1700000000000;
 const add=db.prepare('INSERT INTO google_mail_correspondence_threads(owner_id,google_sub,thread_id,discovered_at,last_checked_at) VALUES(?,?,?,?,?)');
 for(let i=0;i<5000;i++)add.run('owner','sub','fresh'+i,now,now-i);
 add.run('other','sub','foreign',now,null);
 add.run('owner','other','reconnected',now,null);
 const connection={prepare:sql=>({bind:(...args)=>({first(){
  const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(row=>row.detail).join(';');
  assert.match(plan,/SEARCH .* USING INDEX google_mail_correspondence_threads_due/);
  assert.doesNotMatch(plan,/TEMP B-TREE|SCAN /);
  return db.prepare(sql).get(...args);
 }})})};
 const next=()=>nextCorrespondenceThread(connection,'owner','sub',now);
 assert.equal(await next(),null);
 add.run('owner','sub','due',now,now-900000);
 assert.equal((await next()).thread_id,'due');
 add.run('owner','sub','unseen',now,null);
 assert.equal((await next()).thread_id,'unseen');
 db.close();
});
test('optional relation probes do not enumerate sqlite_master and preserve real failures',async()=>{
 const db=new DatabaseSync(':memory:');
 const connection={prepare:sql=>({bind:()=>({first(){
  assert.match(sql,/^SELECT 1 FROM [a-z_]+ LIMIT 0$/);
  return db.prepare(sql).get();
 }})})};
 assert.equal(await hasOptionalTable(connection,'clinic_bank_leads'),false);
 db.exec('CREATE TABLE clinic_bank_leads(id TEXT)');
 assert.equal(await hasOptionalTable(connection,'clinic_bank_leads'),true);
 await assert.rejects(hasOptionalTable(connection,'clinic_bank_leads;'),/unsupported_optional/);
 await assert.rejects(hasOptionalTable({prepare(){throw Error('D1 daily row read limit');}},'clinic_bank_leads'),/D1/);
 db.close();
});
