'use strict';
// Gestión de datos y documentos de AB Factur APP.
let editing=false,saving=false,remoteRaw='',remoteId='',editBaseline=null;
const cloneMobile=x=>JSON.parse(JSON.stringify(x));
const stampMobile=()=>new Date().toISOString();
const localToday=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const addDaysMobile=(s,n)=>{let d=new Date(s+'T12:00:00');d.setDate(d.getDate()+Number(n||0));return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
function jsonBlob(v){return new Blob([typeof v==='string'?v:JSON.stringify(v,null,2)],{type:'application/json'})}
function revisionKey(r){return String(r.file.version||r.file.modifiedTime||'')}
function sameSnapshot(a,b){return a.id===b.file.id&&a.version===revisionKey(b)&&a.raw===b.raw}
function captureBaseline(){return {id:remoteId,version:remoteVersion,raw:remoteRaw,root:folder.id}}
function assertRecord(list,record){if(record&&JSON.stringify(list.find(x=>x.id===record.id))!==JSON.stringify(record))throw Error('El registro cambió. Cierra y vuelve a abrirlo.')}
function ensureUniqueId(list,id){if(list.some(x=>x.id===id))throw Error('El identificador ya existe.')}
function upsertMobile(list,x){let i=list.findIndex(y=>y.id===x.id);if(i<0)list.push(x);else list[i]=x}
async function checkBaseline(reader,base){let current=await reader.readJSON(base.root);validateDB(current.data);if(!sameSnapshot(base,current))throw Error('La base de datos ha cambiado desde que abriste la edición. No se guarda: cierra el editor y actualiza.');if(current.file.capabilities?.canEdit===false)throw Error('La cuenta no puede editar AB_Factur.json.');return current}
async function commitMobile(reader,base,mutate,prepare){
 const current=await checkBaseline(reader,base),next=cloneMobile(current.data);
 await mutate(next);validateDB(next);let raw=JSON.stringify(next,null,2);
 let backup=await reader.folderPath(base.root,['Copias de seguridad']);if(!backup)throw Error('Falta Copias de seguridad. Créala desde el ordenador antes de editar.');
 let saved=await reader.createFile(backup,'Movil-Antes-'+stampMobile().replace(/[:.]/g,'-')+'-'+uid()+'.json',jsonBlob(current.raw));
 if(await reader.getText(saved.id)!==current.raw)throw Error('No se pudo verificar la copia de seguridad. Operación cancelada.');
 if(prepare){try{await prepare(next);await checkBaseline(reader,base)}catch(e){throw Error(e.message+' Si se preparó algún justificante, queda en Drive sin borrar; revisa la carpeta antes de repetir.')}}else await checkBaseline(reader,base);
 // Drive no ofrece un bloqueo compartido con el HTML de escritorio. No volver a intentar a ciegas.
 let result;
 try{await reader.replaceFile(current.file.id,jsonBlob(raw));result=await reader.readJSON(base.root);if(result.file.id!==current.file.id||result.raw!==raw)throw Error('El contenido recuperado no coincide.');}
 catch(err){throw Error('No se pudo confirmar el guardado. Cierra el editor y actualiza antes de repetir. La copia de seguridad anterior se conserva. '+err.message)}
 return result;
}
function beginMobile(title,record,list){
 if(!drive.writable||!drive.connected||busy||saving){notify('Activa gestión y espera a que termine la actualización.');return false}
 try{if(list)assertRecord(list,record);editBaseline=captureBaseline();if(!editBaseline.version||!editBaseline.id)throw Error('No se pudo identificar la revisión de la base.');editing=true;display('<h2>'+h(title)+'</h2><div id="mobileForm"></div><div id="mobileError" role="alert"></div>');return true}catch(e){notify(e.message);return false}
}
function setError(e){const el=$('#mobileError');if(el)el.innerHTML=notice(e.message||String(e),true);else notify(e.message||String(e))}
async function saveMobile(mutate,{prepare,after,onFailed,message='Guardado en Drive'}={}){
 if(saving||!editing||!drive.writable)return;
 if(!folder||folder.id!==editBaseline.root){setError(Error('La carpeta activa ha cambiado.'));return;}
 if(!confirm('¿Guardar en Drive? Confirma que AB Factur está cerrado en el ordenador y que Drive ha terminado de sincronizar.'))return;
 saving=true;busy=true;let form=$('#mobileForm');let buttons=Array.from(form.querySelectorAll('button,input,select,textarea'));let states=buttons.map(b=>b.disabled);buttons.forEach(b=>b.disabled=true);$('#closeDetail').disabled=true;$('#mobileError').textContent='Guardando y verificando copia de seguridad…';
 try{
  const result=await commitMobile(drive,editBaseline,mutate,prepare);
  db=result.data;remoteVersion=revisionKey(result);remoteRaw=result.raw;remoteId=result.file.id;lastRead=new Date();editing=false;
  let warning='';if(after){try{await after(result)}catch(e){warning=' Datos guardados; copia secundaria pendiente: '+e.message;}}
  $('#detail').close();errorMessage='';render();notify(message+warning);
 }catch(e){if(onFailed){try{await onFailed()}catch(w){e=Error(e.message+' No se pudo recuperar el PDF original automáticamente: '+w.message)}}setError(e)}
 finally{saving=false;busy=false;$('#closeDetail').disabled=false;buttons.forEach((b,i)=>b.disabled=states[i]);$('#refresh').disabled=false}
}
function formField(parent,label,value,opts={}){
 const wrap=document.createElement('label');wrap.className='mobile-field';const text=document.createElement('span');text.textContent=label;wrap.append(text);
 const field=document.createElement(opts.options?'select':opts.type==='textarea'?'textarea':'input');
 if(opts.options){for(const [v,t] of opts.options){let o=document.createElement('option');o.value=v;o.textContent=t;field.append(o)}}else if(opts.type!=='textarea')field.type=opts.type||'text';
 if(opts.type==='checkbox')field.checked=!!value;else if(opts.type!=='file')field.value=value??'';
 if(opts.min!=null)field.min=opts.min;if(opts.max!=null)field.max=opts.max;if(opts.step!=null)field.step=opts.step;
 if(opts.disabled)field.disabled=true;if(opts.placeholder)field.placeholder=opts.placeholder;
 if(opts.accept)field.accept=opts.accept;
 if(opts.change)field.addEventListener('change',()=>opts.change(field));
 field.setAttribute('aria-label',label);wrap.append(field);parent.append(wrap);return field
}
const groupMobile=(parent,title)=>{let e=document.createElement('div');e.className='card';if(title){let t=document.createElement('h2');t.textContent=title;e.append(t)}parent.append(e);return e};
function collectFields(parent,obj,defs){const refs={};for(const [k,l,opts={}] of defs){refs[k]=formField(parent,l,obj[k],opts)}return ()=>{for(const [k,l,o={}] of defs){let f=refs[k];if(o.disabled)continue;obj[k]=o.type==='checkbox'?f.checked:o.type==='number'?(f.value===''?'':Number(f.value)):String(f.value).trim()}return obj}}
function requireText(v,l){if(!String(v||'').trim())throw Error('Completa '+l+'.')}
function numberRange(v,l,min,max){if(v===''||v==null||!Number.isFinite(Number(v))||Number(v)<min||Number(v)>max)throw Error('Revisa '+l+'.');return Number(v)}
function validEmailsMobile(s){let all=String(s||'').split(/[;,\n]+/).map(x=>x.trim()).filter(Boolean);if(all.some(x=>!/^\S+@[^\s@]+\.[^\s@]+$/.test(x)||x.split('@').length!==2))throw Error('Revisa los correos electrónicos.');return [...new Set(all)].join(', ')}
function editContactMobile(record){
 if(!beginMobile(record?'Editar contacto':'Nuevo contacto',record,db.contacts))return;
 let c=cloneMobile(record||{id:uid(),name:'',kind:'Cliente',country:'España',emails:{},conceptTariffs:[]});
 c.emails=c.emails||{};c.conceptTariffs=contactTariffs(c);const form=$('#mobileForm');
 const read=collectFields(form,c,[['name','Nombre fiscal'],['tax','NIF / CIF'],['kind','Tipo',{options:['Cliente','Proveedor','Ambos','Otro'].map(x=>[x,x])}],['person','Persona de contacto'],['email','Correo general'],['phone','Teléfono'],['address','Dirección'],['zip','Código postal'],['city','Ciudad'],['province','Provincia'],['country','País'],['tradeName','Nombre comercial'],['website','Página web'],['notes','Notas',{type:'textarea'}]]);
 const emails=groupMobile(form,'Envío por documento'),readEmails=collectFields(emails,c.emails,Object.entries(TYPES).map(([k,t])=>[k,t.plural,{placeholder:'Vacío = correo general'}]));
 const tariffs=groupMobile(form,'Tarifas personalizadas'),products=[...db.products].sort((a,b)=>productCode(a)-productCode(b));
 let ps=formField(tariffs,'Concepto','',{options:[['','Elegir concepto'],...products.map(p=>[p.id,String(productCode(p)).padStart(2,'0')+' · '+p.name])]});
 let box=document.createElement('div');tariffs.append(box);let capture=()=>{};
 function draw(){box.innerHTML='';let p=products.find(x=>x.id===ps.value);capture=()=>{};if(!p)return;let t=cloneMobile(tariffFor(c,p)||{});const fields=collectFields(box,t,[['name','Nombre para este cliente',{placeholder:p.name}],['price','Precio particular',{type:'number',step:'0.01',placeholder:String(p.price)}],...(productKind(p)==='hours'?[['jornada','Horas de jornada',{type:'number',step:'0.25',min:0,max:24,placeholder:String(p.jornada)}]]:[])]);capture=()=>{fields();if(t.price!==''&&t.price!=null)numberRange(t.price,'precio',0,1e9);if(t.jornada!==''&&t.jornada!=null)numberRange(t.jornada,'jornada',0,24);c.conceptTariffs=c.conceptTariffs.filter(v=>v.productId!==p.id);if(t.name||t.price!==''&&t.price!=null||t.jornada!==''&&t.jornada!=null)c.conceptTariffs.push({...t,productId:p.id,catalogCode:productCode(p),catalogName:p.name,systemKind:p.systemKind||''})};add(box,'Restablecer tarifa',()=>{c.conceptTariffs=c.conceptTariffs.filter(v=>v.productId!==p.id);draw()},'full')}
 let lastTariff='';ps.onchange=()=>{try{capture();lastTariff=ps.value;draw()}catch(e){ps.value=lastTariff;setError(e)}};
 add(form,'Guardar contacto',()=>{try{read();readEmails();capture();requireText(c.name,'nombre fiscal');c.email=validEmailsMobile(c.email);for(const k of Object.keys(TYPES))c.emails[k]=validEmailsMobile(c.emails[k]);saveMobile(next=>{upsertMobile(next.contacts,c)},{after:syncMobileContacts,message:'Contacto guardado'})}catch(e){setError(e)}},'primary full')
}
function manageProducts(){
 if(!drive.writable)return;display('<h2>Conceptos</h2><div id="productsMobile" class="stack"></div>');const list=$('#productsMobile');add(list,'＋ Nuevo concepto',()=>editProductMobile(),'primary full');for(const p of [...db.products].sort((a,b)=>productCode(a)-productCode(b)))add(list,String(productCode(p)).padStart(2,'0')+' · '+p.name+' · '+eur(p.price),()=>editProductMobile(p),'entry')
}
function editProductMobile(record){
 if(!beginMobile(record?'Editar concepto':'Nuevo concepto',record,db.products))return;
 let p=cloneMobile(record||{id:uid(),name:'',ref:'',desc:'',price:0,iva:db.settings.iva,unit:'',isHours:false,jornada:db.settings.jornada,active:true}),builtin=!!SPECIAL_PRODUCTS[p.systemKind],form=$('#mobileForm');
 const read=collectFields(form,p,[['name','Nombre',{disabled:builtin}],['ref','Referencia'],['desc','Descripción',{type:'textarea'}],['price','Precio',{type:'number',step:'.01'}],['iva','IVA (%)',{type:'number',step:'.01',min:0,max:100}],['unit','Unidad'],...(productKind(p)==='hours'?[['jornada','Horas de jornada',{type:'number',step:'.25',min:0,max:24}]]:[]),['active','Activo',{type:'checkbox',disabled:builtin}]]);
 add(form,'Guardar concepto',()=>{try{read();requireText(p.name,'nombre');numberRange(p.price,'precio',-1e9,1e9);numberRange(p.iva,'IVA',0,100);if(productKind(p)==='hours')numberRange(p.jornada,'jornada',0,24);saveMobile(next=>{if(!record){if(Object.values(SPECIAL_PRODUCTS).some(v=>v.name.toLowerCase()===p.name.toLowerCase()))throw Error('Concepto reservado.');p.productCode=Math.max(4,next.productNextCode||4,...next.products.map(x=>productCode(x)+1));next.productNextCode=p.productCode+1}upsertMobile(next.products,p)},{message:'Concepto guardado'})}catch(e){setError(e)}},'primary full')
}
function blankMobileLine(){return {id:uid(),productId:'',name:'',desc:'',qty:1,price:0,discount:0,iva:db.settings.iva??21,unit:'',isHours:false,specialKind:'',jornada:db.settings.jornada??10,schedule:[],dietDays:[]}}
function newMobileDraft(){const s=db.settings,t=localToday(),o=(s.observations||[]).find(x=>x.number===1);return {id:uid(),type:filter==='draft'?'factura':filter,status:'draft',number:'',seriesId:'',date:t,due:addDaysMobile(t,s.days??30),contactId:'',customer:null,seller:null,reference:'',workedDays:[],referenceInDescription:true,repeatOrderReference:s.repeatOrderReference===true,generalDescription:'',lines:[blankMobileLine()],irpf:s.irpf??0,certifications:[],suplidosActive:false,suplidos:[],obsId:o?.id||'',observations:o?.text||'',attachments:[],layout:cloneMobile(s.template||baseTemplate()),logo:s.logo??null,logoWidth:s.logoWidth??105,paid:false,created:stampMobile(),updated:stampMobile()}}
function editDraftMobile(record,seed=null){
 const final=!!record&&record.status!=='draft';
 if(!beginMobile(final?'Editar '+record.number:record?'Editar borrador':'Nuevo documento',record,db.docs))return;
 let d=cloneMobile(record||seed||newMobileDraft()),form=$('#mobileForm');
 if(!d.lines?.length)d.lines=[blankMobileLine()];if(!Object.hasOwn(d,'generalDescription')){d.generalDescription='';if(!Object.hasOwn(d,'referenceInDescription'))d.referenceInDescription=!final;}d.lines.forEach(l=>{if(!l.id)l.id=uid()});if(!d.generalDescriptionLineId)d.generalDescriptionLineId=d.lines[0].id;
 const hdr=groupMobile(form,'Documento');
 let ty=formField(hdr,'Tipo',d.type,{options:Object.entries(TYPES).map(([k,t])=>[k,t.label]),disabled:!!record});
 let cs=[...db.contacts].sort((a,b)=>a.name.localeCompare(b.name,'es'));if(d.customer&&!cs.some(c=>c.id===d.contactId))cs.push(d.customer);
 let cust=formField(hdr,'Cliente',d.contactId,{options:[['','Seleccionar'],...cs.map(c=>[c.id,c.name])]});
 let series=formField(hdr,'Serie',d.seriesId,{options:[],disabled:final});
 function seriesOptions(){series.innerHTML='';const rows=(db.settings.series||[]).filter(s=>s.type===ty.value&&(s.active||final&&s.id===d.seriesId));if(final&&!rows.some(s=>s.id===d.seriesId))rows.push({id:d.seriesId,name:'Serie original',prefix:''});for(const row of rows){let o=document.createElement('option');o.value=row.id;o.textContent=row.name+' · '+row.prefix;series.append(o)}series.value=rows.some(x=>x.id===d.seriesId)?d.seriesId:(rows.find(x=>x.default)||rows[0])?.id||''}
 ty.onchange=seriesOptions;seriesOptions();
 const manual=formField(hdr,final?'Número definitivo':'Número manual (opcional)',d.number||d.manualNumber||'',{disabled:final,placeholder:'Vacío = automático'});
 const dates=collectFields(hdr,d,[['date','Fecha',{type:'date'}],['due','Vencimiento',{type:'date'}],['reference','Referencia / pedido'],['irpf','IRPF (%)',{type:'number',step:'.01',min:0,max:100}]]);
 let work=formField(hdr,'Días trabajados (AAAA-MM-DD, separados por comas)',(d.workedDays||[]).join(', '),{type:'textarea'}),gen=formField(hdr,'Descripción general del trabajo',d.generalDescription,{type:'textarea'}),auto=formField(hdr,'Incluir referencia y días automáticamente',d.referenceInDescription!==false,{type:'checkbox'}),repeat=formField(hdr,'Repetir referencia en descripción',d.repeatOrderReference!==false,{type:'checkbox'});
 work.addEventListener('change',()=>{let days=work.value.split(/[,;\s]+/).filter(Boolean).sort();if(days.length&&days.every(validWorkDate)){let last=days.at(-1);let date=hdr.querySelector('[aria-label="Fecha"]'),due=hdr.querySelector('[aria-label="Vencimiento"]');date.value=last;due.value=addDaysMobile(last,db.settings.days??30);d.workedDateAuto=true}});
 let list=groupMobile(form,'Conceptos'),rows=document.createElement('div');list.append(rows);let captures=[];
 function readLines(){for(const f of captures)f()}
 function redraw(){rows.innerHTML='';captures=[];d.lines.forEach((l,i)=>{const box=groupMobile(rows,'Concepto '+(i+1)),products=[...db.products].filter(p=>p.active!==false||p.id===l.productId).sort((a,b)=>productCode(a)-productCode(b)),kind=lineKind(l);
   let cat=formField(box,'Catálogo',l.productId,{options:[['','Personalizado'],...products.map(p=>[p.id,String(productCode(p)).padStart(2,'0')+' · '+p.name])]});
   if(l.productId&&!products.some(p=>p.id===l.productId))cat.value='';
   const base=collectFields(box,l,[['name','Nombre'],['desc','Descripción',{type:'textarea'}],...(kind?[]:[['qty','Cantidad',{type:'number',step:'.01'}]]),['price',kind==='hours'?'Precio hora':'Precio unitario',{type:'number',step:'.01'}],['discount','Descuento (%)',{type:'number',step:'.01',min:0,max:100}],['iva','IVA (%)',{type:'number',step:'.01',min:0,max:100}],...(kind==='hours'?[['jornada','Horas por jornada',{type:'number',step:'.25',min:0,max:24}]]:[])]);
   const details=[];let detailKind=kind==='hours'?'schedule':'dietDays';
   if(kind){let same=new Map();for(let x of l.schedule||[])same.set(x.date,(same.get(x.date)||0)+1);
    for(const [j,x] of (l[detailKind]||[]).entries()){let t=groupMobile(box,(kind==='hours'?'Tramo ':'Dieta ')+(j+1));if(kind==='hours'&&same.get(x.date)>1)t.classList.add('repeat-day');
      details.push(collectFields(t,x,kind==='hours'?[['date','Fecha',{type:'date'}],['in','Entrada',{type:'time'}],['out','Salida',{type:'time'}],['manual','Horas facturables (vacío = automático)',{type:'number',step:'1',min:0}]]:[['date','Fecha',{type:'date'}],['qty','Dietas',{type:'number',step:'.01',min:0}],['price','Precio particular (vacío = concepto)',{type:'number',step:'.01'}]]));
      add(t,'Quitar tramo / día',()=>{readLines();l[detailKind].splice(j,1);redraw()},'full')}
    add(box,kind==='hours'?'＋ Añadir tramo':'＋ Añadir día',()=>{readLines();l[detailKind]=l[detailKind]||[];let last=l[detailKind].at(-1);l[detailKind].push(kind==='hours'?{date:last?.date||d.date,in:'08:00',out:'18:00',manual:''}:{date:last?.date||d.date,qty:1,price:''});redraw()},'full');
    let t=document.createElement('p');t.textContent='Facturables: '+dec(lineQuantity(l));box.append(t)
   }
   let capture=()=>{base();details.forEach(f=>f());if(kind==='hours')l.hoursGrouped=true;if(kind)l.qty=lineQuantity(l)};
   captures.push(capture);cat.onchange=()=>{readLines();let p=products.find(x=>x.id===cat.value);if(!p)return;if((l.schedule?.length||l.dietDays?.length)&&!confirm('¿Sustituir el concepto y sus tramos?')){cat.value=l.productId;return;}let e=effectiveProduct(p,cs.find(c=>c.id===cust.value)),k=productKind(p);Object.assign(l,{productId:p.id,productCode:productCode(p),name:e.name,desc:e.desc||'',qty:k==='hours'?0:1,price:e.price,iva:e.iva??db.settings.iva,unit:e.unit||'',specialKind:k,isHours:k==='hours',jornada:e.jornada??db.settings.jornada,schedule:k==='hours'?[{date:d.date,in:'08:00',out:'18:00',manual:''}]:[],dietDays:k==='diets'?[{date:d.date,qty:1,price:''}]:[],hoursGrouped:k==='hours'});delete l.hoursDescriptionOverride;redraw()};
   let controls=document.createElement('div');controls.className='row wrap';box.append(controls);if(i>0)add(controls,'↑',()=>{readLines();[d.lines[i-1],d.lines[i]]=[d.lines[i],d.lines[i-1]];redraw()});if(i<d.lines.length-1)add(controls,'↓',()=>{readLines();[d.lines[i+1],d.lines[i]]=[d.lines[i],d.lines[i+1]];redraw()});add(controls,'Quitar',()=>{if(d.lines.length<2)return notify('Debe quedar un concepto.');if(!confirm('¿Quitar este concepto?'))return;readLines();d.lines.splice(i,1);if(d.generalDescriptionLineId===l.id)d.generalDescriptionLineId=d.lines[0].id;redraw()})
 });}
 redraw();add(list,'＋ Añadir concepto',()=>{readLines();d.lines.push(blankMobileLine());redraw()},'full');
 const extras=groupMobile(form,'Certificaciones y suplidos');d.certifications=d.certifications||[];d.suplidos=d.suplidos||[];
 let extraFields=[];function drawExtras(){extras.innerHTML='<h2>Certificaciones y suplidos</h2>';extraFields=[];let active=formField(extras,'Activar gastos suplidos',d.suplidosActive,{type:'checkbox'});extraFields.push(()=>d.suplidosActive=active.checked);
  for(const [key,label] of [['certifications','Certificación'],['suplidos','Suplido']]){d[key].forEach((v,i)=>{let b=groupMobile(extras,label+' '+(i+1));extraFields.push(collectFields(b,v,[['desc','Descripción'],['amount','Importe',{type:'number',step:'.01'}]]));add(b,'Quitar',()=>{extraFields.forEach(f=>f());d[key].splice(i,1);drawExtras()},'full')});add(extras,'＋ '+label,()=>{extraFields.forEach(f=>f());d[key].push({id:uid(),desc:key==='certifications'?'Certificación '+(d[key].length+1):'',amount:0});drawExtras()},'full')}
 }drawExtras();
 const obs=formField(form,'Observaciones',d.observations,{type:'textarea'});const sum=document.createElement('p');form.append(sum);
 d.attachments=d.attachments||[];const annex=groupMobile(form,'Anexos'),annexList=document.createElement('div');annex.append(annexList);const annexInput=formField(annex,'Añadir PDF o imagen','',{type:'file',accept:'application/pdf,image/jpeg,image/png,image/webp,image/gif'});annexInput.multiple=true;
 function drawAnnex(){annexList.innerHTML='';for(const a of d.attachments){let row=document.createElement('div');row.className='row wrap';let t=document.createElement('span');t.textContent=a.name;row.append(t);add(row,'Quitar',()=>{if(confirm('¿Quitar anexo del documento?')){d.attachments=d.attachments.filter(x=>x.id!==a.id);drawAnnex()}},'');annexList.append(row)}}drawAnnex();
 let readingAnnex=false;annexInput.onchange=async()=>{readingAnnex=true;try{for(const f of annexInput.files){const mt=f.type||attachmentTypes[f.name.split('.').at(-1).toLowerCase()];if(!['application/pdf','image/jpeg','image/png','image/webp','image/gif'].includes(mt)||f.size>20*1024*1024)throw Error('Anexo no admitido (máximo 20 MB).');d.attachments.push({id:uid(),name:f.name,type:mt,size:f.size,data:await dataUrlMobile(f)})}drawAnnex()}catch(e){setError(e)}finally{readingAnnex=false;annexInput.value=''}};
 function sync(){if(readingAnnex)throw Error('Espera a que termine la lectura del anexo.');dates();readLines();extraFields.forEach(f=>f());d.type=ty.value;d.seriesId=final?record.seriesId:series.value;d.contactId=cust.value;let customer=cs.find(c=>c.id===cust.value);if(!record||record.contactId!==d.contactId||!record.customer)d.customer=customer?cloneMobile(customer):null;d.generalDescription=gen.value;d.referenceInDescription=auto.checked;d.repeatOrderReference=repeat.checked;d.workedDays=[...new Set(work.value.split(/[,;\s]+/).filter(Boolean))].sort();d.observations=obs.value}
 add(form,'Calcular total',()=>{try{sync();sum.textContent='Total: '+eur(financial(d).total)}catch(e){setError(e)}},'full');
 function validateForm(){sync();requireText(d.customer?.name,'cliente');if(!final)requireText(d.seriesId,'serie activa');if(!validWorkDate(d.date)||d.due&&!validWorkDate(d.due)||d.workedDays.some(x=>!validWorkDate(x)))throw Error('Revisa las fechas.');numberRange(d.irpf,'IRPF',0,100);for(let l of d.lines){requireText(l.name,'concepto');numberRange(l.price,'precio',-1e9,1e9);numberRange(l.iva,'IVA',0,100);numberRange(l.discount,'descuento',0,100);numberRange(l.qty,'cantidad',-1e9,1e9);if(lineKind(l)==='hours'){numberRange(l.jornada,'jornada',0,24);if(!l.schedule.length||l.schedule.some(x=>!validWorkDate(x.date)||minTime(x.in)===null||minTime(x.out)===null||x.manual!==''&&(!Number.isInteger(x.manual)||x.manual<0)))throw Error('Revisa horarios y horas facturables.')}if(lineKind(l)==='diets'&&(!l.dietDays.length||l.dietDays.some(x=>!validWorkDate(x.date)||!Number.isFinite(x.qty)||x.qty<=0||x.price!==''&&!Number.isFinite(x.price))))throw Error('Revisa las dietas.');}for(const c of d.certifications){requireText(c.desc,'certificación');if(!Number.isFinite(Number(c.amount))||Math.abs(Number(c.amount))<.005)throw Error('Revisa el importe de certificación.')}let f=financial(d);if(f.cert<0&&(f.gross<=0||f.base<0)||f.cert>0&&(f.gross>=0||f.base>0))throw Error('La certificación supera los conceptos.');if(d.suplidosActive)for(const x of d.suplidos){requireText(x.desc,'suplido');numberRange(x.amount,'importe suplido',-1e9,1e9)}d.updated=stampMobile();}
 if(!final)add(form,'Guardar como borrador',()=>{try{validateForm();d.status='draft';d.number='';d.manualNumber=manual.value.trim();saveMobile(next=>{if(next.docs.some(x=>x.id===d.id&&x.status!=='draft'))throw Error('El borrador ya está finalizado.');upsertMobile(next.docs,d)},{message:'Borrador guardado sin número.'})}catch(e){setError(e)}},'full');
 add(form,final?'Guardar cambios y regenerar PDF':'Crear documento definitivo y PDF',()=>{try{validateForm();saveDefinitiveMobile(d,record,manual.value.trim())}catch(e){setError(e)}},'primary full');

}
function editPaymentMobile(record){
 if(!beginMobile('Estado de cobro',record,db.docs))return;let form=$('#mobileForm'),paid=formField(form,'Cobrada',record.paid,{type:'checkbox'}),date=formField(form,'Fecha de cobro',record.paidDate||localToday(),{type:'date'});
 add(form,'Guardar estado',()=>{if(paid.checked&&!validWorkDate(date.value))return setError(Error('Introduce la fecha de cobro.'));saveMobile(next=>{let d=next.docs.find(x=>x.id===record.id);if(!d||d.status==='draft'||!['factura','rectificativa'].includes(d.type))throw Error('Documento no válido.');d.paid=paid.checked;if(d.paid)d.paidDate=date.value;else delete d.paidDate},{message:'Estado de cobro guardado'})},'primary full')
}
const attachmentTypes={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',heic:'image/heic',heif:'image/heif'};
function dataUrlMobile(f){return new Promise((ok,no)=>{let r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>no(Error('No se pudo leer '+f.name));r.readAsDataURL(f)})}
function readDataBlob(a){let b=atob(a.data.split(',')[1]);let arr=Uint8Array.from(b,c=>c.charCodeAt(0));return new Blob([arr],{type:a.type})}
function nextExpenseNumber(next){let nums=next.expenses.map(x=>Number(x.expenseNumber)||0);if(nums.some(n=>!Number.isSafeInteger(n)||n<=0)||new Set(nums).size!==nums.length)throw Error('Abre primero el escritorio para regularizar numeración de gastos.');return Math.max(1,Number(next.expenseNextNumber)||1,...nums.map(n=>n+1))}
function editExpenseMobile(record){
 if(!beginMobile(record?'Editar gasto':'Nuevo gasto',record,db.expenses))return;let x=cloneMobile(record||{id:uid(),date:localToday(),provider:'',country:'España',name:'',baseAmount:0,vatEnabled:false,vatRate:21,attachments:[]});let form=$('#mobileForm'),hasFiles=!!(x.attachments?.length||x.attachment);if(x.baseAmount==null)x.baseAmount=x.amount??0;
 let read=collectFields(form,x,[['provider','Nombre fiscal del proveedor',{disabled:hasFiles}],['tax','NIF / CIF'],['zip','Código postal'],['country','País'],['invoiceNumber','Nº factura'],['personalReference','Referencia personal'],['date','Fecha de factura',{type:'date',disabled:hasFiles}],['dueDate','Vencimiento',{type:'date'}],['name','Concepto'],['baseAmount','Base sin IVA',{type:'number',step:'.01'}],['vatEnabled','Calcular IVA',{type:'checkbox'}],['vatRate','IVA (%)',{type:'number',step:'.01',min:0,max:100}]]);
 if(hasFiles){let p=document.createElement('p');p.className='muted';p.textContent='Para preservar los nombres de los justificantes, cambia proveedor, fecha o archivos adjuntos desde el ordenador.';form.append(p)}
 const file=record?null:formField(form,'Justificante (PDF o foto, opcional)','',{type:'file',accept:'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif'});
 add(form,'Guardar gasto',async()=>{if(saving)return;try{read();requireText(x.provider,'proveedor');requireText(x.name,'concepto');if(!validWorkDate(x.date)||x.dueDate&&!validWorkDate(x.dueDate))throw Error('Introduce fechas válidas.');numberRange(x.baseAmount,'base',-1e9,1e9);numberRange(x.vatRate,'IVA',0,100);let t=expenseTotals(x);x.amount=t.total;x.baseAmount=t.base;x.vatAmount=t.vat;x.vatRate=Number(x.vatRate)||0;
  const f=file?.files?.[0];if(f){const ext=f.name.split('.').at(-1).toLowerCase(),mime=attachmentTypes[ext];if(!mime||f.size>20*1024*1024)throw Error('Adjunta un PDF o imagen de hasta 20 MB.');let data=await dataUrlMobile(f);x.attachments=[{id:uid(),name:f.name,size:f.size,type:mime,data,storageIndex:1}];x.attachmentNext=2;}
  saveMobile(next=>{if(!record){x.expenseNumber=nextExpenseNumber(next);next.expenseNextNumber=x.expenseNumber+1;x.storageLayout='monthly-named';for(let a of x.attachments){let provider=safe(x.provider.normalize('NFC')).replace(/\s+/g,'_').replace(/^[._]+|[._]+$/g,'').slice(0,75)||'Sin_proveedor';a.storageName='Gasto '+String(x.expenseNumber).padStart(2,'0')+'_'+x.date+'_'+provider+'.'+a.name.split('.').at(-1).toLowerCase()}}upsertMobile(next.expenses,x)}, {prepare:!record?async()=>{for(const a of x.attachments){let id=await drive.ensurePath(folder.id,expenseOutputPath(x));await drive.putNewVerified(id,a.storageName,readDataBlob(a))}}:undefined,after:!record?async()=>{if(!x.attachments.length)return;let g=await drive.folderPath(folder.id,['GESTORÍA']);if(!g)throw Error('Falta GESTORÍA; sincroniza desde el ordenador.');const q=['01 Primer trimestre','02 Segundo trimestre','03 Tercer trimestre','04 Cuarto trimestre'][Math.floor((Number(x.date.slice(5,7))-1)/3)];let p=await drive.ensurePath(g,[x.date.slice(0,4),q,datedMonth(x.date),'09 Gastos']);for(const a of x.attachments)await drive.putNewVerified(p,a.storageName,readDataBlob(a))}:undefined,message:'Gasto guardado'}); 
 }catch(e){setError(e)}},'primary full')
}

const CE_MIME="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ceEnc=new TextEncoder();

const ceView=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
function ceJoin(parts){let n=parts.reduce((s,p)=>s+p.length,0),b=new Uint8Array(n),i=0;for(let p of parts){b.set(p,i);i+=p.length}return b}
function ceXML(s){return String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))}

