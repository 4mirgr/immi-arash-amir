"""Confirm draft snapshots and timed sending use different paths. All API calls are synthetic."""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

repo = Path(__file__).resolve().parents[2]
cv = '11111111-1111-4111-8111-111111111111'
preset = '22222222-2222-4222-8222-222222222222'
private = 'mop_' + 'a' * 32
public = 'opp_' + 'b' * 32
sender = 'sender@example.invalid'
contacts = ['manager@example.invalid', 'hr@example.invalid']
subject = 'Synthetic application'
body = 'My CV and cover letter are attached.'
cover = '\n\n'.join(['Dear Practice Manager,', 'My experience.', 'Your practice.', 'What I bring.', 'A call?', 'Kind regards,\nApplicant'])
attachments = [{'name': name + '.pdf', 'hash': 'a' * 64, 'size': 32, 'mimeType': 'application/pdf'} for name in ['CV', 'Cover']]
docs = {'message': {'subject': subject, 'body': body}, 'coverLetter': cover, 'attachments': attachments}
item = {'id': private, 'title': 'GP', 'clinicName': 'Synthetic practice', 'mailbox': 'primary', 'status': 'suggested',
        'bucket': 'ready', 'canPrepare': True, 'unread': False, 'receivedAt': '2026-11-13T01:00:00Z'}
template = 'GP B — Independent practice enquiry'
drafts, approvals, errors = [], [], []


def mock(route):
    path = urlparse(route.request.url).path
    payload = json.loads(route.request.post_data or '{}')
    oid = private if private in path else public
    recipient = payload.get('recipient')
    base = {'opportunityId': oid, 'cvVersionId': cv, 'mailbox': 'primary', 'sender': sender, 'recipient': recipient}
    if path.endswith('/panel-drafts'):
        assert payload['subject'] == subject and payload['cvVersionId'] == cv
        assert payload['body'] == body and payload['coverLetter'] == cover
        assert payload['mailbox'] == 'primary' and len(payload['to']) == 1
        assert 'confirmSend' not in payload and 'reviewHash' not in payload
        drafts.append(payload)
        data = {'profileId': 'arash', 'id': 'mock-' + str(len(drafts)), 'status': 'draft'}
    elif path.endswith('/cv/versions'):
        data = [{'id': cv, 'name': 'CV', 'isDefault': True}]
    elif path.endswith('/presets'):
        data = [{'id': preset, 'name': template, 'isDefault': True}]
    elif path.endswith('/google/status'):
        data = {'connected': True, 'configured': True, 'email': sender, 'capabilities': {'gmailSend': True}}
    elif path.endswith('/mail-opportunities'):
        data = {'items': [item], 'more': False, 'unreadCount': 0}
    elif path.endswith('/prepare'):
        data = {**base, 'readyForReview': True, 'recipients': contacts, 'subject': subject, 'body': cover}
    elif path.endswith('/mail'):
        data = {**base, 'publishedRecipients': contacts, 'scheduling': {'enabled': True, 'modeReady': True, 'sourceEligible': True, 'approvals': []}}
    elif path.endswith('/package'):
        data = {**base, 'profileId': 'arash', 'variant': 'B', 'templateName': template, 'subjects': [subject],
                'body': cover, 'previewBody': cover, 'emailBody': body, 'readyForReview': True, 'missingFields': [],
                'suggestedSelection': {'clinicQuote': 'Synthetic clinic', 'cvQuote': 'Synthetic experience'}}
    elif path.endswith('/preview'):
        data = {**base, **docs, 'readyForReview': True, 'presetId': preset, 'reviewHash': 'review-' + recipient,
                'recipients': [{'recipient': recipient, 'status': 'preview', 'subject': subject, 'cvVersionId': cv,
                                'attachmentName': attachments[0]['name']}], 'dailyLimit': 20, 'reservedToday': 0}
    elif path.endswith('/schedule') and route.request.method == 'GET':
        data = {'enabled': True, 'approvals': []}
    elif path.endswith('/schedule'):
        assert payload['confirmSend'] and payload['reviewHash'] == 'review-' + recipient and payload['sendAfter']
        assert payload['cvVersionId'] == cv and 'generalTemplate' not in payload
        qid = 'queue-' + str(len(approvals))
        approval = {**base, **docs, 'id': f'aaaaaaaa-ffff-4fff-8fff-{len(approvals):012x}', 'status': 'approved',
                    'sendAfter': payload['sendAfter'], 'queueId': qid}
        approvals.append(approval)
        data = {**base, 'id': oid, 'status': 'scheduled', 'sent': False, 'approval': approval, 'attachments': attachments,
                'items': [{**base, 'id': qid, 'subject': subject, 'attachmentName': attachments[0]['name']}]}
    else:
        raise AssertionError(path)
    route.fulfill(json=data)


