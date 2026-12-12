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
import {ManualOutreachButton,ManualOutreachProvider} from './src/manual-outreach.jsx';
import {GoogleSendPanel} from './src/google-send-panel.jsx';
import './src/workspace-style.css';
const restored={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',profileId:'arash',mailbox:'secondary',subject:'Saved subject',body:'Saved content',to:['clinic@example.invalid'],sourceLabel:'Synthetic Practice',cvVersionId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',coverLetter:'Synthetic saved letter.'};
const connection={state:{connected:true,email:'secondary@example.invalid',capabilities:{gmailSend:true}}};
createRoot(document.getElementById('root')).render(<div className="app arash-workspace">
 <ManualOutreachProvider cloud person="arash">
 <ManualOutreachButton label="Resume" initialDraft={restored}/>
 <GoogleSendPanel person="arash" mailbox="secondary" selected={['cl_fake']} connection={connection} subject="Composer" body="Edited" restoredCvId={restored.cvVersionId}/>
 </ManualOutreachProvider></div>);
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
    cv, queue = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    sender, recipient = 'secondary@example.invalid','clinic@example.invalid'
    account = dict(sender=sender,recipient=recipient)
    page.on('pageerror',lambda error:errors.append(str(error)))

    def route(request):
        parsed = urlparse(request.request.url)
        path = parsed.path
        if path=='/':
            return request.fulfill(content_type='text/html',body='<html data-language="en" lang="en" dir="ltr"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>')
        if path in ['/app.css','/app.js']:
            return request.fulfill(path=folder/path[1:])
        if not path.startswith('/api/'):
            return request.fulfill(status=404)
        assert parse_qs(parsed.query)['profile']==['arash']
        if path.startswith('/api/google/'):
            assert parse_qs(parsed.query)['mailbox']==['secondary']
        if request.request.method=='POST':
            value = request.request.post_data_json
            writes.append((path,value))
        cvs=[dict(id=queue,name='Other CV',isDefault=True),dict(id=cv,name='Saved CV')]
        if path.endswith('/cv/versions'):
            return request.fulfill(json=cvs)
        if path.endswith('/google/mail/queue'):
            return request.fulfill(json=dict(items=[dict(account,id='approved',scheduled=True,status='queued',subject='Existing schedule'),dict(account,id='ready',status='queued',subject='Prepared')]))
        if path.endswith('/options'):
            return request.fulfill(json=dict(account=dict(connected=True,canSend=True,email=sender),cvs=cvs,presets=[]))
        if path.endswith('/panel-drafts'):
            return request.fulfill(json=dict(value,profileId='arash',status='draft',updatedAt=1))
        if path.endswith('/preview'):
            return request.fulfill(json=dict(account,reviewHash='a'*64,message=dict(subject=value['subject'],body=value['body']),cvVersionId=cv,coverLetter=value['coverLetter']))
        if path.endswith('/manual-outreach/queue'):
            return request.fulfill(json=dict(account,id=queue,reused=False,status='queued'))
        if path.endswith('/scheduler/queue'):
            return request.fulfill(json=dict(account,mailbox='secondary',status='approved',queueId=value['queueId'],id='approved',sendAfter=value['sendAfter']))
        errors.append(path)
        return request.fulfill(status=404)

    page.route('**/*',route)
    page.goto('http://localhost/')
    expect(page.locator('#send-cv')).to_have_value(cv)
    expect(page.locator('.send-queue-row input').first).to_be_disabled()
    page.get_by_role('button',name='Resume').click()
    modal=page.locator('.manual-outreach-dialog')
    expect(modal.get_by_label('CV attachment')).to_have_value(cv)
    expect(modal.get_by_label('Email body',exact=True)).to_have_value('Saved content')
    modal.get_by_label('Email body',exact=True).fill('Updated content')
    modal.locator('.mail-save-button').click()
    expect(modal.locator('.mail-save-button')).to_have_text('Saved')
    assert len(writes)==1 and writes[0][1]['mailbox']=='secondary' and writes[0][1]['body']=='Updated content'
    assert writes[0][1]['coverLetter']=='Synthetic saved letter.' and 'confirmSend' not in writes[0][1]
    modal.get_by_role('button',name='Preview email').click()
    expect(modal.locator('.mail-schedule-button')).to_be_disabled()
    modal.get_by_role('checkbox',name='I reviewed the sender, ready recipients, text and attachments.').check()
    modal.locator('.mail-schedule-button').click()
    clock=modal.locator('dialog[open]')
    expect(clock.locator('.mail-time-summary')).to_contain_text(recipient)
    assert clock.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
    assert [x[0].split('/')[-1] for x in writes]==['panel-drafts','preview']
    clock.locator('.mail-time-confirm').click()
    expect(modal.locator('[data-status=scheduled]')).to_be_visible()
    assert writes[-1][1]['queueId']==queue and writes[-1][1]['confirmSend']
    modal.get_by_role('button',name='Close',exact=True).last.click()
    page.locator('.send-queue-row input').last.check()
    page.locator('.composer-dock-group .mail-schedule-button').click()
    page.locator('dialog[open] .mail-time-confirm').click()
    expect(page.locator('.send-queue-row input').last).to_be_disabled()
    assert writes[-1][1]['queueId']=='ready'
    assert [x[0].split('/')[-1] for x in writes]==['panel-drafts','preview','queue','queue','queue']
    assert not errors,errors
    browser.close()
print('PASS manual restore, save-only, nested mobile calendar, reviewed schedules and frozen queue selection.')
