"""Real clinic-conversation UI with private scopes, reviewed follow-ups and recovery.

All messages, contacts and identities in this test are synthetic.
Run: python tests/browser/check_clinic_correspondence.py
"""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import json
import copy
import re
import shutil
import subprocess
import tempfile
import threading

from playwright.sync_api import expect, sync_playwright

repo = Path(__file__).resolve().parents[2]
work = tempfile.TemporaryDirectory()
root = Path(work.name)
harness = """
import React,{useState} from 'REPO/node_modules/react/index.js';
import {createRoot} from 'REPO/node_modules/react-dom/client.js';
import {ClinicCorrespondence} from 'REPO/src/clinic-correspondence.jsx';
import {ManualOutreachProvider} from 'REPO/src/manual-outreach.jsx';
import 'REPO/src/workspace-style.css';
window.__cacheReads=0;const originalFetch=window.fetch;window.fetch=(...args)=>{if(String(args[0]).includes('clinic-correspondence?'))window.__cacheReads++;return originalFetch(...args);};
function Harness(){const[person,setPerson]=useState('arash'),[draft,setDraft]=useState(null),[reply,setReply]=useState(null),[connectionState,setConnectionState]=useState({connected:true});window.__owner=setPerson;window.__connection=setConnectionState;
 const connection={state:{capabilities:{gmailSend:true},...connectionState,email:person+'@example.invalid'}},secondaryConnection={state:{connected:true,capabilities:{gmailSend:true},email:person+'2@example.invalid'}};
 return <div className={'app '+person+'-workspace'}><main className="main"><ManualOutreachProvider person={person} cloud={true}><ClinicCorrespondence person={person} ownerId={person+'-synthetic-owner'} connection={connection} secondaryConnection={secondaryConnection} onSettings={()=>{window.__settings=(window.__settings||0)+1;}} onReply={setReply} onPrepare={setDraft} notify={()=>{}}/></ManualOutreachProvider><output data-draft>{draft?JSON.stringify(draft):''}</output><output data-reply>{reply?JSON.stringify(reply):''}</output></main></div>;
}createRoot(document.getElementById('root')).render(<Harness/>);
""".replace("REPO", repo.as_posix())
build = {"stdin": {"contents": harness, "resolveDir": str(repo), "sourcefile": "clinic-correspondence.jsx", "loader": "jsx"}, "outfile": str(root / "app.js"), "bundle": True, "format": "esm", "external": ["/fonts/*"], "logLevel": "silent"}
subprocess.run(["node", "--input-type=module", "-e", 'import {build} from "esbuild";await build(' + json.dumps(build) + ');'], cwd=repo, check=True)
(root / "index.html").write_text('<html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="app.css"><style>output{display:block;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}</style><div id="root"></div><script type="module" src="app.js"></script></html>')
shutil.copytree(repo / "public/fonts", root / "fonts")
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()

errors, writes, reads, deferred = [], [], [], []
scenario = "normal"
own_cv = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
queue_id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
queued_followup = None


