import { active, ensure, rootSession, status, title } from './session-utils.mjs';
import { assetKey, diskDrop, diskEpoch, diskGet, diskPut, windowKey } from '../storage/subtitle-cache.mjs';
import { progressEnd, progressRetry, progressStart, progressUpdate } from '../ui/progress.mjs';
import { WINDOW, assert, cancelled, readRange, validHost } from '../core/transport.mjs';
import { compactMoov, indexTrack, parseMetadata, readMoov, storeMoov, unpackMoov } from '../parsers/mp4.mjs';
import { viewState } from '../ui/style.mjs';
import { render } from '../ui/menu.mjs';
import { cancelAuto, remember } from './choice-controller.mjs';
import { activate, append } from '../renderers/native.mjs';
import { trackIdentity } from '../storage/choices.mjs';
import { validFid } from '../core/identity.mjs';
import { mergeWindow, windowEntries } from '../core/timeline.mjs';
import { extract } from '../services/extraction.mjs';
import { runtimeState } from './runtime.mjs';
import { api } from '../services/quark.mjs';
import { collectSrt, collectTrackSamples, exportFilename } from '../services/export.mjs';

    // ---- 12. Embedded subtitle loading ----
    async function metadata(s) {
        s = rootSession(s);
        ensure(s);
        if (s.meta)
            return s.meta;
        if (!s.metaPromise) {
            s.metaError = null;
            const cacheEpoch = diskEpoch;
            s.metaPromise = (async () => {
                status(s, '正在读取内嵌字幕索引…');
                const token = progressStart(s, 'metadata', '正在定位字幕索引…');
                try {
                    assert(validHost(s.url), '当前播放源不是支持的 HTTP MP4');
                    const source = { url: s.url, signal: s.life.signal, onRetry: (id, event) => progressRetry(s, 'metadata', token, id, event) };
                    let version = null;
                    source.onRangeInfo = info => { version = info; };
                    const head = await readRange(source, 0, 15, () => active(s));
                    delete source.onRangeInfo;
                    ensure(s);
                    const key = await assetKey(s.fid, s.url, version);
                    ensure(s);
                    if (/^"[^"\r\n]+"$/.test(version?.etag || '') && Number.isSafeInteger(version.total)) {
                        s.mediaVersion = version;
                        source.version = version;
                    }
                    if (key) s.diskAsset = key;
                    if (s.diskAsset && cacheEpoch === diskEpoch) {
                        const cacheKey = s.diskAsset + ':moov', hit = await diskGet(cacheKey);
                        ensure(s);
                        if (hit !== null) {
                            try {
                                const buffer = await unpackMoov(hit);
                                ensure(s);
                                const parsed = parseMetadata(new DataView(buffer)), compact = compactMoov(parsed);
                                s.meta = compact.byteLength < buffer.byteLength ? parseMetadata(new DataView(compact)) : parsed;
                                s.diskHit = true;
                                if (compact.byteLength < buffer.byteLength || (hit instanceof ArrayBuffer && typeof CompressionStream === 'function' && typeof DecompressionStream === 'function' && compact.byteLength >= 1024))
                                    void storeMoov(cacheKey, compact, cacheEpoch);
                            }
                            catch (e) {
                                ensure(s);
                                if (cacheEpoch === diskEpoch)
                                    await diskDrop(cacheKey);
                            }
                        }
                    }
                    if (!s.meta) {
                        const { v } = await readMoov(source, () => active(s), (done, total) => progressUpdate(s, 'metadata', token, '正在读取字幕索引', done, total), head);
                        ensure(s);
                        progressUpdate(s, 'metadata', token, '正在解析字幕索引…', 0, null);
                        const parsed = parseMetadata(v);
                        const compact = compactMoov(parsed);
                        s.meta = parseMetadata(new DataView(compact));
                        if (s.diskAsset)
                            void storeMoov(s.diskAsset + ':moov', compact, cacheEpoch);
                    }
                    ensure(s);
                    status(s, s.meta.tracks.length ? `检测到 ${s.meta.tracks.length} 条内嵌字幕${s.diskHit ? '（缓存）' : ''}` : '未找到内嵌字幕');
                    if (['export','cache'].includes(viewState.menuPage)) render();
                    return s.meta;
                }
                finally {
                    progressEnd(s, 'metadata', token);
                }
            })().catch(e => { s.metaPromise = null; if (active(s)) {
                s.metaError = e.message;
                status(s, `内嵌字幕检测失败：${e.message}（可手动重试）`);
                if(['export','cache'].includes(viewState.menuPage))render();
            } throw e; });
        }
        return s.metaPromise;
    }
    async function embedded(s, id, manual = true) { if (!active(s))
        return; if (manual) {
        s.localImport?.abort();
        cancelAuto(s);
    } let intent = ++s.intent; try {
        const m = await metadata(s);
        ensure(s);
        if (intent !== s.intent)
            return;
        const t = m.tracks.find(x => x.id === id);
        assert(t && t.codec === 'tx3g', '此字幕格式暂不支持');
        if (!s.indexes.has(id))
            s.indexes.set(id, indexTrack(m, t));
        try{activate(s, `embedded:${id}`, title(t), t.language);}finally{intent=s.intent;}
        s.embeddedId = id;
        if (manual)
            remember(s, { kind: 'embedded', track: trackIdentity(t) });
        await loadWindow(s, true);
    }
    catch (e) {
        if (active(s) && s.intent === intent)
            status(s, e.message);
    } }
    async function loadWindow(s, force = false) {
        if (!active(s) || !s.selection?.startsWith('embedded:') || !s.job)
            return;
        const job = s.job, cacheEpoch = diskEpoch;
        const idx = s.indexes.get(s.embeddedId);
        if (!idx)
            return;
        const at = Math.max(0, s.video.currentTime - s.offset), win = Math.floor(at / WINDOW);
        const desired = [win];
        if (at % WINDOW >= WINDOW - 25 || force)
            desired.push(win + 1);
        const missing = desired.filter(x => !s.ready.has(x) && !s.failedWindows?.has(x));
        if (!missing.length)
            return;
        if (s.task) {
            if (force && !desired.every(x => s.loading?.includes(x))) {
                s.queued = true;
                s.windowAbort?.abort();
            }
            return;
        }
        const ac = new AbortController();
        s.windowAbort = ac;
        s.loading = missing;
        const relay = () => ac.abort();
        job.signal.addEventListener('abort', relay, { once: true });
        s.task = ac;
        const id = s.embeddedId;
        let cache = s.raw.get(id);
        if (!cache) {
            cache = new Map();
            s.raw.set(id, cache);
        }
        let token = null, failedWindow = null;
        try {
            for (const n of missing) {
                failedWindow = n;
                if (ac.signal.aborted)
                    throw cancelled();
                const diskKey = s.diskAsset && cacheEpoch === diskEpoch ? windowKey(s.diskAsset, id, n) : null;
                let before = 0;
                if (diskKey) {
                    const saved = await diskGet(diskKey);
                    if (!active(s) || s.job !== job || ac.signal.aborted)
                        return;
                    const persisted = new Map();
                    mergeWindow(idx, n, persisted, saved);
                    before = persisted.size;
                    for (const [k,v] of persisted) if (!cache.has(k)) cache.set(k,v);
                }
                try {
                    await extract({ url: s.url, signal: ac.signal, version: s.mediaVersion, onRetry: (id, event) => progressRetry(s, 'selection', token, id, event) }, idx, n * WINDOW, (n + 1) * WINDOW, cache, (done, total) => { if (!active(s) || s.job !== job || ac.signal.aborted || !total)
                        return; if (!token)
                        token = progressStart(s, 'selection', '正在加载字幕', 'embedded'); progressUpdate(s, 'selection', token, `正在加载字幕（${missing.indexOf(n) + 1}/${missing.length} 段） · ${done}/${total} 请求`, done, total); }, { at: Math.max(n * WINDOW, s.video.currentTime - s.offset), onBatch: batch => { if (active(s) && s.job === job && !ac.signal.aborted)
                            append(s, batch); } });
                }
                finally {
                    if (diskKey && cacheEpoch === diskEpoch) {
                        const entries = windowEntries(idx, n, cache);
                        if (entries.length > before)
                            void diskPut(diskKey, entries, new TextEncoder().encode(JSON.stringify(entries)).length + 256, cacheEpoch);
                    }
                }
                if (!active(s) || s.job !== job || ac.signal.aborted)
                    return;
                s.ready.add(n);
                s.failedWindows?.delete(n);
            }
            if (!s.failedWindows?.size)
                status(s, `${title(s.meta.tracks.find(x => x.id === id))} · 已加载 ${s.cueKeys.size} 条`);
        }
        catch (e) {
            if (active(s) && s.job === job && !ac.signal.aborted) {
                s.failedWindows ??= new Map();
                s.failedWindows.set(failedWindow, e.message);
                status(s, `字幕加载失败：${e.message}（可手动重试，已加载字幕保留）`);
            }
        }
        finally {
            if (token)
                progressEnd(s, 'selection', token);
            job.signal.removeEventListener('abort', relay);
            if (s.task === ac) {
                s.task = null;
                s.loading = null;
                if (s.queued && active(s) && s.job === job) {
                    s.queued = null;
                    void loadWindow(s, true);
                }
            }
        }
    }
    // Export belongs to the root playback session, not a selected subtitle slot.
    function exportEntryLabel(job) { return job&&job.kind!=='cache'?`导出字幕（${job.percent??0}%） ›`:'导出字幕 ›'; }
    function exportStatus(root) {
        if (!root || runtimeState.session!==root || !runtimeState.host) return;
        const job=root.exportJob, sh=runtimeState.host.shadowRoot;
        const tools=sh.querySelector('[data-tools-entry]');if(tools)tools.textContent=job?`字幕工具（${job.percent??0}%） ›`:'字幕工具 ›';
        const entry=sh.querySelector('[data-export-entry]');if(entry)entry.textContent=exportEntryLabel(job);
        const cacheEntry=sh.querySelector('[data-cache-entry]');if(cacheEntry)cacheEntry.textContent=cacheEntryLabel(job);
        const cacheIndicator=sh.querySelector('[data-cache-status]');if(cacheIndicator){cacheIndicator.textContent=job?job.label:root.cacheResult||'选择需要预缓存的内嵌字幕';cacheIndicator.title=cacheIndicator.textContent;}
        const cacheCancel=sh.querySelector('[data-cache-cancel]');if(cacheCancel)cacheCancel.disabled=job?.kind!=='cache'||job.ac.signal.aborted;
        for(const row of sh.querySelectorAll('[data-cache-action]'))row.disabled=!!job||row.dataset.supported!=='true';
        const indicator=sh.querySelector('[data-export-status]');
        if (indicator) { indicator.textContent=job ? job.label : root.exportResult || '选择内嵌字幕轨道'; indicator.title=indicator.textContent; }
        const cancel=sh.querySelector('[data-export-cancel]'); if(cancel) cancel.disabled=!job || job.kind==='cache' || job.ac.signal.aborted;
        const conversion=sh.querySelector('[data-export-conversion]');if(conversion)conversion.disabled=!!job;
        for(const row of sh.querySelectorAll('[data-export-track-id]')) row.disabled=!!job || row.dataset.supported!=='true';
    }
    function cacheEntryLabel(job){return job?.kind==='cache'?`预缓存字幕（${job.percent??0}%） ›`:'预缓存字幕 ›';}
    function saveSrtFile(text, name) {
        const url=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'application/x-subrip;charset=utf-8'}));
        const a=document.createElement('a');a.href=url;a.download=name;a.hidden=true;
        try { document.body.append(a);a.click(); } finally { a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000); }
    }
    async function runTrackJob(s,id,kind) {
        const root=rootSession(s);
        if(!active(root)||root.exportJob)return;
        const ac=new AbortController(), job={ac,kind,label:'正在读取字幕索引…',percent:0,conversion:root.exportConversion||'original'};
        const caching=kind==='cache',action=caching?'缓存':'导出',resultKey=caching?'cacheResult':'exportResult';
        const cacheEpoch=diskEpoch;
        root.exportJob=job;root[resultKey]='';exportStatus(root);
        const valid=()=>active(root)&&root.exportJob===job&&!ac.signal.aborted;
        const check=()=>assert(valid(),action+'已取消或播放源已变化');
        try {
            const m=await metadata(root);check();
            const t=m.tracks.find(x=>x.id===id);assert(t?.codec==='tx3g','此字幕格式暂不支持导出');
            if(!root.indexes.has(id))root.indexes.set(id,indexTrack(m,t));
            let name=root.fileInfo?.file_name;
            if(!caching && !name && validFid(root.fid)) {
                try { name=(await api('/file/info',{fid:root.fid,_fetch_full_path:0},ac.signal)).data?.file_name; }catch{} check();
            }
            let lastPercent=-1, retrying=new Map();
            const show=(done,total)=>{if(!valid())return;const pct=total?Math.min(99,Math.floor(done/total*100)):0;
                if(pct!==lastPercent||retrying.size){lastPercent=pct;job.percent=pct;job.label=retrying.size?`${action}重试中 · ${pct}%`:`正在${action} · ${pct}%`;exportStatus(root);}};
            const key=n=>root.diskAsset&&cacheEpoch===diskEpoch?windowKey(root.diskAsset,id,n):null;
            let persisted=true;
            const result=await (caching?collectTrackSamples:collectSrt)({url:root.url,signal:ac.signal,version:root.mediaVersion,onRetry:(rid,event)=>{if(event)retrying.set(rid,event);else retrying.delete(rid);lastPercent=-1;show(job.done||0,job.total||1);}},root.indexes.get(id),{
                playbackCache:root.raw.get(id),valid,conversion:job.conversion,
                getWindow:async n=>{const k=key(n);return k?diskGet(k):null;},
                putWindow:async(n,entries)=>{const k=key(n);if(k&&valid()){if(!await diskPut(k,entries,new TextEncoder().encode(JSON.stringify(entries)).length+256,cacheEpoch))persisted=false;}else persisted=false;},
                onProgress:(done,total)=>{job.done=done;job.total=total;show(done,total);}
            });
            check();
            // Publish raw samples only after a successful full export, retaining
            // the same Map object if playback is currently using the track.
            let cache=root.raw.get(id);if(!cache){cache=new Map();root.raw.set(id,cache);}
            for(const [k,v] of result.raw)if(!cache.has(k))cache.set(k,v);
            if(caching){root.cacheResult= root.diskAsset&&persisted&&cacheEpoch===diskEpoch?'预缓存完成 · 持久化状态以轨道检测为准':'预缓存完成 · 仅保证本次会话内存可用';return;}
            job.percent=100;job.label='正在保存 · 100%';exportStatus(root);
            const filename=exportFilename(name||`video-${root.fid||'subtitle'}`,t);
            saveSrtFile(result.text,job.conversion==='original'?filename:filename.replace(/\.srt$/,job.conversion==='simplified'?'.zh-CN.srt':'.zh-TW.srt'));
            root.exportResult=`已导出 ${result.count} 条字幕`;
        } catch(e) {
            if(runtimeState.session===root)root[resultKey]=ac.signal.aborted?action+'已取消':`${action}失败：${e.message}`;
        } finally {
            if(root.exportJob===job)root.exportJob=null;
            exportStatus(root);
        }
    }
    function exportEmbedded(s,id){return runTrackJob(s,id,'export');}
    function prefetchEmbedded(s,id){return runTrackJob(s,id,'cache');}
    function retryWindow(s) { if (!active(s) || !s.selection?.startsWith('embedded:'))
        return; s.failedWindows?.clear(); status(s, '正在重试字幕加载…'); if (s.task) {
        s.queued = true;
        s.windowAbort?.abort();
    }
    else
        void loadWindow(s, true); }

export { metadata, embedded, loadWindow, exportEntryLabel, cacheEntryLabel, exportStatus, exportEmbedded, prefetchEmbedded, retryWindow };
