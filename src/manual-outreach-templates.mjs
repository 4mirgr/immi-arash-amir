const genericName='your practice';

function sign(signature, fallback){
 const {name,email,phone,linkedin}=signature||{};
 return ['Kind regards,',name||fallback,phone,email,linkedin].filter(Boolean).join('\n');
}

export function outreachTemplateChoices(person,purpose){
 if(person==='arash'&&purpose==='employment')return ['direct','community'];
 if(purpose==='research')return ['research','general'];
 return ['general'];
}

export function composeOutreach(template,{name,person,signature,preset,hasCv}){
 const organisation=name||genericName;
 const replace=value=>String(value||'').replace(/\[Practice Name\]|\{\{(?:practice|clinic|organisation|organization)\}\}/gi,organisation);
 if(preset)return {subject:replace(preset.subject),body:replace(preset.body),coverLetter:''};
 const doctor=person==='arash'?'Dr Arash Entezar':'Dr Amir Houshang Gerami';
 const signatureBlock=sign(signature,doctor);
 const experience='I am a GP with more than five years of clinical experience, including a year as Medical Director of a 24-hour clinic.';
 const readiness='I have passed the AMC MCQ, meet the English language requirement and am ready to undertake the PESCI.';
 const attachment=hasCv?' I have attached my CV for your consideration.':'';
 const enquiry='I would be grateful to know whether your practice could provide Level 1 supervision, support the PESCI and Ahpra registration process, and consider employer sponsorship for a work visa.';
 const contact='Dear Practice Manager,';
 let subject,parts,cover=[];
 if(template==='direct'){
  subject='GP enquiry — supervised role'+(name?' at '+name:'');
  parts=[experience+' '+readiness,'Would '+organisation+' consider an overseas applicant for a supervised GP role? '+enquiry+attachment];
  if(hasCv)cover=[experience+' '+readiness,'I am writing to ask whether '+organisation+' would consider an overseas-trained GP for a long-term supervised role. '+enquiry,'As a GP and Medical Director, I have learned to prioritise clinical needs, coordinate with colleagues and follow through on patient care. I would bring those habits to your practice and welcome regular feedback as I learn your local systems.','I would be grateful for the opportunity to discuss how I could support your team.'];
 }else if(template==='community'){
  subject='GP enquiry — long-term role'+(name?' at '+name:'');
  parts=['I am looking for a practice where I can get to know patients over time and contribute to the team. I would welcome a conversation about what '+organisation+' needs from a new GP. '+experience,readiness+' If you consider overseas-trained GPs, I would be keen to discuss a role with Level 1 supervision, support through PESCI and Ahpra registration, and the possibility of employer visa sponsorship.'+attachment];
  if(hasCv)cover=['I am seeking a long-term role in Australian general practice where I can provide continuity of care and contribute to a supportive team. '+experience,'I would welcome a conversation about your priorities and how an overseas-trained GP could help. I am looking for appropriate Level 1 supervision and support through the PESCI and Ahpra registration process.','I am used to reassessing patients as their condition changes and keeping colleagues informed when several people are involved in their care. I would bring that approach to your team and make time to learn how your practice works.',readiness+' If employer visa sponsorship might be possible, I would be glad to arrange an introductory call.'];
 }else if(template==='research'){
  subject='Enquiry about research opportunities'+(name?' at '+name:'');
  parts=['I am a physician writing to ask about research opportunities'+(name?' at '+name:' within your group')+'. I would appreciate any guidance on projects accepting applicants with a clinical background.','If there are current or upcoming funded places, could you direct me to the relevant programme, eligibility criteria or supervisor contact?'+attachment+' Thank you for your time.'];
 }else{
  subject='Professional enquiry'+(name?' — '+name:'');
  parts=['I am a physician writing to '+organisation+' to enquire about possible professional opportunities.'+attachment,'If there is a colleague who handles enquiries of this kind, I would appreciate being directed to them. Thank you for your time.'];
 }
 const salutation=template==='direct'||template==='community'?contact:'Dear Team,';
 return {subject,body:[salutation,...parts,signatureBlock].join('\n\n'),coverLetter:cover.length?[contact,...cover,signatureBlock].join('\n\n'):''};
}
