'use strict';
const TYPES={factura:{label:'Factura',plural:'Facturas',prefix:'F',folder:'01 Facturas',article:'A LA FACTURA'},presupuesto:{label:'Presupuesto',plural:'Presupuestos',prefix:'P',folder:'02 Presupuestos',article:'AL PRESUPUESTO'},proforma:{label:'Factura proforma',plural:'Proformas',prefix:'PF',folder:'03 Proformas',article:'A LA FACTURA PROFORMA'},albaran:{label:'Albarán',plural:'Albaranes',prefix:'A',folder:'08 Albaranes',article:'AL ALBARÁN'},rectificativa:{label:'Factura rectificativa',plural:'Rectificativas',prefix:'R',folder:'07 Rectificativas',article:'A LA FACTURA RECTIFICATIVA'}};
const legacyFolders={'01 Facturas': 'Facturas', '02 Presupuestos': 'Presupuestos', '03 Proformas': 'Proformas', '04 Borradores': 'Borradores', '05 Contactos': 'Contactos', '06Productos': 'Productos', '07 Rectificativas': 'Rectificativas', '08 Albaranes': 'Albaranes', '09 Gastos': 'Gastos'};
const uid=()=>crypto.randomUUID();
const eur=n=>(Number(n)||0).toLocaleString('es-ES',{style:'currency',currency:'EUR'}), dec=n=>(Number(n)||0).toLocaleString('es-ES',{maximumFractionDigits:2}), rnd=n=>Math.round((Number(n)+Number.EPSILON)*100)/100, val=n=>Number(n)||0, fmtDate=s=>{if(!s)return '—';let d=new Date(s+'T12:00:00');return isNaN(d)?s:d.toLocaleDateString('es-ES')};const safe=s=>String(s||'Sin nombre').replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').slice(0,120).trim()||'Sin nombre';
const WORK_MONTHS=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
function validWorkDate(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;let d=new Date(s+'T12:00:00Z');return !isNaN(d)&&d.toISOString().slice(0,10)===s}
const SPECIAL_PRODUCTS={journey:{name:'Jornada técnica',unit:'jornada',code:1},hours:{name:'Horas extras',unit:'hora',code:2},diets:{name:'Dietas',unit:'dieta',code:3}};
function productKind(p){return p&&['hours','diets'].includes(p.systemKind)?p.systemKind:''}
function productCode(p){return Number.isSafeInteger(Number(p?.productCode))&&Number(p.productCode)>0?Number(p.productCode):0}
function contactTariffs(c){return Array.isArray(c?.conceptTariffs)?c.conceptTariffs:[]}
function tariffFor(c,p){return contactTariffs(c).find(t=>t&&t.productId===p.id)||null}
function effectiveProduct(p,c){let t=tariffFor(c,p);if(!t)return p;let result={...p};if(typeof t.name==='string'&&t.name.trim())result.name=t.name.trim();if(t.price!==undefined&&t.price!==''&&Number.isFinite(Number(t.price)))result.price=Number(t.price);if(productKind(p)==='hours'&&t.jornada!==undefined&&t.jornada!==''&&Number.isFinite(Number(t.jornada))&&Number(t.jornada)>=0&&Number(t.jornada)<=24)result.jornada=Number(t.jornada);return result}
function certificationRows(d){return Array.isArray(d.certifications)?d.certifications:[]}
function certificationAmount(d,c){let n=rnd(Math.abs(val(c.amount)));return d.certificationsReversed===true?n:-n}
function certificationTotal(d){return rnd(certificationRows(d).reduce((sum,c)=>sum+certificationAmount(d,c),0))}
function financial(d){
 let groups={},gross=0;for(let l of d.lines||[]){const amount=lineAmount(l);gross=rnd(gross+amount);let rate=val(l.iva);groups[rate]=rnd((groups[rate]||0)+amount)}
 let cert=certificationTotal(d),base=rnd(gross+cert);
 // A certification is a deduction before tax, matching the invoice example.
 // For mixed VAT rates distribute proportionally to the bases of the same sign.
 if(cert){let eligible=Object.entries(groups).filter(([rate,b])=>cert<0?b>0:b<0);let weight=eligible.reduce((n,[r,b])=>n+Math.abs(b),0);
 if(weight){let cumulative=0,allocated=0;eligible.forEach(([rate,b],i)=>{cumulative+=Math.abs(b);let next=i===eligible.length-1?cert:rnd(cert*cumulative/weight);groups[rate]=rnd(groups[rate]+next-allocated);allocated=next})}
 else{let rate=Object.keys(groups)[0]??'0';groups[rate]=rnd((groups[rate]||0)+cert)}}
 let taxes=Object.entries(groups).sort((a,b)=>+b[0]-+a[0]).map(([rate,b])=>({rate:+rate,base:b,tax:rnd(b*(+rate)/100)})),iva=rnd(taxes.reduce((s,x)=>s+x.tax,0)),irpf=rnd(base*val(d.irpf)/100),sup=d.suplidosActive?rnd((d.suplidos||[]).reduce((s,x)=>s+val(x.amount),0)):0;
 return{gross,cert,base,iva,irpf,sup,total:rnd(base+iva-irpf+sup),taxes}
}

