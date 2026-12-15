const assert=require('node:assert/strict'),fs=require('node:fs'),n=require('./target.cjs');
(async()=>{
 const file=fs.readFileSync(__dirname+'/fixtures/wvtt-index.mp4'),source={url:'https://media.quark.cn/wvtt.mp4',version:{etag:'"wvtt"',total:file.length}};let calls=0;
 global.GM_xmlhttpRequest=o=>{let timer=setTimeout(()=>{calls++;const [a,b]=o.headers.Range.match(/\d+/g).map(Number);o.onload({status:206,response:Uint8Array.from(file.subarray(a,b+1)).buffer,responseHeaders:`content-range: bytes ${a}-${b}/${file.length}\r\netag: "wvtt"`,finalUrl:o.url});},1);return{abort(){clearTimeout(timer);o.onabort?.()}}};
 const meta=n.parseMetadata((await n.readMoov(source,()=>true)).v),t=meta.tracks[0],idx=n.indexTrack(meta,t);assert.equal(t.codec,'wvtt');assert.equal(idx.length,4);assert.deepEqual(idx.map(x=>x.codec),Array(4).fill('wvtt'));
 const cache=new Map(),x=await n.extract(source,idx,0,60,cache);assert.deepEqual(x,[{start:0,end:2,text:'Hello & goodbye'},{start:2,end:5,text:'First\nSecond'}]);assert.equal(cache.get(`${idx[2].offset}:${idx[2].size}`),'');
 const saved=new Map(),r=await n.collectSrt(source,idx,{playbackCache:cache,putWindow:async(k,v)=>saved.set(k,v)});assert.equal(r.count,3);assert.match(r.text,/00:01:05,000 --> 00:01:10,000\r\nLater/);let before=calls;const r2=await n.collectSrt(source,idx,{getWindow:async k=>saved.get(k)});assert.equal(calls,before);assert.equal(r2.text,r.text);
 const c={kind:'embedded',track:n.trackIdentity(t)};assert.ok(n.validChoice(c));assert.equal(n.matchPreference([t,{...t,codec:'tx3g'}],c,true),t);
 assert.throws(()=>n.decode(Uint8Array.from([0,0,0,8,118,116,116,99]),'wvtt'));assert.throws(()=>n.decode(Uint8Array.from([0,0,0,8,118,116,116,101,0]),'wvtt'));
 const box=(type,body=Buffer.alloc(0))=>{const b=Buffer.alloc(8);b.writeUInt32BE(8+body.length);b.write(type,4);return Buffer.concat([b,body]);};
 assert.throws(()=>n.decode(box('vtta'),'wvtt'));assert.throws(()=>n.decode(Buffer.concat([box('vtte'),box('vtte')]),'wvtt'));assert.throws(()=>n.decode(Buffer.concat([box('vtte'),box('vttc',box('payl'))]),'wvtt'));
 assert.deepEqual(n.parseExternal('WEBVTT\n\n00:01.000 --> 00:03.000\n<v Alice>A &amp; B <00:02.000>&lt;i&gt; &nbsp;','x.vtt'),[{start:1,end:3,text:'A & B <i> \u00a0'}]);
 assert.throws(()=>n.parseExternal('999999999999:00:00.000 --> 999999999999:00:01.000\nToo late','x.vtt'));
 console.log('PASS: strict WebVTT box validation, shared external normalization and bounded timestamps');
 console.log('PASS: wvtt index, simultaneous text, empty sample, cached export and codec-specific choice');
})().catch(e=>{console.error(e);process.exitCode=1});
