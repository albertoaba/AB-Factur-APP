'use strict';
const $=s=>document.querySelector(s), h=s=>String(s??'').replace(/[&<>"']/g,v=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[v]));
const drive=new DriveReader(), KEY='ABFactur.folder.v1';
let folder=null,lastRead=null,remoteVersion='',tab='home',filter='factura',search='',year='all',busy=false,screen='setup',crumb=[],pickerMode='root',errorMessage='',timer,client=null,activeRequest=0;
const typeLabels={factura:'Facturas',presupuesto:'Presupuestos',proforma:'Proformas',albaran:'Albaranes',rectificativa:'Rectificativas',draft:'Borradores'};
function remembered(){try{return JSON.parse(localStorage.getItem(KEY)||'null')}catch{return null}}
function remember(v){try{if(v)localStorage.setItem(KEY,JSON.stringify(v));else localStorage.removeItem(KEY)}catch{}}
function notify(text){const el=$('#status');el.textContent=text;el.classList.add('show');clearTimeout(timer);timer=setTimeout(()=>el.classList.remove('show'),5500)}
function action(label,fn,cls=''){const b=document.createElement('button');b.textContent=label;b.className=cls;b.addEventListener('click',fn);return b}
function add(parent,label,fn,cls=''){const b=action(label,fn,cls);parent.append(b);return b}
function html(x){$('#main').innerHTML=x}
function field(name,value){return '<div class="field"><small>'+h(name)+'</small><p>'+h(value??'—')+'</p></div>'}
function fields(rows){return rows.map(([k,v])=>field(k,v||'—')).join('')}
function amount(n){return eur(n)}
function fmt(d){return fmtDate(d)}
function notice(s,err=false){return '<div class="notice'+(err?' error':'')+'">'+h(s)+'</div>'}
function readStatus(){return lastRead?'Actualizado '+lastRead.toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short'}):'Sin actualizar'}
function match(...values){return values.join(' ').toLocaleLowerCase('es').includes(search.toLocaleLowerCase('es'))}
function status(d){return d.status==='draft'?'Borrador':d.convertedTo?'Facturado':d.paid?'Cobrada':d.status==='accepted'?'Aceptado':['factura','rectificativa'].includes(d.type)?'Pendiente':'Finalizado'}
function display(e){if(!e)return;$('#detailBody').innerHTML=e;if(!$('#detail').open)$('#detail').showModal()}
function fail(err){errorMessage=err?.message||String(err);notify(errorMessage);if(!drive.connected){db=null;folder=null;screen='setup';render()}else render()}
function render(){
 $('#refresh').hidden=screen!=='app';$('#refresh').disabled=busy;
 $('#nav').hidden=screen!=='app';document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
 if(screen==='setup'){renderSetup();return}if(screen==='picker'){renderPicker();return}
 if(!db){screen='setup';render();return}
 if(tab==='home')renderHome();else if(tab==='docs')renderDocs();else if(tab==='contacts')renderContacts();else if(tab==='expenses')renderExpenses();else renderSettings()
}
function renderSetup(){
 const known=remembered(), configured=!!AB_FACTUR_CONFIG.clientId;
 html('<h1>Conecta Google Drive</h1><p class="muted">Utiliza la instalación de AB Factur que ya tienes en tu ordenador.</p>'+notice('V1.2 · Consulta por defecto. Activa Gestión desde la pestaña Drive para editar datos.')+(errorMessage?notice(errorMessage,true):'')+'<div class="card"><h2>Tu carpeta de trabajo</h2><p>'+h(known?'Carpeta recordada: '+known.name:'Inicia sesión con Google y elige la carpeta AB Factur que contiene AB_Factur.json.')+'</p><div id="connectActions"></div></div>'+(!configured?notice('Falta configurar el ID de cliente OAuth. Consulta las instrucciones del paquete.'):'' )+'<div class="card"><h2>Instalar en iPhone</h2><p>En Safari, pulsa Compartir → Añadir a pantalla de inicio → Abrir como app web. Abre el icono para conectarte.</p></div>');
 let b=add($('#connectActions'),busy?'Conectando…':'Conectar con Google Drive',()=>connect(false),'primary full');b.disabled=busy||!configured;
 if(known)add($('#connectActions'),'Olvidar carpeta recordada',()=>{remember(null);render()},'full')
}
function connect(forcePicker=false,write=false){
 if(busy||editing)return;if(!window.google?.accounts?.oauth2){notify('Google aún no está disponible. Comprueba la conexión e inténtalo otra vez.');return}
 if(!AB_FACTUR_CONFIG.clientId){notify('Configura el cliente OAuth primero.');return}
 busy=true;errorMessage='';render();
 try{client=google.accounts.oauth2.initTokenClient({client_id:AB_FACTUR_CONFIG.clientId,scope:write?WRITE_SCOPE:DRIVE_SCOPE,callback:async r=>{
  busy=false;if(r.error){fail(Error(r.error_description||r.error));return}
  if(!google.accounts.oauth2.hasGrantedAllScopes(r,write?WRITE_SCOPE:DRIVE_SCOPE)){fail(Error('No se concedió el permiso solicitado de Drive.'));return}
  drive.setToken(r.access_token,r.expires_in,write);const previous=remembered();
  if(previous&&!forcePicker){try{await mount(previous.id);return}catch(err){errorMessage='No se ha podido localizar la carpeta recordada: '+err.message}}
  await openPicker();
 },error_callback:r=>{busy=false;fail(Error(r.type==='popup_closed'?'Se cerró la autorización. Vuelve a pulsar Conectar.':'No se abrió la autorización de Google. Prueba en Safari.'))}});
 client.requestAccessToken({prompt:write?'select_account consent':''})
 }catch(err){busy=false;fail(err)}
}
let folderItems=[];
async function openPicker(){screen='picker';crumb=[];pickerMode='root';await browse('root','Mi unidad',true)}
async function browse(id,name,reset=false,shared=false){
 busy=true;errorMessage='';if(reset)crumb=[];if(shared){pickerMode='shared';crumb=[{id:'shared',name:'Compartidos conmigo'}]}else{pickerMode='root';crumb.push({id,name})}
 folderItems=[];render();try{folderItems=shared?await drive.shared():await drive.children(id,true)}catch(err){errorMessage=err.message}finally{busy=false;render()}
}
function renderPicker(){
 const here=crumb.at(-1);
 html('<h1>Seleccionar carpeta</h1><p class="muted">Busca tu carpeta de AB Factur. No se creará ninguna carpeta ni archivo.</p>'+(errorMessage?notice(errorMessage,true):'')+'<div class="filters" id="pickerNav"></div><div class="card"><h2>'+h(crumb.map(x=>x.name).join(' / ')||'Google Drive')+'</h2><div id="folders" class="stack"></div><div id="selectFolder"></div></div><div class="card"><h2>Seleccionar por enlace</h2><p class="muted">Puedes copiar el enlace de la carpeta desde Google Drive.</p><input class="search" id="folderLink" placeholder="Enlace o ID de carpeta"><div id="linkActions"></div></div>');
 add($('#pickerNav'),'Mi unidad',()=>browse('root','Mi unidad',true)).disabled=busy;add($('#pickerNav'),'Compartidos',()=>browse('shared','Compartidos conmigo',true,true)).disabled=busy;
 if(crumb.length>1)add($('#pickerNav'),'← Atrás',()=>{crumb.pop();const p=crumb.pop();browse(p.id,p.name,false,p.id==='shared')}).disabled=busy;
 if(busy)$('#folders').textContent='Consultando Drive…';else if(!folderItems.length)$('#folders').textContent='No hay subcarpetas disponibles.';
 for(const f of folderItems){const b=action('▸  '+f.name,()=>browse(f.id,f.name),'entry');$('#folders').append(b)}
 if(here&&!['root','shared'].includes(here.id))add($('#selectFolder'),'Usar esta carpeta',()=>selectFolder(here.id),'primary full').disabled=busy;
 add($('#linkActions'),'Localizar carpeta',()=>{const id=parseFolderId($('#folderLink').value);if(!id){notify('Introduce un enlace válido de Google Drive.');return}selectFolder(id)},'full').disabled=busy;
 add($('#linkActions'),'Cancelar',()=>{if(db&&folder){screen='app';render()}else{screen='setup';render()}},'full').disabled=busy
}
async function selectFolder(id){if(busy)return;busy=true;render();try{await mount(id)}catch(err){errorMessage=err.message;screen='picker';render()}finally{busy=false;render()}}
async function mount(id){
 const md=await drive.metadata(id);if(md.trashed||md.mimeType!==FOLDER_MIME)throw Error('Selecciona una carpeta válida.');
 const r=await drive.readJSON(md.id);validateDB(r.data);if(drive.writable&&r.file.capabilities?.canEdit===false)throw Error('Esta cuenta no puede editar el JSON.');
 db=r.data;folder={id:md.id,name:md.name};remember(folder);remoteVersion=String(r.file.version||r.file.modifiedTime||'');remoteRaw=r.raw;remoteId=r.file.id;lastRead=new Date();screen='app';tab='home';search='';errorMessage='';render()
}
async function refresh(silent=false){
 if(screen!=='app'||busy||!folder||editing)return;const id=folder.id;
 busy=true;$('#refresh').disabled=true;try{const r=await drive.readJSON(id);validateDB(r.data);if(folder?.id!==id)return;const changed=String(r.file.version||r.file.modifiedTime||'')!==remoteVersion;db=r.data;remoteVersion=String(r.file.version||r.file.modifiedTime||'');remoteRaw=r.raw;remoteId=r.file.id;lastRead=new Date();const hadError=!!errorMessage;errorMessage='';if(changed||!silent||hadError||tab==='home'||tab==='settings')render();if(!silent)notify('Datos actualizados desde Drive.')}catch(err){errorMessage=err.message;if(!drive.connected){db=null;folder=null;screen='setup'}render();if(!silent)notify(errorMessage)}finally{busy=false;$('#refresh').disabled=false}
}
function mainHeading(title,sub){return '<h1>'+h(title)+'</h1><p class="muted">'+h(sub)+'</p>'+(errorMessage?notice('No actualizado: '+errorMessage,true):'')}
function metric(label,value){return '<div class="card"><small>'+h(label)+'</small><div class="metric">'+h(value)+'</div></div>'}
function renderHome(){
 const docs=db.docs.filter(d=>d.status!=='draft'&&['factura','rectificativa'].includes(d.type)&&(year==='all'||d.date?.startsWith(year))),expenses=db.expenses.filter(x=>year==='all'||x.date?.startsWith(year));
 const years=[...new Set([...db.docs,...db.expenses].map(x=>String(x.date||'').slice(0,4)).filter(x=>/^\d{4}$/.test(x)))].sort().reverse();
 const total=docs.reduce((s,d)=>s+financial(d).total,0),paid=docs.filter(d=>d.paid).reduce((s,d)=>s+financial(d).total,0);
 html(mainHeading('Inicio',db.settings.company?.name||folder.name)+notice(''+(drive.writable?'Gestión activa · cierra AB Factur en el ordenador antes de editar.':'Solo consulta · datos de Google Drive.')+'')+'<div class="filters"><select id="year"><option value="all">Todos los ejercicios</option>'+years.map(y=>'<option '+(year===y?'selected':'')+' value="'+h(y)+'">'+h(y)+'</option>').join('')+'</select></div><div class="metrics">'+metric('Facturado',amount(total))+metric('Cobrado',amount(paid))+metric('Pendiente',amount(total-paid))+metric('Gastos',amount(expenses.reduce((s,x)=>s+expenseTotals(x).total,0)))+'</div><div class="card"><h2>Últimos documentos</h2><div id="recent" class="stack"></div></div><small>'+h(readStatus())+'</small>');
 $('#year').onchange=e=>{year=e.target.value;render()};
 const recent=[...db.docs].filter(d=>year==='all'||d.date?.startsWith(year)).sort((a,b)=>String(b.updated||b.date).localeCompare(String(a.updated||a.date))).slice(0,6);for(const d of recent)docButton($('#recent'),d);if(!recent.length)$('#recent').textContent='No hay documentos.';
}
function docButton(parent,d){
 const b=action('',()=>showDoc(d),'entry');b.innerHTML='<div class="row"><strong>'+h(d.number||'Borrador')+'</strong><b class="amount">'+h(amount(financial(d).total))+'</b></div><span>'+h(customerName(d))+'</span><span class="pill">'+h(fmt(d.date))+' · '+h(status(d))+'</span>';parent.append(b)
}
function renderDocs(){
 html(mainHeading('Documentos',readStatus())+'<div id="docActions"></div><select id="type" class="search">'+Object.entries(typeLabels).map(([v,l])=>'<option value="'+v+'" '+(v===filter?'selected':'')+'>'+h(l)+'</option>').join('')+'</select><input id="search" class="search" placeholder="Buscar número, cliente o referencia" value="'+h(search)+'"><div id="items" class="stack"></div>');
 if(drive.writable)add($('#docActions'),'＋ Nuevo documento',()=>editDraftMobile(),'primary full');
 $('#type').onchange=e=>{filter=e.target.value;drawDocs()};$('#search').oninput=e=>{search=e.target.value;drawDocs()};drawDocs()
}
function drawDocs(){const list=$('#items');list.innerHTML='';const rows=db.docs.filter(d=>(filter==='draft'?d.status==='draft':d.type===filter&&d.status!=='draft')&&match(d.number,customerName(d),d.reference)).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||String(b.number||'').localeCompare(String(a.number||''),undefined,{numeric:true}));for(const d of rows)docButton(list,d);if(!rows.length)list.innerHTML='<div class="empty">No hay documentos.</div>'}
function showDoc(d){
 const f=financial(d);
 display('<h2>'+h(d.number||'Borrador')+'</h2>'+fields([['Cliente',customerName(d)],['Fecha',fmt(d.date)],['Vencimiento',fmt(d.due)],['Referencia',d.reference],['Estado',status(d)]])+'<div class="card"><h2>Conceptos</h2>'+((d.lines||[]).map(l=>field(l.name||'Concepto',amount(lineAmount(l))+' · '+lineQuantity(l)+' unidades'+(l.desc?'\n'+l.desc:''))).join('')||'Sin conceptos')+'</div>'+fields([['Base',amount(f.base)],['IVA',amount(f.iva)],['IRPF',amount(f.irpf)],['Suplidos',amount(f.sup)],['Total',amount(f.total)]])+'<div id="fileActions"></div>');
 if(d.status!=='draft'&&d.number)add($('#fileActions'),'Localizar PDF original',()=>locatePDF(d),'primary full');if(drive.writable){add($('#fileActions'),d.status==='draft'?'Editar / finalizar borrador':'Editar documento',()=>editDraftMobile(d),'primary full');if(d.status!=='draft'&&['factura','rectificativa'].includes(d.type))add($('#fileActions'),'Cambiar estado de cobro',()=>editPaymentMobile(d),'full');if(d.status!=='draft'){add($('#fileActions'),'Duplicar',()=>editDraftMobile(null,duplicateMobileDocument(d,false)),'full');if(['presupuesto','proforma','albaran'].includes(d.type)&&!d.convertedTo)add($('#fileActions'),'Convertir a factura',()=>editDraftMobile(null,duplicateMobileDocument(d,true)),'full')};add($('#fileActions'),'Eliminar documento',()=>deleteMobileDocument(d),'danger full')}
}
async function locatePDF(d){
 const parent=$('#fileActions'),active=folder?.id,request=++activeRequest;parent.textContent='Buscando el PDF original…';try{const f=await drive.findPDF(active,d);if(request!==activeRequest||active!==folder?.id||!parent.isConnected)return;if(!f)throw Error('No se ha encontrado el PDF original en las carpetas esperadas.');showDriveFile(parent,f)}catch(err){parent.textContent=err.message}
}
function showDriveFile(parent,f){parent.innerHTML='';const a=document.createElement('a');a.textContent='Abrir '+f.name+' en Drive';a.href='https://drive.google.com/file/d/'+encodeURIComponent(f.id)+'/view';a.target='_blank';a.rel='noopener noreferrer';parent.append(a)}
function renderContacts(){
 html(mainHeading('Contactos',db.contacts.length+' contactos')+'<div id="contactActions"></div><input id="search" class="search" placeholder="Buscar nombre, NIF o correo" value="'+h(search)+'"><div id="items" class="stack"></div>');if(drive.writable){add($('#contactActions'),'＋ Nuevo contacto',()=>editContactMobile(),'primary full');add($('#contactActions'),'Conceptos y tarifas',()=>manageProducts(),'full')}$('#search').oninput=e=>{search=e.target.value;drawContacts()};drawContacts()
}
function drawContacts(){const list=$('#items');list.innerHTML='';for(const c of [...db.contacts].filter(c=>match(c.name,c.tax,c.email)).sort((a,b)=>String(a.name).localeCompare(String(b.name),'es',{sensitivity:'base'}))){const b=action('',()=>showContact(c),'entry');b.innerHTML='<strong>'+h(c.name)+'</strong><span class="pill">'+h([c.tax,c.city,c.email].filter(Boolean).join(' · '))+'</span>';list.append(b)}if(!list.children.length)list.innerHTML='<div class="empty">No hay contactos.</div>'}
function showContact(c){
 const products=[...db.products].sort((a,b)=>productCode(a)-productCode(b));
 display('<h2>'+h(c.name)+'</h2>'+fields([['NIF / CIF',c.tax],['Persona de contacto',c.person],['Dirección',[c.address,c.zip,c.city,c.country].filter(Boolean).join(', ')],['Correo',c.email],['Teléfono',c.phone],...Object.entries(TYPES).map(([k,t])=>['Envío · '+t.plural,c.emails?.[k]||c.email])])+'<div class="card"><h2>Conceptos y tarifas</h2>'+products.map(p=>{const t=effectiveProduct(p,c);return field(String(productCode(p)||'').padStart(2,'0')+' · '+t.name,amount(t.price)+(productKind(p)==='hours'?' · Jornada '+t.jornada+' h':'' )+(tariffFor(c,p)?' · Personalizada':''))}).join('')+'</div><div id="contactEditAction"></div>');if(drive.writable)add($('#contactEditAction'),'Editar contacto y tarifas',()=>editContactMobile(c),'primary full')
}
function renderExpenses(){
 html(mainHeading('Gastos',db.expenses.length+' gastos registrados')+'<div id="expenseActions"></div><input id="search" class="search" placeholder="Buscar proveedor, número o concepto" value="'+h(search)+'"><div id="items" class="stack"></div>');if(drive.writable)add($('#expenseActions'),'＋ Nuevo gasto',()=>editExpenseMobile(),'primary full');$('#search').oninput=e=>{search=e.target.value;drawExpenses()};drawExpenses()
}
function drawExpenses(){const list=$('#items');list.innerHTML='';for(const x of [...db.expenses].filter(x=>match(x.provider,x.name,x.invoiceNumber,x.expenseNumber)).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')))){const b=action('',()=>showExpense(x),'entry');b.innerHTML='<div class="row"><strong>'+h(x.provider||x.name||'Gasto')+'</strong><b class="amount">'+h(amount(expenseTotals(x).total))+'</b></div><span>'+h('Gasto '+String(x.expenseNumber||'').padStart(2,'0')+' · '+fmt(x.date))+'</span><span class="pill">'+h(x.name)+'</span>';list.append(b)}if(!list.children.length)list.innerHTML='<div class="empty">No hay gastos.</div>'}
function showExpense(x){const t=expenseTotals(x);display('<h2>'+h(x.provider||'Gasto')+'</h2>'+fields([['Gasto',String(x.expenseNumber||'')],['Nombre fiscal',x.provider],['NIF/CIF',x.tax],['CP / país',[x.zip,x.country].filter(Boolean).join(' · ')],['Número de factura',x.invoiceNumber],['Referencia',x.personalReference],['Fecha',fmt(x.date)],['Vencimiento',fmt(x.dueDate)],['Concepto',x.name],['Base',amount(t.base)],['IVA',amount(t.vat)],['Total',amount(t.total)]])+'<div id="expenseFiles" class="stack"></div><div id="expenseEditAction"></div>');if(drive.writable)add($('#expenseEditAction'),'Editar gasto',()=>editExpenseMobile(x),'primary full');for(const a of x.attachments||(x.attachment?[x.attachment]:[])){const box=document.createElement('div');$('#expenseFiles').append(box);add(box,'Localizar '+(a.storageName||a.name),async()=>{box.textContent='Buscando…';try{const f=await drive.findExpense(folder.id,x,a);if(!f)throw Error('Justificante no encontrado.');showDriveFile(box,f)}catch(err){box.textContent=err.message}},'full')}}
function renderSettings(){
 html(mainHeading('Google Drive',readStatus())+'<div class="card">'+fields([['Carpeta',folder.name],['Base de datos','AB_Factur.json'],['Conexión',drive.connected?(drive.writable?'Autorizada · gestión':'Autorizada · solo lectura'):'Caducada'],['Última consulta',readStatus()]])+'<div id="settingsActions"></div></div>'+notice('No se guarda una copia persistente de los datos fiscales ni del token de acceso. Solo se recuerda el identificador y nombre de la carpeta. La autorización puede caducar; en ese caso tendrás que conectar de nuevo.'))
 if(!drive.writable)add($('#settingsActions'),'Activar gestión',()=>{if(confirm('Usa solo la cuenta Google dedicada a AB Factur. Cierra AB Factur en el ordenador y espera a que Drive termine la sincronización. ¿Continuar?'))connect(false,true)},'primary full').disabled=busy;else add($('#settingsActions'),'Catálogo de conceptos',()=>manageProducts(),'full');
 add($('#settingsActions'),'Actualizar ahora',()=>refresh(),'primary full').disabled=busy;add($('#settingsActions'),'Cambiar carpeta',()=>openPicker(),'full').disabled=busy;add($('#settingsActions'),'Cerrar conexión',()=>disconnect(),'full').disabled=busy
}
function disconnect(){if(saving)return;if(drive.token&&window.google?.accounts?.oauth2){try{google.accounts.oauth2.revoke(drive.token,()=>{})}catch{}}drive.clear();db=null;folder=null;lastRead=null;screen='setup';errorMessage='';$('#detail').close();render()}
$('#refresh').addEventListener('click',()=>refresh());
$('#closeDetail').addEventListener('click',()=>{if(saving)return;if(!editing||confirm('¿Cerrar sin guardar los cambios?'))$('#detail').close()});
$('#detail').addEventListener('cancel',e=>{if(saving||editing&&!confirm('¿Cerrar sin guardar los cambios?'))e.preventDefault()});
$('#detail').addEventListener('close',()=>{activeRequest++;editing=false});
$('#nav').addEventListener('click',e=>{const b=e.target.closest('button[data-tab]');if(!b||editing||saving)return;tab=b.dataset.tab;search='';render()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(true)});
setInterval(()=>{if(!document.hidden)refresh(true)},45000);
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(console.warn);
render();
