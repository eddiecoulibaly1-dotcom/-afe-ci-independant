(function(root){
  'use strict';
  function parseISODate(value){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
    const [year,month,day]=value.split('-').map(Number);
    const date=new Date(year,month-1,day);
    if(date.getFullYear()!==year||date.getMonth()!==month-1||date.getDate()!==day)return null;
    return {year,month,day,utcDay:Math.floor(Date.UTC(year,month-1,day)/86400000)};
  }
  function localDateISO(date){
    const y=date.getFullYear(),m=String(date.getMonth()+1).padStart(2,'0'),d=String(date.getDate()).padStart(2,'0');
    return y+'-'+m+'-'+d;
  }
  function calculateAge(hatchDate, todayDate){
    if(!hatchDate)return {status:'unknown'};
    const hatch=parseISODate(hatchDate),today=parseISODate(todayDate);
    if(!hatch||!today)return {status:'invalid'};
    const days=today.utcDay-hatch.utcDay;
    if(days<0)return {status:'future'};
    return {status:'ok',days,weeks:Math.floor(days/7),remainingDays:days%7};
  }
  function migrateLots(lots){return (Array.isArray(lots)?lots:[]).map(lot=>({...lot,hatchDate:typeof lot.hatchDate==='string'?lot.hatchDate:''}));}\n  const api={parseISODate,localDateISO,calculateAge,migrateLots};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.FermeLotAge=api;
})(typeof window!=='undefined'?window:null);
