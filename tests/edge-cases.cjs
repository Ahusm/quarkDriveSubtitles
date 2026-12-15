const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),{performance}=require('node:perf_hooks');
const path=require.resolve('../quark-drive-subtitles.user.js'),n=require('./target.cjs'),source=fs.readFileSync(path,'utf8');
let count=0;const ok=(v,label)=>{assert.ok(v,label);console.log('PASS',label);count++};
(async()=>{
const idx=Array.from({length:200000},(_,i)=>({start:i*.25,end:i*.25+Math.max(.25,i%100===0?90:1),offset:i*100,size:10}));n.registerTimeline(idx);
let seed=123;const rnd=()=>((seed=(seed*1664525+1013904223)>>>0)/2**32);
const ranges=Array.from({length:1000},()=>{const a=rnd()*50000;return [a,a+60]});
for(const [a,b] of ranges)assert.deepEqual(n.timelineWindow(idx,a,b),idx.filter(x=>x.end>a&&x.start<b));ok(true,'1000 indexed queries equal brute force, including overlap');
ok(n.timelineWindow(n.registerTimeline([{start:0,end:60},{start:59,end:61},{start:60,end:120}]),60,120).length===2,'half-open time boundaries');
ok(n.timelineWindow([{start:200,end:210},{start:1,end:2}],0,60)[0].start===1,'unregistered index fallback');
let t=performance.now(),c=0;for(const [a,b] of ranges)c+=idx.filter(x=>x.end>a&&x.start<b).length;let brute=performance.now()-t;
t=performance.now();let c2=0;for(const [a,b] of ranges)c2+=n.timelineWindow(idx,a,b).length;let fast=performance.now()-t;ok(c===c2,'benchmark result count equal');console.log('BENCH',JSON.stringify({queries:1000,samples:200000,bruteMs:brute,indexedMs:fast,speedup:brute/fast}));
const p='[Events]\n  Format: Start, End, Text\n  Dialogue: 0:00:01.00,0:00:03.00,';
ok(n.parseExternal(p+'hello\nDialogue: invalid,0:00:05.00,bad\nDialogue: 0:00:05.00,0:00:06.00,world','x.ass').length===2,'malformed ASS event skipped; leading spaces accepted');
assert.deepEqual(n.parseExternal(p+String.raw`{\p1}m 0 0 l 20 20{\p0}hello`,'x.ass'),[{start:1,end:3,text:'hello'}]);ok(true,'fallback removes only drawing data');
assert.deepEqual(n.parseExternal(p+String.raw`{\p1}m 0 0 l 20 20`,'x.ass'),[]);ok(true,'vector-only ASS accepted without bogus native text');
assert.deepEqual(n.parseExternal('1\ninvalid --> 00:00:03,000\nbad\n\n2\n00:00:04,000 --> 00:00:05,000\nvalid','x.srt'),[{start:4,end:5,text:'valid'}]);ok(true,'malformed SRT block skipped, valid block retained');
assert.throws(()=>n.parseExternal('not a subtitle','x.ass'));ok(true,'invalid file still rejected');
let cb,seen=0;global.GM_xmlhttpRequest=o=>{cb=o;return {abort(){}}};const ac=new AbortController();const job=n.request('https://media.quark.cn/x',{signal:ac.signal,expectedRange:[0,0],onRangeInfo:()=>seen++});ac.abort();cb.onload({status:206,response:new Uint8Array([1]).buffer,responseHeaders:'Content-Range: bytes 0-0/2\r\nETag: "a"'});await assert.rejects(job);ok(seen===0,'late request callback cannot publish range metadata after abort');
// Actual shipped database connection function with a synthetic asynchronous IndexedDB factory.
const a=source.indexOf('    function createIdbConnection'),b=source.indexOf('    function idbReq',a);
let now=10000,opens=0,req;const ctx=vm.createContext({setTimeout,clearTimeout,Date:{now:()=>now},indexedDB:{open(){opens++;req={};return req;}}});
vm.runInContext(source.slice(a,b)+';globalThis.make=createIdbConnection;',ctx);const open=ctx.make('test',()=>{});
const first=open();ok(open()===first&&opens===1,'concurrent database opens coalesced');req.onblocked();ok(await first===null,'blocked open fails gracefully');await open();ok(opens===1,'retry backoff throttles failures');let lateClosed=0;req.result={close(){lateClosed++}};req.onsuccess();ok(lateClosed===1,'late success after failure closed');
now+=5001;const second=open();ok(opens===2,'failed open can retry');let closed=0;const db={close(){closed++}};req.result=db;req.onsuccess();ok(await second===db&&await open()===db,'recovered database reused');db.onversionchange();ok(closed===1,'version change closes connection');const third=open();ok(opens===3,'version change allows fresh connection');req.onerror();await third;
console.log('TOTAL',count);
})().catch(e=>{console.error(e);process.exitCode=1});