function minTime(t){let a=String(t||'').match(/^(\d\d):(\d\d)$/);if(!a||+a[1]>23||+a[2]>59)return null;return +a[1]*60 + +a[2]}
function worked(x){let a=minTime(x.in),b=minTime(x.out);if(a===null||b===null)return 0;return(b-a+1440)%1440}
function autoHours(x,j){return Math.ceil(Math.max(0,worked(x)-val(j)*60)/60)}
function billHours(x,j){return x.manual===''||x.manual==null?autoHours(x,j):Math.max(0,Math.floor(val(x.manual)))}
function lineKind(l){if(['hours','diets'].includes(l.specialKind))return l.specialKind;return l.isHours||l.schedule?.length?'hours':''}
function groupedHours(l){
 let groups=new Map();for(let [i,x] of (l.schedule||[]).entries()){
  let key=validWorkDate(x.date)?x.date:'row:'+i;
  if(!groups.has(key))groups.set(key,{date:x.date,indexes:[],minutes:0,manuals:[]});
  let g=groups.get(key);g.indexes.push(i);g.minutes+=worked(x);
  if(x.manual!==''&&x.manual!=null)g.manuals.push(String(x.manual));
 }
 return [...groups.values()].map(g=>{g.last=g.indexes[g.indexes.length-1];g.extra=Math.ceil(Math.max(0,g.minutes-val(l.jornada)*60)/60);g.manual=g.manuals.length===0?'':g.manuals.length===1?g.manuals[0]:String(g.manuals.reduce((s,n)=>s+Math.max(0,Math.floor(val(n))),0));g.bill=g.manual===''?g.extra:Math.max(0,Math.floor(val(g.manual)));return g})
}

function dietPrice(l,x){return x.price===''||x.price==null?val(l.price):val(x.price)}
function lineQuantity(l){if(lineKind(l)==='diets')return(l.dietDays||[]).reduce((s,x)=>s+val(x.qty),0);if(l.schedule?.length)return l.hoursGrouped===true?groupedHours(l).reduce((s,g)=>s+g.bill,0):l.schedule.reduce((s,x)=>s+billHours(x,l.jornada),0);return val(l.qty)}
function lineAmount(l){let gross=lineKind(l)==='diets'?(l.dietDays||[]).reduce((s,x)=>s+val(x.qty)*dietPrice(l,x),0):lineQuantity(l)*val(l.price);return rnd(gross*(1-val(l.discount)/100))}
function documentOutputPath(d){let path=[TYPES[d.type].folder,d.date.slice(0,4),d.date.slice(5,7)+' - '+['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'][+d.date.slice(5,7)-1]];return d.outputLayout==='monthly'?path:[...path,d.number]}
function datedMonth(date){return date.slice(5,7)+' - '+['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'][+date.slice(5,7)-1]}
function oldDocumentPath(d){let p=documentOutputPath(d);return [legacyFolders[p[0]]||p[0],...p.slice(1)]}
function docFileStem(d){let number=safe(d.number||('BORRADOR-'+TYPES[d.type].prefix+'-'+d.id.slice(0,8))),name=String(d.customer?.name||db.contacts.find(c=>c.id===d.contactId)?.name||'').normalize('NFC').replace(/\./g,'').trim().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).map(w=>w.charAt(0).toLocaleUpperCase('es-ES')+w.slice(1).toLocaleLowerCase('es-ES')).join('_');return (number+(name?'_'+name:'')).slice(0,160).replace(/_+$/,'')}
function docFilename(d,withAnnex=true){return docFileStem(d)+(withAnnex?'':'_sin-anexos')+'_AB.pdf'}
function expenseOutputPath(x){return ['09 Gastos',x.date.slice(0,4),datedMonth(x.date)]}
function expenseTotals(x){let known=x.baseAmount!==undefined&&x.baseAmount!==null,base=rnd(val(known?x.baseAmount:x.amount)),enabled=known&&!!x.vatEnabled,rate=enabled?val(x.vatRate):0,vat=enabled?rnd(base*rate/100):0;return{base,enabled,rate,vat,total:rnd(base+vat),known}}

let db=null; const customerName=d=>d.customer?.name||db?.contacts.find(c=>c.id===d.contactId)?.name||'Sin cliente';
function validateDB(x){if(!x||x.version!==1||!x.settings||!['docs','contacts','products','expenses'].every(k=>Array.isArray(x[k])))throw Error('AB_Factur.json no tiene el formato esperado. No se ha modificado nada.');return x}
if(typeof module!=='undefined')module.exports={financial,expenseTotals,validateDB,effectiveProduct,documentOutputPath,oldDocumentPath,docFilename,setDB:x=>db=x};
