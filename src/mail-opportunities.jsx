import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Bell,Check,ChevronDown,ExternalLink,FileText,Mail,RefreshCw,Save,Send} from 'lucide-react';
import {api,apiRetryAt,storageDailyReadLimitNotice} from './api';
import {googleAccountLabel} from './google-account-labels.mjs';
import {gpPreparationRequest} from './gp-preparation-error.mjs';
import {interfaceLocale,useInterfaceLanguage} from './interface-locale.mjs';
import {MixedText} from './mixed-text';
import {FloatingSendDock} from './send-action-dock';
import './mail-opportunities.css';

const ID=/^mop_[a-f0-9]{32}$/;
const CV_ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const MAIL_EDIT=/^moedit_[a-f0-9]{32}$/;
const TERMINAL=new Set(['sent','sending','delivery_unknown','queued']);
const LIST_BUCKETS=['ready','general','research'];
const PREVIOUS_DELIVERY={queued:'mail_opportunity_pending_dispatch',sending:'mail_opportunity_pending_dispatch',sent:'mail_opportunity_already_sent',delivery_unknown:'mail_opportunity_delivery_unknown'};
const PERSISTENT_BLOCKS=new Set(['mail_opportunity_already_prepared_or_sent','mail_opportunity_already_sent','mail_opportunity_pending_dispatch','mail_opportunity_delivery_unknown','mail_opportunity_automatic_reply','mail_opportunity_correspondence_reply','suppressed']);
const rows=value=>Array.isArray(value)?value:Array.isArray(value?.versions)?value.versions:[];
const safeURL=value=>{try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}};
const unique=values=>[...new Set(values)];
const reportCode=value=>typeof value==='string'&&/^[a-z][a-z0-9_]{2,79}$/.test(value)?value:null;
const preparationCode=error=>['TimeoutError','AbortError'].includes(error?.name)?'gp_preparation_timeout':reportCode(error?.code)||'mail_opportunity_preview_unavailable';
const inBucket=(item,bucket)=>LIST_BUCKETS.includes(item?.bucket)&&(bucket==='research'||item.bucket===bucket);
const prepareRequest=(path,body)=>gpPreparationRequest(signal=>api(path,{method:'POST',body:JSON.stringify(body),signal}));

/** The URL carries an opaque item ID and mailbox only, never authentication. */
export function readMailOpportunityDeepLink(href){
 try{
  const url=new URL(href),ids=url.searchParams.getAll('mailOpportunity'),id=ids[0],slots=url.searchParams.getAll('mailbox');
  if(ids.length!==1||!ID.test(id||'')||slots.length>1||slots.length===1&&!['primary','secondary'].includes(slots[0]))return {id:null,mailbox:'primary'};
  return {id,mailbox:slots[0]||'primary'};
 }catch{return {id:null,mailbox:'primary'};}
}

