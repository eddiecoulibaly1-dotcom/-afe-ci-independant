import { readDgfPdf } from "./dgf-pdf.js";
import { createHash } from "node:crypto";
/**
 * Source-specific, bounded government/IMF adapters. No arbitrary URL supplied by
 * a user or agent is ever fetched. Parsed strings are never passed to models.
 */
import type { PublicObservation, PublicDocument } from "./public-research.js";
const DGF = "https://web.dgf.gouv.ci/fr";
const DGF_INDEX = "https://www.dgf.gouv.ci/fr/bulletins-statisques";
const IMF = "https://www.imf.org/external/datamapper/api/v2/";
const LIMIT = 768_000;
async function readText(response: Response, mime: string): Promise<string> {
  if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes(mime) || !response.body) throw Error("response");
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let size=0, buffer="";
  try {
    for (;;) {
      const {done,value} = await reader.read(); if(done) break;
      size+=value.byteLength; if(size>LIMIT) throw Error("limit");
      buffer+=decoder.decode(value,{stream:true});
    }
    return buffer+decoder.decode();
  } finally { await reader.cancel().catch(()=>{}); }
}
const opts = (accept: string, signal: AbortSignal): RequestInit => ({redirect:"error",signal,headers:{Accept:accept}});
export type Supplement = { observations: PublicObservation[]; gaps: string[]; documents: PublicDocument[] };
const dgfSeries = [
  { code:"DGF.DEBT.RATIO", label:"Ratio d’endettement publié par la DGF", pattern:/ratio d['’]endettement/i, match:/dette|endett/, unit:"% du PIB"},
  { code:"DGF.TAX.RATIO", label:"Taux de pression fiscale publié par la DGF", pattern:/taux de pression fiscale/i, match:/fisc|impot|taxe/, unit:"% du PIB"},
  { code:"DGF.GDP.GROWTH", label:"Taux de croissance économique publié par la DGF", pattern:/taux de croissance economique/i, match:/croissance|pib|econom/, unit:"%"},
  { code:"DGF.INFLATION", label:"Taux d’inflation publié par la DGF", pattern:/taux d['’]inflation/i, match:/inflation|cout de la vie|prix|pouvoir d'achat/, unit:"%"},
  { code:"DGF.GDP.NOMINAL", label:"PIB nominal publié par la DGF", pattern:/pib nominal/i, match:/pib|croissance|econom/, unit:"milliards FCFA (XOF)"},
  { code:"DGF.DEFICIT", label:"Déficit budgétaire publié par la DGF", pattern:/deficit budgetaire/i, match:/dette|budget|fisc|financ|econom/, unit:"% du PIB"},
] as const;
export function parseDgfPage(html:string, question:string, now:Date): Supplement {
  const out:Supplement={observations:[],gaps:[],documents:[]};
  // Strip executable/hidden content before matching adjacent value, label and year.
  const text=html.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ")
    .replace(/<!--[\s\S]*?-->/g," ").replace(/<[^>]*>/g," ")
    .replace(/&(?:nbsp|#160|#8239);/gi," ").replace(/&(?:apos|#39|rsquo|#8217);/gi,"’")
    .replace(/&eacute;/gi,"é").replace(/&egrave;/gi,"è")
    .normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ");
  for (const s of dgfSeries.filter(s=>s.match.test(question))) {
    const isNominal=s.code==="DGF.GDP.NOMINAL";
    const valuePattern=isNominal?"([0-9]{1,3}(?: [0-9]{3})*(?:,[0-9]+)?|[0-9]+(?:,[0-9]+)?)\\s*(?:md|milliards(?: de)? FCFA)":"(-?[0-9]{1,3}(?:[,.][0-9]+)?)\\s*%";
    const re=new RegExp("(?:^|[^0-9.,])"+valuePattern+"\\s+"+s.pattern.source+"\\s+annee\\s+(20\\d{2})(?!\\d)","gi");
    const found=new Map<number,Set<number>>();
    for(const m of text.matchAll(re)){
      const year=Number(m[2]), value=Number(m[1]!.replace(/ /g,"").replace(",","."));
      if(year>now.getUTCFullYear()||year<now.getUTCFullYear()-5||!Number.isFinite(value)|| (isNominal?value<=0:Math.abs(value)>300))continue;
      const set=found.get(year)??new Set<number>();set.add(value);found.set(year,set);
    }
    if(!found.size){out.gaps.push("DGF — "+s.label+" : extraction indisponible.");continue;}
    if([...found.values()].some(v=>v.size!==1)){out.gaps.push("DGF — "+s.label+" : valeurs contradictoires, non retenues.");continue;}
    for (const year of [...found.keys()].sort((a,b)=>b-a).slice(0,1)){
      const value=[...found.get(year)!][0]!;
      out.observations.push({indicator:s.code,country:"Côte d’Ivoire",year,value,unit:s.unit,url:DGF,retrievedAt:now.toISOString(),source:"Direction générale des Financements (Côte d’Ivoire)",nature:"publication_officielle",
        statement:"Côte d’Ivoire — "+s.label+" ("+year+") : "+value+" "+s.unit+"."});
    }
  }
  return out;
}
export function discoverDgfPdf(html:string): PublicDocument[] {
  // Link discovery only; a URL discovered in HTML is not an extracted proof.
  const documents:PublicDocument[]=[];
  const seen=new Set<string>();
  for(const m of html.matchAll(/\bhref\s*=\s*["']([^"'<>]+)["']/gi)){
    let u:URL;try{u=new URL(m[1]!,DGF_INDEX);}catch{continue;}
    if(u.origin!==new URL(DGF_INDEX).origin||u.username||u.password||u.search||u.hash||!/^\/fichiers\/page-documents\/interne\/\d+\/[A-Za-z0-9_-]+\.pdf$/i.test(u.pathname)||seen.has(u.href))continue;
    seen.add(u.href);
    documents.push({url:u.href,source:"Direction générale des Financements",status:"discovered",indexUrl:DGF_INDEX});
    if(documents.length>=3)break;
  }
  return documents;
}
// Read at most one allowlisted PDF, with a strict byte budget. Hash identifies
// the retrieved revision; it DOES NOT prove the contents were extracted.
async function retrieveDgfPdfData(document: PublicDocument, fetcher:typeof fetch, signal:AbortSignal, now:Date):Promise<{document:PublicDocument;bytes?:Uint8Array}>{
  if(!discoverDgfPdf('<a href="'+document.url+'">').some(d=>d.url===document.url)) return {document};
  try {
    const response=await fetcher(document.url,opts("application/pdf",signal));
    if(!response.ok||!response.body||!response.headers.get("content-type")?.toLowerCase().includes("application/pdf"))return {document};
    const reader=response.body.getReader(),hash=createHash("sha256");let size=0,header=Buffer.alloc(0);const chunks:Buffer[]=[];
    try{
      for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
        if(size>4_000_000)throw Error("limit");
        if(header.length<5)header=Buffer.concat([header,Buffer.from(value.subarray(0,5-header.length))]);
        hash.update(value);chunks.push(Buffer.from(value));
      }
      if(header.toString("ascii")!=="%PDF-"||size<10)throw Error("format");
      return {document:{...document,status:"retrieved",sha256:hash.digest("hex"),byteLength:size,retrievedAt:now.toISOString()},bytes:Buffer.concat(chunks)};
    }finally{await reader.cancel().catch(()=>{});}
  }catch{return {document};}
}
export async function retrieveDgfPdf(document: PublicDocument, fetcher:typeof fetch, signal:AbortSignal, now:Date):Promise<PublicDocument>{
  return (await retrieveDgfPdfData(document,fetcher,signal,now)).document;
}
async function dgfResearch(question:string,fetcher:typeof fetch,now:Date,signal:AbortSignal):Promise<Supplement>{
  const out:Supplement={observations:[],gaps:[],documents:[]};
  const jobs=[(async()=>{
    try{const r=parseDgfPage(await readText(await fetcher(DGF,opts("text/html",signal)),"text/html"),question,now);out.observations.push(...r.observations);out.gaps.push(...r.gaps);}
    catch{out.gaps.push("DGF : page d’indicateurs inaccessible ou invalide.");}
  })()];
  if(/dette|endett/.test(question))jobs.push((async()=>{
    try{out.documents=discoverDgfPdf(await readText(await fetcher(DGF_INDEX,opts("text/html",signal)),"text/html"));if(!out.documents.length)out.gaps.push("DGF : aucun lien PDF reconnu dans le catalogue.");
      else {
      const fetched=await retrieveDgfPdfData(out.documents[0]!,fetcher,signal,now);
      out.documents[0]=fetched.document;
      if(fetched.bytes){
        const extracted=await readDgfPdf(fetched.bytes,fetched.document,now);
        out.observations.push(...extracted.observations);out.gaps.push(...extracted.gaps);
        if(extracted.observations.length)out.documents[0]={...fetched.document,status:"extracted",extractedPages:extracted.pages};
      }
      if(out.documents[0]?.status!=="extracted")out.gaps.push("DGF : bulletins PDF repérés; leur contenu n’a pas été extrait. Ne pas les citer comme preuves chiffrées.");
    }}
    catch{out.gaps.push("DGF : catalogue des bulletins inaccessible.");}
  })());
  await Promise.all(jobs);return out;
}
const imfSeries=[
  { code:"GGXWDG_NGDP", label:"Dette brute des administrations publiques (FMI, WEO)", unit:"% du PIB", match:/dette|endett/ },
  { code:"NGDP_RPCH", label:"Croissance réelle du PIB (FMI, WEO)", unit:"%", match:/croissance|pib|econom/ },
  { code:"PCPIPCH", label:"Inflation moyenne des prix à la consommation (FMI, WEO)", unit:"%", match:/inflation|cout de la vie|prix|pouvoir d'achat/ },
  { code:"GGXONLB_NGDP", label:"Solde budgétaire des administrations publiques (FMI, WEO)", unit:"% du PIB", match:/dette|budget|fisc|financ|econom/ }
] as const;
export async function supplementPublicData(question:string,country:{code:string;name:string},fetcher:typeof fetch,now:Date):Promise<Supplement>{
  const out:Supplement={observations:[],gaps:[],documents:[]};
  const signal=AbortSignal.timeout(6500), year=now.getUTCFullYear();
  const years=[year-1,year,year+1];
  const requestedHorizon=question.match(/\b(20\d{2})\b/g)?.map(Number).filter(y=>y>year&&y<=year+5).sort((a,b)=>b-a)[0];
  if(requestedHorizon&&!years.includes(requestedHorizon))years.push(requestedHorizon);
  const selected=imfSeries.filter(i=>i.match.test(question));
  const requests=selected.map(async i=>{
    const result:Supplement={observations:[],gaps:[],documents:[]};
    try{
      const url=IMF+i.code+"/"+country.code+"?periods="+years.join(",");
      const response=await fetcher(url,opts("application/json",signal));
      const raw=JSON.parse(await readText(response,"application/json"));
      const series=raw?.values?.[i.code]?.[country.code];
      if(!series||typeof series!=="object"||Array.isArray(series))throw Error("format");
      for(const y of years){
        if(!Object.hasOwn(series,String(y)))continue;
        const value=series[String(y)];
        if(typeof value!=="number"||!Number.isFinite(value)||(i.code==="GGXWDG_NGDP"&&value<0))continue;
        const nature=y>=year?"projection":"estimation_possible";
        const tag=y>=year?"projection ou estimation de l’année en cours":"historique révisable ou estimation";
        result.observations.push({indicator:i.code,country:country.name,year:y,value,unit:i.unit,url:IMF+i.code+"/"+country.code+"?periods="+y,retrievedAt:now.toISOString(),source:"FMI — World Economic Outlook",nature,statement:country.name+" — "+i.label+" ("+y+", "+tag+") : "+value+" "+i.unit+"."});
      }
      if(!result.observations.length)throw Error("empty");
    }catch{result.gaps.push("FMI — "+i.label+" : série inaccessible, invalide ou vide.");}
    return result;
  });
  if(country.code==="CIV"&&dgfSeries.some(s=>s.match.test(question)))requests.push(dgfResearch(question,fetcher,now,signal));
  for(const result of await Promise.all(requests)){out.observations.push(...result.observations);out.gaps.push(...result.gaps);out.documents.push(...result.documents);}
  return out;
}