def response(person, mailbox, suffix=""):
    recipient = person + "-clinic@example.invalid"
    name = person + " " + mailbox + " clinic" + suffix
    item = {"id": "threadWaiting", "threadId": "threadWaiting", "clinicLabel": name, "recipient": recipient, "subject": "Synthetic GP application", "status": "waiting", "lastSentAt": "2026-11-01T10:00:00Z", "lastReceivedAt": None, "signals": {"level1": {"status": "unknown"}, "sponsorship": {"status": "unknown"}, "pesci": {"status": "unknown"}}, "timeline": [{"id": "messageSent", "direction": "sent", "date": "2026-11-01T10:00:00Z", "from": person + "@example.invalid", "to": recipient, "excerpt": "Synthetic clinical application text."}], "followUp": {"eligible": True, "dueAt": "2026-11-08T10:00:00Z", "reason": "follow_up_due"}}
    replied = {**item, "id": "threadReplied", "threadId": "threadReplied", "clinicLabel": name + " replied", "status": "documents_requested", "lastReceivedAt": "2026-11-05T10:00:00Z", "signals": {"level1": {"status": "positive", "excerpt": "Synthetic Level 1 response."}, "sponsorship": {"status": "unknown"}, "pesci": {"status": "unknown"}}, "replyMessage": {"id": "messageReceived", "threadId": "threadReplied", "from": recipient, "subject": "Synthetic GP application", "plainBody": "Please send the requested documents."}, "timeline": item["timeline"] + [{"id": "messageReceived", "direction": "received", "date": "2026-11-05T10:00:00Z", "from": recipient, "to": person + "@example.invalid", "excerpt": "Please send the requested documents."}], "followUp": {"eligible": False, "dueAt": None, "reason": "reply_received_stop_follow_up"}}
    return {"items": [item, replied], "coverage": {"cachedMessages": 3, "windowLimit": 2000, "limited": False, "reader": {"coverage": "all_mail_progressive_related_threads", "scannedMessageCount": 205, "scannedReceivedCount": 187, "scannedSentCount": 18, "relatedMessageCount": 7, "matchedSentCount": 7, "ignoredLabelCount": 3, "archiveComplete": False, "backfillComplete": False, "pendingMessageCount": 8, "pendingThreadMessageCount": 4, "failedThreadCount": 0, "historyCaughtUp": False, "historyGapRequiresReview": False, "historyRecoveryActive": False, "historyPendingCount": 2, "unreadableMessageCount": 2, "fullReadingComplete": False}}, "automaticSending": False}