const copy={
 needs_contact:['راه تماس مناسب هنوز تأیید نشده است. اصل آگهی را باز کنید؛ ایمیل حدسی ارسال نمی‌شود.','A suitable contact has not been established. Open the source listing; guessed addresses are not used.'],
 needs_evidence:['اطلاعات مرکز برای آماده‌کردن نامهٔ اختصاصی کافی نیست؛ بررسی منبع باید کامل شود.','The clinic information is not sufficient for a tailored letter; the source needs further review.'],
 gp_preparation_timeout:['آماده‌سازی نامه طول کشید. می‌توانید دوباره آن را بررسی کنید.','Preparing the letter took too long. You can try preparing it again.'],
 mail_opportunity_preview_unavailable:['پیش‌نمایش دریافت نشد. اتصال را بررسی کنید و دوباره نامه را بازبینی کنید.','The preview could not be loaded. Check your connection and review the letter again.'],
 mail_opportunity_preview_incomplete:['سرور پیش‌نمایش قابل تأیید برای این گیرنده نداد. یک بار نامه را دوباره بازبینی کنید و اگر تکرار شد کد خطا را بفرستید.','The server did not return a preview that could be approved for this recipient. Review the letter again and report the code if the problem recurs.'],
 mail_opportunity_already_prepared_or_sent:['برای همین گیرنده یک درخواست ثبت شده است. صف ارسال و پوشهٔ ارسال‌شده‌های Gmail را بررسی کنید.','An application is already recorded for this recipient. Check the send queue and Gmail Sent.'],
 mail_opportunity_pending_dispatch:['نامهٔ قبلی به این گیرنده در صف یا در حال ارسال است. وضعیتش را در صف ارسال بررسی کنید.','A previous message to this recipient is queued or being sent. Check the send queue for its status.'],
 mail_opportunity_already_sent:['درخواست قبلی به این گیرنده ارسال شده است. برای دیدن آن پوشهٔ ارسال‌شده‌های Gmail را باز کنید.','A previous application was sent to this recipient. Open Gmail Sent to find it.'],
 mail_opportunity_delivery_unknown:['نتیجهٔ ارسال قبلی روشن نیست. پوشهٔ ارسال‌شده‌های Gmail و صف ارسال را بررسی کنید.','The previous delivery is unconfirmed. Check Gmail Sent and the send queue.'],
 mail_opportunity_automatic_reply:['این پیام پاسخ خودکار به یک درخواست قبلی است. ایمیل اصلی را برای دیدن سابقهٔ مکاتبه باز کنید.','This is an automatic reply to a previous application. Open the source email to see the correspondence.'],
 mail_opportunity_correspondence_reply:['این پیام ادامهٔ یک مکاتبهٔ قبلی است. برای پیگیری، همان رشتهٔ ایمیل را باز کنید.','This message belongs to an existing conversation. Open the original email thread to follow up.'],
 send_result_unknown:['رسید نهایی ارسال دریافت نشد. پیش از هر اقدام پوشهٔ ارسال‌شده‌ها و صف ارسال را بررسی کنید.','No final delivery receipt was received. Check Gmail Sent and the send queue before taking another action.'],
 private_application_reserved_or_quota:['درخواست قبلی یا سقف ارسال مانع ثبت این نامه شد. صف و سقف ارسال امروز را بررسی کنید.','A prior application or the sending limit prevented this message from being queued. Check the queue and today’s usage.'],
 missing_or_invalid_email:['نشانی معتبر برای این گیرنده ثبت نشده است. راه تماس منتشرشدهٔ مرکز را بررسی کنید.','This recipient has no valid address. Check the practice’s published contact details.'],
 mail_opportunity_recipient_unavailable:['گیرنده در اطلاعات فعلی این آگهی تأیید نشده است. پیش‌نمایش را تازه و گیرندهٔ موجود را انتخاب کنید.','The current listing no longer supports this recipient. Refresh the preview and select an available address.'],
 mail_opportunity_recipient_changed:['گیرندهٔ آگهی تغییر کرده است. نامه را دوباره بازبینی کنید.','The listing’s recipient changed. Review the letter again.'],
 mail_opportunity_changed_review_required:['متن، گیرنده یا پیوست تغییر کرده است. نسخهٔ تازه را قبل از ارسال بازبینی کنید.','The message, recipient or attachment has changed. Review the updated version before sending.'],
 mail_opportunity_account_changed:['حساب فرستنده تغییر کرده است. اتصال صندوق انتخاب‌شده را بررسی کنید و پیش‌نمایش تازه بگیرید.','The sending account changed. Check the selected mailbox and request a fresh preview.'],
 blocked_google_connection:['ارسال به دلیل دسترسی Google متوقف شد. اتصال همین صندوق را بررسی کنید.','Google access prevented sending. Check this mailbox’s connection.'],
 blocked_account_changed:['حساب فرستنده با حساب بازبینی‌شده تفاوت دارد. صندوق فرستنده را دوباره انتخاب کنید.','The sending account differs from the reviewed account. Select the sending mailbox again.'],
 mail_opportunity_source_changed:['پیام منبع تغییر کرده است. ایمیل اصلی را باز کنید و پس از همگام‌سازی دوباره بازبینی کنید.','The source email has changed. Open the original and review again after sync.'],
 mail_opportunity_source_removed:['پیام منبع دیگر در صندوق موجود نیست. برای اقدام، مورد تازه‌ای را انتخاب کنید.','The source message is no longer available. Choose a current listing to apply.'],
 mail_opportunity_source_restricted:['شرایط منتشرشده مانع ارسال این درخواست است. شرایط آگهی را در منبع بررسی کنید.','The published requirements block this application. Check the source listing for the conditions.'],
 mail_opportunity_requires_refresh:['منبع آگهی به بررسی تازه نیاز دارد. ایمیل یا آگهی منبع را باز کنید و بعد از همگام‌سازی دوباره بررسی کنید.','The listing source needs a fresh check. Open the original email or listing and review again after sync.'],
 mail_opportunity_draft_not_ready:['پیش‌نویس آمادهٔ ارسال ثبت نشده است. دوباره نامه و رزومهٔ انتخابی را بازبینی کنید.','No ready draft is recorded. Review the letter and selected CV again.'],
 gmail_read_scope_required:['برای بررسی ایمیل منبع، همین صندوق به مجوز خواندن Gmail نیاز دارد.','This mailbox needs Gmail read permission to verify the source email.'],
 gmail_send_consent_required:['مجوز ارسال Gmail برای این صندوق ثبت نشده است. همین حساب را باز کنید و دسترسی ارسال را بررسی کنید.','Gmail sending permission is missing for this mailbox. Open its connection settings and check its send permission.'],
 gmail_scope_or_api_required:['Gmail دسترسی خواندن پیام اصلی را نداد. مجوز خواندن همین صندوق را بررسی کنید.','Gmail did not allow the source message to be read. Check this mailbox’s read permission.'],
 gmail_rate_limited:['Gmail فعلاً درخواست‌های بیشتر نمی‌پذیرد. کمی صبر کنید و پیش‌نمایش را دوباره بگیرید.','Gmail is temporarily limiting requests. Wait briefly and request the preview again.'],
 gmail_unavailable:['پاسخ Gmail برای بررسی پیام اصلی دریافت نشد. کمی بعد دوباره پیش‌نمایش بگیرید.','Gmail did not respond to the source-message check. Request the preview again shortly.'],
 mail_opportunity_contact_requires_refresh:['اعتبار بررسی راه تماس منبع به‌روز نیست. پس از بررسی دوبارهٔ صفحهٔ مرکز، پیش‌نمایش بگیرید.','The source contact check has expired. Request a preview after the practice page has been checked again.'],
 mail_opportunity_draft_changed_review_required:['پیش‌نویس از زمان آخرین بازبینی تغییر کرده است. پیش‌نمایش تازه بگیرید.','The draft has changed since the last review. Request a fresh preview.'],
 owned_cv_required:['رزومهٔ انتخاب‌شده در این حساب در دسترس نیست. یک رزومهٔ دیگر انتخاب کنید.','The selected CV is unavailable in this account. Choose another CV.'],
 cv_not_found:['نسخهٔ رزومه در دسترس نیست. نسخهٔ دیگری را برای پیوست انتخاب کنید.','The CV version is unavailable. Select another attachment version.'],
 gp_application_practice_required:['نام مرکز برای ساخت پیوست کامل نیست. هویت مرکز را در منبع بررسی کنید.','The practice name is incomplete. Check the source before building attachments.'],
 gp_application_signature_invalid:['اطلاعات تماس یا امضای نامه معتبر نیست. بخش تنظیمات نامه را بررسی کنید.','The letter’s contact or signature details are invalid. Check the letter settings.'],
 gp_application_document_missing:['متن رزومه یا کاورلتر برای ساخت پیوست کامل نیست. متن و رزومهٔ انتخابی را بازبینی کنید.','The CV or cover-letter text is incomplete. Review the text and selected CV.'],
 gp_application_pdf_text_unsupported:['در متن رزومه یا کاورلتر نویسه‌ای هست که PDF نمی‌تواند نمایش دهد. متن را اصلاح کنید یا نسخهٔ دیگری انتخاب کنید.','The CV or cover letter contains text unsupported by the PDF renderer. Edit the text or choose another version.'],
 gp_application_documents_too_large:['حجم پیوست‌ها بیش از حد مجاز است. رزومهٔ کوتاه‌تر یا نسخهٔ کم‌حجم‌تر انتخاب کنید.','The attachments are too large. Choose a shorter or smaller CV.'],
 mail_opportunity_bucket_changed:['وضعیت این مورد تغییر کرده است. فهرست را تازه‌سازی کنید.','This item’s status has changed. Refresh the list.'],
 cv_required:['نسخهٔ رزومه را انتخاب کنید تا نامه و پیوست همان نسخه آماده شود.','Select a CV version to prepare the letter and its attachment.'],
 cv_version_required:['نسخهٔ رزومه را انتخاب کنید تا نامه و پیوست همان نسخه آماده شود.','Select a CV version to prepare the letter and its attachment.'],
 select_recipient:['حداقل یک گیرنده را برای این نامه انتخاب کنید.','Select at least one recipient for this letter.'],
 recipient_selection_changed:['گیرندگان تغییر کرده‌اند؛ پیش‌نویس تازه در حال بررسی است.','The recipients have changed; the updated draft needs review.'],
 ready:['پیش‌نویس آمادهٔ بازبینی است.','The draft is ready for review.'],
 source_removed:['این مورد دیگر برای درخواست تازه در دسترس نیست.','This item is no longer available for a new application.'],
 dismissed:['این مورد از پیگیری کنار گذاشته شده است.','This item has been dismissed.'],
 review_changed:['اطلاعات این درخواست تغییر کرده است؛ پیش‌نویس را دوباره بررسی کنید.','This application has changed; review a fresh draft.'],
 mail_opportunity_review_changed:['اطلاعات این درخواست تغییر کرده است؛ پیش‌نویس را دوباره بررسی کنید.','This application has changed; review a fresh draft.'],
 reconnect_required:['اتصال همین صندوق به تأیید دوبارهٔ Google نیاز دارد.','This mailbox needs renewed Google permission.'],
 not_connected:['برای ارسال از این صندوق، حساب Google خودتان را متصل کنید.','Connect your own Google account to send from this mailbox.'],
 gmail_send_scope_required:['مجوز ارسال Gmail برای همین صندوق لازم است.','This mailbox requires Gmail sending permission.'],
 suppressed:['این مخاطب در فهرست عدم ارسال همین حساب است.','This contact is on this account’s suppression list.'],
 daily_quota_reached:['سقف ارسال امروز تکمیل شده است؛ نتیجه‌های فعلی حفظ شده‌اند.','Today’s sending limit has been reached; existing results are preserved.'],
 storage_daily_read_limit:['سهمیهٔ رایگانِ خواندن اطلاعات امروز تمام شده است؛ اطلاعات قبلی حفظ شده‌اند.','Today’s free data-reading allowance has been reached; existing information is preserved.'],
 owner_writing_profile_required:['قالب و اطلاعات نامهٔ همین حساب باید در تنظیمات تکمیل شود.','Complete this account’s letter profile and template in settings.'],
 signature_name_required:['نام صاحب حساب برای امضای نامه کامل نیست.','The account owner’s name is missing from the letter signature.'],
 signature_email_required:['ایمیل تماس در امضای همین حساب باید تکمیل شود.','Complete this account’s contact email in the letter signature.'],
 signature_phone_required:['شمارهٔ تماس در امضای همین حساب باید تکمیل شود.','Complete this account’s phone number in the letter signature.'],
 clinic_name_required:['نام مرکز هنوز از منبع روشن نشده است؛ نامهٔ اختصاصی به آن نیاز دارد.','The clinic name has not been established from the source; it is needed for a tailored letter.'],
 clinic_evidence_required:['اطلاعات قابل استناد از خدمات و شرایط مرکز هنوز کافی نیست.','There is not enough source evidence about the clinic’s services and requirements.'],
 cv_evidence_required:['برای این نامه، اطلاعات مرتبط از نسخهٔ انتخاب‌شدهٔ رزومه کافی نیست.','The selected CV does not provide enough relevant information for this letter.'],
 clinical_cv_evidence_required:['برای توضیح مزیت بالینی شما، سابقهٔ مرتبط در رزومه باید مشخص باشد.','Relevant experience in your CV is needed to explain your clinical contribution.'],
 specific_service_overlap_required:['هنوز ارتباط مشخصی میان خدمات این مرکز و تجربهٔ ثبت‌شدهٔ شما پیدا نشده است.','A specific link between this clinic’s services and your recorded experience has not been established.'],
 recruitment_contact_required:['راه تماس مناسب برای درخواست کار هنوز روشن نیست؛ تا مشخص‌شدن گیرنده، نامه ارسال نمی‌شود.','A suitable recruitment contact has not been established; the letter cannot be sent until its recipient is known.'],
 source_freshness_or_fit_review_required:['تازگی منبع یا تناسب شرایط این موقعیت هنوز باید بررسی شود.','The source’s freshness or the position’s requirements still need review.'],
 source_unavailable_requires_review:['آخرین بررسی منبع موفق نبود؛ تا بازخوانی موفق آگهی، نامه آمادهٔ ارسال نیست.','The latest source check failed; the listing must be read successfully before the letter is ready to send.'],
 latest_source_reading_required:['آخرین بررسی منبع موفق نبود؛ سامانه دوباره تلاش می‌کند و فعلاً ارسال متوقف است.','The latest source check failed. The system will retry; sending is paused until the source is verified.'],
 mail_opportunity_source_unavailable:['منبع این موقعیت در بررسی تازه قابل تأیید نبود؛ پس از بازخوانی موفق، پیش‌نویس را دوباره بررسی کنید.','The latest check could not verify this opportunity’s source. Review a fresh draft after a successful source reading.'],
 mail_source_incomplete:['متن پیام کامل خوانده نشده است؛ اصل آگهی باید بررسی شود.','The message content was incomplete; review the original advertisement.'],
 mail_opportunity_source_incomplete:['متن پیام کامل خوانده نشده است؛ اصل آگهی باید بررسی شود.','The message content was incomplete; review the original advertisement.'],
 mail_opportunity_closed:['مهلت این موقعیت گذشته است؛ برای درخواست تازه، آگهی معتبر و باز لازم است.','This opportunity’s deadline has passed; a current open listing is required for a new application.'],
 mail_opportunity_public_evidence_required:['این پیام فعلاً یک سرنخ است. اطلاعات مرکز و راه تماس منتشرشده باید از صفحات عمومی آن بررسی شوند تا نامه آمادهٔ اقدام شود.','This message is currently a lead. The clinic information and published contact need to be checked on its public pages before the letter is ready for action.'],
 mail_opportunity_evidence_required:['اطلاعات لازمِ مرکز یا رزومه هنوز کامل نیست. متن در حال ویرایش حفظ می‌شود؛ ثبت نسخهٔ آمادهٔ اقدام به تکمیل بررسی منبع نیاز دارد.','The required practice or CV evidence is incomplete. Your edits are preserved; saving an actionable version requires the source check to be completed.'],
 mail_opportunity_saved_edit_requires_review:['ویرایش ذخیره‌شده باید با اطلاعات فعلی مرکز و رزومه دوباره بررسی و ذخیره شود.','The saved edit must be reviewed against the current practice information and CV, then saved again.'],
 mail_opportunity_edit_context_changed:['اطلاعات منبع، حساب یا رزومه تغییر کرده است؛ متن را با پیشنهاد تازه تطبیق دهید و دوباره ذخیره کنید.','The source, account or CV has changed. Check your text against the current suggestion and save it again.'],
 mail_opportunity_edit_context_required:['اطلاعات همین درخواست برای ثبت ویرایش کافی نیست؛ نامه را با منبع و رزومهٔ فعلی بازخوانی کنید.','The application context is insufficient to save the edit. Reload the letter with its current source and CV.'],
 mail_opportunity_edit_storage_unavailable:['ذخیرهٔ ویرایش فعلاً در دسترس نیست؛ متن شما در همین صفحه حفظ شده است.','Saving letter edits is temporarily unavailable; your text is preserved on this page.'],
 mail_opportunity_edit_unavailable:['ویرایش ذخیره نشد؛ متن شما حفظ شده است و می‌توانید پس از بررسی دوباره تلاش کنید.','The edit was not saved. Your text is preserved, and you can try again after checking the details.'],
 public_employer_verification_required:['بررسی عمومی مرکز هنوز کامل نشده است؛ متن ایمیل به‌تنهایی شاهد وضعیت واقعی مرکز نیست.','The public employer check is incomplete; the email alone is not evidence of the practice’s current circumstances.'],
 public_employer_identity_required:['نام و نشانی مرکز هنوز با یک منبع عمومی معتبر تطبیق داده نشده‌اند.','The practice name and website have not yet been matched to a reliable public source.'],
 latest_public_employer_read_required:['آخرین خواندن صفحهٔ مرکز تازه و موفق نیست؛ تا بررسی موفق بعدی، اطلاعات قبلی برای اقدام کافی نیست.','The latest practice-page reading is not current and successful. Earlier information is insufficient for action until a fresh check succeeds.'],
 published_employer_name_required:['نام دقیق مرکز باید در صفحهٔ عمومی خوانده‌شده پیدا و تطبیق داده شود.','The exact practice name must be found and matched on a public page that has been read.'],
 published_clinic_context_required:['برای نوشتن نامهٔ اختصاصی، هنوز اطلاعات منتشرشدهٔ کافی دربارهٔ خدمات، تیم یا آموزش مرکز نداریم.','There is not yet enough published information about the practice’s services, team or training to write a tailored letter.'],
 published_recruitment_contact_required:['راه تماس منتشرشدهٔ مرتبط با درخواست کار هنوز پیدا نشده است؛ نشانی فرستندهٔ خبرنامه جایگزین آن نمی‌شود.','A published contact for the application has not been established; the newsletter sender is not a substitute.'],
 published_recipient_required:['گیرندهٔ پیشنهادی باید با اطلاعات تماس منتشرشدهٔ همین مرکز تطبیق داده شود.','The proposed recipient must match this practice’s published contact information.'],
 invalid_evidence_time:['زمان ثبت اطلاعات منبع قابل تأیید نیست؛ بررسی تازه لازم است.','The source information’s timestamp could not be verified; a fresh check is needed.'],
 public_evidence_required:['اطلاعات عمومی مرکز هنوز برای اقدام تأیید نشده است.','The practice’s public information has not yet been established for action.'],
 public_employer_source_required:['وب‌سایت عمومی خود مرکز هنوز مشخص نشده است؛ لینک خبرنامه یا سایت کاریابی به‌تنهایی کافی نیست.','The practice’s own public website has not been established; a newsletter or job-board link alone is insufficient.'],
 clinic_bank_storage_required:['ثبت نتیجه در بانک خصوصی مراکز فعلاً آماده نیست؛ این وضعیت تأیید مرکز محسوب نمی‌شود.','Saving the result to the private practice bank is not currently available; the practice is not treated as verified.'],
 source_changed_or_bank_leased:['اطلاعات مرکز تغییر کرده یا در نوبت بررسی دیگری است؛ نتیجهٔ تازه باید ثبت شود.','The practice information has changed or is being checked in another run; a fresh result is required.'],
 current_source_requires_review:['شرایط فعلی منبع به بررسی نیاز دارد؛ نامه هنوز آمادهٔ ارسال نیست.','The current source conditions need review; the letter is not ready to send.'],
 source_applications_closed:['در منبع، بسته‌شدن درخواست‌ها اعلام شده است؛ این مورد برای اقدام تازه آماده نیست.','The source states that applications are closed; this item is not ready for a new application.'],
 source_deadline_expired:['مهلت اعلام‌شدهٔ منبع گذشته است؛ آگهی جاری و باز لازم است.','The published deadline has passed; a current open listing is required.'],
 source_registration_restricted:['شرط ثبت یا مدرک حرفه‌ایِ منتشرشده باید با مسیر فعلی آرش تطبیق داده شود.','The published registration or qualification requirement must be checked against Arash’s current pathway.'],
 source_australian_residence_required:['در آگهی، حضور فعلی در استرالیا خواسته شده است؛ این شرط باید پیش از اقدام روشن شود.','The advertisement requires current residence in Australia; this condition needs clarification before applying.'],
 source_supervisor_hire:['کلینیک برای این سمت دنبال پزشکی است که خودش سوپروایزر باشد.','The practice is hiring a doctor to provide supervision for this role.'],
 source_pesci_before_application:['آگهی قبولی PESCI را پیش از بررسی درخواست می‌خواهد.','The advertisement requires a PESCI pass before considering the application.'],
 source_host_changed:['مقصد صفحه تغییر کرده است و باید دوباره با مرکز تطبیق داده شود.','The page destination has changed and must be matched to the practice again.'],
 search_not_configured:['جست‌وجوی وبِ کمکی هنوز متصل نیست؛ بررسی بانک مراکز و لینک‌های عمومی همچنان مستقل انجام می‌شود.','The supplementary web search is not connected yet; practice-bank and public-link checks run separately.'],
 search_key_invalid:['اتصال جست‌وجوی وبِ کمکی نیاز به اصلاح دارد؛ نتیجهٔ جست‌وجوی تازه دریافت نشده است.','The supplementary web-search connection needs attention; no fresh search result was obtained.'],
 search_provider_unavailable:['سرویس جست‌وجوی وبِ کمکی فعلاً پاسخ نداده است؛ این به معنی نبودن مرکز یا فرصت نیست.','The supplementary search service is temporarily unavailable; this does not mean the practice or opportunity does not exist.'],
 search_provider_rate_limited:['سرویس جست‌وجوی کمکی فعلاً به سقف درخواست رسیده است؛ بررسی تازه به نوبت بعد موکول می‌شود.','The supplementary search service has reached its request limit; a fresh check is deferred to a later run.'],
 search_request_budget_exhausted:['سهم این نوبت جست‌وجو مصرف شده است؛ ادامه در نوبت بعدی انجام می‌شود.','This run’s search allowance has been used; work continues in a later run.'],
 search_daily_limit_or_identity_changed:['سهمیهٔ روزانه یا وضعیت حساب اجازهٔ جست‌وجوی تازه نداده است؛ از این وضعیت نتیجهٔ شغلی نمی‌گیریم.','The daily allowance or account state prevented a new search; no employment conclusion is drawn from this.'],
 search_storage_required:['ذخیرهٔ نتایج جست‌وجوی کمکی هنوز آماده نیست؛ نتیجهٔ تازه‌ای تأیید نشده است.','Supplementary search-result storage is not ready; no fresh result has been established.'],
 search_owner_invalid:['وضعیت حساب برای جست‌وجوی کمکی نیاز به بررسی دارد؛ حساب دیگری جایگزین نمی‌شود.','The account state for supplementary search needs review; another account is never substituted.'],
 free_plan_without_paygo_required:['جست‌وجوی کمکی تا تأیید طرح رایگانِ بدون پرداخت اضافه اجرا نمی‌شود.','Supplementary search stays paused until a free plan without additional usage charges is confirmed.'],
 invalid_search_response:['پاسخ جست‌وجوی کمکی قابل استفاده نبود؛ شاهد تازه‌ای برای مرکز ثبت نشده است.','The supplementary search response was unusable; no fresh practice evidence was recorded.'],
 cached_search_hints:['نشانی‌های ذخیره‌شدهٔ جست‌وجو برای بررسی بعدی استفاده شده‌اند؛ پیدا شدن نشانی به معنی خواندن صفحه نیست.','Saved search hints were used for further checking; finding an address does not mean its page has been read.'],
 searched:['جست‌وجوی کمکی انجام شده است؛ نتیجه‌ها تا خواندن و تطبیق صفحات، فقط سرنخ هستند.','Supplementary search has run; its results remain leads until their pages are read and matched.'],
};
const knownReason=(code,en)=>reportCode(code)&&Object.hasOwn(copy,code)?copy[code][en?1:0]:null;
const priorContactCode=value=>reportCode(value?.code)||(Object.hasOwn(PREVIOUS_DELIVERY,value?.status)?PREVIOUS_DELIVERY[value.status]:null);
function MailFailure({code,recipient,recordedAt,en}){
 const text=knownReason(code,en)||(en?'The server blocked this step. If it persists, share the report code with support.':'سرور این مرحله را متوقف کرد. اگر دوباره رخ داد، کد گزارش را برای بررسی بفرستید.');
 const stamp=typeof recordedAt==='string'?Date.parse(recordedAt):NaN;
 return <div className="mail-opportunity-failure"><p>{recipient&&<><bdi>{recipient}</bdi>{' · '}</>}{text}</p>{Number.isFinite(stamp)&&<small>{en?'Recorded in Tehran time':'زمان ثبت به وقت تهران'}{' · '}<bdi>{new Date(stamp).toLocaleString(interfaceLocale('fa-IR'),{timeZone:'Asia/Tehran',dateStyle:'medium',timeStyle:'short'})}</bdi></small>}{reportCode(code)&&<small>{en?'Report code':'کد گزارش'}{' · '}<bdi dir="ltr">{code}</bdi></small>}</div>;
}
function reviewIssues(review){
 if(!review)return [];
 if(review.issues?.length)return review.issues;
 const codes=Array.isArray(review.missing)?unique(review.missing.map(reportCode).filter(Boolean)):[];
 return (codes.length?codes:['review_changed']).map(code=>({code}));
}
const allIssuesPermanent=issues=>issues.length>0&&issues.every(issue=>PERSISTENT_BLOCKS.has(issue.code));
const persistentIssueAt=(review,recipient)=>review?.issues?.some(issue=>issue.recipient===recipient&&PERSISTENT_BLOCKS.has(issue.code));
const researchGaps={valid_clinic_source_required:['صفحهٔ عمومی معتبر مرکز هنوز مشخص نشده است.','A suitable public practice page has not been established.'],services_not_published:['جزئیات خدمات مرتبط در صفحات خوانده‌شده پیدا نشده است.','Relevant service details were not found on the pages read.'],team_not_published:['اطلاعات کافی دربارهٔ تیم در صفحات خوانده‌شده پیدا نشده است.','Sufficient team information was not found on the pages read.'],training_not_published:['اطلاعات آموزش یا نظارت در صفحات خوانده‌شده روشن نیست.','Training or supervision information is not established on the pages read.'],recruitment_not_published:['جزئیات جذب نیرو در صفحات خوانده‌شده پیدا نشده است.','Recruitment details were not found on the pages read.'],population_not_published:['دربارهٔ گروه‌های بیماران، شاهد کافی از صفحات خوانده‌شده نداریم.','The pages read do not provide sufficient evidence about patient groups.'],history_not_published:['سوابق مرکز در صفحات خوانده‌شده روشن نیست.','The practice’s history is not established on the pages read.'],crisis_history_not_assessed:['دربارهٔ سابقهٔ بحران‌های مرکز نتیجه‌گیری نشده است.','No conclusion has been made about the practice’s history of crises.'],weaknesses_not_assessed:['دربارهٔ نقاط ضعف مرکز نتیجه‌گیری نشده است.','No conclusion has been made about the practice’s weaknesses.']};
Object.assign(researchGaps,{
 source_registration_restricted:['در آگهی، شرط ثبت حرفه‌ای یا Fellowship ذکر شده است؛ این شرط باید با وضعیت فعلی آرش تطبیق داده شود.','The advertisement states a registration or fellowship requirement; check it against Arash’s current status.'],
 source_australian_residence_required:['این موقعیت، متقاضیِ ساکن استرالیا می‌خواهد؛ این شرط با وضعیت فعلی آرش همخوان نیست.','This position requires applicants already living in Australia; that condition does not match Arash’s current circumstances.'],
 source_level1_restricted:['در متن، محدودیتی برای پذیرش با نظارت Level 1 آمده است؛ این مورد فعلاً با مسیر آرش همخوان نیست.','The source states a restriction on accepting a doctor under Level 1 supervision; this does not currently match Arash’s pathway.'],
 source_supervisor_hire:copy.source_supervisor_hire,
 source_pesci_before_application:copy.source_pesci_before_application,
 source_sponsorship_restricted:['در متن، محدودیتی دربارهٔ اسپانسرشیپ ویزا توسط کارفرما آمده است؛ پیش از اقدام باید روشن شود.','The source states a restriction on employer visa sponsorship; clarify it before applying.'],
 source_supervision_restricted:['در متن، محدودیتی دربارهٔ فراهم‌کردن نظارت بالینی آمده است؛ ظرفیت لازم برای آرش تأیید نشده است.','The source states a restriction on providing clinical supervision; the capacity Arash needs has not been confirmed.'],
 source_img_restricted:['در متن، محدودیتی برای پذیرش پزشکان بین‌المللی آمده است؛ این شرط باید پیش از اقدام بررسی شود.','The source states a restriction on accepting international medical graduates; check this condition before applying.'],
 source_applications_closed:['درخواست‌های این موقعیت بسته اعلام شده‌اند؛ این به معنی تعطیل‌بودن خود کلینیک نیست.','Applications for this position are stated to be closed; this does not mean the practice itself has closed.'],
 source_deadline_expired:['مهلت درج‌شدهٔ آگهی گذشته است؛ برای اقدام تازه، یک آگهی جاری و باز لازم است.','The advertisement’s published deadline has passed; a current open listing is needed for a new application.'],
});
const researchState={queued:['در صف بررسی','Queued for checking'],pending:['در انتظار بررسی','Awaiting a check'],reading:['در حال خواندن صفحات عمومی','Reading public pages'],read:['صفحات عمومی خوانده شده‌اند','Public pages have been read'],read_partial:['بخشی از محتوا خوانده شده است','Content has been partially read'],needs_employer_source:['وب‌سایت خود مرکز لازم است','The practice’s own website is needed'],blocked:['بررسی منبع کامل نشده است','The source check is incomplete'],failed:['دریافت منبع موفق نبود','The source could not be read'],disabled:['بررسی این منبع فعال نیست','This source check is inactive'],discovered_not_read:['پیوند پیدا شده؛ هنوز خوانده نشده','Link found; not yet read']};
function publicResearchURL(value){const safe=safeURL(value);if(!safe)return null;try{const url=new URL(safe);if(/(?:^|\/)(?:login|signin|auth|oauth|callback|admin|messages?|inbox)(?:\/|$)/i.test(url.pathname)||[...url.searchParams.keys()].some(key=>/^(?:code|token|access_token|refresh_token|secret|api_key|key)$/i.test(key)))return null;return safe;}catch{return null;}}
function MailResearchDetails({research,en,date}){
 const t=(fa,english)=>en?english:fa,r=research&&typeof research==='object'?research:{},verified=r.verified===true;
 const phrase=code=>copy[code]?.[en?1:0]||t('این بخش از بررسی هنوز کامل نشده است.','This part of the check is not complete yet.');
 const state=code=>researchState[code]?.[en?1:0]||t('نتیجهٔ دریافت هنوز روشن نیست','The reading result is not established');
 const official=publicResearchURL(r.officialSourceUrl),sources=(Array.isArray(r.sources)?r.sources:[]).slice(0,8).flatMap(source=>{const url=publicResearchURL(source?.url);return url?[{...source,url}]:[];});
 const gaps=[...new Set((Array.isArray(r.gaps)?r.gaps:[]).map(gap=>typeof gap==='string'?gap:gap?.code).filter(Boolean))].slice(0,8);
 const kind=value=>({public_social:t('صفحهٔ عمومی شبکهٔ اجتماعی','Public social page'),contact:t('صفحهٔ تماس','Contact page'),team:t('صفحهٔ تیم','Team page'),about:t('دربارهٔ مرکز','About the practice'),services:t('صفحهٔ خدمات','Services page'),employer:t('صفحهٔ خود مرکز','Practice page'),root:t('صفحهٔ اصلی منبع','Main source page')}[value]||t('صفحهٔ عمومی','Public page'));
 return <details className="mail-opportunity-research"><summary>{t('بررسی وب‌سایت و منابع عمومی مرکز','Practice website and public-source checks')}</summary><div className="mail-opportunity-research-content">
  <p className="mail-opportunity-research-state">{state(r.status||'queued')}{r.checkedAt&&date(r.checkedAt)&&<> · <bdi>{date(r.checkedAt)}</bdi></>}</p>
  {!verified&&<p>{phrase(r.reason||'public_employer_verification_required')}</p>}
  <p className="section-help">{t('خواندن اطلاعات عمومی، تأیید آگهی باز، ظرفیت نظارت Level 1 یا اسپانسرشیپ نیست. این شرایط جداگانه بررسی می‌شوند.','Reading public information does not confirm an open vacancy, Level 1 supervision capacity or visa sponsorship. These conditions are checked separately.')}</p>
  {official&&<a href={official} target="_blank" rel="noreferrer">{t('وب‌سایت بررسی‌شدهٔ مرکز','Practice website checked')} <ExternalLink size={13}/></a>}
  {r.searchStatus&&r.searchStatus!=='not_needed'&&<p className="mail-opportunity-research-search">{phrase(r.searchStatus)}</p>}
  {sources.length>0&&<ul className="mail-opportunity-research-sources">{sources.map((source,index)=><li key={source.url+':'+index}><a href={source.url} target="_blank" rel="noreferrer"><span>{kind(source.kind)}</span> <bdi>{new URL(source.url).hostname}</bdi><ExternalLink size={12}/></a><span className={source.status==='discovered_not_read'?'research-discovered':'research-reading'}>{state(source.status)}</span>{source.readAt&&date(source.readAt)&&<small><bdi>{date(source.readAt)}</bdi></small>}</li>)}</ul>}
  {sources.some(source=>source.kind==='public_social'||source.status==='discovered_not_read')&&<p className="section-help">{t('پیدا شدن لینک، به معنی خواندن محتوای آن یا دسترسی به ارتباطات خصوصی شبکه‌های اجتماعی نیست.','Finding a link does not mean its content has been read or that private social connections are accessible.')}</p>}
  {gaps.length>0&&<div className="mail-opportunity-research-gaps"><strong>{t('اطلاعاتی که هنوز روشن نیست','Information still missing')}</strong><ul>{gaps.map(code=><li key={code}>{researchGaps[code]?.[en?1:0]||copy[code]?.[en?1:0]||t('برای یکی از اطلاعات مرکز، شاهد عمومی کافی نداریم.','Public evidence for one part of the practice information is still insufficient.')}</li>)}</ul></div>}
  <p className="section-help">{t('بررسی‌های زمان‌بندی‌شده به بازبودن این صفحه وابسته نیستند. منابع محدود، قدیمی یا ناقص تا دریافت شاهد کافی آمادهٔ اقدام نمی‌شوند.','Scheduled checks do not depend on keeping this page open. Restricted, stale or incomplete sources are not ready for action until sufficient evidence is obtained.')}</p>
 </div></details>;
}
function ownedCvList(value,person,ownerId){
 return rows(value).filter(row=>CV_ID.test(row?.id||'')&&(!row.profileId||row.profileId===person)&&(!row.profile_id||row.profile_id===person)&&(!row.userId||row.userId===ownerId)&&(!row.user_id||row.user_id===ownerId)).sort((a,b)=>Number(b.version||b.revision||0)-Number(a.version||a.revision||0)||(Date.parse(b.createdAt||b.created_at||'')||0)-(Date.parse(a.createdAt||a.created_at||'')||0)||a.id.localeCompare(b.id));
}
function mailLetterParts(value){const body=typeof value?.coverLetter==='string'?value.coverLetter:typeof value?.body==='string'?value.body:value?.message?.body;if(!body)return null;const parts=body.split(/\n\s*\n/);return parts.length===6?{salutation:parts[0],opening:parts[1],clinic:parts[2],value:parts[3],closing:parts[4],signature:parts[5]}:null;}
/** The visible letter is edited in place; saving is separate from sending. */
function PrivateMailLetter({proposal,sourceChanged=false,disabled=false,preparing=false,general=false,en,onDirtyChange,onSave,onRefresh}){
 const t=(fa,english)=>en?english:fa,canonical=mailLetterParts(proposal),saved=proposal?.ownerEditNeedsReview&&proposal?.savedEdit;
 const base=canonical?{openingParagraph:saved?.openingParagraph||canonical.opening,clinicParagraph:saved?.clinicParagraph||canonical.clinic,valueParagraph:saved?.valueParagraph||canonical.value,closingParagraph:saved?.closingParagraph||canonical.closing}:null;
 const [draft,setDraft]=useState(null),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const mounted=useRef(true),sequence=useRef(0),lock=useRef(false),callback=useRef(onDirtyChange);callback.current=onDirtyChange;
 const needsReview=Boolean(sourceChanged||proposal?.ownerEditNeedsReview),dirty=Boolean(draft)||needsReview,fields=draft||base;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;sequence.current++;};},[]);
 useEffect(()=>{callback.current?.(dirty);},[dirty]);
 function change(key,value){const next={...(fields||{}),[key]:value};setDraft(next);setError('');callback.current?.(true);}
 async function save(){
  if(lock.current||disabled||!fields?.openingParagraph?.trim()||!fields?.clinicParagraph?.trim()||!fields?.valueParagraph?.trim()||!fields?.closingParagraph?.trim())return;
  lock.current=true;setSaving(true);setError('');const seq=++sequence.current;
  try{
   const result=await onSave({openingParagraph:fields.openingParagraph.trim(),clinicParagraph:fields.clinicParagraph.trim(),valueParagraph:fields.valueParagraph.trim(),closingParagraph:fields.closingParagraph.trim(),...(!needsReview&&MAIL_EDIT.test(proposal?.editedDraftId||'')?{editedDraftId:proposal.editedDraftId}:{})});
   if(!mounted.current||seq!==sequence.current)return;
   if(!result)throw Error('edit_not_saved');setDraft(null);callback.current?.(Boolean(result.ownerEditNeedsReview));
  }catch{if(mounted.current&&seq===sequence.current)setError(t('ذخیره انجام نشد؛ متن شما در همین صفحه حفظ شده است. اطلاعات منبع را بررسی و دوباره تلاش کنید.','The edit was not saved. Your text remains on this page; check the source information and try again.'));}
  finally{if(mounted.current&&seq===sequence.current){lock.current=false;setSaving(false);}}
 }
 function discard(){setError('');if(proposal?.ownerEditNeedsReview&&canonical){setDraft({openingParagraph:canonical.opening,clinicParagraph:canonical.clinic,valueParagraph:canonical.value,closingParagraph:canonical.closing});callback.current?.(true);return;}setDraft(null);callback.current?.(needsReview);if(needsReview)onRefresh?.();}
 if(!proposal?.coverLetter&&!proposal?.body&&!proposal?.message?.body)return <section className="mail-opportunity-letter-workspace" aria-label={t('نامهٔ پیشنهادی همین آگهی','Suggested letter for this opportunity')}><h4><FileText size={17}/>{t('نامهٔ پیشنهادی','Suggested letter')}</h4><p className="section-help" role="status">{preparing?t('در حال آماده‌کردن نامه با رزومهٔ انتخاب‌شده…','Preparing the letter with the selected CV…'):general?t('برای دیدن متن استعلام، نامه را با رزومهٔ انتخاب‌شده بازبینی کنید.','Review the letter with the selected CV to see the enquiry text.'):t('نامهٔ آماده در دسترس نیست.','The prepared letter is unavailable.')}</p></section>;
 return <section className="mail-opportunity-letter-workspace" aria-label={t('نامهٔ پیشنهادی همین آگهی','Suggested letter for this opportunity')}>
  <div className="mail-opportunity-letter-heading"><h4><FileText size={17}/>{t('نامهٔ پیشنهادی؛ همین‌جا ویرایش کنید','Suggested letter; edit it here')}</h4><span className={proposal.readyForReview&&!dirty?'letter-preview-ready':'letter-preview-incomplete'}>{proposal.readyForReview&&!dirty?t('آمادهٔ بازبینی','Ready to review'):t('پیش‌نویس؛ نیازمند بررسی','Draft; review required')}</span></div>
  <strong className="mail-opportunity-subject" dir="ltr" data-no-translate>{proposal.subject||proposal.message?.subject||''}</strong>
  {proposal.outreachMode==='initial_enquiry'&&<p className="section-help mail-opportunity-enquiry-help">{t('استعلام اولیهٔ همکاری: این نامه دربارهٔ امکان همکاری و نظارت پرس‌وجو می‌کند؛ وجود آگهی باز یا ظرفیت سوپروایزر هنوز تأیید نشده است.','Initial employment enquiry: this letter asks about a potential role and supervision; an open vacancy or supervisor capacity has not been confirmed.')}</p>}
  {proposal.outreachMode==='general_enquiry'&&<p className="section-help mail-opportunity-enquiry-help">{t('این متن کوتاه دربارهٔ امکان همکاری تحت نظارت سؤال می‌کند و اطلاعاتی را که هنوز از مرکز تأیید نشده‌اند وارد نامه نمی‌کند.','This short enquiry asks about supervised work and leaves out unverified details about the practice.')}</p>}
  {needsReview&&<p className="notice" role="status">{proposal.ownerEditNeedsReview?t('ویرایش ذخیره‌شده با رزومه یا اطلاعات تازهٔ منبع همخوان نیست. بندهای قبلی برای بازبینی شما حفظ شده‌اند؛ پس از بررسی، این نسخه را دوباره ذخیره کنید.','The saved edit no longer matches the CV or current source information. Its previous paragraphs are preserved for review; check them and save this version again.'):t('اطلاعات منبع تغییر کرده است؛ متن در حال ویرایش حفظ شده و تأیید ارسال قبلی معتبر نیست.','The source information has changed. Your edits are preserved and the earlier send review is no longer valid.')}</p>}
  {canonical&&fields?<div className="mail-opportunity-letter mail-opportunity-inline-letter" dir="ltr" data-no-translate>
   <div>{canonical.salutation}</div><label><span dir={en?'ltr':'rtl'}>{t('معرفی و هدف من','My introduction and goal')}</span><textarea aria-label={t('ویرایش بند اول نامهٔ فرصت ایمیلی','Edit email-opportunity opening paragraph')} rows={4} maxLength={2400} value={fields?.openingParagraph||''} disabled={disabled||saving} onChange={event=>change('openingParagraph',event.target.value)}/></label>
   <label><span dir={en?'ltr':'rtl'}>{general?t('بند دوم · پرس‌وجو دربارهٔ همکاری','Paragraph two · Enquiry about working together'):t('بند دوم · چرا این مرکز؟','Paragraph two · Why this practice?')}</span><textarea aria-label={t('ویرایش بند دوم فرصت ایمیلی','Edit email opportunity paragraph two')} dir="ltr" rows={4} maxLength={1800} value={fields.clinicParagraph} disabled={disabled||saving} onChange={event=>change('clinicParagraph',event.target.value)}/></label>
   <label><span dir={en?'ltr':'rtl'}>{t('بند سوم · چه کمکی به تیم می‌کنم؟','Paragraph three · What would I bring to the team?')}</span><textarea aria-label={t('ویرایش بند سوم فرصت ایمیلی','Edit email opportunity paragraph three')} dir="ltr" rows={5} maxLength={2400} value={fields.valueParagraph} disabled={disabled||saving} onChange={event=>change('valueParagraph',event.target.value)}/></label>
   <label><span dir={en?'ltr':'rtl'}>{t('دعوت به گفت‌وگو','Invitation to discuss')}</span><textarea aria-label={t('ویرایش بند چهارم نامهٔ فرصت ایمیلی','Edit email-opportunity closing paragraph')} rows={3} maxLength={2400} value={fields?.closingParagraph||''} disabled={disabled||saving} onChange={event=>change('closingParagraph',event.target.value)}/></label><div>{canonical.signature}</div>
  </div>:<div className="mail-opportunity-letter" dir="ltr" data-no-translate>{proposal.coverLetter||proposal.body||proposal.message?.body}</div>}
  {canonical&&<p className="section-help">{t('هر چهار بند قابل ویرایش‌اند؛ موضوع و اطلاعات تماس حفظ می‌شوند. تغییر متن به‌تنهایی مجوز ارسال نیست.','All four paragraphs are editable; the subject and contact details are preserved. Editing the letter does not approve sending.')}</p>}
  {dirty&&canonical&&<div className="mail-opportunity-edit-actions"><p role="status">{t('پیش از ارسال، ویرایش را ذخیره کنید؛ متن و رزومه دوباره پیش‌نمایش می‌شوند.','Save your changes before sending; the letter and CV will be previewed again.')}</p><button type="button" className="mail-opportunity-send" data-save-mail-edit disabled={disabled||saving||!fields?.openingParagraph?.trim()||!fields?.clinicParagraph?.trim()||!fields?.valueParagraph?.trim()||!fields?.closingParagraph?.trim()} onClick={save}>{saving?<RefreshCw size={16} className="spin"/>:<Save size={16}/>} {t('ذخیرهٔ ویرایش و بازبینی نامه','Save edit and review letter')}</button><button type="button" className="text-button" disabled={disabled||saving} onClick={discard}>{proposal.ownerEditNeedsReview?t('جایگزینی متن با پیشنهاد تازه','Use the current suggested letter'):needsReview?t('بررسی دوبارهٔ منبع و آمادگی نامه','Recheck source and letter readiness'):t('کنار گذاشتن تغییرات','Discard changes')}</button></div>}
  {error&&<p className="notice" role="alert">{error}</p>}
 </section>;
}
function ReviewedMailDocuments({delivery,en,inline=false}){
 const t=(fa,english)=>en?english:fa,body=delivery.body||delivery.message?.body||'',cover=typeof delivery.coverLetter==='string'?delivery.coverLetter:'',attachments=Array.isArray(delivery.attachments)?delivery.attachments.filter(item=>typeof item?.name==='string'):[];
 const email=<><strong dir="ltr" data-no-translate>{delivery.subject||delivery.message?.subject||''}</strong><div className="mail-opportunity-letter" dir="ltr" data-no-translate>{body}</div></>;
 return <div className="mail-opportunity-reviewed-documents">
  {inline?<section aria-label={t('متن ایمیل ارسالی','Outgoing email text')}><h5>{t('متن ایمیل ارسالی','Outgoing email text')}</h5>{email}</section>:<details><summary>{cover?t('متن ایمیل ارسالی','Outgoing email text'):t('متن نامه','Letter')}</summary>{email}</details>}
  {cover&&<details className="mail-opportunity-reviewed-cover"><summary>{t('متن کاورلترِ پیوست','Attached cover letter text')}</summary><div className="mail-opportunity-letter" dir="ltr" data-no-translate>{cover}</div></details>}
  {attachments.length>0&&<section aria-label={t('پیوست‌های همین ارسال','Attachments for this delivery')}><h5>{t('پیوست‌های همین ارسال','Attachments for this delivery')}</h5><ul>{attachments.map((item,index)=><li key={item.hash||item.name+':'+index}><FileText size={14}/><bdi data-no-translate>{item.name}</bdi> · {item.mimeType==='application/pdf'?'PDF':t('فایل','File')}{Number.isFinite(item.size)&&item.size>=0&&<> · {Math.max(1,Math.ceil(item.size/1024)).toLocaleString(interfaceLocale('fa-IR'))} KB</>}</li>)}</ul></section>}
 </div>;
}
const fitReasons={medical_gp_role:['متن پیام به یک موقعیت GP مربوط است.','The message concerns a GP position.'],australian_context:['موقعیت به استرالیا مربوط است.','The position relates to Australia.'],level1_wording:['متن به نظارت Level 1 اشاره دارد؛ ظرفیت واقعی باید تأیید شود.','The wording mentions Level 1 supervision; actual capacity needs confirmation.'],visa_sponsorship_wording:['متن به حمایت ویزا اشاره دارد؛ شرایط کارفرما باید تأیید شود.','The wording mentions visa support; the employer’s conditions need confirmation.']};

