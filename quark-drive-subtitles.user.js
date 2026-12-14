// ==UserScript==
// @name         夸克网盘网页字幕增强
// @namespace    local.quark.drive.subtitles
// @version      0.1.0
// @description  原播放器内嵌 tx3g 字幕、外挂字幕、网盘字幕选择
// @match        https://pan.quark.cn/*
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      quark.cn
// @run-at       document-idle
// ==/UserScript==
(() => {
    'use strict';
    const MiB=1048576, MAX_META=32*MiB, WINDOW=60, MAX_SUB=8*MiB;
    const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
    const log=(...a)=>console.log('[夸克字幕]',...a);
    const cancelled=()=>Error('操作已取消');
    const validHost=url=>{const u=new URL(url);return u.protocol==='https:'&&(u.hostname==='quark.cn'||u.hostname.endsWith('.quark.cn'));};
    function request(url,opts={}) {
        return new Promise((resolve,reject)=>{
            assert(validHost(url),'不支持的请求域名');
            const {signal,limit=MAX_SUB,expectedRange,method='GET',data,headers={}}=opts;
            if(signal?.aborted)return reject(cancelled());
            let req,done=false;
            const settle=(err,val)=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);err?reject(err):resolve(val);};
            const abort=()=>{settle(cancelled());req?.abort();};
            signal?.addEventListener('abort',abort,{once:true});
            const fail=msg=>{settle(Error(msg));req?.abort();};
            try {req=GM_xmlhttpRequest({method,url,data,headers,responseType:'arraybuffer',timeout:25000,
                onreadystatechange(r){if(r.readyState===2&&r.status>0&&(expectedRange?r.status!==206:r.status<200||r.status>=300))fail(`HTTP ${r.status}`);},
                onprogress(r){if(r.loaded>limit)fail('响应超过大小限制');},
                onload(r){try{
                    assert(!r.finalUrl||validHost(r.finalUrl),'响应跳转到非夸克域名');
                    const bytes=new Uint8Array(r.response);assert(bytes.length<=limit,'响应超过大小限制');
                    if(expectedRange){const [start,end]=expectedRange;assert(r.status===206,`HTTP ${r.status}`);
                        const m=r.responseHeaders?.match(/^content-range:\s*bytes\s+(\d+)-(\d+)\/(\d+)\s*$/im);
                        assert(m&&+m[1]===start&&+m[2]===end&&+m[3]>end,'Content-Range 缺失或不匹配');assert(bytes.length===end-start+1,'Range 长度不符');
                    }else assert(r.status>=200&&r.status<300,`HTTP ${r.status}`);
                    settle(null,bytes);
                }catch(e){settle(e);}},onerror:()=>settle(Error('网络请求失败')),ontimeout:()=>settle(Error('请求超时')),onabort:()=>settle(cancelled())});}catch(e){settle(e);}
        });
    }
    async function readRange(source,start,end,valid=()=>true){
        assert(valid()&&Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>=start,'无效 Range 或播放源已变化');
        const a=await request(source.url,{headers:{Range:`bytes=${start}-${end}`},expectedRange:[start,end],limit:end-start+1,signal:source.signal});
        assert(valid(),'播放源已变化');return a;
    }
    const cc = (v, p) => String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + p, 4));
    function uint64(v, p) {
        const n = Number(v.getBigUint64(p));
        assert(Number.isSafeInteger(n), '64 位整数超出安全范围'); return n;
    }
    function int64(v, p) {
        const n = Number(v.getBigInt64(p));
        assert(Number.isSafeInteger(n), '64 位整数超出安全范围'); return n;
    }
    function boxes(v, start, end) {
        const a = [];
        for (let p = start; p + 8 <= end;) {
            let size = v.getUint32(p), h = 8;
            const type = cc(v, p + 4);
            if (size === 1) { assert(p + 16 <= end, 'Box 头不完整'); size = uint64(v, p + 8); h = 16; }
            else if (size === 0) size = end - p;
            assert(size >= h && p + size <= end, `Box ${type} 长度异常`);
            a.push({type, start: p, data: p + h, end: p + size}); p += size;
        }
        return a;
    }
    const children = (v, b) => b ? boxes(v, b.data, b.end) : [];
    const child = (v, b, name) => children(v, b).find(x => x.type === name);
    function must(v, b, name) { const x = child(v,b,name); assert(x, `缺少 ${name}`); return x; }
    function clock(v, b) { return v.getUint32(b.data + (v.getUint8(b.data) === 1 ? 20 : 12)); }
    async function readMoov(url, valid) {
        let pos = 0;
        for (let i = 0; i < 64; i++) {
            const head = await readRange(url,pos,pos+15,valid);
            const v = new DataView(head.buffer); const type = cc(v,4);
            let size = v.getUint32(0); if (size === 1) size = uint64(v,8);
            assert(size >= 8, `不支持的顶层 Box ${type}`);
            if (type === 'moov') {
                assert(size <= MAX_META, 'moov 超出 32 MiB 测试限制');
                const a = new Uint8Array(size);
                for(let p=0;p<size;p+=MiB) {
                    const n=Math.min(size,p+MiB);
                    a.set(await readRange(url,pos+p,pos+n-1,valid),p);
                    
                }
                return {v:new DataView(a.buffer), size};
            }
            pos += size;
        }
        throw new Error('未找到 moov');
    }
    function info(v, trak) {
        const tkhd=must(v,trak,'tkhd'), mdia=must(v,trak,'mdia');
        const mdhd=must(v,mdia,'mdhd'), hdlr=must(v,mdia,'hdlr');
        const id=v.getUint32(tkhd.data+(v.getUint8(tkhd.data)===1?20:12));
        const lang=v.getUint16(mdhd.data+(v.getUint8(mdhd.data)===1?32:20));
        const language=String.fromCharCode(((lang>>10)&31)+96,((lang>>5)&31)+96,(lang&31)+96);
        const stbl=child(v,child(v,mdia,'minf'),'stbl');
        const stsd=child(v,stbl,'stsd');
        const codec=stsd && stsd.data+16<=stsd.end ? cc(v,stsd.data+12) : '';
        return {id,language,codec,handler:cc(v,hdlr.data+8),scale:clock(v,mdhd),stbl,trak};
    }
    function table(v,b,stride) {
        assert(b.data+8<=b.end,"样本表头不完整");
        const n=v.getUint32(b.data+4);
        assert(b.data+8+n*stride<=b.end,'样本表长度异常');
        return n;
    }
    function samples(v,t) {
        const s=t.stbl, sz=must(v,s,'stsz'), sc=must(v,s,'stsc'), ts=must(v,s,'stts');
        const co=child(v,s,'co64')||must(v,s,'stco');
        const fixed=v.getUint32(sz.data+4), n=v.getUint32(sz.data+8);
        assert(n>0 && n<=200000,'样本数量超出测试限制');
        assert(fixed || sz.data+12+n*4<=sz.end,'stsz 长度异常');
        const out=Array.from({length:n},(_,i)=>({size:fixed||v.getUint32(sz.data+12+i*4)}));
        const nc=table(v,co,co.type==='co64'?8:4), ns=table(v,sc,12);
        const runs=Array.from({length:ns},(_,i)=>{const p=sc.data+8+i*12; return [v.getUint32(p),v.getUint32(p+4),v.getUint32(p+8)];});
        assert(runs.length && runs[0][0]===1,'stsc 起始 chunk 异常');
        let idx=0,ri=0;
        for(let c=1;c<=nc;c++) {
            while(ri+1<runs.length && runs[ri+1][0]<=c) ri++;
            const p=co.data+8+(c-1)*(co.type==='co64'?8:4);
            let off=co.type==='co64'?uint64(v,p):v.getUint32(p);
            assert(runs[ri][2]===1,'测试仅支持第一个 sample description');
            for(let j=0;j<runs[ri][1];j++) {
                assert(idx<n,'chunk 样本数量异常');out[idx].offset=off;off+=out[idx++].size;
            }
        }
        assert(idx===n,'chunk 未覆盖所有样本');
        let dts=0;idx=0;
        for(let i=0, count=table(v,ts,8);i<count;i++) {
            const p=ts.data+8+i*8,count=v.getUint32(p),dur=v.getUint32(p+4);
            for(let j=0;j<count;j++) {assert(idx<n,'stts 样本数量异常');Object.assign(out[idx++],{pts:dts,dur});dts+=dur;}
        }
        assert(idx===n,'stts 未覆盖所有样本');
        const ct=child(v,s,'ctts');
        if(ct) {
            idx=0;const signed=v.getUint8(ct.data)===1;
            for(let i=0, count=table(v,ct,8);i<count;i++) {
                const p=ct.data+8+i*8,count=v.getUint32(p),delta=signed?v.getInt32(p+4):v.getUint32(p+4);
                for(let j=0;j<count;j++) {assert(idx<n,'ctts 样本数量异常');out[idx++].pts+=delta;}
            }
            assert(idx===n,'ctts 未覆盖所有样本');
        }
        return out;
    }
    function edits(v,t,movieScale) {
        const el=child(v,child(v,t.trak,'edts'),'elst');
        if(!el) return [{at:0,from:0,duration:Infinity}];
        const ver=v.getUint8(el.data), stride=ver===1?20:12;
        assert(ver===0||ver===1,'不支持的 elst 版本');
        let at=0;const result=[];
        for(let i=0, count=table(v,el,stride);i<count;i++) {
            const p=el.data+8+i*stride;
            const dur=(ver===1?uint64(v,p):v.getUint32(p))/movieScale;
            const media=ver===1?int64(v,p+8):v.getInt32(p+4);
            const r=p+(ver===1?16:8);
            assert(v.getInt16(r)===1&&v.getInt16(r+2)===0,'不支持非正常速率 edit list');
            if(media!==-1) {assert(media>=0,'不支持负媒体时间');result.push({at,from:media/t.scale,duration:dur});}
            at+=dur;
        }
        return result;
    }
    function select(v,t,all,movieScale,begin,end) {
        const list=[];const ed=edits(v,t,movieScale);
        for(const s of all) {
            if(s.size<=2||s.dur===0) continue;
            const a=s.pts/t.scale,b=(s.pts+s.dur)/t.scale;
            for(const e of ed) {
                const lo=Math.max(a,e.from),hi=Math.min(b,e.from+e.duration);
                if(hi<=lo)continue;
                const start=e.at+lo-e.from,finish=e.at+hi-e.from;
                if(finish>begin&&start<end)list.push({...s,start,end:finish});
            }
        }
        return {list,ed};
    }
    function ranges(list) {
        const unique=[...new Map(list.map(s=>[s.offset,s])).values()].sort((a,b)=>a.offset-b.offset);
        const groups=[];
        for(const s of unique) {
            const end=s.offset+s.size-1,g=groups.at(-1);
            assert(s.size<=65536,'字幕样本过大');
            if(g&&s.offset<=g.end+1+2048&&Math.max(g.end,end)-g.start+1<=65536) {g.end=Math.max(g.end,end);g.samples.push(s);}
            else groups.push({start:s.offset,end,samples:[s]});
        }
        return groups;
    }
    function decode(a) {
        assert(a.length>=2,'tx3g 数据不完整'); const n=(a[0]<<8)|a[1];assert(n<=a.length-2,'tx3g 文本长度异常');
        const b=a.subarray(2,2+n);
        let encoding='utf-8';
        if(b[0]===0xfe&&b[1]===0xff)encoding='utf-16be';
        if(b[0]===0xff&&b[1]===0xfe)encoding='utf-16le';
        return new TextDecoder(encoding).decode(b).replace(/\r\n?/g,'\n');
    }
    function parseMetadata(v){
        const moov=boxes(v,0,v.byteLength)[0];assert(moov?.type==='moov','未找到 moov');
        const movieScale=clock(v,must(v,moov,'mvhd'));assert(movieScale>0,'无效时间基准');
        const tracks=children(v,moov).filter(b=>b.type==='trak').map(b=>info(v,b)).filter(t=>['sbtl','subt','text','clcp'].includes(t.handler)||['tx3g','wvtt','stpp','text'].includes(t.codec));
        for(const t of tracks){const h=child(v,child(v,t.trak,'mdia'),'hdlr');const b=new Uint8Array(v.buffer,v.byteOffset+h.data+24,Math.max(0,h.end-h.data-24));t.name=new TextDecoder().decode(b).replace(/\0.*$/s,'').trim();}
        return {v,movieScale,tracks};
    }
    function indexTrack(meta,t){assert(t.codec==='tx3g'&&t.scale>0,'暂不支持该内嵌编码');return select(meta.v,t,samples(meta.v,t),meta.movieScale,0,Infinity).list.sort((a,b)=>a.start-b.start);}
    async function pool(items,limit,fn){let next=0;const out=[];await Promise.all(Array.from({length:Math.min(items.length,limit)},async()=>{while(next<items.length){const i=next++;out[i]=await fn(items[i]);}}));return out;}
    async function extract(source,index,begin,end,cache){
        const list=index.filter(s=>s.end>begin&&s.start<end),missing=list.filter(s=>!cache.has(`${s.offset}:${s.size}`));
        const groups=ranges(missing);await pool(groups,4,async g=>{const a=await readRange(source,g.start,g.end);for(const s of g.samples){cache.set(`${s.offset}:${s.size}`,decode(a.subarray(s.offset-g.start,s.offset-g.start+s.size)));}});
        return list.map(s=>({start:s.start,end:s.end,text:cache.get(`${s.offset}:${s.size}`)})).filter(s=>s.text?.trim());
    }
    function decodeFile(a,encoding='auto'){
        if(encoding!=='auto')return new TextDecoder(encoding,{fatal:true}).decode(a);
        if(a[0]===255&&a[1]===254)return new TextDecoder('utf-16le').decode(a);
        if(a[0]===254&&a[1]===255)return new TextDecoder('utf-16be').decode(a);
        try{return new TextDecoder('utf-8',{fatal:true}).decode(a);}catch{return new TextDecoder('gb18030',{fatal:true}).decode(a);}
    }
    function timestamp(s){const m=s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);assert(m&&+m[2]<60&&+m[3]<60,'时间格式无效');return (+m[1]||0)*3600+(+m[2])*60+(+m[3])+Number('0.'+(m[4]||'0'));}
    function parseExternal(text,name){
        text=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');const out=[];
        if(/\.(ass|ssa)$/i.test(name)){
            let events=false,cols=[];for(const line of text.split('\n')){if(/^\s*\[/.test(line)){events=/^\s*\[Events\]/i.test(line);continue;}if(!events)continue;
                if(/^Format\s*:/i.test(line)){cols=line.split(':').slice(1).join(':').split(',').map(x=>x.trim().toLowerCase());continue;}
                if(!/^Dialogue\s*:/i.test(line)||!cols.length)continue;const val=line.slice(line.indexOf(':')+1).trimStart(),parts=val.split(',');const values=parts.slice(0,cols.length-1).concat(parts.slice(cols.length-1).join(','));const get=k=>values[cols.indexOf(k)];
                if(get('text')==null)continue;const start=timestamp(get('start')),end=timestamp(get('end'));const body=get('text').replace(/\{[^}]*\}/g,'').replace(/\\[Nn]/g,'\n').replace(/\\h/g,' ');if(end>start&&body.trim())out.push({start,end,text:body});}
        }else{
            for(const block of text.split(/\n[ \t]*\n/)){const lines=block.split('\n');if(/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0]))continue;const i=lines.findIndex(l=>l.includes('-->'));if(i<0)continue;const [a,b]=lines[i].split('-->');const start=timestamp(a),end=timestamp(b.trim().split(/\s+/)[0]);const body=lines.slice(i+1).join('\n').replace(/\n+$/,'').replace(/<\/?(?:i|b|u|font|c|v|ruby|rt|lang)(?:[ .][^>]*)?>/gi,'');if(end>start&&body.trim())out.push({start,end,text:body});}
        }assert(out.length,'未识别到有效字幕');assert(out.length<=50000,'字幕数量超限');return out.sort((a,b)=>a.start-b.start);
    }
    const API='https://drive-pc.quark.cn/1/clouddrive';
    async function api(path,params,signal,body){const url=new URL(API+path);for(const [k,v] of Object.entries({pr:'ucpro',fr:'pc',uc_param_str:'',...params}))url.searchParams.set(k,v);const bytes=await request(url.href,{signal,method:body?'POST':'GET',data:body?JSON.stringify(body):undefined,headers:body?{'Content-Type':'application/json'}:{}});const j=JSON.parse(new TextDecoder().decode(bytes));assert(j.status===200&&j.data,'网盘接口返回异常');return j;}
    const supported=name=>/\.(srt|vtt|ass|ssa)$/i.test(name);
    const currentFid=()=>location.hash.match(/\/video\/([\da-f]{32})(?:[/?#]|$)/i)?.[1]||'';
    async function listFolder(fid,signal){let out=[];const seen=new Set();for(let page=1;page<=100;page++){const j=await api('/file/sort',{pdir_fid:fid,_page:page,_size:100,_fetch_total:1,_sort:'file_type:asc,file_name:asc'},signal);const a=j.data.list;assert(Array.isArray(a),'目录数据异常');let fresh=0;for(const f of a){if(!seen.has(f.fid)){seen.add(f.fid);out.push(f);fresh++;}}const total=j.metadata?._total??j.data.metadata?._total;if(!a.length||!fresh||(total!=null&&out.length>=Number(total))||(total==null&&a.length<100))return out;if(page===100)throw Error('目录分页超限');}return out;}
    async function cloudFile(fid,signal){assert(/^[\da-f]{32}$/i.test(fid),'无效文件 ID');const j=await api('/file/download',{fids:fid},signal,{fids:[fid]});const url=j.data[0]?.download_url;assert(url,'未返回字幕下载地址');return request(url,{signal});}
    function matching(name,files){const base=name.replace(/\.[^.]+$/,'').toLowerCase();return files.filter(f=>supported(f.file_name)&&[base,base+'.',base+'_',base+'-'].some((x,i)=>i===0?f.file_name.replace(/\.[^.]+$/,'').toLowerCase()===x:f.file_name.toLowerCase().startsWith(x)));}
    // Node test harness imports the exact shipped implementation, not a copy.
    if(typeof module==='object'&&module.exports){module.exports={request,readRange,readMoov,parseMetadata,indexTrack,extract,decode,decodeFile,parseExternal,pool,ranges,matching,listFolder,cloudFile};return;}
    let session=null,host=null,open=false,closeTimer=0;
    const labels=new Intl.DisplayNames(['zh-CN'],{type:'language',fallback:'code'});
    function langName(l){try{return l==='und'?'未知语言':labels.of(l)||l;}catch{return l||'未知语言';}}
    function title(t){const name=t.name&&!/^(subtitlehandler|texthandler|subtitle|text|subtitles?)$/i.test(t.name)?` · ${t.name}`:'';return `${langName(t.language)}${name} · ${t.id}`;}
    const src=v=>v?.currentSrc||v?.src||'';
    function chooseVideo(){const fs=document.fullscreenElement;return [...document.querySelectorAll('video')].filter(v=>{const r=v.getBoundingClientRect();return r.width>80&&r.height>60&&(!fs||fs===v||fs.contains(v));}).sort((a,b)=>{const score=v=>v.clientWidth*v.clientHeight*(v.paused?1:2);return score(b)-score(a);})[0]||null;}
    function active(s){return session===s&&!s.life.signal.aborted&&s.video.isConnected&&src(s.video)===s.url&&currentFid()===s.fid;}
    function ensure(s){assert(active(s),'播放源已变化');}
    function status(s,msg){if(active(s)){s.status=msg;render();}}
    function stopSelection(s){s.intent++;s.job?.abort();s.job=null;s.task=null;s.selection=null;s.ready=new Set();s.queued=null;s.externalCues=null;clearTrack(s);}
    function clearTrack(s){if(s.track){s.track.mode='hidden';for(const cue of Array.from(s.track.cues||[]))s.track.removeCue(cue);s.track.mode='disabled';s.track=null;}for(const [t,mode] of s.previous){if(t.mode==='disabled')t.mode=mode;}s.previous.clear();}
    function activate(s,key,label,language){stopSelection(s);s.job=new AbortController();s.selection=key;s.ready=new Set();
        for(const t of Array.from(s.video.textTracks||[])){if(t.mode==='showing'){s.previous.set(t,t.mode);t.mode='disabled';}}
        // Reuse only matching label/language on the same video. Avoid mutating other extensions' tracks.
        const k=key+'|'+language+'|'+label;let track=s.own.get(k);if(!track){track=s.video.addTextTrack('subtitles',label,language);s.own.set(k,track);}s.track=track;track.mode='hidden';for(const cue of Array.from(track.cues||[]))track.removeCue(cue);s.cueKeys=new Set();track.mode='showing';render();return s.job;
    }
    function append(s,cues){const t=s.track;if(!t)return;for(const c of cues){const key=JSON.stringify([c.start,c.end,c.text]);if(s.cueKeys.has(key))continue;const start=Math.max(0,c.start+s.offset),end=c.end+s.offset;if(end<=start)continue;const body=c.text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');t.addCue(new VTTCue(start,end,body));s.cueKeys.add(key);}}
    function refreshCues(s){if(!s.track)return;s.track.mode='hidden';for(const c of Array.from(s.track.cues||[]))s.track.removeCue(c);s.cueKeys.clear();s.ready.clear();s.track.mode='showing';if(s.task){s.queued=true;s.windowAbort?.abort();}if(s.externalCues)append(s,s.externalCues);else {s.queued=null;void loadWindow(s,true);}}
    async function metadata(s){if(s.meta)return s.meta;if(!s.metaPromise){s.metaPromise=(async()=>{status(s,'正在读取内嵌字幕索引…');assert(validHost(s.url),'当前播放源不是支持的 HTTP MP4');const {v}=await readMoov({url:s.url,signal:s.life.signal},()=>active(s));ensure(s);s.meta=parseMetadata(v);status(s,s.meta.tracks.length?`检测到 ${s.meta.tracks.length} 条内嵌字幕`:'未找到内嵌字幕');return s.meta;})().catch(e=>{s.metaPromise=null;if(active(s))status(s,`内嵌字幕检测失败：${e.message}`);throw e;});}return s.metaPromise;}
    async function embedded(s,id){const intent=++s.intent;try{const m=await metadata(s);ensure(s);if(intent!==s.intent)return;const t=m.tracks.find(x=>x.id===id);assert(t&&t.codec==='tx3g','此字幕格式暂不支持');if(!s.indexes.has(id))s.indexes.set(id,indexTrack(m,t));activate(s,`embedded:${id}`,title(t),t.language);s.offset=0;s.embeddedId=id;await loadWindow(s,true);}catch(e){if(active(s))status(s,e.message);}}
    async function loadWindow(s,force=false){if(!active(s)||!s.selection?.startsWith('embedded:')||!s.job)return;const job=s.job;const idx=s.indexes.get(s.embeddedId);if(!idx)return;
        const at=Math.max(0,s.video.currentTime-s.offset),win=Math.floor(at/WINDOW);const desired=[win];if(at%WINDOW>=WINDOW-25||force)desired.push(win+1);
        const missing=desired.filter(x=>!s.ready.has(x));if(!missing.length)return;if(s.task){if(force&&!desired.every(x=>s.loading?.includes(x))){s.queued=true;s.windowAbort?.abort();}return;}
        const ac=new AbortController();s.windowAbort=ac;s.loading=missing;const relay=()=>ac.abort();job.signal.addEventListener('abort',relay,{once:true});s.task=ac;
        const id=s.embeddedId;let cache=s.raw.get(id);if(!cache){cache=new Map();s.raw.set(id,cache);}
        try{for(const n of missing){if(ac.signal.aborted)throw cancelled();const cues=await extract({url:s.url,signal:ac.signal},idx,n*WINDOW,(n+1)*WINDOW,cache);if(!active(s)||s.job!==job||ac.signal.aborted)return;append(s,cues);s.ready.add(n);}status(s,`${title(s.meta.tracks.find(x=>x.id===id))} · 已加载 ${s.cueKeys.size} 条`);}
        catch(e){if(active(s)&&s.job===job&&!ac.signal.aborted){s.retryAt=Date.now()+10000;status(s,`字幕加载失败：${e.message}（稍后重试）`);}}
        finally{job.signal.removeEventListener('abort',relay);if(s.task===ac){s.task=null;s.loading=null;if(s.queued&&active(s)&&s.job===job){s.queued=null;void loadWindow(s,true);}}}
    }
    async function external(s,name,bytes,key,job=null){if(!active(s)||(job&&job!==s.job))return;assert(bytes.length<=MAX_SUB,'字幕文件超过 8 MiB');const cues=parseExternal(decodeFile(bytes,s.encoding),name);if(job){if(job!==s.job)return;clearTrack(s);}activate(s,key,name,'und');s.offset=0;s.externalCues=cues;append(s,cues);status(s,`${name} · ${cues.length} 条`);}
    async function localFiles(s,files){let intent=++s.intent;for(const f of files){if(!active(s))return;if(!supported(f.name)){status(s,'仅支持 SRT/VTT/ASS/SSA');continue;}try{assert(f.size<=MAX_SUB,'字幕文件超过 8 MiB');const bytes=new Uint8Array(await f.arrayBuffer());ensure(s);if(s.intent!==intent)return;const key='local:'+Date.now()+':'+ ++s.localCount;s.local.set(key,{name:f.name,bytes});await external(s,f.name,bytes,key);intent=s.intent;}catch(e){if(active(s))status(s,e.message);}}}
    async function browse(s,fid=null,reset=false){if(!active(s))return;s.browseJob?.abort();const ac=new AbortController();s.browseJob=ac;const valid=()=>active(s)&&s.browseJob===ac&&!ac.signal.aborted;try{status(s,'正在读取网盘目录…');if(!s.fileInfo&&s.fid){const j=await api('/file/info',{fid:s.fid,_fetch_full_path:0},ac.signal);if(!valid())return;s.fileInfo=j.data;}
        const target=fid??s.fileInfo?.pdir_fid??'0';const files=await listFolder(target,ac.signal);if(!valid())return;if(reset)s.path=[];s.folder=target;s.files=files.filter(f=>f.dir||f.file_type===0||supported(f.file_name));s.matches=matching(s.fileInfo?.file_name||'',files);s.browsing=true;status(s,`目录：${s.files.length} 项`);}catch(e){if(valid())status(s,`网盘读取失败：${e.message}`);}}
    async function loadCloud(s,f){let job;try{const key='cloud:'+f.fid;stopSelection(s);job=new AbortController();s.job=job;status(s,'正在下载字幕…');let bytes=s.cloud.get(key)?.bytes;if(!bytes)bytes=await cloudFile(f.fid,job.signal);if(!active(s)||s.job!==job)return;s.cloud.set(key,{name:f.file_name,bytes});await external(s,f.file_name,bytes,key,job);}catch(e){if(active(s)&&s.job===job&&!job?.signal.aborted)status(s,`网盘字幕失败：${e.message}`);}}
    function init(v){if(session){session.life.abort();session.browseJob?.abort();stopSelection(session);for(const [type,fn] of session.events)session.video.removeEventListener(type,fn);}if(!v){session=null;host?.remove();return;}const s={video:v,url:src(v),fid:currentFid(),life:new AbortController(),events:[],meta:null,metaPromise:null,indexes:new Map(),raw:new Map(),local:new Map(),cloud:new Map(),localCount:0,previous:new Map(),own:new Map(),offset:0,encoding:'auto',intent:0,status:'点击检测内嵌字幕或加载外挂字幕',files:[],matches:[],path:[],browsing:false,selection:null};session=s;
        for(const type of ['seeking','seeked','play','ratechange','timeupdate']){const fn=()=>{if(type==='seeking')s.retryAt=0;if(type==='seeking'||Date.now()>(s.retryAt||0))void loadWindow(s,type==='seeking');};v.addEventListener(type,fn);s.events.push([type,fn]);}render();}
    function button(text,fn,selected=false){const b=document.createElement('button');b.type='button';b.className='item';b.textContent=text;b.setAttribute('aria-checked',String(selected));b.addEventListener('click',fn);return b;}
    function fitPanel(){if(!open||!host||host.hidden)return;const p=host.shadowRoot.querySelector('.panel'),r=host.getBoundingClientRect();p.style.maxHeight=Math.max(100,Math.min(480,window.innerHeight*.65,r.top-14))+'px';p.style.right='0';p.style.left='auto';const rect=p.getBoundingClientRect();if(rect.left<8){p.style.left=(8-r.left)+'px';p.style.right='auto';}if(p.getBoundingClientRect().right>window.innerWidth-8){p.style.right=Math.max(0,r.right-window.innerWidth+8)+'px';p.style.left='auto';}}
    function setOpen(value){open=value;clearTimeout(closeTimer);if(host){host.shadowRoot.querySelector('.panel').hidden=!value;host.shadowRoot.querySelector('.trigger').setAttribute('aria-expanded',String(value));}if(value)fitPanel();if(value&&session&&!session.meta&&!session.metaPromise&&validHostSafe(session.url))void metadata(session).catch(()=>{});}
    function validHostSafe(url){try{return validHost(url);}catch{return false;}}
    function makeHost(){const el=document.createElement('div');el.id='quark-subtitles-menu';const sh=el.attachShadow({mode:'open'});sh.innerHTML=`<style>
      :host{position:relative;display:inline-flex;align-items:center;flex:none;font:14px/1.4 system-ui,'Microsoft YaHei',sans-serif;color:#fff;z-index:20;pointer-events:auto}.trigger{color:inherit;font:inherit;background:none;border:0;padding:0 10px;cursor:pointer;white-space:nowrap;height:32px}.trigger:hover{color:#8fc7ff}.panel{box-sizing:border-box;position:absolute;bottom:34px;right:0;min-width:210px;width:max-content;max-width:min(360px,80vw);max-height:min(65vh,480px);overflow:auto;background:rgba(30,30,30,.97);color:#fff;padding:8px;border-radius:8px;box-shadow:0 5px 20px #0005;transform-origin:bottom right;animation:pop .14s ease-out}.panel[hidden]{display:none}@keyframes pop{from{opacity:0;transform:scale(.95)}to{opacity:1;transform:scale(1)}}.bridge{height:34px;position:absolute;bottom:0;left:0;right:0;transform:translateY(0);pointer-events:none}.item{display:block;width:100%;padding:7px 10px;box-sizing:border-box;background:transparent;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer;white-space:normal;overflow-wrap:anywhere;border-radius:4px}.item:hover{background:#ffffff14}.item[aria-checked=true]{color:#7fc0ff}.head{padding:5px 10px;color:#bbb;font-size:12px}.status{padding:6px 10px;color:#ddd;font-size:12px;white-space:normal;overflow-wrap:anywhere}.settings{display:flex;gap:6px;align-items:center;padding:4px 10px}.settings input,.settings select{max-width:100px;color:#fff;background:#333;border:1px solid #777;font:inherit}.sep{border-top:1px solid #ffffff20;margin:5px 0}</style><button type="button" class="trigger" aria-expanded="false">字幕</button><div class="panel" hidden><div class="content"></div><div class="status" role="status"></div></div><input type="file" class="file" accept=".srt,.vtt,.ass,.ssa" multiple hidden>`;
        for(const type of ['click','dblclick','pointerdown','pointerup','mousedown','mouseup','keydown','keyup'])el.addEventListener(type,e=>e.stopPropagation());
        sh.querySelector('.trigger').onclick=()=>setOpen(!open);el.addEventListener('mouseenter',()=>{clearTimeout(closeTimer);setOpen(true);});el.addEventListener('mouseleave',()=>{closeTimer=setTimeout(()=>setOpen(false),350);});sh.addEventListener('keydown',e=>{if(e.key==='Escape')setOpen(false);});sh.querySelector('.file').onchange=e=>{const s=session;if(s)void localFiles(s,[...e.target.files]);e.target.value='';};return el;}
    function render(){if(!host||!session)return;const s=session,sh=host.shadowRoot,p=sh.querySelector('.content'),panel=sh.querySelector('.panel'),scroll=panel.scrollTop;p.replaceChildren();const add=(...nodes)=>p.append(...nodes);const head=t=>{const n=document.createElement('div');n.className='head';n.textContent=t;return n;};const sep=()=>{const n=document.createElement('div');n.className='sep';return n;};
        add(button('关闭字幕',()=>{stopSelection(s);status(s,'字幕已关闭');},!s.selection),head('内嵌字幕'));
        if(s.meta){for(const t of s.meta.tracks)add(button(title(t)+(t.codec!=='tx3g'?`（${t.codec} 暂不支持）`:''),()=>void embedded(s,t.id),s.selection===`embedded:${t.id}`));if(!s.meta.tracks.length)add(head('无内嵌字幕'));}else add(button('检测 / 重试内嵌字幕',()=>void metadata(s).catch(()=>{})));
        add(sep(),head('外挂字幕'),button('加载本地字幕…',()=>sh.querySelector('.file').click()),button('浏览网盘字幕…',()=>void browse(s,null,true)));
        for(const [key,f] of [...s.local,...s.cloud])add(button(f.name,()=>void external(s,f.name,f.bytes,key).catch(e=>status(s,e.message)),s.selection===key));
        if(s.browsing){add(head('网盘目录'),button('返回视频所在目录',()=>void browse(s,null,true)),button('网盘根目录',()=>void browse(s,'0',true)));if(s.path.length)add(button('返回上一级',()=>void browse(s,s.path.pop())));if(s.matches.length){add(head('同名字幕'));for(const f of s.matches)add(button('★ '+f.file_name,()=>void loadCloud(s,f),s.selection==='cloud:'+f.fid));}for(const f of s.files){const dir=f.dir||f.file_type===0;add(button((dir?'📁 ':'')+f.file_name,()=>{if(dir){s.path.push(s.folder);void browse(s,f.fid);}else void loadCloud(s,f);},s.selection==='cloud:'+f.fid));}add(button('收起网盘目录',()=>{s.browsing=false;render();}));}
        add(sep());const line=document.createElement('div');line.className='settings';const label=document.createElement('span');label.textContent='偏移（秒）';const input=document.createElement('input');input.type='number';input.step='0.1';input.min='-120';input.max='120';input.value=s.offset;input.onchange=()=>{s.offset=Math.max(-120,Math.min(120,Number(input.value)||0));refreshCues(s);};line.append(label,input);add(line);const enc=document.createElement('div');enc.className='settings';const el=document.createElement('span');el.textContent='外挂编码';const select=document.createElement('select');for(const x of ['auto','utf-8','gb18030','utf-16le','utf-16be','big5']){const o=document.createElement('option');o.value=x;o.textContent=x;o.selected=x===s.encoding;select.append(o);}select.onchange=()=>{s.encoding=select.value;const f=s.local.get(s.selection)||s.cloud.get(s.selection);if(f)void external(s,f.name,f.bytes,s.selection).catch(e=>status(s,e.message));};enc.append(el,select);add(enc);sh.querySelector('.status').textContent=s.status;sh.querySelector('.trigger').textContent=s.selection?'字幕 ✓':'字幕';panel.scrollTop=scroll;fitPanel();}
    function place(s){const v=s.video,player=v.closest('.video-js')||v.parentElement,fs=document.fullscreenElement;if(!player||fs===v){if(host)host.hidden=true;return;}if(!host){host=makeHost();render();}host.hidden=false;
        // Prefer actual visible Video.js controls; otherwise find nearby custom controls by known Chinese labels.
        let bar=player.querySelector('.vjs-control-bar');if(!bar||!bar.getBoundingClientRect().height){const root=fs&&fs.contains(player)?fs:player.parentElement||player;const labels=[...root.querySelectorAll('button, [role="button"], span, div')].filter(e=>e.children.length===0&&/^(倍速|超清|高清|标清|原画|4K|音轨)$/.test(e.textContent.trim())&&e.getBoundingClientRect().height>0);const anchor=labels.find(e=>e.textContent.trim()==='倍速');if(anchor)bar=anchor.parentElement?.parentElement;}
        if(bar&&bar.getBoundingClientRect().height>0&&bar.getBoundingClientRect().width>100){host.style.cssText='position:relative;display:inline-flex;align-items:center;';if(host.parentElement!==bar){const before=bar.querySelector('.vjs-playback-rate,.vjs-fullscreen-control');bar.insertBefore(host,before?.parentElement===bar?before:null);}}
        else{const root=fs&&fs.contains(v)?fs:player;if(getComputedStyle(root).position==='static')root.style.position='relative';host.style.cssText='position:absolute;right:16px;bottom:48px;z-index:100;';if(host.parentElement!==root)root.append(host);}}
    function tick(){const v=chooseVideo();if(!v){if(session)init(null);return;}if(!session||session.video!==v||session.url!==src(v)||session.fid!==currentFid()){const old=session;const same=old&&old.fid&&old.fid===currentFid();const choice=same?old.selection:null;const externalFile=same&&(old.local.get(choice)||old.cloud.get(choice));init(v);if(same&&choice?.startsWith('embedded:'))void embedded(session,Number(choice.split(':')[1]));else if(externalFile){const s=session;(choice.startsWith('local:')?s.local:s.cloud).set(choice,externalFile);void external(s,externalFile.name,externalFile.bytes,choice).catch(e=>status(s,e.message));}}if(session){place(session);fitPanel();if(Date.now()>(session.retryAt||0))void loadWindow(session);}}
    document.addEventListener('fullscreenchange',tick);document.addEventListener('pointerdown',e=>{if(open&&host&&!e.composedPath().includes(host))setOpen(false);},true);window.addEventListener('hashchange',tick);GM_registerMenuCommand('字幕菜单 / 检测内嵌字幕',()=>{tick();setOpen(true);});GM_registerMenuCommand('关闭脚本字幕',()=>{if(session){stopSelection(session);status(session,'字幕已关闭');}});setInterval(tick,500);tick();
})();
