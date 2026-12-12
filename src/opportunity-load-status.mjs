import {api,apiRetryAt} from './api.js';

const codes=new Set(['opportunity_request_failed','opportunity_storage_not_configured','invalid_opportunity_filter','profile_access_denied','italy_scope_not_permitted','storage_daily_read_limit','aus_upstream_unavailable','upstream_timeout']);
export function opportunityReadFailure(error,cached,kind='list'){
 const status=Number.isInteger(error?.status)?error.status:null;
 const code=codes.has(error?.code)?error.code:null;
 const type=code==='storage_daily_read_limit'?'budget':status===401||status===403?'auth':status===504||error?.name==='TimeoutError'?'timeout':status===502?'gateway':status===429?'rate':status===400?'filters':status>=500?'server':status?'request':error?.name==='SyntaxError'?'data':'network';
 return {status,code,type,cached,kind,retryAt:apiRetryAt(error)};
}

export function opportunityReadMessage(failure,english=false){
 const t=(fa,en)=>english?en:fa;
 if(failure.type==='budget'){
  const at=failure.retryAt>Date.now()?new Intl.DateTimeFormat(english?'en-GB':'fa-IR-u-ca-persian',{timeZone:'Asia/Tehran',dateStyle:'medium',timeStyle:'short',hour12:false}).format(failure.retryAt):'';
  const notice=t('سهمیهٔ روزانهٔ خواندن اطلاعات سایت تمام شده است.','The site has reached its daily database read allowance.');
  const retry=at?t(' بررسی خودکار بعدی پس از '+at+' به وقت تهران است.',' Automatic checks resume after '+at+' Tehran time.'):'';
  return notice+retry+(failure.cached?t(' آخرین فهرست دریافتی همچنان در دسترس است.',' The last loaded list remains available.'):'');
 }
 const details={
  auth:t('دسترسی این حساب به فهرست باید دوباره تأیید شود.','Verify this account’s access to the list.'),
  timeout:t('سرور در زمان مجاز پاسخ نداد.','The request timed out waiting for the server.'),
  gateway:t('ارتباط درگاه سایت با سرور آگهی‌ها موقتاً قطع شد.','The site gateway temporarily lost its connection to the listings service.'),
  rate:t('سرور برای دریافت بعدی فاصله خواسته است.','The server has asked the app to wait before refreshing.'),
  filters:t('سرور یکی از فیلترهای انتخابی را نمی‌پذیرد.','The server rejected one of the selected filters.'),
  server:t('سرور نتوانست این درخواست را پردازش کند.','The server could not process this request.'),
  request:t('درخواست دریافت کامل نشد.','The request could not be completed.'),
  data:t('پاسخ آگهی‌ها کامل و قابل نمایش نبود.','The listings response could not be displayed.'),
  network:t('ارتباط با سرور برقرار نشد.','The request could not reach the server.'),
 };
 const subject=failure.kind==='sources'?t('وضعیت منابع دریافت نشد.','Source status could not be loaded.'):t('آگهی‌ها دریافت نشدند.','Listings could not be loaded.');
 const previous=failure.cached?t('نسخهٔ قبلی هنوز در دسترس است.','Your previously loaded data is still available.'):'';
 const retry=failure.retryAt>Date.now()?t(' دریافت بعدی پس از ',' Refresh available after ')+new Intl.DateTimeFormat(english?'en-GB':'fa-IR',{timeZone:'Asia/Tehran',dateStyle:'short',timeStyle:'short'}).format(failure.retryAt)+t(' به وقت تهران.',' Tehran time.'):'';
 return [subject,details[failure.type],previous].filter(Boolean).join(' ')+retry;
}

export async function opportunityGet(path,signal){
 const controller=new AbortController(),cancel=()=>controller.abort();
 if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
 let timedOut=false;
 const timeout=setTimeout(()=>{timedOut=true;controller.abort();},20000);
 try{return await api(path,{signal:controller.signal});}
 catch(error){if(timedOut&&!signal.aborted)throw new DOMException('Opportunity request timed out','TimeoutError');throw error;}
 finally{clearTimeout(timeout);signal.removeEventListener('abort',cancel);}
}

export async function readOpportunityPage(params,signal,{small=false,load=opportunityGet}={}){
 const query=new URLSearchParams(params),read=()=>load('opportunities?'+query,signal);
 if(!small)try{return {data:await read(),small:false};}
 catch(error){if(signal.aborted||apiRetryAt(error)>Date.now()||![502,504].includes(error?.status)&&error?.name!=='TimeoutError')throw error;}
 // Preserve the existing page and offsets. Smaller upstream reads avoid a
 // single expensive response when a Worker or the gateway hits its limit.
 const limit=Number(query.get('limit')),offset=Number(query.get('offset')),size=8,items=[];
 let initial=null;
 for(let start=0;start<limit;start+=size){
  if(signal.aborted)throw new DOMException('Opportunity request cancelled','AbortError');
  const count=Math.min(size,limit-start);query.set('limit',String(count));query.set('offset',String(offset+start));
  const result=await read(),records=Array.isArray(result)?result:result?.opportunities;
  if(!Array.isArray(records))throw new SyntaxError('Invalid opportunity response');
  initial??=result;
  items.push(...records);
  if(records.length<count||Number.isFinite(result.total)&&offset+start+count>=result.total)break;
 }
 if(query.get('sort')==='fit'){
  const rank={high:2,clarification:1,restricted:0};
  items.sort(query.get('profile')==='arash'?(a,b)=>(b.gpApplicationPriority?.tier||0)-(a.gpApplicationPriority?.tier||0)||(b.gpApplicationPriority?.priorityWeight||0)-(a.gpApplicationPriority?.priorityWeight||0):(a,b)=>(rank[b.fit?.priority]??1)-(rank[a.fit?.priority]??1));
 }
 return {data:{...(!Array.isArray(initial)?initial:{}),opportunities:items,limit,offset},small:true};
}
