// Only fixed Australian place names can leave the private mail workspace as
// search attributes. Keep a separate location line out of the stored headline.
export const STATES={NSW:'New South Wales',QLD:'Queensland',VIC:'Victoria',SA:'South Australia',WA:'Western Australia',TAS:'Tasmania',ACT:'Australian Capital Territory',NT:'Northern Territory'};
export const CITIES={Sydney:'NSW',Newcastle:'NSW',Wollongong:'NSW',Brisbane:'QLD','Gold Coast':'QLD','Sunshine Coast':'QLD',Townsville:'QLD',Cairns:'QLD',Melbourne:'VIC',Geelong:'VIC',Ballarat:'VIC',Bendigo:'VIC',Adelaide:'SA',Perth:'WA',Bunbury:'WA',Hobart:'TAS',Launceston:'TAS',Canberra:'ACT',Darwin:'NT',Katherine:'NT','Alice Springs':'NT'};
// Additional suburb names require an explicit matching state. Never turn
// arbitrary location text from an email into an external search term.
const SUBURBS={
 Tecoma:'VIC','Crib Point':'VIC','Altona Meadows':'VIC',Clayton:'VIC',Mooroolbark:'VIC',Bandiana:'VIC',Werribee:'VIC',Dandenong:'VIC',
 Armadale:'WA',Malaga:'WA',Harrisdale:'WA',Joondalup:'WA',Mandurah:'WA',Midland:'WA',
 Grapetree:'QLD','Airlie Beach':'QLD',Buderim:'QLD',Beerwah:'QLD',Mooloolah:'QLD',Mooloolaba:'QLD',Redlynch:'QLD',Logan:'QLD',Cunnamulla:'QLD',
 Haymarket:'NSW',Randwick:'NSW','Wattle Grove':'NSW',Glenbrook:'NSW',Morisset:'NSW',Gerringong:'NSW',Wyee:'NSW',
};
const CARD_CITIES={
 ...CITIES,
 'Wagga Wagga':'NSW',Dubbo:'NSW',Orange:'NSW',Bathurst:'NSW','Broken Hill':'NSW',Tamworth:'NSW','Coffs Harbour':'NSW','Port Macquarie':'NSW',Albury:'NSW',Lismore:'NSW',Taree:'NSW',Goulburn:'NSW',Queanbeyan:'NSW',Maitland:'NSW',Griffith:'NSW',
 Toowoomba:'QLD',Rockhampton:'QLD',Bundaberg:'QLD',Mackay:'QLD',Gladstone:'QLD','Mount Isa':'QLD','Hervey Bay':'QLD',Maryborough:'QLD',
 Shepparton:'VIC',Mildura:'VIC',Warrnambool:'VIC','Swan Hill':'VIC',Horsham:'VIC',Traralgon:'VIC',Bairnsdale:'VIC',Wangaratta:'VIC',Sale:'VIC',
 'Mount Gambier':'SA','Port Augusta':'SA','Port Lincoln':'SA','Murray Bridge':'SA','Victor Harbor':'SA',Whyalla:'SA',Renmark:'SA',
 Albany:'WA',Broome:'WA',Geraldton:'WA',Kalgoorlie:'WA','Port Hedland':'WA',Karratha:'WA',Esperance:'WA',Busselton:'WA',
 Devonport:'TAS',Burnie:'TAS',Smithton:'TAS','Tennant Creek':'NT',Nhulunbuy:'NT',
};
const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const codes=Object.keys(STATES).join('|'),stateNames=Object.values(STATES).map(escape).join('|');
const shortState=new RegExp('(?:^|[, ]+)('+codes+')$');
const fullState=new RegExp('(?:^|[, ]+)('+stateNames+')$','i');
const knownCities=new Map(Object.keys({...CARD_CITIES,...SUBURBS}).map(city=>[city.toLowerCase(),city]));
const stateCodes=new Map(Object.entries(STATES).map(([code,state])=>[state.toLowerCase(),code]));

export function parseMailJobLocation(value,extended=true){
 if(typeof value!=='string'||value.length>100||/[\r\n]/.test(value))return null;
 const printed=value.trim().replace(/^location\s*:\s*/i,'').replace(/[, \u00b7]+Australia$/i,'').trim().replace(/[ \t]+/g,' ');
 const state=printed.match(shortState)||printed.match(fullState);
 const code=state&&(STATES[state[1]]?state[1]:stateCodes.get(state[1].toLowerCase()));
 const name=(state?printed.slice(0,state.index):printed).trim();
 const city=knownCities.get(name.toLowerCase());
 if(city&&!code&&CITIES[city])return {city,state:CITIES[city]};
 if(city&&code&&(CARD_CITIES[city]===code||extended&&SUBURBS[city]===code))return {city,state:code};
 if(!name&&code)return {city:null,state:code};
 return null;
}

export function mailJobLocationAfterAnchor(url,label,following){
 if(!/\b(?:general practitioner|GP|rural generalist)\b/i.test(label))return null;
 const host=new URL(url).hostname;
 if(!/(?:^|\.)(?:linkedin\.com|seek\.com\.au|indeed\.com|indeed\.com\.au|jora\.com|careerjet\.com\.au)$/i.test(host))return null;
 const lines=following.slice(0,320).split(/\r?\n/).map(line=>line.trim()).filter(Boolean).slice(0,2);
 // Preserve the original parser here because previous message fingerprints
 // include these anchor labels. Extended cards are handled at research time.
 const locations=lines.map(line=>parseMailJobLocation(line,false)).filter(Boolean);
 if(!locations.length||locations.some(location=>location.state!==locations[0].state||location.city!==locations[0].city))return null;
 const {city,state}=locations[0];
 return city?city+', '+state:state;
}
