const contactRoles = {
  application: 0,
  application_contact: 0,
  job_enquiry: 0,
  organization_general: 1,
  unknown: 2,
};
const emailAddress = /^[a-z0-9.!$%&'*+/=^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i;
const nonCorrespondence = /^(?:no[._-]?reply|do[._-]?not[._-]?reply|privacy|data[._-]?protection|abuse|webmaster)(?:[._+-]|@)/i;
const list = value => Array.isArray(value) ? value : [];

// Read the contact fields already displayed for this record. Do not derive
// an address from a domain, an organization name or unrelated page excerpts.
export function publicContactEmails(record) {
  const contacts = [
    ...list(record?.contactEvidence),
    ...list(record?.enrichment?.contacts ?? record?.reading?.enrichment?.contacts),
    ...list(record?.contacts),
    { type: 'email', value: record?.contactEmail ?? record?.email, contactRole: 'organization_general' },
  ];
  const ranked = contacts
    .filter(contact => contact?.type === 'email' && typeof contact.value === 'string')
    .map(contact => ({
      address: contact.value.trim().toLowerCase(),
      rank: Object.hasOwn(contactRoles, contact.contactRole) ? contactRoles[contact.contactRole] : 2,
    }))
    .filter(({address}) => address.length <= 254 && emailAddress.test(address) && !nonCorrespondence.test(address))
    .sort((a, b) => a.rank - b.rank);
  return [...new Set(ranked.map(({address}) => address))];
}
