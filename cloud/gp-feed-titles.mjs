// Feed admission is a discovery hint only. The employer's actual role title,
// restrictions and dates remain intact for subsequent assessment.
const gpRole=/\b(?:GPs?|general practitioners?|rural generalists?|family (?:physicians?|doctors?)|primary care physicians?)\b/i;
const supportingRole=/\b(?:non[- ]?clinical|nurs(?:es?|ing)(?! support\b)|managers?|assistants?|physician associate|reception\w*|admin(?:istration|istrators?|istrative)?|secretar\w*|liaison|coordinator|support officer|project officer|educator|facilitator|advisor|adviser|recruit(?:er|ment consultant)|pharmacist\w*|dent(?:al|ist)\w*|physiotherap\w*|podiatr\w*|psychologists?|social worker|allied health|veterinar\w*)\b/i;
export function isClinicalFeedTitle(title,otherClinicalMatch){
 return !supportingRole.test(title)&&(gpRole.test(title)||otherClinicalMatch);
}
export function isReserveTitle(title){
 return /\b(?:expressions? of interest|EOI|talent (?:pool|register)|employment register)\b|\(pool\)/i.test(title);
}
