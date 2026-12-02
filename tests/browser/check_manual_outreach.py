"""Verify the manual composer with fake mailbox and provider routes."""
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

repo = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='aus-manual-outreach-') as work:
    folder = Path(work)
    harness = """
import React from 'REPO/node_modules/react/index.js';
import {createRoot} from 'REPO/node_modules/react-dom/client.js';
import {ManualOutreachButton,ManualOutreachProvider} from 'REPO/src/manual-outreach.jsx';
import 'REPO/src/workspace-style.css';
const targets=[
 {name:'Synthetic Rural Practice',purpose:'employment',recipients:['gp@synthetic.invalid']},
 {name:'Synthetic University',purpose:'research',recipients:['research@synthetic.invalid']},
];
createRoot(document.getElementById('root')).render(<ManualOutreachProvider person="arash" cloud><ManualOutreachButton name="Synthetic clinic without an address" purpose="employment" sourceUrl="https://synthetic.invalid"/><ManualOutreachButton targets={targets}/></ManualOutreachProvider>);
""".replace('REPO', repo.as_posix())
    build = {'stdin': {'contents': harness, 'resolveDir': str(repo), 'sourcefile': 'manual-outreach.jsx', 'loader': 'jsx'}, 'outfile': str(folder/'app.js'), 'bundle': True, 'format': 'esm', 'external': ['/fonts/*'], 'logLevel': 'silent'}
    subprocess.run(['node', '--input-type=module', '-e', 'import {build} from "esbuild";await build('+json.dumps(build)+');'], cwd=repo, check=True)
    (folder/'index.html').write_text('<!doctype html><html lang="en" data-language="en" dir="ltr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="app.css"><div id="root"></div><script type="module" src="app.js"></script></html>')
    shutil.copytree(repo/'public/fonts', folder/'fonts')
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=work))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
        page = browser.new_page(viewport={'width': 390, 'height': 820})
        calls = []
        cv, preset = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

        def fake_api(route):
            endpoint = urlparse(route.request.url)
            mailbox = parse_qs(endpoint.query)['mailbox'][0]
            assert parse_qs(endpoint.query)['profile'] == ['arash']
            sender = mailbox+'@synthetic.invalid'
            action = endpoint.path.rsplit('/',1)[1]
            payload = route.request.post_data_json if route.request.method == 'POST' else {}
            calls.append((action, mailbox, payload))
            if action == 'options':
                route.fulfill(json={'account': {'email': sender, 'connected': True, 'canSend': True}, 'signature': {'name':'Synthetic applicant'}, 'cvs': [{'id': cv, 'name': 'Saved synthetic CV', 'isDefault': True}], 'presets': [{'id':preset,'name':'Saved synthetic letter','subject':'Enquiry to {{clinic}}','body':'Hello from a synthetic template.'}]})
            elif action == 'preview':
                route.fulfill(json={'sender':sender,'recipient':payload['recipient'],'reviewHash':'a'*64,'message':{key:payload[key] for key in ('subject','body')},'cvVersionId':payload.get('cvVersionId'),'attachments':[{'name':'Synthetic CV.pdf'}],**({'coverLetter':payload['coverLetter']} if 'coverLetter' in payload else {})})
            elif action == 'send':
                assert payload['confirmSend'] is True and payload['reviewHash'] == 'a'*64
                route.fulfill(json={'recipient':payload['recipient'],'status':'sent','sent':True,'reused':False})
            else:
                raise AssertionError(action)

        page.route('**/api/google/manual-outreach/**', fake_api)
        page.goto('http://127.0.0.1:'+str(server.server_port))
        page.get_by_role('button', name='Email this centre', exact=True).click()
        modal = page.get_by_role('dialog', name='Write an email')
        expect(modal.get_by_label('Recipient email', exact=True)).to_have_value('')
        expect(modal.get_by_label('CV attachment')).to_have_value(cv)
        expect(modal.get_by_role('button',name='Preview email')).to_be_disabled()
        modal.get_by_label('Recipient email', exact=True).fill('confirmed@synthetic.invalid')
        modal.get_by_label('Email template').select_option(preset)
        expect(modal.get_by_label('Subject', exact=True)).to_have_value('Enquiry to Synthetic clinic without an address')
        modal.get_by_label('Email body', exact=True).fill('Ready, edited and confirmed by the synthetic user.')
        modal.get_by_role('button',name='Preview email').click()
        confirm = modal.get_by_role('checkbox', name='I reviewed the sender, ready recipients, text and attachments.')
        expect(confirm).to_be_visible()
        assert not any(action == 'send' for action, _, _ in calls)
        modal.get_by_label('Gmail sender').select_option('secondary')
        expect(confirm).to_have_count(0)
        modal.get_by_role('button',name='Preview email').click()
        expect(confirm).to_be_visible()
        send = modal.get_by_role('button',name='Confirm and send')
        expect(send).to_be_disabled()
        confirm.check()
        send.click()
        expect(modal.get_by_text('Send results',exact=True)).to_be_visible()
        assert [mailbox for action, mailbox, _ in calls if action == 'send'] == ['secondary']
        assert calls[-1][2]['body'] == 'Ready, edited and confirmed by the synthetic user.'
        modal.get_by_role('button',name='Close',exact=True).last.click()
        page.get_by_role('button',name='Email selected centres',exact=True).click()
        expect(modal.get_by_label('Centre to edit')).to_be_visible()
        modal.get_by_role('button',name='Preview email').click()
        expect(modal.get_by_role('button',name='Confirm and send')).to_contain_text('2')
        expect(modal.get_by_role('button',name='Confirm and send')).to_be_disabled()
        assert [payload['recipient'] for action, _, payload in calls if action == 'preview'][-2:] == ['gp@synthetic.invalid','research@synthetic.invalid']
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        browser.close()
    server.shutdown()
print('PASS manual outreach: blank lead, editable presets, CV, mailbox changes invalidate review, explicit send and separate recipients in a group.')
