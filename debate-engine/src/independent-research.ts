import { gunzipSync } from "node:zlib";
import type {PublicObservation,ResearchDossier} from "./public-research.js";

// Fixed official endpoints; only allowlisted publication paths may be followed.
const ANSTAT="https://anstat.ci/publication";
const BCEAO="https://www.bceao.int/fr/publications/notes";
const ILO="https://rplumber.ilo.org/data/indicator?format=.csv.gz&id=SDG_0861_SEX_RT_A";
const fold=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[’‘]/g,"'") .toLowerCase().replace(/œ/g,"oe").replace(/\s+/g," ").trim();
function plain(s:string){return fold(s.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ").replace(/<!--[\s\S]*?-->/g," ").replace(/<[^>]*>/g," ").replace(/&(?:nbsp|#160|#8239);/gi," ").replace(/&(?:apos|rsquo|#39);/gi,"'").replace(/&eacute;/gi,"é").replace(/&egrave;/gi,"è"));}
async function bytes(url:string,fetcher:typeof fetch,signal:AbortSignal,max:number,mime?:string){
  const r=await fetcher(url,{redirect:"error",signal,headers:{Accept:mime??"application/octet-stream, application/gzip, text/csv"}});
  if(!r.ok||!r.body||(mime&&!r.headers.get("content-type")?.toLowerCase().includes(mime)))throw Error("response");
  const reader=r.body.getReader();let n=0;const chunks:Uint8Array[]=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max)throw Error("limit");chunks.push(value);}return Buffer.concat(chunks);}
  finally{await reader.cancel().catch(()=>{});}
}
const html=async(url:string,f:typeof fetch,s:AbortSignal)=>new TextDecoder("utf-8",{fatal:true}).decode(await bytes(url,f,s,1_500_000,"text/html"));
type Link={url:string;label:string};
function links(raw:string,base:string,kind:"anstat"|"bceao"):Link[]{
  const found:Link[]=[];
  const clean=raw.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"").replace(/<!--[\s\S]*?-->/g,"");
  for(const m of clean.matchAll(/<a\b([^>]*?)\bhref\s*=\s*["']([^"'<>]+)["']([^>]*)>([\s\S]*?)<\/a\s*>/gi)){
    let u:URL;try{u=new URL(m[2]!,base);}catch{continue;}
    if(u.protocol!=="https:"||u.port||u.username||u.password||u.search||u.hash)continue;
    if(kind==="anstat"&&(!["anstat.ci","www.anstat.ci"].includes(u.hostname)||!/^\/publication-details\/[A-Za-z0-9_-]{25,500}$/.test(u.pathname)))continue;
    if(kind==="bceao"&&(!["www.bceao.int","downloads.bceao.int"].includes(u.hostname)||!/^\/(?:index.php\/)?fr\/publications\/note-mensuelle-de-conjoncture-economique-dans-les-pays-de-luemoa-[a-z-]+-20\d{2}$/.test(u.pathname)))continue;
    const label=plain(m[4]!+" "+[...(m[1]!+m[3]!).matchAll(/(?:title|aria-label)\s*=\s*["']([^"']+)["']/gi)].map(x=>x[1]).join(" "));
    if(!found.some(x=>x.url===u.href))found.push({url:u.href,label});
  }
  return found;
}
const months=["janvier","fevrier","mars","avril","mai","juin","juillet","aout","septembre","octobre","novembre","decembre"];
function dateRank(s:string){const q=s.match(/\bt([1-4])\s+(20\d{2})\b/);if(q)return Number(q[2])*12+Number(q[1])*3;const m=s.match(new RegExp("("+months.join("|")+")[- ]+(20\\d{2})"));return m?Number(m[2])*12+months.indexOf(m[1]!)+1:0;}
function observation(indicator:string,label:string,country:string,year:number,period:string,value:number,unit:string,url:string,source:string,now:Date,nature:PublicObservation["nature"]="publication_officielle"):PublicObservation{return {indicator,country,year,period,value,unit,url,source,nature,retrievedAt:now.toISOString(),statement:country+" — "+label+" ("+period+") : "+value+" "+unit+"."};}
function numberOf(v:string){return Number(v.replace(",", "."));}
function uniqueNumber(text:string,pattern:RegExp,min:number,max:number):number|undefined{
 const values=[...new Set([...text.matchAll(pattern)].map(m=>numberOf(m[1]!)))];return values.length===1&&Number.isFinite(values[0])&&values[0]!>=min&&values[0]!<=max?values[0]:undefined;
}
const rate="([+-]?\\d{1,3}(?:[,.]\\d+)?)\\s*%";
export function parseAnstat(raw:string,url:string,now:Date):PublicObservation[]{
 const head=plain([...raw.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m=>m[1]).join(" "));
 const text=plain(raw), all:PublicObservation[]=[];
 const q=head.match(/bulletin des statistiques du marche du travail en cote d'ivoire\s+t([1-4])\s+(20\d{2})/);
 const month=head.match(new RegExp("indice harmonise des prix a la consommation\\s*\\(ihpc\\)\\s*("+months.join("|")+")\\s+(20\\d{2})"));
 if(q){const year=Number(q[2]),quarter=Number(q[1]);if(year>now.getUTCFullYear()||year<now.getUTCFullYear()-5||(year===now.getUTCFullYear()&&quarter*3>now.getUTCMonth()+1))return [];
 const date="t"+quarter+" "+year, ordinal=["","premier","deuxieme","troisieme","quatrieme"][quarter];
 const patterns=[
 ["ANSTAT.SU1","Chômage au sens du BIT (SU1)", "taux de chomage au sens du bit \\(su1\\) est evalue a "+rate+" de la main-d'oeuvre"],
 ["ANSTAT.SU3","Chômage et main-d’œuvre potentielle (SU3)","taux combine du chomage et de la main-d'oeuvre potentielle \\(su3\\) s'eleve a "+rate+" au "+ordinal+" trimestre de "+year],
 ["ANSTAT.YOUTH.SU1","Chômage BIT (SU1), jeunes de 16–35 ans","taux de chomage au sens du bit \\(su1\\) des jeunes de 16-35 ans s'etablit a "+rate+" au "+ordinal+" trimestre de "+year]
 ] as const;
 for(const [code,label,pattern] of patterns){const v=uniqueNumber(text,new RegExp(pattern,"g"),0,100);if(v!==undefined)all.push(observation(code,label,"Côte d’Ivoire",year,date.toUpperCase(),v,"%",""+url,"ANStat",now));}
 }else if(month){const y=Number(month[2]),m=months.indexOf(month[1]!);if(y>now.getUTCFullYear()||y<now.getUTCFullYear()-5||(y===now.getUTCFullYear()&&m>=now.getUTCMonth()))return [];
 const v=uniqueNumber(text,new RegExp("inflation en moyenne annuelle\\s*:\\s*le taux d'inflation s'etablit a "+rate,"g"),-100,100);
 if(v!==undefined)all.push(observation("ANSTAT.IHPC.AVG","Inflation en moyenne annuelle à la date du bulletin IHPC","Côte d’Ivoire",y,month[1]+" "+y,v,"%",url,"ANStat",now));
 }
 return all;
}
export function parseBceao(raw:string,url:string,now:Date):PublicObservation[]{
 const text=plain(raw);if(!text.includes("au niveau des pays membres de l'uemoa"))return [];
 const region=text.split("au niveau des pays membres de l'uemoa")[1]?.split("en perspective")[0]??"";
 const m=[...region.matchAll(new RegExp("le taux d'inflation est ressorti a "+rate+" en ("+months.join("|")+") (20\\d{2})","g"))];if(m.length!==1)return [];
 const v=numberOf(m[0]![1]!),y=Number(m[0]![3]),month=months.indexOf(m[0]![2]!);
 if(!Number.isFinite(v)||v< -100||v>100||y>now.getUTCFullYear()||y<now.getUTCFullYear()-5||(y===now.getUTCFullYear()&&month>=now.getUTCMonth()))return [];
 return [observation("BCEAO.UEMOA.INFLATION","Inflation régionale, non assimilable à la Côte d’Ivoire","UEMOA",y,m[0]![2]+" "+y,v,"%",url,"BCEAO",now)];
}
// CSV parser accepts quoted delimiters and double quotes, rejects malformed records.
function csv(text:string):string[][]{const rows:string[][]=[];let row:string[]=[],field="",quoted=false,closed=false;
 for(let i=0;i<text.length;i++){const c=text[i]!;if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
 if(c==='"'&&!field&&!closed){quoted=true;continue;}if(c===","||c==="\n"||c==="\r"){row.push(field);field="";closed=false;if(c!==","){if(c==="\r"&&text[i+1]==="\n")i++;rows.push(row);row=[];}continue;}if(closed||c==='"')throw Error("csv");field+=c;
 }if(quoted)throw Error("csv");if(field||row.length){row.push(field);rows.push(row);}return rows;}
export function parseIlo(raw:string,now:Date):PublicObservation[]{
 const [header,...rows]=csv(raw.replace(/^\uFEFF/,""));if(!header)return [];
 const cols=["ref_area","indicator","sex","time","obs_value","obs_status","source"];if(cols.some(c=>header.filter(h=>h===c).length!==1))return [];
 const at=(row:string[],c:string)=>row[header.indexOf(c)]??"";
 const byYear=new Map<number,Set<number>>();
 for(const row of rows){if(row.length!==header.length||at(row,"ref_area")!=="CIV"||at(row,"indicator")!=="SDG_0861_SEX_RT"||at(row,"sex")!=="SEX_T"||!/^\d{4}$/.test(at(row,"time"))||!at(row,"source")||at(row,"obs_status").trim()!==""||!/^\d+(?:\.\d+)?$/.test(at(row,"obs_value")))continue;
 const y=Number(at(row,"time")),v=Number(at(row,"obs_value"));if(y>now.getUTCFullYear()-1||y<now.getUTCFullYear()-10||!Number.isFinite(v)||v>100)continue;
 const set=byYear.get(y)??new Set<number>();set.add(v);byYear.set(y,set);
 }return [...byYear].sort((a,b)=>b[0]-a[0]).filter(([,v])=>v.size===1).slice(0,2).map(([y,v])=>observation("ILO.SDG.0861","Jeunes 15–24 ans ni en emploi, ni en études, ni en formation (ODD 8.6.1, nature à confirmer)","Côte d’Ivoire",y,String(y),[...v][0]!,"% des jeunes 15–24 ans",ILO,"OIT — ILOSTAT",now,"estimation_possible"));
}
export async function researchIndependentData(question:string,fetcher:typeof fetch=fetch,now=new Date()):Promise<ResearchDossier|undefined>{
 const normalized=fold(question);
 if(!/cote d[' ]ivoire|ivoirien/.test(normalized)||/\bsenegal\b|\bghana\b|\bbenin\b|\bfrance\b/.test(normalized)||!/econom|pib|emploi|chomage|jeune|inflation|prix|dette|fisc|industr/.test(normalized))return undefined;
 const out:ResearchDossier={provider:"multi-source-public",status:"unavailable",observations:[],gaps:[],documents:[],retrievedAt:now.toISOString()};
 const signal=AbortSignal.timeout(8000);
 const jobs:Promise<void>[]=[];
 if(/emploi|chomage|jeune|inflation|prix|econom/.test(normalized))jobs.push((async()=>{try{
 const list=links(await html(ANSTAT,fetcher,signal),ANSTAT,"anstat");
 const topics=[/bulletin des statistiques du marche du travail/,/indice harmonise des prix a la consommation/];
 for(const topic of topics){const chosen=list.filter(l=>topic.test(l.label)).sort((a,b)=>dateRank(b.label)-dateRank(a.label))[0];if(!chosen){out.gaps.push("ANStat : publication thématique non repérée dans le catalogue.");continue;}
 try{const obs=parseAnstat(await html(chosen.url,fetcher,signal),chosen.url,now);out.observations.push(...obs);if(!obs.length)out.gaps.push("ANStat : publication accessible, aucun chiffre extrait selon le format attendu.");}catch{out.gaps.push("ANStat : publication inaccessible.");}
 }}catch{out.gaps.push("ANStat : catalogue inaccessible.");}})());
 if(/emploi|chomage|jeune/.test(normalized))jobs.push((async()=>{try{const b=await bytes(ILO,fetcher,signal,2_000_000);if(b[0]!==0x1f||b[1]!==0x8b)throw Error("gzip");const values=parseIlo(gunzipSync(b,{maxOutputLength:5_000_000}).toString("utf8"),now);out.observations.push(...values);if(!values.length)out.gaps.push("OIT : aucune observation NEET non ambiguë et exploitable.");else if(values[0]!.year<now.getUTCFullYear()-3)out.gaps.push("OIT : dernière observation NEET non ambiguë ancienne ("+values[0]!.year+").");}catch{out.gaps.push("OIT : série NEET inaccessible, invalide ou trop volumineuse.");}})());
 if(/inflation|prix|econom|pib|fisc|dette/.test(normalized))jobs.push((async()=>{try{const list=await html(BCEAO,fetcher,signal).then(h=>links(h,BCEAO,"bceao").sort((a,b)=>dateRank(b.url)-dateRank(a.url))).catch(()=>[]);
 const urls=list.slice(0,1).map(l=>l.url);
 // Official monthly route verified from published note; if the listing is empty,
 // try the two previous months, not guessed numeric values or arbitrary URLs.
 for(let offset=1;offset<=2;offset++){const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-offset,1));const u="https://downloads.bceao.int/index.php/fr/publications/note-mensuelle-de-conjoncture-economique-dans-les-pays-de-luemoa-"+months[date.getUTCMonth()]+"-"+date.getUTCFullYear();if(!urls.includes(u))urls.push(u);}
 for(const u of urls){try{const obs=parseBceao(await html(u,fetcher,signal),u,now);if(obs.length){out.observations.push(...obs);return;}}catch{/* next bounded candidate */}}
 out.gaps.push("BCEAO : aucune note récente exploitable; inflation régionale non extraite.");}catch{out.gaps.push("BCEAO : note de conjoncture inaccessible ou non repérée.");}})());
 await Promise.all(jobs);
 out.observations.sort((a,b)=>a.indicator.localeCompare(b.indicator)||b.year-a.year);
 out.gaps.sort();out.status=out.observations.length?(out.gaps.length?"partial":"complete"):"unavailable";return out;
}