/** Email-derived opportunities stay private. Drafting and preview never send. */
export function MailOpportunities({person,ownerId,connection,secondaryConnection,focus={id:null,mailbox:'primary'},onSettings,onUnreadCount,notify,cloud=true}){
 const language=useInterfaceLanguage(),en=language==='en',t=(fa,english)=>en?english:fa;
 const ownerKey=JSON.stringify([ownerId||'',person]);
 const [selection,setSelection]=useState({owner:ownerKey,mailbox:focus.mailbox==='secondary'?'secondary':'primary'});
 const mailbox=selection.owner===ownerKey?selection.mailbox:'primary',setMailbox=value=>setSelection({owner:ownerKey,mailbox:value});
 const google=(mailbox==='secondary'?secondaryConnection:connection)?.state||{};
 const accountKey=JSON.stringify([ownerId||'',person,mailbox,google.email||'']);
 const epoch=useRef({key:accountKey,value:0});if(epoch.current.key!==accountKey)epoch.current={key:accountKey,value:epoch.current.value+1};
 const scope=JSON.stringify([accountKey,epoch.current.value]),currentScope=useRef(scope);currentScope.current=scope;
 const mounted=useRef(true),readFlight=useRef(null),actionLock=useRef(null),lastFocus=useRef(''),focusNavigation=useRef(0),previewRef=useRef({}),retry=useRef({scope:null,until:0,error:null});
 if(retry.current.scope!==scope)retry.current={scope,until:0,error:null};
 const [snapshot,setSnapshot]=useState(null),[versions,setVersions]=useState({scope:null,items:[]}),[cvChoice,setCvChoice]=useState({scope:null,id:''});
 const [cardCvChoice,setCardCvChoice]=useState({scope:null,items:{}}),[dirtyCases,setDirtyCases]=useState({scope:null,items:{}});
 const [open,setOpen]=useState(null),[selected,setSelected]=useState({scope:null,ids:[]}),[previews,setPreviews]=useState({scope:null,items:{}}),[results,setResults]=useState({scope:null,items:{}}),[recipientChoices,setRecipientChoices]=useState({scope:null,items:{}});
 const [batchReview,setBatchReview]=useState(null),batchDialog=useRef(null);
 const [busy,setBusy]=useState(null),[error,setError]=useState(null),[focusError,setFocusError]=useState(null),[filter,setFilter]=useState('all'),[pageState,setPageState]=useState({scope:null,offset:0}),[sortChoice,setSortChoice]=useState({scope:null,value:'ready'});
 const [listChoice,setListChoice]=useState({scope:null,bucket:'ready'});
 const bucket=listChoice.scope===scope?listChoice.bucket:'ready',general=bucket==='general',researchList=bucket==='research';
 const listKey=scope+':'+bucket,bucketEpoch=useRef({key:listKey,value:0});
 if(bucketEpoch.current.key!==listKey)bucketEpoch.current={key:listKey,value:bucketEpoch.current.value+1};
 const listRevision=bucketEpoch.current.value,matchingBucket=()=>bucketEpoch.current.value===listRevision;
 const openRef=useRef(open);openRef.current=open;
 const recipientRef=useRef({});recipientRef.current=recipientChoices.scope===scope?recipientChoices.items:{};
 const ownVersions=versions.scope===scope?versions.items:[],cvId=cvChoice.scope===scope?cvChoice.id:'',selectionIds=selected.scope===scope?selected.ids:[];
 const cvRef=useRef(cvChoice),cardCvRef=useRef(cardCvChoice),dirtyRef=useRef(dirtyCases);cvRef.current=cvChoice;cardCvRef.current=cardCvChoice;dirtyRef.current=dirtyCases;
 const cardCV=id=>(cardCvRef.current.scope===currentScope.current?cardCvRef.current.items[id]:'')||(cvRef.current.scope===currentScope.current?cvRef.current.id:'')||'';
 const isDirty=id=>{const row=dirtyRef.current.scope===currentScope.current?dirtyRef.current.items[id]:null;return Boolean(row&&row.cvVersionId===cardCV(id)&&row.dirty);};
 const anyDirty=()=>dirtyRef.current.scope===currentScope.current&&Object.entries(dirtyRef.current.items).some(([id,row])=>row.dirty&&row.cvVersionId===cardCV(id));
 const hasDirty=anyDirty();
 const ownedSnapshot=snapshot?.scope===scope?snapshot:null,cache=ownedSnapshot?.bucket===bucket?ownedSnapshot:null,items=cache?.items||[],focusedItem=inBucket(ownedSnapshot?.focusedItem,bucket)?ownedSnapshot.focusedItem:null;
 const visiblePreviews=previews.scope===scope?previews.items:{},visibleResults=results.scope===scope?results.items:{};
 previewRef.current=visiblePreviews;
 const busyHere=busy?.scope===scope?busy:null,errorHere=error?.scope===scope?error:null;
 const quotaError=errorHere?.code==='storage_daily_read_limit'?errorHere:retry.current.until>Date.now()&&retry.current.error?.code==='storage_daily_read_limit'?retry.current.error:null;
 const offset=pageState.scope===scope?pageState.offset:0,sort=sortChoice.scope===scope?sortChoice.value:'relevant';
 const endpoint=`google/mail-opportunities?profile=${encodeURIComponent(person)}&mailbox=${mailbox}&bucket=${bucket}&limit=25&offset=${offset}&sort=${sort}`,endpointRef=useRef(endpoint);endpointRef.current=endpoint;
 const path=id=>`google/mail-opportunities/${encodeURIComponent(id)}?profile=${encodeURIComponent(person)}&mailbox=${mailbox}`;
 const actionPath=(id,action)=>`google/mail-opportunities/${encodeURIComponent(id)}/${action}?profile=${encodeURIComponent(person)}&mailbox=${mailbox}`;
 const alive=requested=>mounted.current&&currentScope.current===requested;
 const cvLabel=version=>version?(version.name||'CV')+(Number.isFinite(Number(version.version||version.revision))?' · '+t('نسخهٔ ','version ')+Number(version.version||version.revision).toLocaleString(interfaceLocale('fa-IR')):''):'CV';
 const opportunity=id=>focusedItem?.id===id?focusedItem:items.find(row=>row.id===id);
 const canUse=item=>Boolean(!researchList&&item?.bucket===bucket&&!priorContactCode(item.priorContact)&&!item.reviewReason&&!['dismissed','source_removed'].includes(item.status)&&(general?item.canPrepare===true:item.canPrepare!==false));
 const matchesMode=proposal=>(proposal?.outreachMode==='general_enquiry')===general;
 const sourceMatches=(id,review)=>{if(review?.requiresFreshReview)return false;const item=opportunity(id);return canUse(item)&&matchesMode(review)&&!(review?.evidenceHash&&item.draft?.cvVersionId===review.cvVersionId&&item.draft.evidenceHash&&item.draft.evidenceHash!==review.evidenceHash);};
 const canSend=(id,review)=>Boolean(review?.readyForReview&&review.reviews?.length&&review.cvVersionId===cardCV(id)&&!isDirty(id)&&sourceMatches(id,review)&&!TERMINAL.has(visibleResults[id]?.status));
 const codeText=code=>knownReason(code,en)||t('وضعیت این مورد نیاز به بررسی دارد.','Check this item’s status.');
 const date=value=>{const stamp=typeof value==='number'?value:Date.parse(value||'');return Number.isFinite(stamp)&&stamp>0?new Date(stamp).toLocaleDateString(interfaceLocale('fa-IR'),{timeZone:'Asia/Tehran',dateStyle:'medium'}):'';};
 const updatePreview=(requested,id,value)=>{if(!alive(requested))return;setPreviews(previous=>({scope:requested,items:{...(previous.scope===requested?previous.items:{}),[id]:value}}));};
 const updateResult=(requested,id,value)=>{if(!alive(requested))return;setResults(previous=>({scope:requested,items:{...(previous.scope===requested?previous.items:{}),[id]:value}}));};
 const setCaseDirty=(id,cvVersionId,dirty)=>{if(!alive(scope))return;const next={scope,items:{...(dirtyRef.current.scope===scope?dirtyRef.current.items:{}),[id]:{cvVersionId,dirty:Boolean(dirty)}}};dirtyRef.current=next;setDirtyCases(next);};
 const cacheDraft=(requested,id,proposal)=>{if(!alive(requested))return;setSnapshot(previous=>previous?.scope===requested?{...previous,items:previous.items.map(item=>item.id===id?{...item,draft:proposal}:item),focusedItem:previous.focusedItem?.id===id?{...previous.focusedItem,draft:proposal}:previous.focusedItem}:previous);};
 const coolingDown=()=>retry.current.scope===currentScope.current&&retry.current.until>Date.now();
 function requestError(requested,kind,caught,fallback){
  if(!alive(requested))return;
  const value={scope:requested,kind,code:reportCode(caught.code)||reportCode(caught.message)||fallback,...(caught.retryAt?{retryAt:caught.retryAt}:{}),...(Number.isFinite(caught.retryAfterSeconds)?{retryAfterSeconds:caught.retryAfterSeconds}:{})},until=apiRetryAt(caught);
  if(until>Date.now())retry.current={scope:requested,until:Math.max(retry.current.until||0,until),error:value};
  setError(value);
 }
 const load=useCallback(async()=>{
  if(!cloud||person!=='arash'||anyDirty()||coolingDown()||readFlight.current?.scope===scope&&readFlight.current.endpoint===endpoint)return;
  const operation={scope,endpoint};readFlight.current=operation;
  const current=()=>alive(scope)&&matchingBucket()&&readFlight.current===operation&&endpointRef.current===endpoint&&!anyDirty();
  try{
   const value=await api(endpoint);if(!current())return;
   if(value.bucket&&value.bucket!==bucket)throw Error('mail_opportunity_bucket_changed');
   const entries=rows(value.items).filter(item=>ID.test(item?.id||'')&&inBucket(item,bucket));
   const activeId=openRef.current?.scope===scope?openRef.current.id:null;
   let active=entries.find(item=>item.id===activeId)||null;
   if(activeId&&!active){
    // An open item may be on a different results page or have left this list.
    // Verify its category before keeping it visible or reusing its send review.
    try{const item=await api(path(activeId));if(item.id===activeId&&inBucket(item,bucket))active=item;}
    catch(e){if(current()&&apiRetryAt(e))requestError(scope,'load',e,'mail_opportunities_unavailable');}
   }
   if(!current())return;
   setSnapshot(previous=>{const prior=previous?.scope===scope?previous:null,openNow=openRef.current?.scope===scope?openRef.current.id:null;return {scope,bucket,offset,items:entries,more:Boolean(value.more),nextOffset:value.nextOffset,unreadCount:Number(value.unreadCount)||0,generalCount:Number.isFinite(value.generalCount)?value.generalCount:general&&Number.isFinite(value.total)?value.total:prior?.generalCount,allCount:Number.isFinite(value.allCount)?value.allCount:researchList&&Number.isFinite(value.total)?value.total:prior?.allCount,focusedItem:openNow===activeId?active:prior?.focusedItem?.id===openNow?prior.focusedItem:null};});
   if(activeId&&!active){setSelected(previous=>previous.scope===scope?{scope,ids:previous.ids.filter(id=>id!==activeId)}:previous);setOpen(previous=>previous?.scope===scope&&previous.id===activeId?null:previous);}
   setError(previous=>previous?.scope===scope&&previous.kind==='load'?null:previous);
  }catch(e){if(alive(scope)&&endpointRef.current===endpoint)requestError(scope,'load',e,'mail_opportunities_unavailable');}
  finally{if(readFlight.current===operation)readFlight.current=null;}
 },[cloud,person,scope,endpoint,mailbox,offset,bucket]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{
  actionLock.current=null;setOpen(null);setFilter('all');setFocusError(null);setBusy(null);setError(null);setBatchReview(null);
  if(!cloud||person!=='arash')return;
  const requested=scope;
  api(`cv/versions?profile=${encodeURIComponent(person)}`).then(value=>{if(!alive(requested))return;const found=ownedCvList(value,person,ownerId),preferred=found.find(item=>item.isDefault||item.is_default),next={scope:requested,id:preferred?.id||found[0]?.id||'',fallback:!preferred&&found.length>0};setVersions({scope:requested,items:found});cvRef.current=next;setCvChoice(next);}).catch(e=>requestError(requested,'cv',e,'cv_required'));
 },[scope,cloud,person]);
 useEffect(()=>{const dialog=batchDialog.current;if(dialog&&!dialog.open)dialog.showModal();},[batchReview]);
 useEffect(()=>{load();},[load]);
 const unreadCount=ownedSnapshot?.unreadCount;
 useEffect(()=>{if(Number.isFinite(unreadCount))onUnreadCount?.(unreadCount,mailbox);},[scope,unreadCount,mailbox,onUnreadCount]);
 useEffect(()=>{if(!cloud||person!=='arash')return;const timer=setInterval(()=>{if(document.visibilityState==='visible'&&navigator.onLine!==false&&!actionLock.current&&!anyDirty())load();},60000);return()=>clearInterval(timer);},[cloud,person,load]);
 useEffect(()=>{
  const requested=focus?.id;if(!ID.test(requested||'')){lastFocus.current='';return;}
  if(person!=='arash'||anyDirty())return;
  if(focus.mailbox!==mailbox){setMailbox(focus.mailbox==='secondary'?'secondary':'primary');return;}
  const key=scope+':'+requested;if(lastFocus.current===key)return;lastFocus.current=key;
  const navigation=focusNavigation.current,current=()=>alive(scope)&&lastFocus.current===key&&focusNavigation.current===navigation;
  api(path(requested)).then(async value=>{
   if(!current())return;if(value.id!==requested)throw Error('mail_opportunity_unavailable');
   if(!LIST_BUCKETS.includes(value.bucket)){setOpen(null);setSelected({scope,ids:[]});setBatchReview(null);setFocusError({scope,id:requested});return;}
   if(value.bucket!==bucket){setListChoice({scope,bucket:value.bucket});setSelected({scope,ids:[]});setFilter('all');setPageState({scope,offset:0});setBatchReview(null);}
   setSnapshot(previous=>({...(previous?.scope===scope?previous:{scope,items:[]}),focusedItem:value}));setOpen({scope,id:requested});setFocusError(null);
   setTimeout(()=>{if(current())document.getElementById('mail-opportunity-'+requested)?.scrollIntoView({behavior:'smooth',block:'center'});},100);
   if(value.bucket!=='research'&&!priorContactCode(value.priorContact))await markRead(value,current);
  }).catch(e=>{if(current()){setFocusError({scope,id:requested});if(e.code==='storage_daily_read_limit')requestError(scope,'load',e,'mail_opportunity_unavailable');}});
 },[focus?.id,focus?.mailbox,scope,mailbox,hasDirty,bucket]);

 async function previewOne(id,requested=scope,overrideRecipients,savedProposal){
  const selectedCV=cardCV(id);
  if(!selectedCV){if(alive(requested))setError({scope:requested,kind:'preview',code:'cv_required'});return null;}
  const current=()=>alive(requested)&&matchingBucket()&&cardCV(id)===selectedCV;
  try{
   const proposal=savedProposal||await prepareRequest(actionPath(id,'prepare'),{cvVersionId:selectedCV});if(!current())return null;
   if(!matchesMode(proposal))throw Object.assign(Error('mail_opportunity_bucket_changed'),{code:'mail_opportunity_bucket_changed'});
   cacheDraft(requested,id,proposal);
   const available=unique((proposal.recipients||[proposal.recipient]).map(row=>typeof row==='string'?row:row?.recipient||row?.email||row?.value).filter(value=>typeof value==='string'&&value));
   const chosen=overrideRecipients||recipientRef.current[id]||available;
   const completed=new Set((visibleResults[id]?.items||[]).filter(row=>TERMINAL.has(row.status)).map(row=>row.recipient));
   const addresses=chosen.filter(recipient=>available.includes(recipient)&&!completed.has(recipient));
   if(!proposal.readyForReview||!addresses.length){const blocked={...proposal,availableRecipients:available,selectedRecipients:addresses,readyForReview:false,missing:!available.length?(proposal.missing?.length?proposal.missing:['needs_contact']):!addresses.length?['select_recipient']:proposal.missing,cvVersionId:selectedCV};updatePreview(requested,id,blocked);return blocked;}
   const reviews=[],issues=[];
   for(const recipient of addresses){
    if(!current())return null;
    try{
     const value=await prepareRequest(actionPath(id,'preview'),{cvVersionId:selectedCV,recipient,...(MAIL_EDIT.test(proposal.editedDraftId||'')?{editedDraftId:proposal.editedDraftId}:{})});
     if(!current())return null;
     if(!matchesMode(value))throw Object.assign(Error('mail_opportunity_bucket_changed'),{code:'mail_opportunity_bucket_changed'});
     const prior=value.recipients?.find?.(row=>row.recipient===recipient),priorCode=priorContactCode(prior);
     const excluded=Array.isArray(value.excluded)?value.excluded.find(row=>!row.recipient||row.recipient===recipient):null;
     const code=priorCode||reportCode(excluded?.reason)||reportCode(value.error);
     if(code||!value.readyForReview||!value.reviewHash){issues.push({recipient,code:code||'mail_opportunity_preview_incomplete',recordedAt:prior?.recordedAt});continue;}
     reviews.push({...value,recipient,subject:value.subject||value.message?.subject||'',body:value.body||value.message?.body||'',cvVersionId:value.cvVersionId||selectedCV,...(proposal.editedDraftId?{editedDraftId:proposal.editedDraftId}:{})});
    }catch(e){const code=preparationCode(e);issues.push({recipient,code,recordedAt:e.priorContact?.recordedAt});if(apiRetryAt(e)){requestError(requested,'preview',e,'mail_opportunity_preview_unavailable');break;}if(['gp_preparation_timeout','mail_opportunity_bucket_changed'].includes(code))break;}
   }
   if(!current())return null;
   const readyForReview=reviews.length>0&&reviews.length+issues.length===addresses.length&&(!issues.length||allIssuesPermanent(issues));
   const checked={...proposal,...reviews[0],availableRecipients:available,selectedRecipients:readyForReview?reviews.map(review=>review.recipient):addresses,reviews,issues,readyForReview,missing:unique(issues.map(issue=>issue.code)),cvVersionId:selectedCV};
   updatePreview(requested,id,checked);return checked;
  }catch(e){if(current()){updatePreview(requested,id,{readyForReview:false,missing:[preparationCode(e)],cvVersionId:selectedCV});if(apiRetryAt(e))requestError(requested,'preview',e,'needs_evidence');}return null;}
 }
 async function prepare(ids,overrides={}){
  if(actionLock.current||anyDirty()||coolingDown())return;const requested=scope,operation={scope:requested,kind:'prepare'};actionLock.current=operation;setBusy({...operation,ids});setError(null);
  try{const pending=[...ids];await Promise.allSettled([0,1].map(async()=>{while(pending.length&&alive(requested)&&matchingBucket()){const id=pending.shift();if(!canUse(opportunity(id))||TERMINAL.has(visibleResults[id]?.status)||isDirty(id))continue;await previewOne(id,requested,overrides[id]);}}));}
  finally{if(actionLock.current===operation)actionLock.current=null;if(alive(requested))setBusy(null);}
 }
 async function openItem(item){
  if(anyDirty())return;
  if(open?.scope===scope&&open.id===item.id){setOpen(null);return;}
  setOpen({scope,id:item.id});setError(null);
  if(researchList||priorContactCode(item.priorContact))return;
  await markRead(item);
  if(alive(scope)&&matchingBucket()&&openRef.current?.id===item.id&&canUse(item)&&cardCV(item.id)&&!previewRef.current[item.id]&&!isDirty(item.id)&&!TERMINAL.has(visibleResults[item.id]?.status))await prepare([item.id]);
 }
 async function markRead(item,current=()=>alive(scope)&&matchingBucket()){
  if(coolingDown())return;
  if(item.unread){
   try{await api(actionPath(item.id,'read'),{method:'POST',body:'{}'});if(current())setSnapshot(previous=>previous?.scope===scope?{...previous,unreadCount:item.bucket==='ready'?Math.max(0,(previous.unreadCount||0)-1):previous.unreadCount,items:previous.items.map(row=>row.id===item.id?{...row,unread:false}:row),focusedItem:previous.focusedItem?.id===item.id?{...previous.focusedItem,unread:false}:previous.focusedItem}:previous);}
   catch(e){if(current())requestError(scope,'read',e,'read_not_recorded');}
  }
 }
 async function send(ids,approved){
  if(actionLock.current||!ids.length||anyDirty()||coolingDown())return;
  const requested=scope,frozen=approved||ids.map(id=>({id,review:previewRef.current[id],deliveries:previewRef.current[id]?.reviews}));
  if(frozen.some(({id,review})=>previewRef.current[id]!==review||!canSend(id,review))){
   if(approved)setBatchReview(null);
   setError({scope,kind:'send',code:'review_changed'});return;
  }
  if(approved)setBatchReview(null);
  const operation={scope:requested,kind:'send'};actionLock.current=operation;setBusy({...operation,ids});setError(null);
  try{
   const accumulated=new Map(frozen.map(item=>[item.id,[]]));
   const pending=frozen.flatMap(item=>item.deliveries.map(review=>({id:item.id,review})));for(const item of frozen)updateResult(requested,item.id,{status:'sending'});
   const summarize=(id,outcome)=>{
    const values=accumulated.get(id);values.push(outcome);
    const entry=frozen.find(item=>item.id===id),prior=visibleResults[id]?.items||[];
    const merged=[...prior.filter(row=>!values.some(value=>value.recipient===row.recipient)),...values];
    const status=values.length<entry.deliveries.length?'sending':merged.every(row=>row.status==='sent')?'sent':merged.some(row=>['delivery_unknown','sending'].includes(row.status))?'delivery_unknown':merged.some(row=>row.status==='queued')?'queued':merged.some(row=>row.status==='sent')?'partial':'blocked';
    updateResult(requested,id,{status,items:merged});
    if(status==='blocked'||status==='partial'){const issues=values.filter(row=>row.status==='blocked').map(row=>({recipient:row.recipient,code:row.code||'review_changed',recordedAt:row.recordedAt}));updatePreview(requested,id,{...entry.review,readyForReview:false,reviews:[],requiresFreshReview:true,issues,missing:unique(issues.map(issue=>issue.code))});}
   };
   await Promise.allSettled([0,1].map(async()=>{while(pending.length&&alive(requested)){
    const item=pending.shift();
    if(coolingDown()){summarize(item.id,{recipient:item.review.recipient,status:'blocked',code:retry.current.error?.code||'review_changed'});continue;}
    try{
     const value=await api(actionPath(item.id,'send'),{method:'POST',body:JSON.stringify({cvVersionId:item.review.cvVersionId,recipient:item.review.recipient,reviewHash:item.review.reviewHash,confirmSend:true,...(MAIL_EDIT.test(item.review.editedDraftId||'')?{editedDraftId:item.review.editedDraftId}:{})})});
     const outcomes=Array.isArray(value.items)?value.items:[];
     const outcome=outcomes.find(row=>row.recipient===item.review.recipient)||outcomes[0],actual=outcome?.status||value.status;
     const status=actual==='sent'?'sent':actual==='sending'||actual==='delivery_unknown'?'delivery_unknown':actual==='queued'?'queued':'blocked';
     summarize(item.id,{recipient:item.review.recipient,status,code:reportCode(value.reason||value.error||outcome?.reason||outcome?.error||(status==='blocked'?actual:null))});
    }catch(e){
     const notStarted=e.status===503&&e.code==='storage_daily_read_limit'&&e.actionNotStarted===true;
     summarize(item.id,{recipient:item.review.recipient,status:notStarted?'blocked':!Number.isInteger(e.status)||e.status>=500?'delivery_unknown':'blocked',code:reportCode(e.code)||'send_result_unknown',recordedAt:e.priorContact?.recordedAt});
     if(apiRetryAt(e))requestError(requested,'send',e,'send_result_unknown');
    }
   }}));
  }finally{if(actionLock.current===operation)actionLock.current=null;if(alive(requested)){setBusy(null);await load();}}
 }
 function choose(id){setSelected(previous=>{const ids=previous.scope===scope?previous.ids:[];return {scope,ids:ids.includes(id)?ids.filter(value=>value!==id):ids.length<5?[...ids,id]:ids};});}
 function changePage(nextOffset){setSelected({scope,ids:[]});setPageState({scope,offset:nextOffset});}
 function changeBucket(value,item=null){
  if(!LIST_BUCKETS.includes(value)||value===bucket||anyDirty()||actionLock.current)return;
  focusNavigation.current++;setListChoice({scope,bucket:value});changePage(0);setFilter('all');setOpen(item?{scope,id:item.id}:null);setBatchReview(null);setFocusError(null);setError(null);
  setSnapshot(previous=>previous?.scope===scope?{...previous,focusedItem:item}:previous);
 }
 function changeSort(value){if(!['relevant','ready','newest'].includes(value)||value===sort||anyDirty()||actionLock.current)return;setSortChoice({scope,value});changePage(0);}
 function changeCV(id){if(!ownVersions.some(version=>version.id===id))return;const next={scope,id,fallback:false};cvRef.current=next;setCvChoice(next);setPreviews(previous=>({scope,items:Object.fromEntries(Object.entries(previous.scope===scope?previous.items:{}).filter(([key])=>cardCvRef.current.scope===scope&&cardCvRef.current.items[key]))}));setError(null);}
 function changeCardCV(id,cvVersionId){if(!ownVersions.some(version=>version.id===cvVersionId))return;const next={scope,items:{...(cardCvRef.current.scope===scope?cardCvRef.current.items:{}),[id]:cvVersionId}};cardCvRef.current=next;setCardCvChoice(next);setPreviews(previous=>({scope,items:Object.fromEntries(Object.entries(previous.scope===scope?previous.items:{}).filter(([key])=>key!==id))}));setCaseDirty(id,cvVersionId,false);setError(null);}
 async function saveMailEdit(id,edit){
  if(coolingDown())throw Object.assign(Error(retry.current.error?.code||'request_not_completed'),retry.current.error);
  if(actionLock.current)return null;const requested=scope,selectedCV=cardCV(id),operation={scope:requested,kind:'edit'};actionLock.current=operation;setBusy({...operation,ids:[id]});setError(null);
  try{
   const proposal=await api(actionPath(id,'edit'),{method:'POST',body:JSON.stringify({cvVersionId:selectedCV,...edit})});
   if(!alive(requested)||!matchingBucket()||cardCV(id)!==selectedCV)return null;
   if(!MAIL_EDIT.test(proposal.editedDraftId||'')||proposal.cvVersionId!==selectedCV||typeof proposal.body!=='string')throw Error('mail_opportunity_edit_changed');
   setCaseDirty(id,selectedCV,false);cacheDraft(requested,id,proposal);await previewOne(id,requested,undefined,proposal);return proposal;
  }catch(e){if(alive(requested)){const previous=previewRef.current[id];if(previous)updatePreview(requested,id,{...previous,readyForReview:false,reviews:[],requiresFreshReview:true,missing:[e.code||e.message||'mail_opportunity_edit_unavailable']});requestError(requested,'edit',e,'mail_opportunity_edit_unavailable');}throw e;}
  finally{if(actionLock.current===operation)actionLock.current=null;if(alive(requested))setBusy(null);}
 }
 function chooseRecipient(id,recipient){if(isDirty(id))return;const group=previewRef.current[id],selected=recipientRef.current[id]||group?.availableRecipients||[],next=selected.includes(recipient)?selected.filter(value=>value!==recipient):[...selected,recipient];setRecipientChoices(previous=>({scope,items:{...(previous.scope===scope?previous.items:{}),[id]:next}}));updatePreview(scope,id,{...group,selectedRecipients:next,readyForReview:false,reviews:[],missing:['recipient_selection_changed']});prepare([id],{[id]:next});}
 useEffect(()=>{if(open?.scope===scope&&canUse(opportunity(open.id))&&cardCV(open.id)&&!previewRef.current[open.id]&&!isDirty(open.id)&&!actionLock.current&&!TERMINAL.has(visibleResults[open.id]?.status))prepare([open.id]);},[scope,open?.id,cvId,cardCvChoice,bucket]);
 const allItems=focusedItem&&open?.scope===scope&&open.id===focusedItem.id?(items.some(item=>item.id===focusedItem.id)?items.map(item=>item.id===focusedItem.id?focusedItem:item):[...items,focusedItem]):items;
 const shown=allItems.filter(item=>filter==='new'?item.unread:filter==='high'?item.fit?.priority==='high':true);
 const selectable=shown.filter(item=>canUse(item)&&!TERMINAL.has(visibleResults[item.id]?.status));
 const activeOpen=open?.scope===scope?allItems.find(item=>item.id===open.id):null,activeReview=activeOpen?visiblePreviews[activeOpen.id]:null,activeResult=activeOpen?visibleResults[activeOpen.id]:null;
 const activeReady=canSend(activeOpen?.id,activeReview);
 const labelResult=status=>status==='sent'?t('ارسال شد','Sent'):status==='sending'?t('در حال ارسال…','Sending…'):status==='queued'?t('در صف ارسال','Queued'):status==='delivery_unknown'?t('نتیجه نامشخص؛ دوباره ارسال نکنید','Unconfirmed; do not send again'):status==='partial'?t('فقط به بعضی گیرندگان ارسال شد','Sent to some recipients'):t('ارسال انجام نشد؛ نتیجه را بررسی کنید','Not sent; review the result');
 const number=value=>value.toLocaleString(interfaceLocale('fa-IR'));
 const claimedRecipients=new Set(selectionIds.flatMap(id=>(visibleResults[id]?.items||[]).filter(row=>TERMINAL.has(row.status)).map(row=>row.recipient.toLowerCase())));
 const batchRows=selectionIds.map(id=>{
  const item=opportunity(id),review=visiblePreviews[id],result=visibleResults[id];
  const title=item?.clinicName||item?.title||review?.subject||t('آگهی انتخاب‌شده','Selected opportunity');
  const deliveries=[],duplicates=[];
  const ready=canSend(id,review);
  if(ready)for(const delivery of review.reviews){
   const address=delivery.recipient.toLowerCase();
   if(claimedRecipients.has(address))duplicates.push(delivery.recipient);
   else{claimedRecipients.add(address);deliveries.push(delivery);}
  }
  const issues=review?.issues?.length?review.issues:!ready&&review?reviewIssues(review):!canUse(item)&&priorContactCode(item?.priorContact)?[{code:priorContactCode(item.priorContact),recordedAt:item.priorContact.recordedAt}]:[];
  const canPrepare=canUse(item)&&Boolean(cardCV(id))&&!ready&&!TERMINAL.has(result?.status)&&!allIssuesPermanent(issues);
  const reason=result?labelResult(result.status):ready||issues.length?'':!item?t('آگهی دیگر در این صفحه نیست.','This opportunity is no longer on this page.'):!canUse(item)?codeText(item.status):!cardCV(id)?codeText('cv_required'):isDirty(id)?t('ویرایش نامه را ذخیره کنید.','Save your letter edits.'):t('نامه هنوز آماده نشده است.','The letter has yet to be prepared.');
  return {id,title,review,result,deliveries,duplicates,canPrepare,reason,issues};
 });
 const batchReady=batchRows.filter(row=>row.deliveries.length),batchPending=batchRows.filter(row=>row.canPrepare);
 const firstPreparation=batchPending.some(row=>!row.review||row.review.cvVersionId!==cardCV(row.id));
 const sentCount=batchRows.filter(row=>row.result?.status==='sent').length;
 const batchSent=batchRows.length>0&&sentCount===batchRows.length;
 const visibleBatch=batchReview?.scope===scope?batchReview:null;
 if(person!=='arash')return null;
 if(!cloud)return <section className="panel mail-opportunities" aria-label={t('فرصت‌های پیدا شده در ایمیل','Opportunities found in email')}><h3>{t('فرصت‌های پیدا شده در ایمیل','Opportunities found in email')}</h3><p className="section-help">{t('این بخش پس از ورود امن به حساب ابری، فرصت‌های خصوصی پیدا شده در Gmail خودتان را نشان می‌دهد.','After secure cloud sign-in, this section shows private opportunities found in your own Gmail.')}</p></section>;
 return <section className="panel mail-opportunities" id="mail-opportunities" aria-label={t('فرصت‌های پیدا شده در ایمیل','Opportunities found in email')}>
  <div className="mail-opportunities-heading"><div><h3><Bell size={20}/>{t('فرصت‌هایی که در ایمیل شما پیدا شده','Opportunities found in your email')}</h3></div><button type="button" className="secondary" disabled={Boolean(busyHere)||hasDirty} onClick={load}><RefreshCw size={15}/>{t('تازه‌سازی','Refresh')}</button></div>
  <div className="mail-opportunity-lists" role="group" aria-label={t('فهرست‌های فرصت ایمیلی','Email opportunity lists')}>
   <button type="button" className="secondary" aria-pressed={bucket==='ready'} disabled={Boolean(busyHere)||hasDirty} onClick={()=>changeBucket('ready')}>{t('صندوق نامه‌های آماده','Ready-letter inbox')}{unreadCount>0&&<span className="mail-opportunity-count" aria-label={t('خوانده‌نشده','Unread')}>{number(unreadCount)}</span>}</button>
   <button type="button" className="secondary" aria-pressed={general} disabled={Boolean(busyHere)||hasDirty} onClick={()=>changeBucket('general')}>{t('استعلام‌های عمومی','General enquiries')}{ownedSnapshot?.generalCount>0&&<span className="mail-opportunity-general-count">{number(ownedSnapshot.generalCount)}</span>}</button>
   <button type="button" className="secondary" aria-pressed={researchList} disabled={Boolean(busyHere)||hasDirty} onClick={()=>changeBucket('research')}>{t('همهٔ سرنخ‌ها','All leads')}{Number.isFinite(ownedSnapshot?.allCount)&&<span className="mail-opportunity-general-count">{number(ownedSnapshot.allCount)}</span>}</button>
  </div>
  <p className="section-help mail-opportunity-list-help">{researchList?t('همهٔ موارد یافت‌شده در این صندوق و وضعیت بررسی یا مکاتبهٔ هر کدام را اینجا می‌بینید. برای اقدام روی مورد آماده، آن را در صندوق نامه‌ها یا بخش استعلام‌های عمومی باز کنید.','See every lead found in this mailbox and its research or correspondence status. Open an actionable item in the ready-letter inbox or general enquiries to review it.'):general?t('اگر پنج روز از شروع بررسی بگذرد و برای نامهٔ اختصاصی اطلاعات کافی پیدا نشود، مورد اینجا می‌آید. با گیرندهٔ تأییدشده می‌توانید یک استعلام عمومی را بازبینی و ارسال کنید.','Items appear here when five days of research have not yielded enough detail for a tailored letter. With a verified recipient, you can review and send a general enquiry.'):t('اینجا نامه‌های اختصاصی آمادهٔ بازبینی را می‌بینید. بررسی بقیهٔ سرنخ‌ها در پس‌زمینه ادامه دارد.','Review prepared, tailored letters here. Research on the remaining leads continues in the background.')}</p>
  <div className="mail-opportunities-controls"><label>{t('صندوق منبع و فرستنده','Source and sender mailbox')}<select aria-label={t('صندوق فرصت‌های ایمیلی','Email opportunity mailbox')} value={mailbox} disabled={Boolean(busyHere)||hasDirty} onChange={event=>setMailbox(event.target.value)}><option value="primary">{googleAccountLabel(person,'primary',connection?.state.email)}</option><option value="secondary">{googleAccountLabel(person,'secondary',secondaryConnection?.state.email)}</option></select></label>{!researchList&&<label>{t('رزومهٔ پیش‌فرض این صفحه','Default CV for this page')}<select aria-label={t('رزومهٔ فرصت‌های ایمیلی','Email opportunity CV')} value={cvId} disabled={Boolean(busyHere)||hasDirty} onChange={event=>changeCV(event.target.value)}><option value="" disabled={ownVersions.length>0}>{t('رزومه را انتخاب کنید','Select a CV')}</option>{ownVersions.map(version=><option key={version.id} value={version.id}>{cvLabel(version)}{(version.isDefault||version.is_default)?t(' · پیش‌فرض',' · Default'):''}</option>)}</select></label>}<label>{t('ترتیب نمایش','Sort opportunities')}<select aria-label={t('ترتیب فرصت‌های ایمیلی','Email opportunity order')} value={sort} disabled={Boolean(busyHere)||hasDirty} onChange={event=>changeSort(event.target.value)}><option value="relevant">{t('فرصت‌های مرتبط‌تر، از تازه به قدیمی','Most relevant first, newest within each group')}</option><option value="ready">{t('ابتدا موارد آمادهٔ ارسال','Ready to send first')}</option><option value="newest">{t('جدیدترین پیام‌ها','Newest messages first')}</option></select></label><label>{t('نمایش','Show')}<select value={filter} disabled={Boolean(busyHere)||hasDirty} onChange={event=>{setFilter(event.target.value);setSelected({scope,ids:[]});}}><option value="all">{t('همهٔ موارد','All items')}</option><option value="new">{t('تازه و خوانده‌نشده','New and unread')}</option><option value="high">{t('اولویت بررسی بیشتر','Higher review priority')}</option></select></label></div>
  {!researchList&&cvChoice.scope===scope&&cvChoice.fallback&&<p className="section-help mail-opportunity-cv-fallback">{t('چون رزومهٔ پیش‌فرضی ثبت نشده، جدیدترین نسخهٔ همین حساب برای این صفحه انتخاب شد. رزومهٔ هر آگهی را می‌توانید کنار همان نامه عوض کنید.','No saved default CV is set, so this account’s latest version was selected for this page. You can change the CV beside each opportunity’s letter.')}</p>}
  {focusError?.scope===scope&&<div className="notice" role="alert">{t('این فرصت در حساب و صندوق انتخاب‌شده در دسترس نیست. وارد حساب مالک لینک شوید.','This opportunity is unavailable in the selected account and mailbox. Sign in to the account that owns this link.')}</div>}
  {quotaError&&<div className="notice" role="status"><p>{storageDailyReadLimitNotice(quotaError,en)}</p></div>}
  {errorHere&&errorHere.code!=='storage_daily_read_limit'&&<div className="notice" role="alert">{errorHere.kind==='load'&&!knownReason(errorHere.code,en)&&<p>{t('فهرست تازه دریافت نشد. اطلاعات قبلی همین حساب در صفحه مانده است.','The latest list could not be loaded. This account’s previous items remain on the page.')}</p>}<MailFailure code={errorHere.code} en={en}/>{/reconnect|not_connected|scope/.test(errorHere.code)&&<button type="button" className="secondary" onClick={onSettings}>{t('بررسی اتصال همین حساب','Check this account’s connection')}</button>}</div>}
  {!researchList&&!google.connected&&<p className="section-help">{t('برای ارسال، اتصال و مجوز Gmail همین صندوق باید برقرار باشد.','Sending requires this mailbox’s Gmail connection and permission.')} <button type="button" className="text-button" onClick={onSettings}>{t('اتصال‌ها و تنظیمات','Connections and settings')}</button></p>}
  {!researchList&&<div className="mail-opportunities-selection"><label><input type="checkbox" checked={selectionIds.length>0&&selectionIds.length===Math.min(5,selectable.length)} disabled={!selectable.length||Boolean(busyHere)} onChange={()=>setSelected({scope,ids:selectionIds.length?[]:selectable.slice(0,5).map(item=>item.id)})}/>{t('انتخاب تا ۵ مورد این صفحه','Select up to 5 items on this page')}</label><span>{selectionIds.length.toLocaleString(interfaceLocale('fa-IR'))}{t(' آگهی انتخاب شده',' opportunities selected')}</span></div>}
  {!cache&&!errorHere&&<p role="status">{t('در حال دریافت فرصت‌های همین حساب…','Loading this account’s opportunities…')}</p>}
  {cache&&!shown.length&&<p className="section-help">{researchList?t('فعلاً سرنخی با این فیلتر وجود ندارد.','There are no leads matching this filter yet.'):general?t('فعلاً استعلام عمومی با این فیلتر وجود ندارد.','There are no general enquiries matching this filter yet.'):t('فعلاً نامهٔ آماده‌ای با این فیلتر وجود ندارد.','There are no ready letters matching this filter yet.')}</p>}
  <div className="mail-opportunities-list">{shown.map(item=>{
   const review=visiblePreviews[item.id],result=visibleResults[item.id],opened=open?.scope===scope&&open.id===item.id,preparing=busyHere?.kind==='prepare'&&busyHere.ids.includes(item.id),terminal=TERMINAL.has(result?.status),selectedCV=cardCV(item.id);
   const cachedDraft=item.draft?.cvVersionId===selectedCV?item.draft:null,sourceChanged=Boolean(review?.requiresFreshReview||review?.evidenceHash&&cachedDraft?.evidenceHash&&review.evidenceHash!==cachedDraft.evidenceHash),dirty=isDirty(item.id);
   const letterProposal=review?.cvVersionId===selectedCV&&(review.body||review.message?.body)?review:cachedDraft?{...cachedDraft,...(review?.cvVersionId===selectedCV?review:{}),body:cachedDraft.body}:review;
   const outreachMode=letterProposal?.outreachMode||item.draft?.outreachMode||item.outreachMode;
   const ready=canSend(item.id,review),usable=canUse(item),prior=priorContactCode(item.priorContact);
   const issues=usable&&review?.issues?.length?review.issues:usable&&review&&!ready?reviewIssues(review):[],permanent=!ready&&allIssuesPermanent(issues);
   const nextBucket=researchList&&!prior&&!item.reviewReason&&item.canPrepare!==false&&item.bucket!=='research'?item.bucket:null;
   const modeLabel=item.bucket==='general'?t('استعلام عمومی همکاری','General employment enquiry'):outreachMode==='initial_enquiry'?t('استعلام اولیهٔ همکاری','Initial employment enquiry'):outreachMode==='job_application'?t('درخواست برای آگهی شغلی','Job application'):null;
   const recipients=review?.selectedRecipients||[],source=safeURL(item.sourceUrl),mailId=item.provenance?.gmailId;
   const gmailLink=/^[a-zA-Z0-9_-]{1,200}$/.test(mailId||'')&&google.email?'https://mail.google.com/mail/?authuser='+encodeURIComponent(google.email)+'#all/'+encodeURIComponent(mailId):null;
   return <article className={'mail-opportunity'+(focus?.id===item.id?' mail-opportunity-highlight':'')} id={'mail-opportunity-'+item.id} key={scope+':'+item.id}>
    <header>{!researchList&&<input type="checkbox" aria-label={t('انتخاب آگهی ','Select opportunity ')+(item.clinicName||item.title)} checked={selectionIds.includes(item.id)} disabled={Boolean(busyHere)||terminal||!usable||(!selectionIds.includes(item.id)&&selectionIds.length>=5)} onChange={()=>choose(item.id)}/>}<button type="button" className="mail-opportunity-title" aria-expanded={opened} onClick={()=>openItem(item)}><strong data-no-translate><MixedText>{item.clinicName||item.title}</MixedText></strong><small data-no-translate><MixedText>{item.title}</MixedText></small></button>{item.unread&&<span className="mail-opportunity-new">{t('تازه','New')}</span>}{!researchList&&(usable||terminal)&&<button type="button" className="mail-opportunity-send" disabled={Boolean(busyHere)||terminal||hasDirty||!usable||opened&&permanent} onClick={()=>{if(ready)send([item.id]);else if(opened)prepare([item.id]);else openItem(item);}}>{terminal?<>{result.status==='sent'?<Check size={17}/>:<RefreshCw size={17} className={result.status==='sending'?'spin':''}/>} {labelResult(result.status)}</>:preparing?<><RefreshCw size={17} className="spin"/>{t('در حال آماده‌سازی…','Preparing…')}</>:<><Send size={17}/>{dirty?t('ابتدا ویرایش نامه را ذخیره کنید','Save the letter edit first'):ready?t('تأیید و ارسال ایمیل و رزومه','Confirm and send email and CV'):opened&&permanent?t('ارسال برای گیرندهٔ فعلی در دسترس نیست','Sending unavailable for the selected recipient'):general?t('بازبینی استعلام عمومی','Review general enquiry'):t('بررسی و ارسال ایمیل','Review and send email')}</>}</button>}{general&&!usable&&!terminal&&<span className="mail-opportunity-contact-pending">{t('در انتظار تأیید راه تماس','Awaiting contact verification')}</span>}<button type="button" className="mail-opportunity-toggle" aria-label={opened?t('بستن جزئیات آگهی','Close opportunity details'):t('بازکردن جزئیات آگهی','Open opportunity details')} onClick={()=>openItem(item)}><ChevronDown size={18}/></button></header>
    <div className="mail-opportunity-meta"><span>{item.sourceKind==='linkedin_alert'?t('اعلان LinkedIn','LinkedIn alert'):t('پیام کاری در Gmail','Job message in Gmail')}</span><span>{date(item.receivedAt)}</span>{modeLabel&&<span className={'mail-opportunity-mode mode-'+(item.bucket==='general'?'general_enquiry':outreachMode)}>{modeLabel}</span>}<span className={"mail-opportunity-research-badge "+(item.research?.verified===true?"research-checked":"research-lead")}>{item.research?.verified===true?t('اطلاعات عمومی مرکز بررسی شده','Practice public information checked'):t('سرنخ ایمیلی؛ بررسی مرکز ادامه دارد','Email lead; practice check pending')}</span><span>{item.fit?.priority==='high'?t('ارزش بررسی بیشتری دارد','Higher review priority'):t('نیازمند بررسی شرایط','Requirements need review')}</span>{item.overlap?.status==='verified_own_bank_match'&&<span>{t('با بانک خصوصی مراکز شما همپوشانی دارد','Matches your private clinic bank')}</span>}{['dismissed','source_removed'].includes(item.status)&&<span>{codeText(item.status)}</span>}</div>
    {opened&&<div className="mail-opportunity-detail">
     {prior&&<div className="notice mail-opportunity-action-note" role="status"><MailFailure code={prior} recordedAt={item.priorContact.recordedAt} en={en}/></div>}
     {!prior&&item.reviewReason&&<div className="notice mail-opportunity-action-note" role="status"><MailFailure code={item.reviewReason} en={en}/></div>}
     {!prior&&(general||researchList&&item.bucket==='general')&&item.canPrepare!==true&&<div className="notice mail-opportunity-action-note" role="status"><MailFailure code={item.generalReason||'published_recruitment_contact_required'} en={en}/></div>}
     {researchList&&item.bucket==='research'&&!prior&&!item.reviewReason&&<p className="section-help">{t('این سرنخ هنوز نامهٔ آماده‌ای برای اقدام ندارد. وضعیت منبع را در همین کارت ببینید.','This lead has no prepared letter yet. The source status is available on this card.')}</p>}
     {nextBucket&&<button type="button" className="secondary mail-opportunity-open-list" onClick={()=>changeBucket(nextBucket,item)}>{nextBucket==='ready'?t('بازبینی در صندوق نامه‌های آماده','Review in the ready-letter inbox'):t('بازبینی در استعلام‌های عمومی','Review in general enquiries')}</button>}
     {issues.length>0&&!terminal&&<div className="notice mail-opportunity-action-note" role="status"><strong>{ready?t('گیرنده‌هایی که در این ارسال نیستند','Recipients excluded from this send'):t('پیش‌نمایش هنوز قابل تأیید نیست','Preview cannot be approved yet')}</strong>{issues.map((issue,index)=><MailFailure key={issue.code+':'+index} {...issue} en={en}/>)}{!ready&&!permanent&&<button type="button" className="secondary" disabled={Boolean(busyHere)||!selectedCV||dirty} onClick={()=>prepare([item.id])}>{t('بررسی دوبارهٔ آمادگی نامه','Check letter readiness again')}</button>}{issues.some(({code})=>/reconnect|google_connection|not_connected|scope|gmail_send_consent/.test(code))&&<button type="button" className="secondary" onClick={onSettings}>{t('بررسی اتصال همین حساب','Check this account’s connection')}</button>}</div>}
     {result&&<div className={'mail-opportunity-result result-'+result.status} role="status"><strong>{labelResult(result.status)}</strong>{result.code&&<MailFailure code={result.code} en={en}/>} {result.items?.map((row,index)=><div key={row.id||index}><p><bdi>{row.recipient}</bdi> · {labelResult(row.status)}</p>{row.code&&row.status!=='blocked'&&<MailFailure code={row.code} en={en}/>}</div>)}{result.status==='delivery_unknown'&&<p>{t('ممکن است Gmail نامه را پذیرفته باشد. ابتدا پوشهٔ ارسال‌شده‌ها و نتیجهٔ صف را بررسی کنید.','Gmail may have accepted the message. Check Sent and the queue result before taking another action.')}</p>}</div>}
     {!researchList&&(usable||terminal)&&<><div className="mail-opportunity-card-cv"><label>{t('رزومهٔ همین آگهی','CV for this opportunity')}<select aria-label={t('رزومهٔ همین آگهی','CV for this opportunity')} value={selectedCV} disabled={Boolean(busyHere)||terminal||dirty} onChange={event=>changeCardCV(item.id,event.target.value)}>{!selectedCV&&<option value="">{t('رزومه را انتخاب کنید','Select a CV')}</option>}{ownVersions.map(version=><option key={version.id} value={version.id}>{cvLabel(version)}{(version.isDefault||version.is_default)?t(' · پیش‌فرض ذخیره‌شده',' · Saved default'):''}</option>)}</select></label><small>{t('فقط پیوست همین درخواست تغییر می‌کند؛ متن و تأیید ارسال دوباره بررسی می‌شوند.','Only this application’s attachment changes; its letter and send review are checked again.')}</small></div>
     <PrivateMailLetter key={scope+':'+item.id+':'+selectedCV} proposal={letterProposal} general={general} sourceChanged={sourceChanged} disabled={Boolean(busyHere)||terminal||!selectedCV} preparing={preparing} en={en} onDirtyChange={changed=>setCaseDirty(item.id,selectedCV,changed)} onSave={edit=>saveMailEdit(item.id,edit)} onRefresh={()=>{setCaseDirty(item.id,selectedCV,false);prepare([item.id]);}}/></>}
     <MailResearchDetails research={item.research} en={en} date={date}/><div className="mail-opportunity-signals">{[['level1',t('نظارت Level 1','Level 1 supervision')],['sponsorship',t('اسپانسرشیپ کارفرما','Employer visa sponsorship')],['pesci',t('مدارک و سمت PESCI','PESCI position and documents')]].map(([key,title])=><div key={key}><strong>{title}</strong><span>{item.fit?.[key]==='supported'?t('در متن آمده؛ نیازمند تأیید','Mentioned; confirmation required'):item.fit?.[key]==='restricted'?t('محدودیت در متن آمده','Restriction stated'):t('هنوز روشن نیست','Not established')}</span></div>)}</div>{item.fit?.why?.some(code=>fitReasons[code])&&<details className="mail-opportunity-fit"><summary>{t('چرا این مورد ارزش بررسی دارد؟','Why is this item worth reviewing?')}</summary><ul>{item.fit.why.filter(code=>fitReasons[code]).map(code=><li key={code}>{fitReasons[code][en?1:0]}</li>)}</ul></details>}<p className="section-help">{t('این ارزیابی از متن پیام و منبع آن است؛ تأیید جاب‌آفر، سوپروایزر یا ویزا نیست.','This assessment uses the message and its source; it does not confirm an offer, supervisor or visa.')}</p><div className="mail-opportunity-source-actions">{source&&<a className="secondary" href={source} target="_blank" rel="noreferrer">{t('بازکردن منبع آگهی','Open opportunity source')}<ExternalLink size={14}/></a>}{gmailLink&&<a className="text-button" href={gmailLink} target="_blank" rel="noreferrer">{t('بازکردن ایمیل منبع در همین حساب','Open the source email in this account')}<Mail size={14}/></a>}</div>
     {usable&&review?.availableRecipients?.length>0&&<fieldset className="mail-opportunity-recipients"><legend>{t('گیرندگان این آگهی','Recipients for this opportunity')}</legend>{review.availableRecipients.map(recipient=><label key={recipient}><input type="checkbox" checked={!persistentIssueAt(review,recipient)&&(recipientRef.current[item.id]||review.selectedRecipients||review.availableRecipients).includes(recipient)} disabled={Boolean(busyHere)||terminal||dirty||persistentIssueAt(review,recipient)||Boolean(result?.items?.some(row=>row.recipient===recipient&&TERMINAL.has(row.status)))} onChange={()=>chooseRecipient(item.id,recipient)}/><bdi>{recipient}</bdi></label>)}</fieldset>}
     {review&&ready&&<section className="mail-opportunity-review"><h4><FileText size={17}/>{t('ایمیل و پیوست‌های آمادهٔ ارسال','Email and attachments ready to send')}</h4><dl><div><dt>{t('فرستنده','Sender')}</dt><dd><bdi>{review.sender}</bdi></dd></div><div><dt>{t('گیرندگان','Recipients')}</dt><dd>{recipients.map(recipient=><bdi key={recipient}>{recipient}</bdi>)}</dd></div><div><dt>{t('رزومه','CV')}</dt><dd data-no-translate>{cvLabel(ownVersions.find(version=>version.id===review.cvVersionId))}</dd></div></dl>{(Array.isArray(review.reviews)&&review.reviews.length?review.reviews:[review]).map((delivery,index)=><section className="mail-opportunity-final-delivery" key={delivery.recipient||index}>{review.reviews?.length>1&&<p>{t('گیرندهٔ همین ایمیل','Recipient for this email')} · <bdi>{delivery.recipient}</bdi></p>}<ReviewedMailDocuments delivery={delivery} en={en} inline/></section>)}<p className="section-help">{t('با دکمهٔ سبز، همین متن ایمیل و پیوست‌های نمایش‌داده‌شده از Gmail انتخاب‌شده ارسال می‌شوند.','The green button sends this exact email and the displayed attachments from the selected Gmail account.')}</p></section>}
     {usable&&!review&&!selectedCV&&<p className="notice">{codeText('cv_required')}</p>}
    </div>}
   </article>;
  })}</div>
  {(offset>0||cache?.more)&&<nav className="mail-opportunity-pages" aria-label={t('صفحه‌های فرصت‌های ایمیلی','Email opportunity pages')}><button type="button" className="secondary" disabled={Boolean(busyHere)||hasDirty||offset===0} onClick={()=>{changePage(Math.max(0,offset-25));setOpen(null);}}>{t('صفحهٔ قبل','Previous page')}</button><span>{t('صفحهٔ ','Page ')}{(Math.floor(offset/25)+1).toLocaleString(interfaceLocale('fa-IR'))}</span><button type="button" className="secondary" disabled={Boolean(busyHere)||hasDirty||!cache?.more||!Number.isInteger(cache?.nextOffset)} onClick={()=>{changePage(cache.nextOffset);setOpen(null);}}>{t('موارد قدیمی‌تر','Older items')}</button></nav>}
  {visibleBatch&&<dialog className="mail-opportunity-batch-dialog" ref={batchDialog} aria-labelledby="mail-opportunity-batch-title" onClose={()=>setBatchReview(null)}>
   <div className="mail-opportunity-batch-review">
    <h4 id="mail-opportunity-batch-title">{t('بازبینی نهایی آگهی‌های انتخاب‌شده','Final review of selected opportunities')}</h4>
    <p>{visibleBatch.ready.length?t('نامه‌ها، گیرندگان و رزومه‌ها را پیش از ارسال مرور کنید.','Review the letters, recipients, and CVs before sending.'):t('وضعیت هر آگهی در این فهرست آمده است.','Check the status of each opportunity below.')}</p>
    <ol>{visibleBatch.rows.map(row=><li key={row.id}>
     <strong data-no-translate><MixedText>{row.title}</MixedText></strong>
     {row.deliveries.length>0&&<>
      <p>{t('رزومه','CV')} · <span data-no-translate>{cvLabel(ownVersions.find(version=>version.id===row.review.cvVersionId))}</span></p>
      {row.deliveries.map(delivery=><div key={delivery.recipient} className="mail-opportunity-batch-delivery">
       <p>{t('فرستنده','Sender')} · <bdi>{delivery.sender}</bdi></p>
       <p>{t('گیرنده','Recipient')} · <bdi>{delivery.recipient}</bdi></p>
       <ReviewedMailDocuments delivery={delivery} en={en}/>
      </div>)}
     </>}
     {row.duplicates.map(address=><p key={address}>{t('گیرندهٔ مشترک گروه','Shared recipient in this batch')} · <bdi>{address}</bdi></p>)}
     {row.reason&&<p role="status">{row.reason}</p>}
     {row.issues?.map((issue,index)=><MailFailure key={issue.code+':'+index} {...issue} en={en}/>)}
     {row.result?.items?.map(outcome=><div key={outcome.recipient}><p><bdi>{outcome.recipient}</bdi> · {labelResult(outcome.status)}</p>{outcome.code&&outcome.status!=='blocked'&&<MailFailure code={outcome.code} en={en}/>}</div>)}
    </li>)}</ol>
   </div>
   <footer>
    <button type="button" className="secondary" autoFocus onClick={()=>batchDialog.current.close()}>{t('بازگشت','Back')}</button>
    {visibleBatch.ready.length>0&&<button type="button" className="mail-opportunity-send" disabled={Boolean(busyHere)||hasDirty||Boolean(quotaError)} onClick={()=>send(visibleBatch.ready.map(row=>row.id),visibleBatch.ready)}><Send size={18}/>{t('تأیید و ارسال برای ','Confirm and send for ')}{number(visibleBatch.ready.length)}{t(' آگهی',' opportunities')}</button>}
   </footer>
  </dialog>}
  {!researchList&&!selectionIds.length&&activeOpen&&(activeReady||TERMINAL.has(activeResult?.status))&&<FloatingSendDock><div className="mail-opportunity-batch" role="region" aria-label={t('ارسال همین فرصت ایمیلی','Send this email opportunity')}><div><strong data-no-translate><MixedText>{activeOpen.clinicName||activeOpen.title}</MixedText></strong><small>{t('رزومه: ','CV: ')}<span data-no-translate>{cvLabel(ownVersions.find(version=>version.id===activeReview?.cvVersionId))}</span>{t('؛ گیرندگان: ','; recipients: ')}{Number(activeReview?.selectedRecipients?.length||0).toLocaleString(interfaceLocale('fa-IR'))}</small></div><button type="button" className="mail-opportunity-send" disabled={Boolean(busyHere)||hasDirty||TERMINAL.has(activeResult?.status)} onClick={()=>send([activeOpen.id])}>{TERMINAL.has(activeResult?.status)?<>{activeResult.status==='sent'?<Check size={18}/>:<RefreshCw size={18} className={activeResult.status==='sending'?'spin':''}/>} {labelResult(activeResult.status)}</>:<><Send size={18}/>{t('تأیید و ارسال ایمیل و رزومه','Confirm and send email and CV')}</>}</button></div></FloatingSendDock>}
  {batchRows.length>0&&<FloatingSendDock><div className="mail-opportunity-batch" role="region" aria-label={t('ارسال گروهی فرصت‌های ایمیلی','Email opportunity batch sending')}>
   <div>
    <strong>{number(batchRows.length)}{t(' آگهی انتخاب شده',' opportunities selected')}</strong>
    <small aria-live="polite">
     {[[batchReady.length,t('آمادهٔ ارسال','ready to send')],[sentCount,t('ارسال شد','sent')],[batchRows.length-batchReady.length-sentCount,t('نیازمند بررسی','need review')]].filter(([count])=>count>0).map(([count,label])=>number(count)+' '+label).join(' · ')}
    </small>
   </div>
   {busyHere?.kind==='send'?<button type="button" className="mail-opportunity-send" disabled><RefreshCw size={18} className="spin"/>{labelResult('sending')}</button>:
    busyHere?.kind==='prepare'?<button type="button" className="mail-opportunity-send" disabled><RefreshCw size={18} className="spin"/>{t('در حال آماده‌سازی…','Preparing…')}</button>:
    hasDirty?<button type="button" className="mail-opportunity-send" disabled>{t('ابتدا ویرایش نامه‌ها را ذخیره کنید','Save the letter edits first')}</button>:
    batchSent?<button type="button" className="mail-opportunity-send" disabled><Check size={18}/>{t('ارسال شد','Sent')}</button>:
    batchReady.length>0&&!firstPreparation?<button type="button" className="mail-opportunity-send" disabled={Boolean(busyHere)||hasDirty||Boolean(quotaError)} onClick={()=>setBatchReview({scope,rows:batchRows,ready:batchReady})}><Send size={18}/>{t('بازبینی و ارسال برای ','Review and send for ')}{number(batchReady.length)}{t(' آگهی',' opportunities')}</button>:
    batchPending.length>0&&<button type="button" className="mail-opportunity-send" disabled={Boolean(busyHere)||hasDirty||Boolean(quotaError)} onClick={()=>prepare(batchPending.map(row=>row.id))}>
     <FileText size={18}/>{firstPreparation?t('آماده‌کردن نامه برای ','Prepare letters for '):t('بررسی دوبارهٔ ','Check again for ')}{number(batchPending.length)}{t(' آگهی',' opportunities')}
    </button>}
   {(batchReady.length===0||firstPreparation)&&<button type="button" className="text-button" disabled={Boolean(busyHere)} onClick={()=>setBatchReview({scope,rows:batchRows,ready:batchReady})}>{batchReady.length?t('بازبینی نامه‌های آماده','Review ready letters'):t('وضعیت آگهی‌ها','Opportunity status')}</button>}
   {batchReady.length>0&&!firstPreparation&&batchPending.length>0&&<button type="button" className="text-button" disabled={Boolean(busyHere)||hasDirty||Boolean(quotaError)} onClick={()=>prepare(batchPending.map(row=>row.id))}>{t('بررسی دوبارهٔ موارد دیگر','Check remaining items again')}</button>}
   <button type="button" className="text-button" disabled={Boolean(busyHere)} onClick={()=>setSelected({scope,ids:[]})}>{t('لغو انتخاب','Clear selection')}</button>
  </div></FloatingSendDock>}

 </section>;
}