const ceCRCtab=Uint32Array.from({length:256},(_,i)=>{for(let k=0;k<8;k++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});
function ceCRC(b){let c=0xffffffff;for(let v of b)c=ceCRCtab[(c^v)&255]^(c>>>8);return(c^0xffffffff)>>>0}

function ceZip(files){let locals=[],central=[],offset=0;for(let [name,s] of Object.entries(files)){let n=ceEnc.encode(name),data=ceEnc.encode(s),crc=ceCRC(data),h=new Uint8Array(30),v=ceView(h);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,n.length,true);locals.push(h,n,data);let c=new Uint8Array(46),d=ceView(c);d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);d.setUint16(14,33,true);d.setUint32(16,crc,true);d.setUint32(20,data.length,true);d.setUint32(24,data.length,true);d.setUint16(28,n.length,true);d.setUint32(42,offset,true);central.push(c,n);offset+=h.length+n.length+data.length}
 let centralBytes=ceJoin(central),end=new Uint8Array(22),v=ceView(end);v.setUint32(0,0x06054b50,true);v.setUint16(8,Object.keys(files).length,true);v.setUint16(10,Object.keys(files).length,true);v.setUint32(12,centralBytes.length,true);v.setUint32(16,offset,true);return ceJoin([...locals,centralBytes,end])}
