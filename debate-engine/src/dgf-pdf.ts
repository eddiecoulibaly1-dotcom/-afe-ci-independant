import { getDocumentProxy } from "unpdf";
import type { PublicDocument, PublicObservation } from "./public-research.js";
const monthNames:Record<string,string>={mars:"mars",juin:"juin",sept:"septembre",septembre:"septembre",dec:"décembre",decembre:"décembre"};
type Period = {year:number;label:string};
const labels=[
  {code:"DGF.PDF.DEBT.RATIO",pattern:"dette de l['’]administration centrale en % du pib",label:"Dette de l’administration centrale",unit:"% du PIB"},
  {code:"DGF.PDF.INTEREST.REVENUE",pattern:"interets de la dette en % des recettes budgetaires",label:"Intérêts de la dette rapportés aux recettes budgétaires",unit:"% des recettes budgétaires"},
  {code:"DGF.PDF.INTEREST.GDP",pattern:"interets de la dette en % du pib",label:"Intérêts de la dette rapportés au PIB",unit:"% du PIB"}
] as const;
export type PdfExtraction = {observations: PublicObservation[]; pages: number[]; gaps: string[]};
type PdfPage={page:number;text:string};
/** Strict schema for the DGF main debt-indicator table; dates and units must
 * come from the very same page. Ignore any unsupported layout or conflicts. */
export function extractDgfTable(pages:readonly PdfPage[],doc:PublicDocument,now:Date):PdfExtraction {
  const out:PdfExtraction={observations:[],pages:[],gaps:[]};
  const yearNow=now.getUTCFullYear();
  const found=new Map<string,PublicObservation[]>();
  for(const p of pages){
    if(!Number.isInteger(p.page)||p.page<1||p.page>16||p.text.length>35_000)continue;
    const text=p.text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ");
    if(!text.includes("principaux ratios et indicateurs de la dette")||!text.includes("ratios d'endettement")&&!text.includes("ratios d’endettement"))continue;
    const header=/\b((?:20\d{2}\s+){3,5})(?:(mars|juin|septembre|sept\.?|decembre|dec\.?)\s*[-./]?\s*(20\d{2}|\d{2})|(20\d{2}))(?=\s)/g;
    const matches=[...text.matchAll(header)];if(matches.length!==1)continue;
    const h=matches[0]!;
    const years=h[1]!.trim().split(/\s+/).map(Number);
    const finalYear=h[3]?Number(h[3].length===2?"20"+h[3]:h[3]):Number(h[4]);
    if(years.some((y,i)=>y<yearNow-15||y>yearNow||(i>0&&y!==years[i-1]!+1))||!Number.isFinite(finalYear)||finalYear>yearNow||!(finalYear===years.at(-1)!+1||Boolean(h[2])&&finalYear===years.at(-1)))continue;
    const periods:Period[]=[...years.map(y=>({year:y,label:String(y)})),{year:finalYear,label:h[2]?(monthNames[h[2].replace(".","")]??h[2])+" "+finalYear:String(finalYear)}];
    if(new Set(periods.map(x=>x.label)).size!==periods.length)continue;
    for(const series of labels){
      const rowRe=new RegExp(series.pattern+"((?:\\s+[0-9]{1,3}(?:[,.][0-9]+)?\\s*%){"+periods.length+"})(?!\\s+[0-9]+(?:[,.][0-9]+)?\\s*%)","g");
      const rows=[...text.matchAll(rowRe)];if(rows.length!==1)continue;
      const values=[...rows[0]![1]!.matchAll(/([0-9]{1,3}(?:[,.][0-9]+)?)\s*%/g)].map(m=>Number(m[1]!.replace(",",".")));
      if(values.length!==periods.length||values.some(v=>!Number.isFinite(v)||v<0||v>300))continue;
      for(let i=Math.max(0,periods.length-2);i<periods.length;i++){
        const period=periods[i]!,value=values[i]!;
        const observation:PublicObservation={indicator:series.code,country:"Côte d’Ivoire",year:period.year,period:period.label,value,unit:series.unit,url:doc.url+"#page="+p.page,retrievedAt:now.toISOString(),source:"DGF — bulletin statistique de la dette publique, page "+p.page,nature:"publication_officielle",statement:"Côte d’Ivoire — "+series.label+" (DGF, "+period.label+") : "+value+" "+series.unit+"."};
        const key=series.code+":"+period.label;const previous=found.get(key)??[];previous.push(observation);found.set(key,previous);
      }
    }
  }
  for(const candidates of found.values()){
    if(new Set(candidates.map(x=>x.value)).size!==1){out.gaps.push("DGF PDF : valeurs contradictoires pour "+candidates[0]!.period+", série écartée.");continue;}
    const o=candidates[0]!;out.observations.push(o);out.pages.push(Number(o.url.split("#page=")[1]));
  }
  out.pages=[...new Set(out.pages)];
  if(!out.observations.length)out.gaps.push("DGF PDF : tableau et périodes non reconnus de manière fiable, aucun chiffre extrait.");
  return out;
}
export async function readDgfPdf(bytes:Uint8Array,doc:PublicDocument,now:Date):Promise<PdfExtraction>{
  const failure={observations:[],pages:[],gaps:["DGF PDF : lecture impossible ou document hors format pris en charge."]};
  if(doc.status!=="retrieved"||bytes.byteLength>4_000_000||bytes.byteLength<10)return failure;
  let pdf:Awaited<ReturnType<typeof getDocumentProxy>>|undefined;
  try{
    const deadline=Date.now()+2500;
    pdf=await getDocumentProxy(new Uint8Array(bytes),{useSystemFonts:false,useWasm:false,useWorkerFetch:false,disableFontFace:true,enableXfa:false,stopAtErrors:true,maxImageSize:0,verbosity:0,disableRange:true,disableStream:true,disableAutoFetch:true});
    if(pdf.numPages>200||Date.now()>deadline)return failure;
    const pages:PdfPage[]=[];
    for(let n=1;n<=Math.min(pdf.numPages,16);n++){
      if(Date.now()>deadline)break;
      const page=await pdf.getPage(n);const c=await page.getTextContent();let text="";
      for(const item of c.items){if("str" in item){text+=item.str+" ";if(text.length>35_000)break;}}
      if(text.length<=35_000)pages.push({page:n,text});
      page.cleanup();
    }
    return extractDgfTable(pages,doc,now);
  }catch{return failure;}
  finally{if(pdf)await pdf.loadingTask.destroy().catch(()=>{});}
}
