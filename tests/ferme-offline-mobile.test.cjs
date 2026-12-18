const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const html=fs.readFileSync('index.html','utf8');
const manifest=JSON.parse(fs.readFileSync('manifest.webmanifest','utf8'));
const workerSource=fs.readFileSync('sw.js','utf8');

function createWorker(fetchImpl) {
  const listeners={};
  const store=new Map();
  const cacheNames=new Set(['afe-ci-ferme-shell-old','other-app-cache']);
  let claimed=false,skipped=false;
  const keyOf=key=>typeof key==='string'?key:new URL(key.url).pathname;
  const cache={
    addAll:async paths=>{for(const path of paths)store.set(path,{cached:path});},
    put:async (key,value)=>{store.set(keyOf(key),value);},
    match:async key=>store.get(keyOf(key))
  };
  const caches={
    open:async name=>{cacheNames.add(name);return cache;},
    keys:async()=>Array.from(cacheNames),
    delete:async name=>cacheNames.delete(name),
    match:async key=>cache.match(key)
  };
  const self={
    location:{origin:'https://example.test'},
    clients:{claim:async()=>{claimed=true;}},
    skipWaiting:async()=>{skipped=true;},
    addEventListener:(type,callback)=>{listeners[type]=callback;}
  };
  vm.runInNewContext(workerSource,{self,caches,URL,fetch:fetchImpl,Promise,Set});
  return {listeners,store,cacheNames,get claimed(){return claimed;},get skipped(){return skipped;}};
}

function swEvent(request) {
  return {request,response:null,respondWith(promise){this.response=promise;},waitUntil(promise){this.wait=promise;}};
}

test('mobile viewport and narrow-screen layout keep cards and controls usable',()=>{
  assert.match(html,/<meta name="viewport" content="width=device-width,initial-scale=1">/);
  assert.match(html,/@media\(max-width:480px\)/);
  assert.match(html,/\.cards\{grid-template-columns:1fr\}/);
  assert.match(html,/min-height:44px/);
  assert.match(html,/\.nav\{scroll-snap-type:x proximity\}/);
});

test('standalone manifest icons exist and app-shell registration is root-only',()=>{
  assert.equal(manifest.display,'standalone');
  assert.equal(manifest.start_url,'./index.html');
  assert.ok(manifest.icons.some(icon=>icon.sizes==='192x192'));
  assert.ok(manifest.icons.some(icon=>icon.sizes==='512x512'));
  assert.ok(fs.existsSync('icon-192.png'));
  assert.ok(fs.existsSync('icon-512.png'));
  assert.match(html,/navigator\.serviceWorker\.register\('\.\/sw\.js'/);
  assert.match(html,/location\.pathname==='\/'\|\|location\.pathname\.endsWith\('\/index\.html'\)/);
});

test('network status clearly distinguishes offline local mode from online local-only mode',()=>{
  assert.match(html,/Hors ligne — données conservées sur cet appareil/);
  assert.match(html,/Connexion disponible — données locales uniquement, sans synchronisation distante/);
  assert.match(html,/addEventListener\('online',updateNetworkStatus\)/);
  assert.match(html,/addEventListener\('offline',updateNetworkStatus\)/);
});

test('service worker install caches only the Ferme app shell',async()=>{
  const worker=createWorker(async()=>{throw new Error('offline')});
  const event=swEvent(null);
  worker.listeners.install(event);
  await event.wait;
  for(const path of ['/','/index.html','/manifest.webmanifest','/icon-192.png','/icon-512.png']) assert.ok(worker.store.has(path),path+' must be cached');
  assert.equal(worker.skipped,true);
});

test('service worker activation removes only its own previous cache versions',async()=>{
  const worker=createWorker(async()=>{throw new Error('offline')});
  const event=swEvent(null);
  worker.listeners.activate(event);
  await event.wait;
  assert.ok(!worker.cacheNames.has('afe-ci-ferme-shell-old'));
  assert.ok(worker.cacheNames.has('other-app-cache'));
  assert.equal(worker.claimed,true);
});

test('offline navigation falls back to the cached app shell',async()=>{
  const worker=createWorker(async()=>{throw new Error('network unavailable')});
  const install=swEvent(null);worker.listeners.install(install);await install.wait;
  const event=swEvent({method:'GET',url:'https://example.test/',mode:'navigate'});
  worker.listeners.fetch(event);
  const response=await event.response;
  assert.deepEqual(response,{cached:'/'});
});

test('online navigation refreshes the cached shell for later offline reopening',async()=>{
  const networkResponse={ok:true,clone(){return {cached:'fresh-network-index'}}};
  const worker=createWorker(async()=>networkResponse);
  const install=swEvent(null);worker.listeners.install(install);await install.wait;
  const event=swEvent({method:'GET',url:'https://example.test/index.html',mode:'navigate'});
  worker.listeners.fetch(event);
  const response=await event.response;
  assert.equal(response,networkResponse);
  assert.deepEqual(worker.store.get('/index.html'),{cached:'fresh-network-index'});
});

test('service worker does not intercept COO, Debate Engine or non-GET requests',()=>{
  const worker=createWorker(async()=>{throw new Error('must not be called')});
  const coo=swEvent({method:'GET',url:'https://example.test/coo',mode:'navigate'});
  worker.listeners.fetch(coo);
  assert.equal(coo.response,null);
  const lab=swEvent({method:'GET',url:'https://example.test/lab',mode:'navigate'});
  worker.listeners.fetch(lab);
  assert.equal(lab.response,null);
  const post=swEvent({method:'POST',url:'https://example.test/',mode:'cors'});
  worker.listeners.fetch(post);
  assert.equal(post.response,null);
});

test('service worker never intercepts cross-origin requests',()=>{
  const worker=createWorker(async()=>{throw new Error('must not be called')});
  const event=swEvent({method:'GET',url:'https://api.example.test/data',mode:'cors'});
  worker.listeners.fetch(event);
  assert.equal(event.response,null);
});

test('offline status exposes cache readiness and failure without implying remote synchronization',()=>{
  assert.match(html,/Cache hors ligne prêt/);
  assert.match(html,/Cache hors ligne indisponible/);
  assert.match(html,/sans synchronisation distante/);
});

test('farm records remain persisted locally for offline operation',()=>{
  assert.match(html,/localStorage\.getItem\(KEY\)/);
  assert.match(html,/localStorage\.setItem\(KEY,JSON\.stringify\(db\)\)/);
  assert.match(html,/Aucune connexion à une base distante/);
});