def route(request):
    global queued_followup
    parsed = urlparse(request.request.url)
    query = parse_qs(parsed.query)
    person, mailbox = query.get("profile", ["arash"])[0], query.get("mailbox", ["primary"])[0]
    sender = person + ("2" if mailbox == "secondary" else "") + "@example.invalid"
    if parsed.path == "/api/google/manual-outreach/options":
        request.fulfill(json={"account":{"email":sender,"connected":True,"canSend":True},"presets":[],"cvs":[],"signature":{"name":"Synthetic Applicant"}})
        return
    if parsed.path == "/api/cv/versions":
        request.fulfill(json=[{"id": own_cv, "name": "Synthetic approved CV", "version": 1, "profileId": person, "userId": person+"-synthetic-owner", "isDefault": True}, {"id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "name": "Foreign CV", "profileId": "amir", "userId": "other"}])
        return
    if request.request.method == "GET":
        offset = int(query.get("offset", ["0"])[0])
        reads.append((person, mailbox, offset))
        if scenario == "defer" and person == "arash":
            deferred.append((request, response(person, mailbox, " OLD RESPONSE")))
            return
        if scenario == "quota":
            request.fulfill(status=503, json={"error":"storage_daily_read_limit","retryAfterSeconds":720})
            return
        data = response(person, mailbox)
        if scenario == "statuses":
            waiting, reply = data["items"]
            data["items"].extend([
                {**waiting, "id": "future", "threadId": "future", "clinicLabel": "Not due clinic", "followUp": {"eligible": False, "reason": "not_due"}},
                {**reply, "id": "ack", "threadId": "ack", "clinicLabel": "Acknowledging clinic", "status": "acknowledgement"},
                {**reply, "id": "leave", "threadId": "leave", "clinicLabel": "Out of office clinic", "status": "out_of_office"},
                {**reply, "id": "declined", "threadId": "declined", "clinicLabel": "Declining clinic", "status": "rejected", "contactStop": "rejected"},
                {**reply, "id": "stopped", "threadId": "stopped", "clinicLabel": "Do-not-contact clinic", "status": "do_not_contact", "contactStop": "do_not_contact"},
            ])
        if scenario in ["archive_gap", "unreadable_only", "full_complete", "inconsistent_complete"]:
            data["coverage"]["reader"].update({"archiveComplete": True, "backfillComplete": True, "pendingMessageCount": 0, "pendingThreadMessageCount": 0, "historyPendingCount": 0, "historyCaughtUp": True})
            if scenario in ["archive_gap", "inconsistent_complete"]:
                data["coverage"]["reader"].update({"historyGapRequiresReview": True, "historyRecoveryActive": True, "historyCaughtUp": False})
            if scenario == "full_complete":
                data["coverage"]["reader"].update({"fullReadingComplete": True, "unreadableMessageCount": 0})
            if scenario == "inconsistent_complete":
                data["coverage"]["reader"]["fullReadingComplete"] = True
        if scenario == "background_permission":
            data["coverage"]["reader"]["lastError"] = "gmail_read_scope_required"
        if scenario == "background_transient":
            data["coverage"]["activity"] = {"status": "blocked", "code": "gmail_unavailable"}
        if scenario == "pages":
            if offset == 0:
                data["items"] = [{**copy.deepcopy(data["items"][0]), "id": "pageThread" + str(index), "threadId": "pageThread" + str(index), "clinicLabel": "Synthetic page clinic " + str(index)} for index in range(50)]
                data.update({"hasMore": True, "nextOffset": 50})
            else:
                data["items"] = [{**data["items"][0], "id": "olderThread", "threadId": "olderThread", "clinicLabel": "Synthetic older clinic"}]
                data.update({"hasMore": False, "nextOffset": None})
        request.fulfill(json=data)
        return
    writes.append((parsed.path, person, mailbox, request.request.post_data))
    if parsed.path.endswith("/sync"):
        assert request.request.post_data == "{}"
        if scenario == "failure":
            request.fulfill(status=503, json={"error": "gmail_unavailable"})
            return
        request.fulfill(json={"synced": 2, "providerReads": 5, "moreSent": True})
    elif parsed.path.endswith("/draft"):
        selection = json.loads(request.request.post_data)
        template = selection.get("followUpTemplate", "requirements")
        assert selection["threadId"] == "threadWaiting" and template in ["brief", "requirements"]
        request.fulfill(json={"kind": "follow_up", "subject": "Re: Synthetic GP application", "body": "Synthetic " + template + " follow-up for review.", "recipient": person + "-clinic@example.invalid", "threadId": "threadWaiting", "followUpTemplate": template, "followUpContext": {"messageId": "messageSent", "threadId": "threadWaiting", "to": person + "-clinic@example.invalid"}, "replyContext": None, "reviewRequired": True})
    elif parsed.path in ["/api/google/mail/preview", "/api/google/mail/queue"]:
        payload = json.loads(request.request.post_data)
        assert payload["followUpContext"] == {"messageId": "messageSent", "threadId": "threadWaiting", "to": person + "-clinic@example.invalid"}
        assert payload["cvVersionId"] == own_cv
        recipient = {"recipient": payload["followUpContext"]["to"], "replyThreadId": payload["followUpContext"]["threadId"], "subject": payload["subject"], "cvVersionId": payload["cvVersionId"], "attachmentName": "Dr Arash Entezar – CV.pdf"}
        if parsed.path.endswith("/preview"):
            request.fulfill(json={"sender": sender, "recipients": [recipient], "excluded": []})
            return
        assert payload["body"] == "Synthetic reviewed edit."
        queued_followup = {"id": queue_id, "subject": payload["subject"], "status": "queued", "sender": sender, "recipient": recipient["recipient"], "cvVersionId": own_cv, "replyThreadId": "threadWaiting", "reused": False}
        request.fulfill(json={"items": [queued_followup], "excluded": []})
    elif parsed.path.endswith("/dispatch"):
        assert queued_followup and json.loads(request.request.post_data) == {"ids": [queue_id]}
        request.fulfill(json={"items": [{"id": queue_id, "status": "sent", "gmailMessageId": "syntheticReceipt"}]})
    else:
        raise AssertionError("Unexpected mutation: " + parsed.path)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"), args=["--no-sandbox"])
    page = browser.new_page(viewport={"width": 390, "height": 780})
    page.set_default_timeout(6000)
    page.route("**/api/**", route)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.install()
    page.goto("http://127.0.0.1:" + str(server.server_port))
    panel = page.locator(".clinic-correspondence")
    cards = panel.locator(".clinic-conversation")
    expect(cards).to_have_count(2)
    assert not writes, writes
    progress = panel.locator(".clinic-correspondence-coverage")
    progress.locator("summary").click()
    expect(progress.locator('[data-reader-count="all"]')).to_have_text("۲۰۵")
    expect(progress.locator('[data-reader-count="received"]')).to_have_text("۱۸۷")
    expect(progress.locator('[data-reader-count="sent"]')).to_have_text("۱۸")
    expect(progress.locator('[data-reader-state="incomplete"]')).to_contain_text("هنوز تأیید نشده")
    expect(progress).to_contain_text("Spam و Trash")
    progress.locator("summary").click()
    waiting=cards.filter(has_text="منتظر پاسخ")
    replied=cards.filter(has_text="درخواست مدارک")
    expect(cards.first).to_contain_text("درخواست مدارک")
    expect(panel.get_by_role("button", name="نیازمند رسیدگی · ۲", exact=True)).to_be_visible()
    waiting.locator("summary").click()
    expect(waiting.get_by_role("button", name="آماده‌کردن پیگیری برای بازبینی", exact=True)).to_be_visible()
    expect(waiting.get_by_text("اسپانسرشیپ ویزای کار", exact=True)).to_be_visible()
    waiting.get_by_role("button", name="آماده‌کردن پیگیری برای بازبینی", exact=True).click()
    form = waiting.locator(".clinic-follow-up")
    text = form.get_by_role("textbox", name="متن پیگیری", exact=True)
    expect(text).to_have_value("Synthetic brief follow-up for review.")
    expect(form.get_by_role("combobox", name="رزومهٔ پیوست", exact=True)).to_have_value(own_cv)
    expect(form.locator("option").filter(has_text="Foreign CV")).to_have_count(0)
    assert len(writes) == 1 and writes[0][0].endswith("/draft"), writes
    form.get_by_role("combobox", name="قالب پیگیری", exact=True).select_option("requirements")
    form.get_by_role("button", name="استفاده از قالب انتخاب‌شده", exact=True).click()
    expect(text).to_have_value("Synthetic requirements follow-up for review.")
    form.get_by_role("button", name="بازبینی گیرنده و پیوست", exact=True).click()
    reviewed = form.get_by_role("button", name="تأیید و ارسال پیگیری از Gmail", exact=True)
    expect(reviewed).to_be_visible()
    expect(form.locator(".clinic-follow-up-review")).to_contain_text("Dr Arash Entezar – CV.pdf")
    text.fill("Synthetic reviewed edit.")
    expect(reviewed).to_have_count(0)
    filters = panel.get_by_role("combobox", name="نمایش مکاتبات", exact=True)
    filters.select_option("reply")
    expect(form).to_have_count(0)
    filters.select_option("waiting")
    waiting.locator("summary").click()
    expect(text).to_have_value("Synthetic reviewed edit.")
    form.get_by_role("button", name="بازبینی گیرنده و پیوست", exact=True).click()
    expect(reviewed).to_be_visible()
    assert not [entry for entry in writes if entry[0].endswith(("/queue", "/dispatch"))]
    reviewed.click()
    expect(form.get_by_role("status")).to_contain_text("Gmail ارسال پیگیری را تأیید کرد")
    assert [entry[0] for entry in writes if entry[0].endswith(("/queue", "/dispatch"))] == ["/api/google/mail/queue", "/api/google/mail/dispatch"]
    filters.select_option("all")
    replied.locator("summary").click()
    expect(replied).to_contain_text("مدارک خواسته‌شده را از متن پاسخ استخراج کنید")
    expect(replied.get_by_role("button", name="آماده‌کردن پیگیری برای بازبینی", exact=True)).to_have_count(0)
    replied.get_by_role("button", name="نوشتن پاسخ در همین رشته", exact=True).click()
    expect(page.locator("[data-reply]")).to_contain_text('"id":"messageReceived"')
    replied.get_by_role("button", name="ایمیل تازه به مرکز", exact=True).click()
    manual = page.get_by_role("dialog", name="نوشتن ایمیل", exact=True)
    expect(manual.locator("input[inputmode=email]")).to_have_value("arash-clinic@example.invalid")
    manual.get_by_role("button", name="بستن", exact=True).click()
    assert not [entry for entry in writes if "manual-outreach" in entry[0]]

    scenario = "failure"
    panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True).click()
    expect(panel.get_by_role("alert")).to_contain_text("gmail_unavailable")
    expect(cards).to_have_count(2)
    assert waiting.get_attribute("open") is not None, "Polling discarded the open conversation"
    scenario = "quota"
    page.clock.run_for(300001)
    expect(panel.get_by_role("status").filter(has_text="سهمیهٔ رایگان")).to_be_visible()
    expect(cards).to_have_count(2)
    expect(panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True)).to_be_disabled()
    before_quota = len(reads)
    page.clock.run_for(600000)
    assert len(reads) == before_quota, reads[before_quota:]
    scenario = "normal"
    page.clock.run_for(300001)
    expect(panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True)).to_be_enabled()
    page.evaluate("window.__connection({connected:true,stale:true})")
    expect(cards).to_have_count(2)

    scenario = "background_permission"
    panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True).click()
    warning = panel.locator("[data-background-review-error]")
    expect(warning).to_contain_text("gmail_read_scope_required")
    expect(cards).to_have_count(2)
    warning.get_by_role("button", name="بررسی اتصال همین حساب", exact=True).click()
    assert page.evaluate("window.__settings") == 1
    scenario = "background_transient"
    panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True).click()
    expect(warning).to_contain_text("gmail_unavailable")
    expect(warning.get_by_role("button")).to_have_count(0)
    expect(cards).to_have_count(2)
    scenario = "normal"

    # Finishing the archive cursor must not be presented as full reading while
    # changes need reconciliation or some bodies/links remain unreadable.
    for state in ["archive_gap", "unreadable_only", "inconsistent_complete", "full_complete"]:
        scenario = state
        panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True).click()
        progress.locator("summary").click()
        expect(progress.locator('[data-reader-progress="archive"]')).to_contain_text("به‌تنهایی")
        if state == "full_complete":
            expect(progress.locator('[data-reader-state="complete"]')).to_contain_text("این نوبت تکمیل شد")
            expect(progress.locator('[data-reader-progress="unreadable"]')).to_have_count(0)
        else:
            expect(progress.locator('[data-reader-state="incomplete"]')).to_be_visible()
            expect(progress.locator('[data-reader-progress="unreadable"]')).to_contain_text("ناقص")
            if state in ["archive_gap", "inconsistent_complete"]:
                expect(progress.locator('[data-reader-progress="history"]')).to_contain_text("بازخوانی")
            else:
                expect(progress.locator('[data-reader-progress="history"]')).to_contain_text("تطبیق داده شده‌اند")
        progress.locator("summary").click()
        expect(cards).to_have_count(2)
    scenario = "normal"

    panel.get_by_role("combobox", name="صندوق مکاتبات کلینیک‌ها", exact=True).select_option("secondary")
    expect(cards.first.locator("summary strong")).to_have_text("arash secondary clinic replied")
    waiting.locator("summary").click()
    waiting.get_by_role("button", name="آماده‌کردن پیگیری برای بازبینی", exact=True).click()
    expect(waiting.locator(".clinic-follow-up")).to_be_visible()
    assert writes[-1][2] == "secondary"

    # A delayed response cannot repopulate another owner's workspace or a later
    # visit to the original owner with the same scope values.
    scenario = "defer"
    panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True).click()
    page.wait_for_function("document.querySelector('.clinic-correspondence-heading button').disabled")
    page.evaluate("window.__owner('amir')")
    expect(cards.first.locator("summary strong")).to_have_text("amir primary clinic replied")
    scenario = "normal"
    page.evaluate("window.__owner('arash')")
    expect(cards.first.locator("summary strong")).to_have_text("arash secondary clinic replied")
    for request, data in deferred:
        request.fulfill(json=data)
    expect(panel.get_by_text("OLD RESPONSE", exact=False)).to_have_count(0)

    # Fifty-result requests and explicit older-page loading support display
    # pagination. A cache refresh retains the loaded page rather than reverting
    # to page one while a user is reading an older conversation.
    scenario = "pages"
    panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True).click()
    panel.get_by_label("تعداد نمایش", exact=True).select_option("50")
    expect(cards).to_have_count(50)
    panel.get_by_role("button", name="دریافت ۵۰ رشتهٔ قدیمی‌تر از حافظه", exact=True).click()
    panel.get_by_role("button", name="صفحهٔ بعد", exact=True).click()
    expect(cards).to_have_count(1)
    expect(cards.first.locator("summary strong")).to_have_text("Synthetic older clinic")
    before = len(reads)
    page.clock.run_for(301000)
    page.wait_for_function("window.__cacheReads >= " + str(before + 2))
    page.wait_for_function("!document.querySelector('.clinic-correspondence-heading button').disabled")
    expect(cards.first.locator("summary strong")).to_have_text("Synthetic older clinic")
    assert len(reads) >= before + 2 and reads[-1][2] == 50, reads[before:]
    scenario = "background_permission"
    panel.get_by_role("button", name="خواندن و ادامهٔ بررسی Gmail", exact=True).click()
    expect(cards).to_have_count(2)

    page.evaluate("document.documentElement.lang='en';document.documentElement.dataset.language='en';document.documentElement.dir='ltr';dispatchEvent(new Event('masir-language-change'))")
    expect(panel.get_by_role("heading", name="Clinic conversations, from application to reply", exact=True)).to_be_visible()
    panel.locator(".clinic-correspondence-coverage summary").click()
    expect(progress.locator('[data-reader-count="all"]')).to_have_text("205")
    expect(progress.locator('[data-reader-count="received"]')).to_have_text("187")
    expect(progress.locator('[data-reader-count="sent"]')).to_have_text("18")
    expect(progress).to_contain_text("Inbox, Sent, Archive, Spam and Trash")
    expect(progress).to_contain_text("excluded from follow-up and sending suggestions")
    scenario = "archive_gap"
    panel.get_by_role("button", name="Read and continue the Gmail review", exact=True).click()
    expect(progress.locator('[data-reader-state="incomplete"]')).to_be_visible()
    expect(progress.locator('[data-reader-progress="history"]')).to_contain_text("being read again")
    expect(progress.locator('[data-reader-progress="unreadable"]')).to_contain_text("body/link analysis is incomplete")
    cards.first.locator("summary").click()
    cards.nth(1).locator("summary").click()
    assert not re.search(r'[\u0600-\u06ff]', panel.inner_text()), panel.inner_text()
    for node in panel.locator("[aria-label],input[placeholder]").all():
        assert not re.search(r'[\u0600-\u06ff]', (node.get_attribute("aria-label") or "") + (node.get_attribute("placeholder") or ""))
    assert not page.evaluate("document.documentElement.scrollWidth>innerWidth"), "Mobile overflow"
    scenario = "statuses"
    panel.get_by_role("button", name="Read and continue the Gmail review", exact=True).click()
    expect(cards).to_have_count(7)
    english_filters = panel.get_by_role("combobox", name="Show conversations", exact=True)
    for selected_filter, counts in [("waiting", 2), ("due", 1), ("reply", 1), ("automatic", 2), ("closed", 2)]:
        english_filters.select_option(selected_filter)
        expect(cards).to_have_count(counts)
        if selected_filter in ["automatic", "closed"]:
            cards.first.locator("summary").click()
            expect(cards.first.get_by_role("button", name="Prepare a follow-up for review", exact=True)).to_have_count(0)
    stopped=cards.filter(has_text="Do-not-contact clinic")
    if stopped.get_attribute("open") is None:
        stopped.locator("summary").click()
    expect(stopped.get_by_role("button", name="New email to this centre", exact=True)).to_have_count(0)
    assert len([entry for entry in writes if entry[0].endswith("/dispatch")]) == 1, writes
    assert not errors, errors
    browser.close()
server.shutdown()
print("PASS clinic correspondence: private owner/mailbox recovery, cached coverage, distinct status filters, two inline templates, exact own CV and reviewed synthetic follow-up, and bilingual mobile layout.")
