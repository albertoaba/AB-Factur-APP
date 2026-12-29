'use strict';

const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.readonly';
const FOLDER_MIME='application/vnd.google-apps.folder';
const ROOT_DB='AB_Factur.json';

const escapeDriveQuery=s=>String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'");

class DriveReader{

 constructor(fetchImpl=globalThis.fetch.bind(globalThis)){
  this.fetchImpl=fetchImpl;
  this.token='';
  this.expires=0;
 }

 get connected(){
  return !!this.token&&Date.now()<this.expires;
 }

 setToken(token,seconds){
  this.token=token;
  this.expires=Date.now()+Math.max(0,Number(seconds||3600)-30)*1000;
 }

 clear(){
  this.token='';
  this.expires=0;
 }

 async request(path,params={},body=false){
  if(!this.connected)throw Error('Conecta de nuevo con Google Drive.');

  const url=new URL('https://www.googleapis.com/drive/v3/'+path);

  for(const [k,v] of Object.entries(params))
   url.searchParams.set(k,String(v));

  const result=await this.fetchImpl(url,{
   method:'GET',
   headers:{Authorization:'Bearer '+this.token},
   cache:'no-store',
   credentials:'omit'
  });

  if(!result.ok){
   if(result.status===401)this.clear();

   if(result.status===403)
    throw Error('Google no permite leer este archivo. Comprueba los permisos y que Drive API esté habilitada.');

   if(result.status===404)
    throw Error('La carpeta o el archivo ya no existe o no es accesible.');

   throw Error('Google Drive: error '+result.status);
  }

  return body?result.text():result.json();
 }

 async metadata(id){
  return this.request('files/'+encodeURIComponent(id),{
   fields:'id,name,mimeType,trashed,modifiedTime,version,webViewLink',
   supportsAllDrives:true
  });
 }

 async list(q,extra={}){
  let files=[],pageToken;

  do{
   const r=await this.request('files',{
    q:"trashed = false and ("+q+")",
    fields:'nextPageToken,files(id,name,mimeType,modifiedTime,version,webViewLink)',
    pageSize:100,
    orderBy:'name_natural',
    supportsAllDrives:true,
    includeItemsFromAllDrives:true,
    ...extra,
    ...(pageToken?{pageToken}:{})
   });

   files.push(...(r.files||[]));
   pageToken=r.nextPageToken;

  }while(pageToken);

  return files;
 }

 children(id,foldersOnly=false){
  return this.list(
   "'"+escapeDriveQuery(id)+"' in parents"+
   (foldersOnly?" and mimeType = '"+FOLDER_MIME+"'":'')
  );
 }

 shared(){
  return this.list(
   "sharedWithMe and mimeType = '"+FOLDER_MIME+"'"
  );
 }

 async find(parent,name,mime){
  let files=await this.list(
   "'"+escapeDriveQuery(parent)+"' in parents and name = '"+
   escapeDriveQuery(name)+"'"+
   (mime?" and mimeType = '"+mime+"'":'')
  );

  if(files.length>1)
   throw Error('Hay varios archivos o carpetas con el nombre '+name+'. Resuelve la duplicidad en Drive antes de continuar.');

  return files[0]||null;
 }

 async readJSON(folderId){
  const f=await this.find(folderId,ROOT_DB);

  if(!f||f.mimeType===FOLDER_MIME)
   throw Error('No se encuentra '+ROOT_DB+' en la carpeta elegida.');

  const text=await this.request(
   'files/'+encodeURIComponent(f.id),
   {alt:'media',supportsAllDrives:true},
   true
  );

  let data;

  try{
   data=JSON.parse(text.replace(/^\uFEFF/,''));
  }catch{
   throw Error('El archivo JSON no se ha podido leer. Podría estar sincronizándose. Inténtalo de nuevo.');
  }

  const after=await this.metadata(f.id);

  if(f.version&&after.version&&String(f.version)!==String(after.version))
   throw Error('La base de datos cambió mientras se consultaba. Actualiza de nuevo.');

  return {file:after,data};
 }

 async folderPath(rootId,parts){
  let id=rootId;

  for(const p of parts){
   let next=await this.find(id,p,FOLDER_MIME);

   if(!next)return null;

   id=next.id;
  }

  return id;
 }

 async findPDF(rootId,d){

  for(const parts of [documentOutputPath(d),oldDocumentPath(d)]){

   let folder=await this.folderPath(rootId,parts.map(safe));

   if(!folder)continue;

   for(const name of new Set([
    docFilename(d),
    safe(d.number)+'.pdf'
   ])){

    let f=await this.find(folder,name);

    if(f&&f.mimeType!==FOLDER_MIME)return f;
   }

   if(d.outputLayout!=='monthly'){

    let files=(await this.children(folder))
     .filter(f=>/\.pdf$/i.test(f.name));

    if(files.length===1)return files[0];
   }
  }

  return null;
 }

 async findExpense(rootId,x,a){

  let year=x.date.slice(0,4);

  let paths=x.storageLayout==='monthly-named'
   ?[expenseOutputPath(x)]:[];

  paths.push(
   ['09 Gastos',year,datedMonth(x.date),x.id],
   ['09 Gastos',year,x.id],
   ['Gastos',year,datedMonth(x.date),x.id],
   ['Gastos',year,x.id]
  );

  for(const parts of paths){

   let folder=await this.folderPath(rootId,parts.map(safe));

   if(!folder)continue;

   let f=await this.find(folder,a.storageName||a.name);

   if(f&&f.mimeType!==FOLDER_MIME)return f;
  }

  return null;
 }
}

function parseFolderId(input){

 const s=String(input||'').trim();

 if(/^[A-Za-z0-9_-]{10,}$/.test(s))return s;

 try{

  const u=new URL(s);

  if(u.protocol!=='https:'||u.hostname!=='drive.google.com')
   return null;

  const p=u.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/);

  const id=p?.[1]||u.searchParams.get('id');

  return id&&/^[A-Za-z0-9_-]{10,}$/.test(id)?id:null;

 }catch{
  return null;
 }
}

if(typeof module!=='undefined')
 module.exports={DriveReader,parseFolderId,escapeDriveQuery};
