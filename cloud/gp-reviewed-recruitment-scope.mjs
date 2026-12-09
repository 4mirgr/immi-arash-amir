// Only these reviewed multi-role pages need a specific GP hiring section.
const queenStreet='https://queenstreetfmc.com.au/careers.html';
const ausdocs='https://ausdocsgroup.com.au/careers/';
const nswRdn='https://www.ruraldoctors.org/site/apply';
const punctuate=text=>text.split(/\n+/).map(line=>line.trim()).filter(Boolean).map(line=>/[.!?;]$/.test(line)?line:line+'.').join('\n');

export function reviewedGpRecruitmentText(url,visibleText){
 if(url===queenStreet){
  const section=visibleText.match(/(?:^|\n)(Training Doctors[^\n]*GP Registrars)\s*\n([\s\S]{120,4500}?)(?=\n(?:Space available|Consulting Rooms for Allied Health)\b)/i);
  return section?punctuate(section[1]+'\n'+section[2]):null;
 }
 if(url===ausdocs){
  const heading=visibleText.match(/(?:^|\n)(General Expressions of Interest)\n([^\n]{1,500})\n([^\n]{30,500})/i);
  const role=visibleText.match(/(?:^|\n)(General Practitioner[^\n]*International Interest\nAusdocs Group\n[^\n]{2,80})(?=\n|$)/i);
  const contact=visibleText.match(/(?:^|\n)(Career Enquiry\n[A-Z0-9._+-]+@ausdocsgroup\.com\.au)(?=\n|$)/i);
  // The publisher moved its individual listings into an embedded board.
  // The first-party page still explicitly invites GP expressions of interest.
  if(!heading)return null;
  const general=/\b(?:GPs?|general practitioners?)\b/i.test(heading[2])&&/\b(?:we welcome|we invite|expressions of interest)\b/i.test(heading[2]);
  return general||role?punctuate([heading[1],general?heading[2]:null,heading[3],role?.[1],contact?.[1]].filter(Boolean).join('\n')):null;
 }
 if(url===nswRdn){
  const lines=visibleText.split('\n').map(line=>line.trim());
  const start=lines.findIndex(line=>/^Apply to Work as a Rural GP$/i.test(line));
  const assessment=lines.findIndex((line,index)=>index>start&&/^Lodging an assessment application$/i.test(line));
  const info=lines.findIndex((line,index)=>index>assessment&&/^More information$/i.test(line));
  if(start<0||assessment<0||info<0||!/^Rural Doctors Network \(RDN\) provides tailored recruitment support/i.test(lines[start+1]||''))return null;
  // Keep the published recruitment route and scope. The older programme/visa
  // guidance on this page is outside the recruitment evidence.
  return punctuate([lines[start],lines[start+1],lines[assessment],...lines.slice(assessment+1,info),...lines.slice(info+1,info+2)].join('\n'));
 }
 return visibleText;
}

export function reviewedGpRecruitmentMarkup(url,html){
 if(url===queenStreet){
  return /<h2\b[^>]*>\s*Training Doctors[^<]*GP Registrars\s*<\/h2>([\s\S]{120,12000}?)<h2\b[^>]*>\s*Consulting Rooms for Allied Health/i.exec(html)?.[1]||'';
 }
 if(url===ausdocs){
  return /<h3\b[^>]*>\s*Career Enquiry\s*<\/h3>([\s\S]{1,600}?<a\b[^>]*href=["']mailto:[^"']+@ausdocsgroup\.com\.au["'][^>]*>[^<]*<\/a>)/i.exec(html)?.[1]||'';
 }
 if(url===nswRdn)return '';
 return html;
}
