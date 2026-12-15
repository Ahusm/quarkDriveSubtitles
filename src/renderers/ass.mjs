import { assScaleFor } from '../core/style.mjs';
import { assFontNames, assDeclaredFonts, assFontReport, validateAssFontFiles } from '../core/ass-fonts.mjs';
import { MiB, assert, cancelled, log } from '../core/transport.mjs';
import { createIdbConnection, idbReq, runIdbTransaction } from '../storage/idb.mjs';
import { active, rootSession, selectedSlot } from '../browser/session-utils.mjs';
import { assLinkedBands, layoutLinked, viewState } from '../ui/style.mjs';
import { runtimeState } from '../browser/runtime.mjs';
import { render } from '../ui/menu.mjs';
import { convertAssDocument, scaleAssDocument } from '../core/conversion.mjs';

    // ---- Optional ASS/SSA original renderer ----
    // Keep the plain TextTrack alive as a fallback; never change raw bytes or
    // shared cache, and never let an asynchronous renderer outlive its slot.
    const ASS_CDN='https://cdnjs.cloudflare.com/ajax/libs/libass-wasm/4.1.0/js/';
    const ASS_FONT='https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@Sans2.004/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf';
    let assAssetsPromise=null, assAssetsAbort=null, assAssetStage='等待加载';
    // Fixed resource URLs only; never include media URLs, subtitle text or credentials.
    function assResourceName(url){return url.split('/').pop();}
    function assAssetStageSet(stage){assAssetStage=stage;updateAssStatus();}
    function assResourceCheck(bytes,url,limit){
        assert(bytes.byteLength>0&&bytes.byteLength<=limit,'资源为空或超过大小限制');
        if(url.endsWith('.wasm'))assert(bytes.length>=8&&bytes[0]===0&&bytes[1]===97&&bytes[2]===115&&bytes[3]===109,'不是有效的 WASM 文件');
        else if(url.endsWith('.otf'))assert(bytes.length>=4&&((bytes[0]===79&&bytes[1]===84&&bytes[2]===84&&bytes[3]===79)||(bytes[0]===0&&bytes[1]===1&&bytes[2]===0&&bytes[3]===0)),'不是有效的 OpenType 字体');
        else assert(!/^\s*</.test(new TextDecoder().decode(bytes.subarray(0,128))),'CDN 返回了网页而非脚本');
        return new Blob([bytes]);
    }
    const ASS_SCRIPT=ASS_CDN+'subtitles-octopus.js';
    const ASS_FILES=new Map([[ASS_CDN+'subtitles-octopus-worker.js',8*MiB],[ASS_CDN+'subtitles-octopus-worker.wasm',16*MiB],[ASS_FONT,24*MiB],[ASS_SCRIPT,8*MiB]]);
    const ASS_CACHE_DB='qds-ass-assets-v1', ASS_CACHE_TTL=90*86400000;
    let assDbPromise=null,assCacheEpoch=0,assCacheHits=0,assCacheMisses=0;
    // Lazy connection creation keeps resource-only test environments independent.
    function assDbOpen(){
        if(!assDbPromise) assDbPromise=createIdbConnection(ASS_CACHE_DB,db=>db.createObjectStore('assets',{keyPath:'url'}));
        return assDbPromise();
    }
    function assDbRun(mode,fn){return runIdbTransaction(assDbOpen,['assets'],mode,fn);}
    function assCacheRecordValid(x){return !!(x&&ASS_FILES.has(x.url)&&x.blob instanceof Blob&&x.blob.size>0&&x.blob.size<=ASS_FILES.get(x.url)&&Number.isFinite(x.at)&&Date.now()-x.at>=0&&Date.now()-x.at<ASS_CACHE_TTL&&typeof x.hash==='string'&&/^[a-f0-9]{64}$/.test(x.hash));}
    async function assDigest(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');}
    async function assCacheRead(url,limit){
        const epoch=assCacheEpoch,x=await assDbRun('readonly',store=>idbReq(store.get(url)));
        if(!x||epoch!==assCacheEpoch)return null;
        try{assert(assCacheRecordValid(x),'缓存已过期');assert(await assDigest(x.blob)===x.hash,'缓存校验失败');assResourceCheck(new Uint8Array(await x.blob.arrayBuffer()),url,limit);return epoch===assCacheEpoch?x.blob:null;}
        catch{return null;} // Invalid records are replaced by a successful download, not used.
    }
    async function assCacheWrite(url,blob,epoch){
        try{const hash=await assDigest(blob);if(epoch!==assCacheEpoch)return false;
            return !!await assDbRun('readwrite',async store=>{if(epoch!==assCacheEpoch)return false;for(const x of await idbReq(store.getAll()))if(!assCacheRecordValid(x))store.delete(x.url);if(epoch!==assCacheEpoch)return false;await idbReq(store.put({url,blob,hash,at:Date.now()}));return true;});
        }catch{return false;}
    }
    async function assCachedAsset(url,limit,signal){
        assert(ASS_FILES.get(url)===limit,'未知引擎资源');const epoch=assCacheEpoch;
        const cached=await assCacheRead(url,limit);if(signal.aborted)throw cancelled();
        if(cached){assCacheHits++;return cached;}
        assCacheMisses++;const blob=await fetchAssAsset(url,limit,signal);if(signal.aborted)throw cancelled();await assCacheWrite(url,blob,epoch);return blob;
    }
    async function assCacheStats(){return assDbRun('readwrite',async store=>{let bytes=0,count=0;for(const x of await idbReq(store.getAll())){if(!assCacheRecordValid(x)){store.delete(x.url);continue;}bytes+=x.blob.size;count++;}return {bytes,count};});}
    async function assCacheClear(){assCacheEpoch++;return !!await assDbRun('readwrite',async store=>{await idbReq(store.clear());return true;});}
    function assScriptLoad(url,signal,timeout=12000){return new Promise((resolve,reject)=>{
        if(signal.aborted)return reject(cancelled());const script=document.createElement('script');script.src=url;script.referrerPolicy='no-referrer';if(!url.startsWith('blob:'))script.crossOrigin='anonymous';
        let timer,done=false;const finish=err=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);script.onload=script.onerror=null;script.remove();err?reject(err):resolve();};
        const abort=()=>finish(cancelled());signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>finish(Error('ASS 主线程脚本加载超时')),timeout);
        script.onload=()=>finish();script.onerror=()=>finish(Error('ASS 主线程脚本加载失败'));(document.head||document.documentElement).append(script);
    });}
    function fetchAssViaGM(url,limit,signal){
        return new Promise((resolve,reject)=>{
            if(signal.aborted)return reject(cancelled());
            let req,done=false;
            const settle=(err,value)=>{if(done)return;done=true;signal.removeEventListener('abort',abort);err?reject(err):resolve(value);};
            const abort=()=>{settle(cancelled());req?.abort();};
            signal.addEventListener('abort',abort,{once:true});
            try{req=GM_xmlhttpRequest({method:'GET',url,anonymous:true,responseType:'arraybuffer',timeout:30000,
                onprogress:r=>{if(r.loaded>limit){settle(Error('资源超过大小限制'));req?.abort();}},
                onload:r=>{try{assert(r.status>=200&&r.status<300,`HTTP ${r.status}`);const actual=new URL(r.finalUrl||url);assert(actual.protocol==='https:'&&actual.host===new URL(url).host,'资源重定向至非预期域名');settle(null,assResourceCheck(new Uint8Array(r.response),url,limit));}catch(e){settle(e);}},
                onerror:()=>settle(Error('扩展网络请求失败')),ontimeout:()=>settle(Error('扩展请求超时')),onabort:()=>settle(cancelled())});}
            catch(e){settle(e);}
        });
    }
    async function fetchAssAsset(url,limit,signal) {
        // The userscript manager's anonymous request is a fallback for normal
        // browser CORS/network failures. Do not use the Quark media transport.
        let first;
        try{
            const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal});
            assert(response.ok,`HTTP ${response.status}`);
            if(response.url){const actual=new URL(response.url);assert(actual.protocol==='https:'&&actual.host===new URL(url).host,'资源重定向至非预期域名');}
            const reader=response.body?.getReader();
            if(!reader)return assResourceCheck(new Uint8Array(await response.arrayBuffer()),url,limit);
            const parts=[];let length=0;
            try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;assert(length<=limit,'资源超过大小限制');parts.push(value);}}
            finally{try{await reader.cancel();}catch{}reader.releaseLock();}
            return assResourceCheck(new Uint8Array(await new Blob(parts).arrayBuffer()),url,limit);
        }catch(e){first=e;}
        if(signal.aborted)throw Error(assResourceName(url)+'：下载超时或取消');
        try{return await fetchAssViaGM(url,limit,signal);}
        catch(e){throw Error(assResourceName(url)+'：网页请求 '+(first?.message||first)+'；扩展请求 '+(e?.message||e));}
    }
    function loadAssAssets() {
        if(assAssetsPromise)return assAssetsPromise;
        const ac=new AbortController();assAssetsAbort=ac;
        const pending=(async()=>{
            assert(typeof WebAssembly==='object'&&typeof Worker==='function','浏览器不支持 ASS 渲染引擎');
            const timer=setTimeout(()=>ac.abort(),75000),urls=[];
            assCacheHits=0;assCacheMisses=0;
            try{
                assAssetStageSet('读取引擎缓存 / 下载 Worker、WASM、字体');
                const [worker,wasm,font]=await Promise.all([
                    assCachedAsset(ASS_CDN+'subtitles-octopus-worker.js',8*MiB,ac.signal),
                    assCachedAsset(ASS_CDN+'subtitles-octopus-worker.wasm',16*MiB,ac.signal),
                    assCachedAsset(ASS_FONT,24*MiB,ac.signal)
                ]);
                const wasmUrl=URL.createObjectURL(wasm.slice(0,wasm.size,'application/wasm'));urls.push(wasmUrl);
                const fontUrl=URL.createObjectURL(font);urls.push(fontUrl);
                const prefix=`var Module={locateFile:function(p){return /\\.wasm(?:$|\\?)/.test(p)?${JSON.stringify(wasmUrl)}:${JSON.stringify(ASS_CDN)}+p;}};\n`;
                const workerUrl=URL.createObjectURL(new Blob([prefix,worker],{type:'text/javascript'}));urls.push(workerUrl);
                assAssetStageSet('加载主线程脚本');
                const page=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
                // Cache the pinned main script too, if the page permits blob script URLs.
                // Retain the beta.2-tested CDN script path as a CSP/compatibility fallback.
                try{
                    const main=await assCachedAsset(ASS_SCRIPT,8*MiB,ac.signal);
                    const mainUrl=URL.createObjectURL(main.slice(0,main.size,'text/javascript'));urls.push(mainUrl);
                    await assScriptLoad(mainUrl,ac.signal,5000);
                    assert(typeof page.SubtitlesOctopus==='function','主线程脚本未初始化');
                }catch(e){if(ac.signal.aborted)throw e;await assScriptLoad(ASS_SCRIPT,ac.signal);}
                assert(typeof page.SubtitlesOctopus==='function','ASS 引擎未正确初始化');
                assAssetStageSet(`资源已就绪 · 持久化命中 ${assCacheHits}/${assCacheHits+assCacheMisses}`);
                return {Octopus:page.SubtitlesOctopus,workerUrl,fontUrl,urls};
            }catch(e){for(const url of urls)URL.revokeObjectURL(url);throw e;}
            finally{clearTimeout(timer);ac.abort();}
        })().catch(e=>{if(assAssetsPromise===pending)assAssetsPromise=null;throw e;}).finally(()=>{if(assAssetsAbort===ac)assAssetsAbort=null;});
        assAssetsPromise=pending;return pending;
    }
    let assLocalFonts=[],assFontEpoch=0,assFontRevision=0;
    function localAssFontCount(){return assLocalFonts.length;}
    async function replaceLocalAssFonts(files){
        const epoch=++assFontEpoch;validateAssFontFiles(files);
        const next=[];
        try{
            for(const file of files){
                const bytes=new Uint8Array(await file.arrayBuffer());
                if(epoch!==assFontEpoch)throw cancelled();
                const names=assFontNames(bytes);
                next.push({names,url:URL.createObjectURL(file)});
            }
            if(epoch!==assFontEpoch)throw cancelled();
        }catch(e){for(const f of next)URL.revokeObjectURL(f.url);throw e;}
        const old=assLocalFonts;assLocalFonts=next;assFontRevision++;
        const root=runtimeState.session;
        try{if(root){for(const slot of [root,root.secondary]){disposeAss(slot);slot.assFailure=null;}reconcileAss(root);}}
        finally{for(const f of old)URL.revokeObjectURL(f.url);}
    }
    function releaseAssAssets(){assFontEpoch++;assFontRevision++;for(const f of assLocalFonts)URL.revokeObjectURL(f.url);assLocalFonts=[];const pending=assAssetsPromise;assAssetsPromise=null;assAssetsAbort?.abort();assAssetsAbort=null;pending?.then(x=>{for(const url of x.urls)URL.revokeObjectURL(url);},()=>{});}
    function assBlockReason(s){
        if(!s||!active(s))return '无活动视频';
        if(!viewState.prefs.assEffects)return '特效开关已关闭';
        if(!s.assText||!s.track)return '未选择 ASS / SSA 字幕';
        if(document.fullscreenElement===s.video)return '视频元素原生全屏：已回退文本';
        if(document.pictureInPictureElement===s.video)return '画中画：已回退文本';
        return '';
    }
    function assEligible(s){return !!(s&&!assBlockReason(s));}
    function assState(s){
        const why=assBlockReason(s);
        if(why)return {short:why,detail:why};
        if(s.assFailure)return {short:'特效加载失败 · 已回退',detail:s.assFailure};
        if(s.assRender?.ready){
            const a=s.assRender,report=a.fontReport,unknown=report?.unknown||[];
            const fontDetail=report?`；声明字体名称匹配 ${report.matched.length} 项，未确认 ${unknown.length} 项${report.truncated?'（已截断）':''}${unknown.length?'：'+unknown.slice(0,8).join('、'):''}。未确认名称可能由引擎回退；名称匹配不保证实际字形或渲染。`:'';
            return {short:unknown.length?'特效就绪 · 字体待确认 '+unknown.length:'特效引擎已就绪',detail:'Worker 已报告就绪；繁简模式：'+a.mode+'；字号：'+a.scale+'%'+fontDetail};
        }
        return {short:'特效加载中…',detail:s.assRender?.stage||assAssetStage};
    }
    function updateAssSettingsAvailability(){
        if(!runtimeState.host||!runtimeState.session)return;
        const slot=selectedSlot(runtimeState.session),slots=runtimeState.session.dualEnabled?[runtimeState.session,runtimeState.session.secondary]:[runtimeState.session];
        const ready=slots.filter(x=>x.assRender?.ready),hasNative=slots.some(x=>x.track&&!x.assRender?.ready);
        const nativeDisabled=ready.length>0&&!hasNative,hasAss=slots.some(x=>x.assText&&x.track);
        const linked=runtimeState.session.dualEnabled&&viewState.prefs.secondarySync&&runtimeState.session.track&&runtimeState.session.secondary.track;
        
        const available={
            ass:hasAss||localAssFontCount()>0,
            'ass-toggle':hasAss,
            encoding:slot.local.has(slot.selection)||slot.cloud.has(slot.selection),
            native:!nativeDisabled,
            layout:!slot.assRender?.ready||!!linked||!!slot.owner,
            position:!slot.assRender?.ready||!!linked,
            'scale-primary':slots.some(x=>!x.owner&&assEligible(x)&&x.assRender?.ready),
            'scale-secondary':slots.some(x=>!!x.owner&&assEligible(x)&&x.assRender?.ready)
        };
        for(const row of runtimeState.host.shadowRoot.querySelectorAll('[data-ass-control]')){
            const kind=row.dataset.assControl,hidden=available[kind]===false;
            // Hidden rows are already inaccessible. Never clear an independent
            // busy/disabled flag owned by an asynchronous operation.
            if(row.hidden!==hidden)row.hidden=hidden;
            const tip=kind==='native'&&ready.length?'仅影响普通文本字幕':kind.startsWith('scale-')?'独立调整此轨道的 ASS 字号，拖动时预览':'';
            if(row.title!==tip)row.title=tip;
        }
    }
    function updateAssStatus(){
        if(!runtimeState.host||!runtimeState.session)return;
        for(const e of runtimeState.host.shadowRoot.querySelectorAll('[data-ass-status]')){
            const slot=e.dataset.assStatus==='secondary'?runtimeState.session.secondary:e.dataset.assStatus==='primary'?runtimeState.session:selectedSlot(runtimeState.session);
            const x=assState(slot);e.hidden=!(slot?.assText&&slot.track);e.textContent=(runtimeState.session.dualEnabled?(slot?.owner?'副字幕：':'主字幕：'):'')+x.short+' · 查看诊断';e.title=x.detail;
        }
        updateAssSettingsAvailability();
    }
    function showAssDiagnostic(){
        const s=runtimeState.session,slots=s?.dualEnabled?[s,s.secondary]:[s];
        const text=['ASS 特效诊断',...slots.flatMap(slot=>{const x=assState(slot);return [(slot?.owner?'副字幕：':'主字幕：')+x.short,x.detail];}),'资源阶段：'+assAssetStage,'引擎缓存命中：'+assCacheHits+'/'+(assCacheHits+assCacheMisses),'双字幕：'+(s?.dualEnabled?'开启':'关闭'),'同步分区：'+(viewState.prefs.secondarySync?'开启':'关闭'),'繁简转换：'+viewState.prefs.conversion].join('\n');
        log(text);window.prompt('请复制诊断内容（不包含字幕正文或视频地址）',text);
    }
    function disposeAss(s,restore=true){
        const a=s?.assRender;if(!a)return;
        s.assRender=null;a.dead=true;clearTimeout(a.timeout);clearTimeout(a.scaleTimer);cancelAnimationFrame(a.frame);a.observer?.disconnect();for(const release of a.listeners||[])release();
        try{a.engine?.dispose();}catch(e){log('ASS dispose',e.message);}
        a.layer?.remove();
        if(restore&&s.track===a.track&&active(s))a.track.mode='showing';
        if(active(rootSession(s)))layoutLinked(s);
        updateAssStatus();
    }
    function assGeometry(v){
        const r=v.getBoundingClientRect(),css=getComputedStyle(v),vw=v.videoWidth,vh=v.videoHeight;
        let w=r.width,h=r.height;
        if(vw&&vh&&css.objectFit!=='fill'){
            const scale=css.objectFit==='cover'?Math.max(w/vw,h/vh):css.objectFit==='none'?1:Math.min(w/vw,h/vh,css.objectFit==='scale-down'?1:Infinity);
            w=vw*scale;h=vh*scale;
        }
        const position=css.objectPosition.split(/\s+/);
        const axis=(p,free)=>p?.endsWith('%')?free*parseFloat(p)/100:p?.endsWith('px')?parseFloat(p):p==='left'||p==='top'?0:p==='right'||p==='bottom'?free:free/2;
        const left=r.left+axis(position[0],r.width-w),top=r.top+axis(position[1],r.height-h);
        return {left,top,width:Math.max(1,Math.round(w)),height:Math.max(1,Math.round(h)),clip:r};
    }
    function assContainer(v){const fs=document.fullscreenElement;return fs&&fs!==v&&fs.contains(v)?fs:(v.closest('.video-js')||v.parentElement);}
    function syncAssGeometry(s,a,force=false){
        const v=s.video,container=assContainer(v);
        if(!container||container===v){disposeAss(s);return false;}
        if(a.layer.parentElement!==container){container.append(a.layer);a.box='';force=true;}
        const full=assGeometry(v),band=assLinkedBands(rootSession(s))?.[s.owner?'secondary':'primary'];
        let g=full;
        if(band){
            const areaH=full.height*(band.end-band.start)/100;
            const scale=Math.max(.001,Math.min(1,areaH/full.height));
            const width=Math.max(1,Math.floor(full.width*scale)),height=Math.max(1,Math.floor(full.height*scale));
            g={left:full.left+(full.width-width)*viewState.prefs.x/100,top:full.top+full.height*band.start/100+(areaH-height)/2,width,height};
        }
        const op=a.layer.offsetParent,origin=op?.getBoundingClientRect()||container.getBoundingClientRect();
        const sx=op?.offsetWidth?origin.width/op.offsetWidth:1,sy=op?.offsetHeight?origin.height/op.offsetHeight:1;
        const dx=sx>0?sx:1,dy=sy>0?sy:1;
        const left=(g.left-origin.left)/dx+(op?.scrollLeft||0)-(op?.clientLeft||0),top=(g.top-origin.top)/dy+(op?.scrollTop||0)-(op?.clientTop||0);
        const clip=full.clip,clipPath=`inset(${Math.max(0,clip.top-g.top)/dy}px ${Math.max(0,g.left+g.width-clip.right)/dx}px ${Math.max(0,g.top+g.height-clip.bottom)/dy}px ${Math.max(0,clip.left-g.left)/dx}px)`;
        const boxKey=[left,top,g.width/dx,g.height/dy,clipPath].join(':');
        if(boxKey!==a.box){Object.assign(a.layer.style,{left:left+'px',top:top+'px',width:g.width/dx+'px',height:g.height/dy+'px',clipPath});a.box=boxKey;}
        // Preserve the authored aspect ratio; cap pixel workload in fullscreen.
        // Stable linked dual ASS regions are smaller than the video. Use up to
        // 2x their CSS pixels, without exceeding the existing full-frame cap.
        // Mixed ASS/native bands can vary per cue; keep those resolutions stable.
        const root=rootSession(s),dualBand=band&&root.assRender?.ready&&root.secondary.assRender?.ready;
        const density=Math.max(1.5,Math.min(2,window.devicePixelRatio||1));
        const scale=Math.min(1,1080/full.height,1920/full.width,dualBand?density*g.height/full.height:1),w=Math.max(1,Math.round(full.width*scale)),h=Math.max(1,Math.round(full.height*scale));
        const key=w+':'+h;
        if(key!==a.size){a.engine.resize(w,h,0,0);Object.assign(a.canvas.style,{width:'100%',height:'100%',left:'0',top:'0'});a.size=key;force=true;}
        a.geometryAt=performance.now();
        return force;
    }
    function syncAssFrame(s,a,force=false){
        if(a.dead||s.assRender!==a)return;
        if(!assEligible(s)){disposeAss(s);return;}
        if(!a.ready)return;
        const v=s.video;
        if(force||!Number.isFinite(a.geometryAt)||performance.now()-a.geometryAt>=250){
            force=syncAssGeometry(s,a,force)||force;
            if(a.dead)return;
        }
        const clock=v.currentTime-s.offset,t=Math.max(0,Number.isFinite(clock)?clock:0),rate=v.playbackRate||1;
        const paused=!!(v.paused||v.seeking||v.ended||a.buffering||v.readyState<2||clock<0);
        if(a.rate!==rate){a.engine.setRate?.(rate);a.rate=rate;force=true;}
        if(a.paused!==paused){a.engine.setIsPaused?.(paused,t);a.paused=paused;force=true;}
        if(force||a.time!==t){a.engine.setCurrentTime(t);a.time=t;}
        a.layer.style.visibility=clock<0?'hidden':'visible';
    }
    function bindAssClock(s,a,failed){
        a.listeners=[];
        const bind=(target,type,fn)=>{target.addEventListener(type,fn);a.listeners.push(()=>target.removeEventListener(type,fn));};
        const sync=event=>{try{if(event.type==='waiting'||event.type==='stalled'&&s.video.readyState<3)a.buffering=true;else if(['playing','play','seeked','canplay'].includes(event.type))a.buffering=false;syncAssFrame(s,a,true);}catch(e){failed(e);}};
        for(const type of ['play','playing','pause','waiting','stalled','canplay','seeking','seeked','ratechange','timeupdate','loadedmetadata','resize','ended'])bind(s.video,type,sync);
        for(const type of ['enterpictureinpicture','leavepictureinpicture'])bind(s.video,type,()=>reconcileAss(s));
        bind(document,'fullscreenchange',sync);bind(document,'visibilitychange',sync);bind(window,'resize',sync);
        if(typeof ResizeObserver==='function'){a.observer=new ResizeObserver(()=>{try{syncAssFrame(s,a,true);}catch(e){failed(e);}});a.observer.observe(s.video);}
    }
    function reconcileAss(s){
        const root=rootSession(s);if(!root)return;
        reconcileAssSlot(root);
        if(root.dualEnabled)reconcileAssSlot(root.secondary);
        else disposeAss(root.secondary);
    }
    function reconcileAssSlot(s){
        if(!assEligible(s)){disposeAss(s);updateAssStatus();return;}
        const mode=viewState.prefs.conversion,scale=assScaleFor(viewState.prefs,!!s.owner);
        const existing=s.assRender;
        // Keep the ready worker and fonts alive while dragging. Coalesce input
        // to at most one document update per 100 ms; read the latest preference.
        if(existing?.ready&&existing.mode===mode&&typeof existing.engine.setTrack==='function'){
            if(existing.scale!==scale&&!existing.scaleTimer)existing.scaleTimer=setTimeout(()=>{
                existing.scaleTimer=0;
                if(s.assRender!==existing||existing.dead||!assEligible(s)||viewState.prefs.conversion!==existing.mode)return;
                const latest=assScaleFor(viewState.prefs,!!s.owner);
                if(latest===existing.scale)return;
                try{
                    existing.engine.setTrack(scaleAssDocument(convertAssDocument(s.assText,mode),latest));
                    existing.scale=s.assFontScale=latest;
                    syncAssFrame(s,existing,true);updateAssStatus();
                }catch(e){
                    // A rejected track update can safely use the original init path.
                    disposeAss(s);s.assFailure=null;reconcileAssSlot(s);
                }
            },100);
            return;
        }
        if(s.assConversionMode!==mode||s.assFontScale!==scale){disposeAss(s);s.assFailure=null;s.assConversionMode=mode;s.assFontScale=scale;}
        if(s.assFailure||s.assRender)return;
        const a={track:s.track,mode,scale,fontRevision:assFontRevision,dead:false,ready:false,frame:0,time:-1,size:''};s.assRender=a;
        const valid=()=>s.assRender===a&&!a.dead&&s.track===a.track&&a.fontRevision===assFontRevision&&viewState.prefs.conversion===a.mode&&(a.ready||assScaleFor(viewState.prefs,!!s.owner)===a.scale)&&assEligible(s);
        const failed=err=>{
            if(!valid())return;
            s.assFailure=(a.stage||assAssetStage)+'：'+String(err?.message||err?.type||err||'ASS 引擎初始化失败');disposeAss(s);log('ASS 原始特效回退：',s.assFailure);updateAssStatus();
            if(runtimeState.open&&viewState.menuPage==='external')render();
        };
        a.timeout=setTimeout(()=>failed(Error('ASS 渲染初始化超时')),90000);updateAssStatus();
        loadAssAssets().then(({Octopus,workerUrl,fontUrl})=>{
            if(!valid())return;
            a.stage='处理 ASS 字幕正文';updateAssStatus();
            const content=scaleAssDocument(convertAssDocument(s.assText,a.mode),a.scale);
            if(s.assFontDeclaration?.text!==s.assText)s.assFontDeclaration={text:s.assText,declared:assDeclaredFonts(s.assText)};
            a.fontReport=assFontReport(s.assFontDeclaration.declared,assLocalFonts.flatMap(f=>f.names));
            if(!valid())return;
            a.stage='创建 Worker / 初始化 libass';updateAssStatus();
            const layer=document.createElement('div'),canvas=document.createElement('canvas');
            const initial=assGeometry(s.video),initialScale=Math.min(1,1080/initial.height,1920/initial.width);canvas.width=Math.max(1,Math.round(initial.width*initialScale));canvas.height=Math.max(1,Math.round(initial.height*initialScale));
            layer.className='qds-ass-overlay';layer.dataset.slot=s.owner?'secondary':'primary';layer.style.cssText='position:absolute;pointer-events:none;z-index:2;overflow:hidden;visibility:hidden;';
            canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';layer.append(canvas);a.layer=layer;a.canvas=canvas;
            const container=assContainer(s.video);assert(container,'播放器容器不可用');container.append(layer);
            a.engine=new Octopus({canvas,subContent:content,workerUrl,fallbackFont:fontUrl,fonts:assLocalFonts.map(f=>f.url),renderMode:'wasm-blend',targetFps:24,libassMemoryLimit:64,libassGlyphLimit:32,maxRenderHeight:1080,
                onReady:()=>queueMicrotask(()=>{if(!valid())return;try{a.ready=true;syncAssFrame(s,a,true);if(!valid())return;clearTimeout(a.timeout);a.track.mode='hidden';a.stage='渲染中';bindAssClock(s,a,failed);layoutLinked(s);updateAssStatus();
                    let last=0;const frame=now=>{if(!valid())return;try{if(now-last>=40){syncAssFrame(s,a);last=now;}if(valid())a.frame=requestAnimationFrame(frame);}catch(e){failed(e);}};a.frame=requestAnimationFrame(frame);
                    if(runtimeState.open&&viewState.menuPage==='external')render();}catch(e){failed(e);}}),onError:err=>queueMicrotask(()=>failed(err))});
        }).catch(failed);
    }

export { localAssFontCount, replaceLocalAssFonts, disposeAss, updateAssStatus, syncAssFrame, reconcileAss, showAssDiagnostic, assCacheStats, assCacheClear, assEligible, releaseAssAssets };
