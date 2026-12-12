// Private workspace drafts are editable text, never queue rows or send approval.
import {googleAccountContext} from './google-account-scope.mjs';
import {getOwnedMailReplyContext} from './google-mail.mjs';
import {getOwnedClinicFollowUpContext} from './clinic-correspondence.mjs';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const fields=['id','updatedAt','mailbox','subject','body','to','cvVersionId','coverLetter','clinicIds','kind','replyContext','followUpContext','opportunityId','sourceLabel'];
export class PanelDraftError extends Error{
 constructor(status,code){super(code);this.status=status;}
}
function fail(status=400,code='invalid_draft'){throw new PanelDraftError(status,code);}
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const text=(value,length,multiline=false)=>typeof value==='string'&&value.length<=length&&!value.includes('\0')&&(multiline||!/[\r\n]/.test(value));
const uuid=id=>typeof id==='string'&&UUID.test(id);
const validTime=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)&&Number.isFinite(Date.parse(value));
const owned=({profileId,userId})=>'&user_id=eq.'+encodeURIComponent(userId)+'&profile_id=eq.'+profileId;
const visible='&data->>deletedAt=is.null';
const routeFields=({messageId,threadId,to})=>({messageId,threadId,to});

function draftView({data,created_at}){
 if(!data||data.deletedAt||data.status!=='draft')return null;
 const result={profileId:data.profileId,status:'draft',mailbox:'primary',clinicIds:[],to:[],createdAt:created_at};
 for(const key of fields){
  const value=data[key];
  if(value!=null)result[key]=key==='replyContext'||key==='followUpContext'?routeFields(value):value;
 }
 return result;
}

export async function listPanelDrafts(context,url){
 const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||500);
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>500)fail();
 const rows=await context.rest('immi_drafts','?select=data,created_at'+owned(context)+visible+'&order=created_at.desc,id.desc&offset='+offset+'&limit='+(limit+1));
 const drafts=rows.slice(0,limit).filter(row=>row.data?.profileId===context.profileId).map(draftView).filter(Boolean);
 return {drafts,hasMore:rows.length>limit};
}

async function draftContent(input,context,env,url,fetcher){
 const {subject='',body='',to=[],clinicIds=[],mailbox='primary',cvVersionId,kind,opportunityId,coverLetter,sourceLabel,replyContext,followUpContext}=input;
 if(!text(subject,500)||!text(body,50000,true)||(!subject.trim()&&!body.trim()))fail();
 if(!['primary','secondary'].includes(mailbox))fail(400,'invalid_mailbox');
 if(!Array.isArray(to)||to.length>200||to.some(value=>!text(value,320)))fail();
 if(!Array.isArray(clinicIds)||clinicIds.length>200||clinicIds.some(id=>typeof id!=='string'||!/^cl_[a-f0-9]{20}$/.test(id)))fail();
 const data={mailbox,subject,body,to:[...new Set(to.map(address=>address.trim()).filter(Boolean))],clinicIds:[...new Set(clinicIds)]};
 if(kind!=null&&kind!==''){if(!text(kind,64)||!/^[a-z][a-z0-9_-]*$/i.test(kind))fail();data.kind=kind;}
 if(opportunityId!=null&&opportunityId!==''){if(!text(opportunityId,200)||!/^[a-z0-9_-]+$/i.test(opportunityId))fail();data.opportunityId=opportunityId;}
 if(coverLetter!=null&&coverLetter!==''){if(!text(coverLetter,30000,true))fail();data.coverLetter=coverLetter;}
 if(sourceLabel!=null&&sourceLabel!==''){if(!text(sourceLabel,500))fail();data.sourceLabel=sourceLabel;}
 if(cvVersionId!=null&&cvVersionId!==''){
  if(!uuid(cvVersionId))fail();
  const [cv]=await context.rest('immi_cv_versions','?select=id'+owned(context)+'&id=eq.'+cvVersionId);
  if(!cv||cv.id!==cvVersionId)fail(404,'cv_version_not_found');
  data.cvVersionId=cvVersionId;
 }
 if(data.clinicIds.length){
  const clinics=await context.rest('immi_clinics','?select=id&id=in.('+data.clinicIds.join(',')+')');
  if(clinics.length!==data.clinicIds.length)fail(400,'unknown_clinic');
 }
 if(replyContext!=null||followUpContext!=null){
  const routing=replyContext??followUpContext;
  if((replyContext!=null&&followUpContext!=null)||data.clinicIds.length||!object(routing)||Object.keys(routing).some(k=>!['messageId','threadId','to'].includes(k)))fail();
  const scope=new URL(url);scope.searchParams.set('mailbox',mailbox);
  const account=googleAccountContext(new Request(scope),context);
  // Resolve the thread using this owner's selected mailbox only. Never store
  // provider subjects, credentials, headers or approval state in draft JSON.
  const resolve=replyContext!=null?getOwnedMailReplyContext:getOwnedClinicFollowUpContext;
  let verified;
  try{verified=await resolve(env,account.userId,routing,fetcher);}
  catch(error){
   if(/^[a-z_]{3,80}$/.test(error.code||'')&&Number.isInteger(error.status)&&error.status>=400&&error.status<600)fail(error.status,error.code);
   throw error;
  }
  data[replyContext!=null?'replyContext':'followUpContext']=routeFields(verified);
  data.to=[verified.to];
 }
 return data;
}

export async function writePanelDraft(input,context,env,url,fetcher){
 const remove=url.pathname==='/api/panel-drafts/delete',allowed=remove?['id','updatedAt']:fields;
 if(!object(input)||Object.keys(input).some(k=>!allowed.includes(k)))fail();
 const editing=input.id!=null;
 if((editing&&!uuid(input.id))||(remove&&!editing)||(input.updatedAt!=null&&(!editing||!validTime(input.updatedAt))))fail();
 const id=editing?input.id:crypto.randomUUID();
 const updatedAt=new Date(Math.max(Date.now(),(Date.parse(input.updatedAt)||0)+1)).toISOString();
 const data={id,profileId:context.profileId,status:'draft',updatedAt};
 // immi_drafts grants authenticated users INSERT and UPDATE only. Erase all
 // editable data in a single owner-conditional replacement without broadening RLS.
 if(remove)data.deletedAt=updatedAt;
 else Object.assign(data,await draftContent(input,context,env,url,fetcher));
 if(!editing){
  await context.rest('immi_drafts','',{method:'POST',headers:{Prefer:'return=minimal'},
   body:JSON.stringify({id,user_id:context.userId,profile_id:context.profileId,data})});
  return data;
 }
 // Legacy drafts have no revision. A stale first edit must not overwrite a
 // newer revision or resurrect a removed draft, even across two open tabs.
 const revision=input.updatedAt?'eq.'+encodeURIComponent(input.updatedAt):'is.null';
 const query='?select=id'+owned(context)+'&id=eq.'+id+visible+'&data->>updatedAt='+revision;
 const rows=await context.rest('immi_drafts',query,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({data})});
 if(rows?.length!==1||rows[0].id!==id)fail(409,'draft_changed');
 return remove?{deleted:true}:data;
}
