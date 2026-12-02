import {gpApplicationEnvelope} from './gp-mail-documents.mjs';

export const DEFAULT_GENERAL_MAIL_TEMPLATE='direct';
export const validGeneralMailTemplate=value=>value==='direct'||value==='community';

// These approved Arash profile facts are shared by both enquiries. Neither
// template assumes a vacancy, an available supervisor or a sponsor.
const experience='I am a GP with more than five years of clinical experience, including a year as Medical Director of a 24-hour clinic.';
const readiness='I have passed the AMC MCQ, meet the English language requirement and am ready to undertake the PESCI.';
const enquiries={
 direct:name=>({
  subject:`GP enquiry — supervised role at ${name}`,
  email:[`${experience} ${readiness}`,
   `Would ${name} consider an overseas applicant for a supervised GP role? I would be grateful to know whether your practice could provide Level 1 supervision, support the PESCI and Ahpra registration process, and consider employer sponsorship for a work visa. I have attached my CV and cover letter.`],
  paragraphs:{
   opening:`${experience} ${readiness}`,
   clinic:`I am writing to ${name} to ask whether you would consider a general practitioner applying from overseas. I am seeking a long-term role where Level 1 supervision could be arranged and would appreciate guidance on whether the practice can support the PESCI and Ahpra registration process.`,
   value:'Working as both a GP and Medical Director taught me to set clear clinical priorities, keep colleagues informed and follow through on patient care. I would bring those habits to your practice and welcome regular case review and feedback as I learn your local systems.',
   closing:'If you consider employer-sponsored work visas for suitable applicants, I would be grateful to discuss the supervision and recruitment arrangements at a convenient time.'
  }
 }),
 community:name=>({
  subject:`GP enquiry — long-term role at ${name}`,
  email:[`I am looking for a practice where I can get to know patients over time and contribute to the team. I would welcome a conversation about what ${name} needs from a new GP. My clinical experience spans more than five years and includes a year as Medical Director of a 24-hour clinic.`,
   `${readiness} If you consider overseas-trained GPs, I would be keen to discuss a role with Level 1 supervision, support through PESCI and Ahpra registration, and the possibility of employer visa sponsorship. My CV and cover letter are attached.`],
  paragraphs:{
   opening:'I am seeking a long-term role in Australian general practice where I can get to know patients over time and contribute to a supportive team. I have more than five years of clinical experience, including a year as Medical Director of a 24-hour clinic.',
   clinic:`I would welcome a conversation with ${name} about your priorities for the practice and where an overseas-trained GP might be able to help. My immediate goal is to find a role with appropriate Level 1 supervision and support through the PESCI and Ahpra registration process.`,
   value:'My clinical work has taught me the importance of reassessing patients as their condition changes and keeping colleagues informed when several people are involved in their care. I would bring that approach to your team and make time for clinical discussion, feedback and learning how your practice works.',
   closing:`${readiness} If employer visa sponsorship might be possible, I would be glad to arrange an introductory call.`
  }
 })
};

export function buildGeneralMailEnquiry(envelope,template){
 const {name,salutation,signature}=gpApplicationEnvelope(envelope),{subject,email,paragraphs}=enquiries[template](name);
 return {subject,emailBody:[salutation,...email,signature].join('\n\n'),body:[salutation,...Object.values(paragraphs),signature].join('\n\n'),paragraphs};
}
