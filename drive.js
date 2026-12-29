'use strict';
const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.readonly';
const WRITE_SCOPE='https://www.googleapis.com/auth/drive';
const FOLDER_MIME='application/vnd.google-apps.folder';
const ROOT_DB='AB_Factur.json';
const escapeDriveQuery=s=>String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'");
class DriveReader{
 constructor(fetchImpl=globalThis.fetch.bind(globalThis)){this.fetchImpl=fetchImpl;this.token='';this.expires=0;this.writable=false}
 get connected(){return !!this.token&&Date.now()<this.expires}
 setToken(token,seconds,writable=false){this.writable=writable;this.token=token;this.expires=Date.now()+Math.max(0,Number(seconds||3600)-30)*1000}
 clear(){this.writable=false;this.token='';this.expires=0}
 async request(path,params={},body=false){
  if(!this.connected)throw Error('Conecta de nuevo con Google Drive.');
  const url=new URL('https://www.googleapis.com/drive/v3/'+path);
  for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
  const result=await this.fetchImpl(url,{method:'GET',headers:{Authorization:'Bearer '+this.token},cache:'no-store',credentials:'omit'});
  if(!result.ok){if(result.status===401)this.clear();if(result.status===403)throw Error('Google no permite leer este archivo. Comprueba los permisos y que Drive API esté habilitada.');if(result.status===404)throw Error('La carpeta o el archivo ya no existe o no es accesible.');throw Error('Google Drive: error '+result.status)}
  return body?result.text():result.json()
 }
 async metadata(id){return this.request('files/'+encodeURIComponent(id),{fields:'id,name,mimeType,trashed,modifiedTime,version,webViewLink,capabilities(canEdit,canAddChildren)',supportsAllDrives:true})}
 async list(q,extra={}){let files=[],pageToken;do{const r=await this.request('files',{q:"trashed = false and ("+q+")",fields:'nextPageToken,files(id,name,mimeType,modifiedTime,version,webViewLink)',pageSize:100,orderBy:'name_natural',supportsAllDrives:true,includeItemsFromAllDrives:true,...extra,...(pageToken?{pageToken}:{})});files.push(...(r.files||[]));pageToken=r.nextPageToken}while(pageToken);return files}
 children(id,foldersOnly=false){return this.list("'"+escapeDriveQuery(id)+"' in parents"+(foldersOnly?" and mimeType = '"+FOLDER_MIME+"'":''))}
 shared(){return this.list("sharedWithMe and mimeType = '"+FOLDER_MIME+"'")}
 async find(parent,name,mime){let files=await this.list("'"+escapeDriveQuery(parent)+"' in parents and name = '"+escapeDriveQuery(name)+"'"+(mime?" and mimeType = '"+mime+"'":''));if(files.length>1)throw Error('Hay varios archivos o carpetas con el nombre '+name+'. Resuelve la duplicidad en Drive antes de continuar.');return files[0]||null}
 async readJSON(folderId){
  const f=await this.find(folderId,ROOT_DB);
  if(!f||f.mimeType===FOLDER_MIME)throw Error('No se encuentra '+ROOT_DB+' en la carpeta elegida.');
  const text=await this.request('files/'+encodeURIComponent(f.id),{alt:'media',supportsAllDrives:true},true);
  let data;try{data=JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw Error('El archivo JSON no se ha podido leer. Podría estar sincronizándose. Inténtalo de nuevo.')}
  const after=await this.metadata(f.id);
  if(f.version&&after.version&&String(f.version)!==String(after.version))throw Error('La base de datos cambió mientras se consultaba. Actualiza de nuevo.');
  return {file:after,data,raw:text}
 }
 async writeRequest(endpoint,method,body,contentType,params={}){
  if(!this.connected||!this.writable)throw Error('Activa permisos de gestión primero.');
  const url=new URL('https://www.googleapis.com/'+endpoint);
  for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
  const result=await this.fetchImpl(url,{method,headers:{Authorization:'Bearer '+this.token,'Content-Type':contentType},body,cache:'no-store',credentials:'omit'});
  if(!result.ok){if(result.status===401)this.clear();throw Error('Drive no confirmó la escritura (HTTP '+result.status+'). Comprueba los datos antes de repetir.')}
  return result.json();
 }
 async createFolder(parent,name){
  return this.writeRequest('drive/v3/files','POST',JSON.stringify({name,parents:[parent],mimeType:FOLDER_MIME}),'application/json',{supportsAllDrives:true,fields:'id,name'});
 }
 async ensurePath(root,parts){
  let id=root;for(const name of parts){let f=await this.find(id,name,FOLDER_MIME);if(!f)f=await this.createFolder(id,name);id=f.id;}return id;
 }
 async resumable(id,metadata,blob){
  if(!this.connected||!this.writable)throw Error('Activa permisos de gestión primero.');
  const url=new URL('https://www.googleapis.com/upload/drive/v3/files'+(id?'/'+encodeURIComponent(id):''));
  url.searchParams.set('uploadType','resumable');url.searchParams.set('supportsAllDrives','true');url.searchParams.set('fields','id,name,version');
  const start=await this.fetchImpl(url,{method:id?'PATCH':'POST',headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':blob.type,'X-Upload-Content-Length':String(blob.size)},body:JSON.stringify(metadata||{}),credentials:'omit'});
  if(!start.ok)throw Error('No se pudo iniciar la carga de Drive.');
  const loc=start.headers.get('Location');if(!loc)throw Error('Drive no devolvió la sesión de carga.');
  const target=new URL(loc);if(target.protocol!=='https:'||target.hostname!=='www.googleapis.com')throw Error('Dirección de carga no válida.');
  const r=await this.fetchImpl(target,{method:'PUT',headers:{'Content-Type':blob.type},body:blob,credentials:'omit'});if(!r.ok)throw Error('Drive no confirmó la carga. No repitas sin comprobar los datos.');return r.json();
 }
 async createFile(parent,name,blob){
  if(blob.size>5*1024*1024)return this.resumable(null,{name,parents:[parent],mimeType:blob.type},blob);
  const boundary='ab_'+crypto.randomUUID().replace(/-/g,'');
  const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify({name,parents:[parent],mimeType:blob.type})+'\r\n--'+boundary+'\r\nContent-Type: '+blob.type+'\r\n\r\n',blob,'\r\n--'+boundary+'--\r\n']);
  return this.writeRequest('upload/drive/v3/files','POST',body,'multipart/related; boundary='+boundary,{uploadType:'multipart',supportsAllDrives:true,fields:'id,name,version'});
 }
 async replaceFile(id,blob){if(blob.size>5*1024*1024)return this.resumable(id,{},blob);return this.writeRequest('upload/drive/v3/files/'+encodeURIComponent(id),'PATCH',blob,blob.type,{uploadType:'media',supportsAllDrives:true,fields:'id,name,version'})}
 async getText(id){return this.request('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:true},true)}
 async getBytes(id){if(!this.connected)throw Error('Conecta de nuevo.');let u=new URL('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id));u.searchParams.set('alt','media');u.searchParams.set('supportsAllDrives','true');let r=await this.fetchImpl(u,{headers:{Authorization:'Bearer '+this.token},cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('No se pudo verificar el archivo.');return new Uint8Array(await r.arrayBuffer())}
 async putNewVerified(parent,name,blob){
  let f=await this.find(parent,name);if(f){const a=await this.getBytes(f.id),b=new Uint8Array(await blob.arrayBuffer());if(a.length!==b.length||a.some((x,i)=>x!==b[i]))throw Error('Ya existe un archivo diferente: '+name+'. No se sobrescribe.');return f}
  f=await this.createFile(parent,name,blob);
  const a=await this.getBytes(f.id),b=new Uint8Array(await blob.arrayBuffer());if(a.length!==b.length||a.some((x,i)=>x!==b[i]))throw Error('No se pudo verificar '+name);
  return f;
 }
 async trashFile(id){return this.writeRequest('drive/v3/files/'+encodeURIComponent(id),'PATCH',JSON.stringify({trashed:true}),'application/json',{supportsAllDrives:true,fields:'id,trashed'})}
 async folderPath(rootId,parts){let id=rootId;for(const p of parts){let next=await this.find(id,p,FOLDER_MIME);if(!next)return null;id=next.id}return id}
 async findPDF(rootId,d){for(const parts of [documentOutputPath(d),oldDocumentPath(d)]){let folder=await this.folderPath(rootId,parts.map(safe));if(!folder)continue;for(const name of new Set([docFilename(d),safe(d.number)+'.pdf'])){let f=await this.find(folder,name);if(f&&f.mimeType!==FOLDER_MIME)return f}if(d.outputLayout!=='monthly'){let files=(await this.children(folder)).filter(f=>/\.pdf$/i.test(f.name));if(files.length===1)return files[0]}}return null}
 async findExpense(rootId,x,a){let year=x.date.slice(0,4),paths=x.storageLayout==='monthly-named'?[expenseOutputPath(x)]:[];paths.push(['09 Gastos',year,datedMonth(x.date),x.id],['09 Gastos',year,x.id],['Gastos',year,datedMonth(x.date),x.id],['Gastos',year,x.id]);for(const parts of paths){let folder=await this.folderPath(rootId,parts.map(safe));if(!folder)continue;let f=await this.find(folder,a.storageName||a.name);if(f&&f.mimeType!==FOLDER_MIME)return f}return null}
}
function parseFolderId(input){const s=String(input||'').trim();if(/^[A-Za-z0-9_-]{10,}$/.test(s))return s;try{const u=new URL(s);if(u.protocol!=='https:'||u.hostname!=='drive.google.com')return null;const p=u.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/);const id=p?.[1]||u.searchParams.get('id');return id&&/^[A-Za-z0-9_-]{10,}$/.test(id)?id:null}catch{return null}}
if(typeof module!=='undefined')module.exports={DriveReader,parseFolderId,escapeDriveQuery};