function ceWriteXlsx(rows){
 let ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships',pkg='http://schemas.openxmlformats.org/package/2006/relationships',decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 let sheet=rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>'<c r="'+ceColName(j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+ceXML(v)+'</t></is></c>').join('')+'</row>').join('');
 return ceZip({
 '[Content_Types].xml':decl+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
 '_rels/.rels':decl+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 'xl/workbook.xml':decl+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="Contactos" sheetId="1" r:id="rId1"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels':decl+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
 'xl/worksheets/sheet1.xml':decl+'<worksheet xmlns="'+ns+'"><dimension ref="A1:'+ceColName(rows[0].length-1)+rows.length+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>'+rows[0].map((h,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(/correo|email|direcci|notas|fiscal/i.test(h)?42:22)+'" customWidth="1"/>').join('')+'</cols><sheetData>'+sheet+'</sheetData><autoFilter ref="A1:'+ceColName(rows[0].length-1)+rows.length+'"/></worksheet>'
 })
}

const CE_FIELDS=[
 ['Nombre fiscal','name',['nombre fiscal','razon social','nombre','nombre razon social','nombre / razon social','nombre y apellidos','empresa']],
 ['NIF','tax',['nif','cif','nif cif','nif / cif','dni','identificacion fiscal']],
 ['Persona de contacto','person',['persona de contacto','contacto']],
 ['Correo general','email',['correo general','email','e-mail','correo electrónico','correo','email principal']],
 ['Teléfono','phone',['telefono','tel','phone']],
 ['Dirección','address',['direccion','direccion fiscal']],
 ['Código postal','zip',['codigo postal','cp','zip']],
 ['Ciudad','city',['ciudad','poblacion','localidad','poblacion / provincia']],
 ['Provincia','province',['provincia']],
 ['País','country',['pais','country']],
 ['Nombre comercial','tradeName',['nombre comercial']],
 ['Página web','website',['pagina web','web','sitio web']],
 ['Tipo impuesto a facturar','taxType',['tipo impuesto a facturar','tipo de impuesto','tipo impuesto']],
 ['Porcentaje impuesto','taxPercent',['porcentaje impuesto','porcentaje de impuesto','iva']],
 ['Recargo de equivalencia','equivalenceSurcharge',['recargo de equivalencia']],
 ['Notas','notes',['notas','observaciones','observaciones internas']],
 ['Tipo','kind',['tipo','tipo de contacto']]
];

