'use strict';
const CACHE='ab-factur-shell-v12';
const SHELL=['./','./index.html','./app.css?v=12','./config.js?v=12','./model.js?v=12','./drive.js?v=12','./app.js?v=12','./edit.js?v=12','./pdf-lib.js?v=12','./pdf-engine.js?v=12','./document-write.js?v=12','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png','./icons/apple-touch-icon.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('ab-factur-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const req=event.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin||req.headers.has('authorization'))return;const allowed=SHELL.map(p=>new URL(p,self.registration.scope).href);if(!allowed.includes(u.href))return;event.respondWith(fetch(req).then(r=>{if(r.ok)caches.open(CACHE).then(c=>c.put(req,r.clone()));return r}).catch(()=>caches.match(req).then(r=>r||Response.error())))});
