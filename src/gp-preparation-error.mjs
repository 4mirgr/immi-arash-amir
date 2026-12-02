// Preparation failures never establish an OAuth failure or trigger a retry.
// Only fixed codes are displayed: provider responses may contain private URLs.
export const GP_PREPARATION_TIMEOUT_MS=30000;

// Used only for application preparation, never queueing, sending or schedules.
// Race the operation as well as aborting fetch: a stalled session preflight or
// transport that ignores AbortSignal must not keep the editor locked forever.
export async function gpPreparationRequest(operation,{signal}={}){
 const controller=new AbortController();let rejectCancelled;
 const cancelled=new Promise((_,reject)=>{rejectCancelled=reject;});
 const cancel=reason=>{if(controller.signal.aborted)return;const error=reason instanceof Error?reason:new DOMException('Preparation cancelled','AbortError');controller.abort(error);rejectCancelled(error);};
 const onAbort=()=>cancel(signal?.reason);
 const timer=setTimeout(()=>cancel(new DOMException('Preparation deadline reached','TimeoutError')),GP_PREPARATION_TIMEOUT_MS);
 signal?.addEventListener('abort',onAbort,{once:true});
 if(signal?.aborted)onAbort();
 try{return await Promise.race([Promise.resolve().then(()=>{if(controller.signal.aborted)throw controller.signal.reason;return operation(controller.signal);}),cancelled]);}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);}
}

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
