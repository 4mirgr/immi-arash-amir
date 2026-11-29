import test from 'node:test';
import assert from 'node:assert/strict';
import {gpPreparationFailure} from '../src/gp-preparation-error.mjs';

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
