"""Operations status failures retain only same-owner last known information.

All service responses are synthetic. No provider verification or mutation runs.
Run: python tests/browser/check_operations_status_continuity.py
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import json
import shutil
import subprocess
import tempfile
import threading

from playwright.sync_api import expect, sync_playwright

REPO=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='operations-continuity-') as work:
    root=Path(work)
    harness="""
import React,{useState} from 'REPO/node_modules/react/index.js';
import {createRoot} from 'REPO/node_modules/react-dom/client.js';
import {OperationsPanel} from 'REPO/src/operations-panel.jsx';
import {LanguageControl} from 'REPO/src/language-control.jsx';
import 'REPO/src/workspace-style.css';
function Harness(){const [person,setPerson]=useState('arash');window.__owner=setPerson;return <div className="app arash-workspace" style={{display:'block'}}><div className="page" style={{maxWidth:1000,margin:'auto',padding:16}}><LanguageControl personId={person}/><OperationsPanel person={person}/></div></div>};
createRoot(document.getElementById('root')).render(<Harness/>);
""".replace('REPO',REPO.as_posix())
    build={'stdin':{'contents':harness,'resolveDir':str(REPO),'sourcefile':'operations-continuity.jsx','loader':'jsx'},'outfile':str(root/'app.js'),'bundle':True,'format':'esm','external':['/fonts/*'],'logLevel':'silent'}
    subprocess.run(['node','--input-type=module','-e','import {build} from "esbuild";await build('+json.dumps(build)+');'],cwd=REPO,check=True)
    (root/'index.html').write_text('<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="app.css"><div id="root"></div><script type="module" src="app.js"></script></html>')
    shutil.copytree(REPO/'public/fonts',root/'fonts')
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=work))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    modes={'arash':'success','amir':'all503'}
    calls, writes, errors, held = [], [], [], []
    def response(path,owner,mailbox='primary',connected=True):
        if path=='/api/operations/status':return {'profileId':owner,'pending':{'mail':2,'linkedin':1},'membershipGateConfigured':True}
        if path=='/api/google/status':return {'connected':connected,'email':owner+'-'+mailbox+'@example.invalid','configured':True}
        if path=='/api/linkedin/connection':return {'connected':connected}
        if path=='/api/telegram/status':return {'connected':connected,'enabled':True,'webhookRegistered':True}
        raise AssertionError(path)
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
        page=browser.new_page(viewport={'width':1440,'height':1000})
        page.set_default_timeout(7000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        def route(r):
            u=urlparse(r.request.url);q=parse_qs(u.query);owner=q.get('profile',[''])[0];mailbox=q.get('mailbox',['primary'])[0]
            calls.append((r.request.method,u.path,owner,mailbox))
            if r.request.method!='GET':
                writes.append(u.path);r.abort();return
            mode=modes[owner]
            if mode=='hold':held.append((r,response(u.path,owner,mailbox)));return
            if mode=='all503' or mode=='google503' and u.path=='/api/google/status':
                r.fulfill(status=503,json={'error':'temporary_service_failure'});return
            if mode=='malformed' and u.path=='/api/google/status':r.fulfill(json={});return
            if mode=='wrong_owner' and u.path=='/api/google/status':r.fulfill(json={'profileId':'amir','connected':True,'email':'amir-foreign@example.invalid'});return
            r.fulfill(json=response(u.path,owner,mailbox,mode!='disconnected'))
        page.route('**/api/**',route)
        page.goto('http://127.0.0.1:'+str(server.server_port))
        google=page.locator('[data-service=google]')
        secondary=page.locator('[data-service=secondary]')
        ops=page.locator('[data-service=operations]').first
        refresh=page.get_by_role('button',name='تازه‌سازی وضعیت',exact=True)
        expect(google).to_have_attribute('data-freshness','fresh')
        expect(google).to_contain_text('متصل؛ اعتبار مجوز هنگام استفاده بررسی می‌شود')
        expect(page.get_by_text('arash-primary',exact=True)).to_have_count(1)
        last_checked=google.locator('small bdi').inner_text()
        modes['arash']='google503';refresh.click()
        expect(google).to_have_attribute('data-freshness','stale')
        expect(secondary).to_have_attribute('data-freshness','stale')
        expect(ops).to_have_attribute('data-freshness','fresh')
        expect(google).to_contain_text('آخرین وضعیت ثبت‌شده:')
        expect(google).to_contain_text('متصل؛ اعتبار مجوز هنگام استفاده بررسی می‌شود')
        assert 'نیازمند اتصال' not in google.inner_text()
        assert google.locator('small bdi').inner_text()==last_checked
        expect(page.get_by_text('arash-primary',exact=True)).to_have_count(1)
        # A malformed or foreign-owner success response is not a disconnect either.
        for mode in ('malformed','wrong_owner'):
            modes['arash']=mode;refresh.click()
            expect(google).to_have_attribute('data-freshness','stale')
            expect(page.get_by_text('arash-primary',exact=True)).to_have_count(1)
            assert 'amir-foreign' not in page.locator('body').inner_text()
        modes['arash']='all503';refresh.click()
        expect(ops).to_have_attribute('data-freshness','stale')
        details=page.locator('details').last;details.evaluate('(node)=>node.open=true')
        cancel=page.locator('.workspace-disclosure').last.locator('button')
        expect(cancel).to_be_disabled()
        expect(details.locator('input[type=checkbox]')).to_be_disabled()
        # New copy and last-known status stay meaningful when the language changes.
        page.get_by_role('button',name='تغییر زبان رابط به انگلیسی',exact=True).click()
        expect(google).to_contain_text('Last recorded status:')
        expect(google).to_contain_text('Previous information retained; current status is unverified.')
        expect(page.get_by_role('alert')).to_contain_text('this does not mean the connection was disconnected')
        expect(cancel).to_be_disabled()
        for width in (1440,390):
            page.set_viewport_size({'width':width,'height':1000})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        page.get_by_role('button',name='Switch interface to Persian',exact=True).click()
        modes['arash']='success';refresh.click()
        expect(google).to_have_attribute('data-freshness','fresh')
        expect(page.get_by_role('alert')).to_have_count(0)
        # An actual successful disconnected response may replace the old snapshot.
        modes['arash']='disconnected';refresh.click()
        expect(google).to_have_attribute('data-freshness','fresh')
        expect(google).to_contain_text('نیازمند اتصال یا بررسی مجوز')
        assert 'آخرین وضعیت ثبت‌شده:' not in google.inner_text()
        modes['arash']='success';refresh.click()
        expect(google).to_contain_text('متصل؛ اعتبار مجوز هنگام استفاده بررسی می‌شود')
        # Pending responses from the previous Arash epoch cannot revive state
        # after an owner switch, including an Arash -> Amir -> Arash ABA cycle.
        modes['arash']='hold';refresh.click()
        page.wait_for_function("document.querySelector('[data-service=google]')!==null")
        page.wait_for_timeout(80);assert len(held)==5,held
        page.evaluate("window.__owner('amir')")
        expect(google).to_have_attribute('data-freshness','unavailable')
        assert 'arash-primary' not in page.locator('body').inner_text()
        assert 'نیازمند اتصال یا بررسی مجوز' not in google.inner_text()
        modes['arash']='all503';page.evaluate("window.__owner('arash')")
        expect(google).to_have_attribute('data-freshness','unavailable')
        for r,data in held:r.fulfill(json=data)
        held.clear();page.wait_for_timeout(120)
        expect(google).to_have_attribute('data-freshness','unavailable')
        assert 'arash-primary' not in page.locator('body').inner_text()
        expect(cancel).to_be_disabled()
        modes['amir']='success';page.evaluate("window.__owner('amir')")
        expect(google).to_have_attribute('data-freshness','fresh')
        expect(page.get_by_text('amir-primary',exact=True)).to_have_count(1)
        modes['amir']='google503';refresh.click()
        expect(google).to_have_attribute('data-freshness','stale')
        expect(page.get_by_text('amir-primary',exact=True)).to_have_count(1)
        assert 'arash-primary' not in page.locator('body').inner_text()
        assert len(calls)>=25
        assert not writes,writes
        assert not errors,errors
        browser.close()
    server.shutdown()
print('PASS operations status continuity: same-owner stale snapshots, unknown initial state, partial recovery, real disconnect, malformed/foreign discard, owner ABA guard, FA/EN1440/390; GET-only synthetic APIs.')
