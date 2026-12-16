// Fixed identifiers only. Preparing a zero-row SELECT resolves the relation
// without scanning sqlite_master for every poll. Never swallow a D1 failure.
const tables=new Set(['google_mail_messages','clinic_bank_leads','private_mail_opportunities','private_mail_opportunity_research','private_mail_lead_searches']);
export async function hasOptionalTable(db,name){
 if(!tables.has(name))throw new Error('unsupported_optional_table');
 try{
  await db.prepare('SELECT 1 FROM '+name+' LIMIT 0').bind().first();
  return true;
 }catch(error){
  if([error,error?.cause].some(e=>new RegExp('no such table: (?:main\\.)?'+name+'(?:\\b|$)','i').test(e?.message||'')))return false;
  throw error;
 }
}
