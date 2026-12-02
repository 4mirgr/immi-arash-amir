import test from 'node:test';
import assert from 'node:assert/strict';
import {gpPreparationFailure,gpPreparationRequest,GP_PREPARATION_TIMEOUT_MS} from '../src/gp-preparation-error.mjs';

test('package server failures identify preparation, preserve privacy and never request Google reconnection',()=>{
 const error=Object.assign(Error('private callback?code=hidden'),{status:500});
 const en=gpPreparationFailure(error,true),fa=gpPreparationFailure(error,false);
 assert.match(en,/application preparation/i);assert.match(en,/gp_preparation_http_500/);
 assert.match(en,/selected CV/);assert.match(en,/no email has been sent/i);
 assert.match(fa,/آماده‌سازی درخواست/);assert.match(fa,/gp_preparation_http_500/);
 assert(!/hidden|callback|reconnect|Google|Gmail/i.test(en+fa));
 assert.match(gpPreparationFailure(Object.assign(Error('unavailable'),{status:503,code:'gp_package_unavailable'}),true),/gp_package_unavailable/);
});
test('network and timeouts are recoverable without replaying a send or hiding typed owner/access failures',()=>{
 assert.match(gpPreparationFailure(new TypeError('Failed to fetch'),true),/gp_preparation_network/);
 assert.match(gpPreparationFailure(new DOMException('expired','TimeoutError'),true),/gp_preparation_timeout/);
 for(const error of [Object.assign(Error('profile_access_denied'),{status:403}),Object.assign(Error('clinic_quote_not_in_current_source'),{status:409}),Object.assign(Error('paused'),{status:503,code:'storage_daily_read_limit'})])assert.equal(gpPreparationFailure(error,true),null);
});
test('preparation has a finite deadline even when its transport ignores abort, with no automatic replay',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let calls=0,requestSignal,finish;
 const pending=gpPreparationRequest(signal=>{calls++;requestSignal=signal;return new Promise(resolve=>{finish=resolve;});});
 const rejected=assert.rejects(pending,error=>error.name==='TimeoutError'&&gpPreparationFailure(error,true).includes('gp_preparation_timeout'));
 await Promise.resolve();assert.equal(calls,1);assert.equal(requestSignal.aborted,false);
 t.mock.timers.tick(GP_PREPARATION_TIMEOUT_MS);await rejected;assert.equal(requestSignal.aborted,true);
 finish({readyForReview:true,privateText:'late synthetic result'});await Promise.resolve();assert.equal(calls,1);
});
test('leaving a preparation scope cancels it and never starts an already-cancelled operation',async()=>{
 const controller=new AbortController();let requestSignal,calls=0;
 const pending=gpPreparationRequest(signal=>{calls++;requestSignal=signal;return new Promise(()=>{});},{signal:controller.signal});
 const rejected=assert.rejects(pending,error=>error.name==='AbortError');await Promise.resolve();controller.abort();await rejected;assert.equal(requestSignal.aborted,true);
 await assert.rejects(()=>gpPreparationRequest(()=>{calls++;},{signal:controller.signal}),error=>error.name==='AbortError');assert.equal(calls,1);
});
test('a completed preparation cleans up its deadline and caller cancellation binding',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const controller=new AbortController();let requestSignal;
 assert.deepEqual(await gpPreparationRequest(signal=>{requestSignal=signal;return {readyForReview:false};},{signal:controller.signal}),{readyForReview:false});
 controller.abort();t.mock.timers.tick(GP_PREPARATION_TIMEOUT_MS);assert.equal(requestSignal.aborted,false);
});
test('preparation preserves typed access errors and only a new explicit call starts another attempt',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let calls=0,requestSignal;const denied=Object.assign(Error('profile_access_denied'),{status:403});
 await assert.rejects(()=>gpPreparationRequest(signal=>{calls++;requestSignal=signal;throw denied;}),error=>error===denied);
 t.mock.timers.tick(GP_PREPARATION_TIMEOUT_MS);assert.equal(calls,1);assert.equal(requestSignal.aborted,false);
 assert.equal(await gpPreparationRequest(()=>{calls++;return 'review required';}),'review required');assert.equal(calls,2);
});
