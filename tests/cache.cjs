const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../quark-drive-subtitles.user.js'),'utf8');
const a=source.indexOf('    const ASS_CDN='),b=source.indexOf('    function assScriptLoad',a);
const c=vm.createContext({Blob,Uint8Array,TextDecoder,crypto:require('node:crypto').webcrypto,Date,Map,console,MiB:1048576,assert:(ok,m)=>{if(!ok)throw Error(m)},cancelled:()=>Error('cancelled'),idbReq:r=>Promise.resolve(r)});
vm.runInContext(source.slice(a,b)+`
let records=new Map(),fetchCount=0,available=true,waitFetch=null;
assDbRun=async(mode,fn)=>available?await fn({get:k=>records.get(k),getAll:()=>[...records.values()],put:r=>records.set(r.url,r),delete:k=>records.delete(k),clear:()=>records.clear()}):null;
let fetchAssAsset=async(url,limit,signal)=>{fetchCount++;if(waitFetch)await waitFetch;const data=url.endsWith('.wasm')?[0,97,115,109,1,0,0,0]:url.endsWith('.otf')?[79,84,84,79]:[1,2,3,4];return assResourceCheck(new Uint8Array(data),url,limit)};
globalThis.test={ASS_FILES,assCachedAsset,assCacheRead,assCacheStats,assCacheClear,assCacheRecordValid,records,fetchCount:()=>fetchCount,resetEpoch:()=>{assCacheEpoch=0},setAvailable:x=>available=x,wait:x=>waitFetch=x};`,c);
const t=c.test,signal=new AbortController().signal;let n=0;function check(ok,label){assert.ok(ok,label);console.log('PASS',label);n++}
(async()=>{
 const files=[...t.ASS_FILES];check(files.length===4 && files.reduce((a,x)=>a+x[1],0)===56*1048576,'pinned resources bounded to 56 MiB');
 for(const [url,limit] of files)await t.assCachedAsset(url,limit,signal);check(t.fetchCount()===4&&t.records.size===4,'cold cache writes all resources');
 t.resetEpoch();for(const [url,limit] of files)await t.assCachedAsset(url,limit,signal);check(t.fetchCount()===4,'simulated new session uses all cached records');
 const [url,limit]=files.find(([url])=>url.endsWith('.wasm'));let r=t.records.get(url);r.hash='0'.repeat(64);await t.assCachedAsset(url,limit,signal);check(t.fetchCount()===5,'hash mismatch refetches only damaged resource');
 r=t.records.get(url);r.at=Date.now()-91*86400000;await t.assCachedAsset(url,limit,signal);check(t.fetchCount()===6,'90 day expiration refetches resource');
 r=t.records.get(url);r.blob=new Blob([new Uint8Array([1,2,3,4])]);r.hash=Buffer.from(await require('node:crypto').webcrypto.subtle.digest('SHA-256',await r.blob.arrayBuffer())).toString('hex');await t.assCachedAsset(url,limit,signal);check(t.fetchCount()===7,'WASM header invalid even when digest matches');
 check((await t.assCacheStats()).count===4,'cache stats count four valid records');
 await assert.rejects(t.assCachedAsset('https://example.com/not-allowed',limit,signal));check(true,'rejects non-pinned resource');
 await t.assCacheClear();check(t.records.size===0,'clear independent store');
 let release; t.wait(new Promise(r=>release=r));const pending=t.assCachedAsset(url,limit,signal);await new Promise(r=>setImmediate(r));await t.assCacheClear();release();await pending;t.wait(null);check(t.records.size===0,'in-flight fetch cannot repopulate after same-session clear');
 t.setAvailable(false);await t.assCachedAsset(url,limit,signal);check(t.records.size===0,'unavailable database does not block network fallback');check(await t.assCacheStats()===null,'unavailable store reported accurately');
 console.log('TOTAL',n);
})().catch(e=>{console.error(e);process.exitCode=1});
