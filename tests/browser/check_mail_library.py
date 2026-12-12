"""Local-only draft and scheduled mail interactions. No Gmail requests."""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

repo = Path(__file__).resolve().parents[2]
harness = """
import React from 'react';
import {createRoot} from 'react-dom/client';
import {ManualOutreachProvider} from './src/manual-outreach.jsx';
import {MailLibrary} from './src/mail-library.jsx';
import './src/workspace-style.css';
const person=location.search.slice(1);
createRoot(document.getElementById('root')).render(<div className="app"><ManualOutreachProvider cloud person={person}><MailLibrary person={person} accounts={{primary:{},secondary:{}}} onDrafts={()=>{}} onCompose={()=>{}}/></ManualOutreachProvider></div>);
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    folder = Path(tmp)
    build = {'stdin': {'contents': harness, 'resolveDir': str(repo), 'loader': 'jsx'},
             'outfile': str(folder/'app.js'), 'bundle': True, 'format': 'esm', 'external':['/fonts/*']}
    subprocess.run(['node','--input-type=module','-e','import {build} from "esbuild";await build('+json.dumps(build)+');'],cwd=repo,check=True)
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':390,'height':800})
    page.set_default_timeout(5000)
    writes, errors = [], []
    from datetime import datetime, timedelta, timezone
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    pause=False
    def route(r):
        parsed=urlparse(r.request.url)
        path=parsed.path
        if path=='/':
            return r.fulfill(content_type='text/html',body='<html data-language="en" lang="en" dir="ltr"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>')
        if path in ['/app.css','/app.js']:
            return r.fulfill(path=folder/path[1:])
        if not path.startswith('/api/'):
            return r.fulfill(status=404)
        assert parse_qs(parsed.query)['profile']==[owner]
        if r.request.method=='GET':
            if path=='/api/panel-drafts':
                return r.fulfill(json={'drafts':[draft,dict(draft,id='other',profileId='foreign',subject='Wrong owner')]})
            assert path=='/api/mail-automation/scheduler' and 'details=true' in parsed.query
            if pause:
                return r.fulfill(status=503,json={'error':'storage_daily_read_limit','retryAfterSeconds':180})
            return r.fulfill(json={'profileId':owner,'approvals':[scheduled,dict(scheduled,id='old',status='sent')]})
        v=r.request.post_data_json
        writes.append((path,v))
        if path=='/api/panel-drafts':
            return r.fulfill(json=dict(v,profileId=owner,id=v.get('id','copy'),updatedAt='2026-01-03T00:00:00.000Z',status='draft'))
        if path=='/api/panel-drafts/delete':
            return r.fulfill(json={'deleted':True})
        assert v['approvalId']==scheduled['id'] and v['expectedSendAfter']==scheduled['sendAfter']
        if path.endswith('/reschedule'):
            assert v['confirmSend'] and v['sendAfter']!=scheduled['sendAfter']
            scheduled.update(sendAfter=v['sendAfter'])
            return r.fulfill(json=dict(id=scheduled['id'],sendAfter=v['sendAfter'],status='approved'))
        assert path.endswith('/cancel')
        return r.fulfill(json=dict(id=scheduled['id'],status='cancelled'))

    page.route('**/*',route)
    def click(name):
        page.get_by_role('button',name=name,exact=True).click()
    for owner,width in [('arash',390),('amir',1280)]:
        writes.clear()
        draft=dict(profileId=owner,id='d1',subject='Draft',mailbox='secondary',body='Editable',status='draft',to=['mail@example.invalid'],updatedAt='2026-01-01T00:00:00.000Z')
        when=(datetime.now(timezone.utc)+timedelta(hours=2)).isoformat()
        scheduled=dict(id='q1',mailbox='primary',recipient='test@example.invalid',subject='Test',body='Scheduled text',coverLetter='My cover',status='approved',sendAfter=when)
        page.set_viewport_size({'width':width,'height':850})
        page.goto('http://localhost/?'+owner)
        expect(page.locator('.library-card')).to_have_count(1)
        click('Edit')
        page.locator('.library-edit textarea').fill('New text')
        click('Save changes')
        expect(page.locator('.library-edit')).to_have_count(0)
        assert writes[0][1]['body']=='New text' and writes[0][1]['updatedAt']==draft['updatedAt']
        click('Delete')
        expect(page.locator('.library-card')).to_have_count(0)
        page.locator('.library-tabs button').nth(1).click()
        expect(page.locator('.library-card')).to_have_count(1)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        click('Change time')
        click('In 30 min')
        click('Confirm time change')
        expect(page.locator('dialog[open]')).to_have_count(0)
        click('Stop & edit')
        expect(page.locator('.library-edit textarea').first).to_have_value('Scheduled text')
        expect(page.locator('.library-edit textarea').last).to_have_value('My cover')
        assert [w[0].split('/')[-1] for w in writes]==['panel-drafts','delete','reschedule','panel-drafts','cancel']
        assert not errors,errors
    pause=True
    writes.clear()
    page.reload()
    expect(page.get_by_text('Scheduling is paused.',exact=False)).to_be_visible()
    expect(page.get_by_role('button',name='Copy body for Gmail')).to_be_visible()
    click('Edit')
    page.locator('.library-edit textarea').fill('Still editable')
    click('Save changes')
    expect(page.locator('.library-edit')).to_have_count(0)
    assert [w[0] for w in writes]==['/api/panel-drafts']
    assert not errors,errors
    browser.close()
    print('PASS: owner-only library, editing, deletion, rescheduling and conversion without sending.')