function ceColName(n){let out='';for(n++;n;n=Math.floor((n-1)/26))out=String.fromCharCode(65+(n-1)%26)+out;return out}


function mobileContactRows(data){return [[...CE_FIELDS.map(x=>x[0]),...Object.values(TYPES).map(t=>'Correo '+t.plural),'Tarifas personalizadas (JSON)'],...[...data.contacts].sort((a,b)=>a.name.localeCompare(b.name,'es',{sensitivity:'base'})).map(c=>[...CE_FIELDS.map(([,k])=>c[k]??''),...Object.keys(TYPES).map(k=>c.emails?.[k]||c.email||''),JSON.stringify(contactTariffs(c).map(t=>{let p=data.products.find(x=>x.id===t.productId);return {...t,...(p?{productId:p.id,catalogCode:productCode(p),catalogName:p.name,systemKind:p.systemKind||''}:{})}}))])];}
async function syncMobileContacts(result){
 let root=folder.id;await checkBaseline(drive,{root,id:result.file.id,version:revisionKey(result),raw:result.raw});let p=await drive.folderPath(root,['05 Contactos']);if(!p)throw Error('Falta 05 Contactos.');let name='Contactos_AB_Factur.xlsx',file=await drive.find(p,name),blob=new Blob([ceWriteXlsx(mobileContactRows(result.data))],{type:CE_MIME});if(file)await drive.replaceFile(file.id,blob);else await drive.createFile(p,name,blob);
}
