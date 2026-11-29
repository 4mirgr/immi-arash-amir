// Preparation failures never establish an OAuth failure or trigger a retry.
// Only fixed codes are displayed: provider responses may contain private URLs.
export function gpPreparationFailure(error,english=false){
 if(error?.code==='storage_daily_read_limit')return null;
 let code=null;
 if(error?.name==='AbortError'||error?.name==='TimeoutError')code='gp_preparation_timeout';
 else if(error instanceof TypeError&&/fetch|network|load failed/i.test(error.message||''))code='gp_preparation_network';
 else if(error?.code==='gp_package_unavailable')code='gp_package_unavailable';
 else if(Number.isInteger(error?.status)&&error.status>=500&&error.status<=599)code='gp_preparation_http_'+error.status;
 if(!code)return null;
 return english?'Application preparation is temporarily unavailable. Your selected CV and any loaded letter have been kept. Retry preparation; no email has been sent. Report code: '+code:'آماده‌سازی درخواست فعلاً انجام نشد. رزومهٔ انتخاب‌شده و نامه‌ای که قبلاً دریافت شده حفظ شده‌اند. دوباره آماده‌سازی را بزنید؛ هنوز ایمیلی ارسال نشده است. کد قابل گزارش: '+code;
}