with tempfile.TemporaryDirectory() as directory, sync_playwright() as browser_tools:
    root = Path(directory)
    harness = """
import React from 'react'
import {createRoot} from 'react-dom/client'
import {MailOpportunities} from './src/mail-opportunities.jsx'
import {OpportunityMail} from './src/opportunity-mail.jsx'
import {OpportunityBulkMail} from './src/opportunity-bulk-mail.jsx'
import './src/workspace-style.css'
const owner={state:{connected:true,email:'sender@example.invalid'}}
const opportunity={id:'opp_'+'b'.repeat(32),title:'Synthetic GP vacancy'}
createRoot(document.getElementById('root')).render(<main>
 {location.search==='?single'?<OpportunityMail person="arash" opportunity={opportunity}/>:<>
 <MailOpportunities person="arash" ownerId="test" connection={owner}/>
 <OpportunityBulkMail person="arash" opportunities={[opportunity]} onClose={()=>{}}/>
 </>}
</main>)
"""
    options = {'stdin': {'contents': harness, 'resolveDir': str(repo), 'loader': 'jsx'}, 'bundle': True, 'format': 'esm',
               'outfile': str(root / 'test.js'), 'external': ['/fonts/*'], 'logLevel': 'silent'}
    subprocess.run(['node', '--input-type=module', '-e', 'import {build} from "esbuild";await build(' + json.dumps(options) + ')'], cwd=repo, check=True)
    browser = browser_tools.chromium.launch(executable_path=shutil.which('chromium'), args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 880})
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(6000)
    page.route('**/*', lambda r: r.fulfill(body='<html dir="rtl" lang="fa"><div id="root"></div></html>'))
    page.route('**/api/**', mock)
    page.goto('http://localhost/')
    page.add_style_tag(path=str(root / 'test.css'))
    page.add_script_tag(path=str(root / 'test.js'), type='module')
    # A Sydney weekday morning that is still in the future in both zones.
    page.clock.set_fixed_time('2026-12-13T21:00:00Z')
    card = page.locator('.mail-opportunity')
    card.locator('header .mail-opportunity-send').click()
    card.locator('.mail-opportunity-review .mail-save-button').click()
    expect(card.locator('.mail-save-control [role=status]')).to_be_visible()
    assert [draft['to'][0] for draft in drafts] == contacts and not approvals
    assert all(draft['kind'] == 'private' and draft['opportunityId'] == private for draft in drafts)
    quick = page.locator('.mail-opportunity-batch .mail-schedule-button')
    expect(quick).to_be_in_viewport()
    quick.click()
    chooser = page.locator('dialog.mail-time-dialog[open]')
    expect(chooser.locator('.mail-time-local')).to_contain_text('تهران')
    expect(chooser.locator('.mail-time-local')).to_contain_text('سیدنی')
    chooser.locator('.mail-time-morning').click()
    expect(chooser.locator('.mail-time-local')).to_contain_text('09:00')
    assert chooser.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
    chooser.locator('.mail-time-custom summary').click()
    expect(chooser.locator('input[type=time]')).to_be_visible()
    page.keyboard.press('Escape')
    expect(chooser).to_have_count(0)
    assert not approvals
    schedule = card.locator('.mail-opportunity-schedule-options')
    schedule.locator('summary').click()
    expect(schedule.locator('button[type=submit]')).to_be_disabled()
    schedule.locator('.mail-opportunity-schedule-confirm input').check()
    schedule.locator('button[type=submit]').click()
    expect(card.locator('.mail-opportunity-schedule-entry')).to_have_count(2)
    assert [record['recipient'] for record in approvals] == contacts
    bulk = page.locator('.opportunity-bulk-mail')
    bulk.get_by_role('button', name='آماده‌کردن نامه‌ها و گیرنده‌ها', exact=True).click()
    bulk.locator('details.bulk-mail-draft').evaluate('el => el.open=true')
    bulk.locator('.bulk-mail-draft > .checkline input').check()
    bulk.get_by_role('button', name='پیش‌نمایش نهایی منتخب‌ها', exact=True).click()
    final = bulk.locator('.bulk-mail-final')
    final.locator('.mail-save-button').click()
    expect(final.locator('.mail-save-control [role=status]')).to_be_visible()
    assert [draft['to'][0] for draft in drafts[2:]] == contacts
    assert all(draft['kind'] == 'public' and draft['opportunityId'] == public for draft in drafts[2:])
    expect(final.locator('.mail-schedule-button')).to_be_disabled()
    final.locator('.checkline input').check()
    page.locator('.send-action-dock-floating .mail-schedule-button').click()
    assert len(approvals) == 2
    page.locator('dialog[open] .mail-time-confirm').click()
    expect(bulk.locator('.bulk-mail-results p')).to_have_count(2)
    assert [record['recipient'] for record in approvals[2:]] == contacts
    page.set_viewport_size({'width':320,'height':750})
    page.goto('http://localhost/?single')
    page.add_style_tag(path=str(root / 'test.css'))
    page.add_script_tag(path=str(root / 'test.js'), type='module')
    page.locator('.opportunity-mail-actions .secondary').last.wait_for()
    page.locator('.send-action-dock-inline .send-execute-button').click()
    dock = page.locator('.send-action-dock-inline')
    expect(dock.locator('.mail-schedule-button')).to_be_disabled()
    page.locator('.opportunity-mail-review > .checkline input').check()
    dock.locator('.mail-schedule-button').click()
    chooser.locator('.mail-time-morning').click()
    assert len(approvals) == 4
    chooser.locator('.mail-time-confirm').click()
    expect(dock.locator('.send-execute-button')).to_have_attribute('data-delivery-state','scheduled')
    assert len(approvals) == 6 and all(a['sendAfter']=='2026-12-13T22:00:00.000Z' for a in approvals[-2:])
    # A verified database pause ends preview preparation after the first
    # failed recipient. The interface preserves the retry deadline.
    paused_requests = []
    def paused(route):
        paused_requests.append(route.request.url)
        route.fulfill(status=503, json={'error':'storage_daily_read_limit','actionNotStarted':True,'retryAfterSeconds':1800})
    page.route('**/api/opportunities/*/mail/preview**', paused)
    page.reload()
    page.add_style_tag(path=str(root / 'test.css'))
    page.add_script_tag(path=str(root / 'test.js'), type='module')
    page.locator('.opportunity-mail-actions .secondary').last.wait_for()
    dock.locator('.send-execute-button').click()
    expect(page.locator('.opportunity-mail [role=alert]').first).to_contain_text('تهران')
    assert len(paused_requests) == 1 and len(approvals) == 6
    assert not errors, errors
    browser.close()
print('PASS opportunity drafts and confirmed schedules with synthetic private and public recipients.')
