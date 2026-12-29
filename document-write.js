'use strict';
// Emisión con las series y el motor de PDF del escritorio. Nunca se escribe fuera
// de la carpeta de trabajo, y toda revisión conserva el PDF previo.
function mobileNumberUsed(next,d,num){const n=safe(num).toLocaleLowerCase('es');let same=x=>x.type===d.type&&x.number&&safe(x.number).toLocaleLowerCase('es')===n;return next.docs.some(x=>x.id!==d.id&&same(x))||(next.history||[]).some(x=>(x.kind==='document_deleted'||x.kind==='document_revision'&&x.id!==d.id)&&same(x))}
function validSeries(s){return !!s&&Number.isSafeInteger(Number(s.next))&&Number(s.next)>0&&Number.isSafeInteger(Number(s.digits))&&Number(s.digits)>=1&&Number(s.digits)<=12}
function formattedMobileNumber(s,n){return String(s.prefix||'')+String(n).padStart(Number(s.digits),'0')+String(s.suffix||'')}
function reserveMobileNumber(next,d,manual){
 let s=(next.settings.series||[]).find(x=>x.id===d.seriesId&&x.type===d.type&&x.active);if(!validSeries(s))throw Error('Serie sin numeración válida. Configúrala desde el ordenador.');
 let n=Number(s.next),num=String(manual||'').trim();
 if(num){if(num.length>100||safe(num)!==num||!/[\w\d]/.test(num))throw Error('Número manual no válido.');if(mobileNumberUsed(next,d,num))throw Error('Ese número ya se ha utilizado.');let prefix=String(s.prefix||''),suffix=String(s.suffix||'');if(num.startsWith(prefix)&&num.endsWith(suffix)){let part=num.slice(prefix.length,suffix?num.length-suffix.length:num.length);if(/^\d+$/.test(part)&&Number.isSafeInteger(Number(part))&&Number(part)>=n){if(Number(part)===Number.MAX_SAFE_INTEGER)throw Error('Serie agotada.');s.next=Number(part)+1}}return num}
 do{if(n>=Number.MAX_SAFE_INTEGER)throw Error('Serie agotada.');num=formattedMobileNumber(s,n++)}while(mobileNumberUsed(next,d,num));s.next=n;return num
}
function duplicateMobileDocument(d,convert){let c=cloneMobile(d);c.id=uid();c.number='';c.status='draft';delete c.revision;delete c.manualNumber;delete c.numberEditEnabled;delete c.convertedTo;delete c.emailPrepared;delete c.paidDate;delete c.sourceId;delete c.sourceNumber;c.paid=false;c.seller=null;c.date=localToday();c.due=addDaysMobile(c.date,db.settings.days??30);c.created=c.updated=stampMobile();if(convert){c.type='factura';c.sourceId=d.id;c.sourceNumber=d.number}c.seriesId='';return c}
function bytesEqual(a,b){return a.length===b.length&&a.every((v,i)=>v===b[i])}
function outputAnnexName(d,a){return (d.outputLayout==='monthly'?safe(d.id)+'-':'')+a.id.slice(0,8)+'-'+safe(a.name)}
function mobilePdfBlob(b){return new Blob([b],{type:'application/pdf'})}
async function archiveMobileDoc(root,previous,kind='Historial de versiones',fixedPath=null){
 let path=fixedPath||[kind,TYPES[previous.type].folder,safe((previous.number||'Borrador')+'-'+previous.id.slice(0,8)),safe(stampMobile().replace(/[:.]/g,'-')+'-'+uid().slice(0,8))];
 let id=await drive.ensurePath(root,path);await drive.putNewVerified(id,'Documento.json',jsonBlob(previous));
 let source=null,sourceBytes=null;
 if(previous.number&&previous.status!=='draft'){
  source=await drive.findPDF(root,previous);if(!source)throw Error('No se encuentra el PDF anterior; no se modificará el definitivo.');
  sourceBytes=await drive.getBytes(source.id);let files=await drive.ensurePath(id,['Archivos']);await drive.putNewVerified(files,source.name,mobilePdfBlob(sourceBytes));
 }
 for(const a of previous.attachments||[]){if(!a.data)throw Error('No se encuentra la información del anexo anterior.');let files=await drive.ensurePath(id,['Archivos','Anexos']);await drive.putNewVerified(files,outputAnnexName(previous,a),readDataBlob(a))}
 return{path,source,sourceBytes};
}
async function ensureNoNumberFiles(root,d,allowedId=null){
 for(const path of [documentOutputPath(d),oldDocumentPath(d)]){
  let dir=await drive.folderPath(root,path);if(!dir)continue;
  for(let f of await drive.children(dir)){if(f.id===allowedId)continue;if(f.name===d.number&&f.mimeType===FOLDER_MIME||f.mimeType!==FOLDER_MIME&&/\.pdf$/i.test(f.name)&&(f.name===safe(d.number)+'.pdf'||f.name.startsWith(safe(d.number)+'_')))throw Error('Ya hay un archivo de esa numeración en Drive. No se sobrescribe.');}
 }
}
function gestoriaDocParts(d){return ['GESTORÍA',d.date.slice(0,4),['01 Primer trimestre','02 Segundo trimestre','03 Tercer trimestre','04 Cuarto trimestre'][Math.floor((Number(d.date.slice(5,7))-1)/3)],datedMonth(d.date),'01 Facturas']}
async function replaceVerifiedFile(id,blob){await drive.replaceFile(id,blob);if(!bytesEqual(await drive.getBytes(id),new Uint8Array(await blob.arrayBuffer())))throw Error('No se pudo verificar el PDF actualizado.')}
async function trashIfUnchanged(file,bytes){if(file&&bytes&&bytesEqual(await drive.getBytes(file.id),bytes))await drive.trashFile(file.id);else if(file)throw Error('El archivo anterior ha cambiado; se conserva.')}
async function syncMobileInvoice(root,d,previous,arch,bytes){
 if(d.type!=='factura')return;if(!await drive.folderPath(root,['GESTORÍA']))throw Error('Falta GESTORÍA. Sincroniza desde el ordenador.');
 let path=gestoriaDocParts(d),id=await drive.ensurePath(root,path),name=docFilename(d),existing=await drive.find(id,name);
 if(existing){let old=await drive.getBytes(existing.id);if(!bytesEqual(old,bytes)){if(!arch?.sourceBytes||!bytesEqual(old,arch.sourceBytes))throw Error('La copia de gestoría es diferente; se conserva.');await replaceVerifiedFile(existing.id,mobilePdfBlob(bytes))}}
 else await drive.putNewVerified(id,name,mobilePdfBlob(bytes));
 for(const a of d.attachments||[]){let annex=await drive.ensurePath(id,['Anexos']);await drive.putNewVerified(annex,safe(d.id)+'-'+outputAnnexName(d,a),readDataBlob(a))}
 // Retire stale copies only when the previous PDF bytes match.
 if(previous&&arch?.sourceBytes){let oldPath=gestoriaDocParts(previous),oldId=await drive.folderPath(root,oldPath);if(oldId&&(oldId!==id||docFilename(previous)!==name)){let f=await drive.find(oldId,docFilename(previous));if(f)await trashIfUnchanged(f,arch.sourceBytes)}}
}
function saveDefinitiveMobile(d,record,manual){
 const prior=record&&record.status!=='draft'?cloneMobile(record):null,root=folder.id;
 let arch=null,bytes=null,output=null,updatedExisting=false;
 const archivePath=prior?['Historial de versiones',TYPES[prior.type].folder,safe(prior.number+'-'+prior.id.slice(0,8)),safe(stampMobile().replace(/[:.]/g,'-')+'-'+uid().slice(0,8))]:null;
 saveMobile(next=>{
   let saved=next.docs.find(x=>x.id===d.id);if(saved&&saved.status!=='draft'&&!prior)throw Error('El documento ya se ha finalizado.');
   if(prior){d.number=prior.number;if(manual&&manual!==prior.number)throw Error('La numeración de documentos definitivos se conserva.');d.seriesId=prior.seriesId;d.status=prior.status;d.seller=cloneMobile(prior.seller||next.settings.company);d.revision=(Number(prior.revision)||1)+1;next.history=next.history||[];next.history.push({kind:'document_revision',id:d.id,type:d.type,number:prior.number,revision:Number(prior.revision)||1,changedAt:stampMobile(),archivePath:archivePath.join('/')})}
   else{d.number=reserveMobileNumber(next,d,manual);d.status='final';d.seller=cloneMobile(next.settings.company);d.revision=1;delete d.manualNumber;delete d.numberEditEnabled;
    if(d.sourceId&&d.type==='factura'){let src=next.docs.find(x=>x.id===d.sourceId);if(!src||src.convertedTo)throw Error('El documento de origen no existe o ya fue facturado.');src.convertedTo=d.id}}
   requireText(d.seller?.name,'nombre fiscal del emisor');requireText(d.seller?.tax,'NIF del emisor');if(['factura','rectificativa'].includes(d.type))requireText(d.customer?.tax,'NIF/CIF del cliente');
   if(!d.layout)d.layout=cloneMobile(ensureTemplateSettings(next.settings));d.outputLayout='monthly';d.updated=stampMobile();upsertMobile(next.docs,d)
 },{prepare:async()=>{
   bytes=await generatePDF(d,true);
   if(prior){arch=await archiveMobileDoc(root,prior,'Historial de versiones',archivePath)}
   await checkBaseline(drive,editBaseline);
   await ensureNoNumberFiles(root,d,arch?.source?.id);
   let parent=await drive.ensurePath(root,documentOutputPath(d)),name=docFilename(d),existing=await drive.find(parent,name);
   // Originals first, PDF last. No unverified original is replaced.
   for(const a of d.attachments||[]){let annex=await drive.ensurePath(parent,['Anexos']);await drive.putNewVerified(annex,outputAnnexName(d,a),readDataBlob(a))}
   if(existing){if(!arch?.source||existing.id!==arch.source.id||!bytesEqual(await drive.getBytes(existing.id),arch.sourceBytes))throw Error('PDF modificado por otra aplicación.');updatedExisting=true;await replaceVerifiedFile(existing.id,mobilePdfBlob(bytes));output=existing}
   else output=await drive.putNewVerified(parent,name,mobilePdfBlob(bytes));
 },onFailed:async()=>{
   if(!bytes||!output&&!updatedExisting)return;
   let current=await drive.readJSON(root);let now=current.data.docs.find(x=>x.id===d.id);
   // If the database write succeeded despite a lost response, do not roll it back.
   if(now&&now.status!=='draft'&&now.revision===d.revision&&now.updated===d.updated)return;
   if(prior&&updatedExisting&&now&&JSON.stringify(now)===JSON.stringify(prior)&&bytesEqual(await drive.getBytes(arch.source.id),bytes))await replaceVerifiedFile(arch.source.id,mobilePdfBlob(arch.sourceBytes));
   else if(output&&!updatedExisting&&!current.data.docs.some(x=>x.number===d.number&&x.type===d.type&&x.status!=='draft')&&bytesEqual(await drive.getBytes(output.id),bytes))await drive.trashFile(output.id);
 },after:async result=>{
   filter=d.type;tab='docs';search='';
   await checkBaseline(drive,{root,id:result.file.id,version:revisionKey(result),raw:result.raw});
   if(arch?.source&&!updatedExisting&&output?.id!==arch.source.id)await trashIfUnchanged(arch.source,arch.sourceBytes);
   if(d.type==='factura')await syncMobileInvoice(root,d,prior,arch,bytes);
 },message:prior?'Documento actualizado. PDF y versión anterior guardados.':'Documento definitivo y PDF guardados.'})
}
function deleteMobileDocument(record){
 if(!beginMobile('Eliminar '+(record.number||'borrador'),record,db.docs))return;
 const form=$('#mobileForm');let p=document.createElement('p');p.textContent='Se archivarán los datos y el PDF en Papelera. El número definitivo no se reutilizará.';form.append(p);
 add(form,'Confirmar eliminación',()=>{if(!confirm('¿Eliminar este documento del listado?'))return;let root=folder.id,arch,path=['Papelera',TYPES[record.type].folder,safe((record.number||'Borrador')+'-'+record.id.slice(0,8)),safe(stampMobile().replace(/[:.]/g,'-')+'-'+uid().slice(0,8))];
 saveMobile(next=>{next.docs=next.docs.filter(x=>x.id!==record.id);next.history=next.history||[];next.history.push({kind:'document_deleted',id:record.id,type:record.type,number:record.number||'',seriesId:record.seriesId,deletedAt:stampMobile(),archivePath:path.join('/')});for(let d of next.docs){if(d.convertedTo===record.id)delete d.convertedTo;if(d.sourceId===record.id&&!d.sourceNumber)d.sourceNumber=record.number||''}}, {prepare:async()=>{arch=await archiveMobileDoc(root,record,'Papelera',path)},after:async result=>{await checkBaseline(drive,{root,id:result.file.id,version:revisionKey(result),raw:result.raw});if(arch.source)await trashIfUnchanged(arch.source,arch.sourceBytes);if(record.type==='factura'&&arch.sourceBytes){let i=await drive.folderPath(root,gestoriaDocParts(record));let f=i&&await drive.find(i,docFilename(record));if(f)await trashIfUnchanged(f,arch.sourceBytes)}},message:'Documento archivado en Papelera'});},'danger full')
}
