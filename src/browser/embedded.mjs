import { embeddedCodecSupported } from '../core/identity.mjs';
import { active, ensure, rootSession, status, title } from './session-utils.mjs';
import { assetKey, diskDrop, diskFence, diskEpoch, diskGet, diskPut, windowKey } from '../storage/subtitle-cache.mjs';
import { progressEnd, progressRetry, progressStart, progressUpdate } from '../ui/progress.mjs';
import { WINDOW, assert, cancelled, readRange, validHost } from '../core/transport.mjs';
import { compactMoov, indexTrack, parseMetadata, readMoov, storeMoov, unpackMoov } from '../parsers/mp4.mjs';
import { viewState } from '../ui/style.mjs';
import { render } from '../ui/menu.mjs';
import { cancelAuto, remember } from './choice-controller.mjs';
import { activate, append } from '../renderers/native.mjs';
import { trackIdentity } from '../storage/choices.mjs';
import { validFid } from '../core/identity.mjs';
import { mergeWindow, preloadWindows, windowEntries } from '../core/timeline.mjs';
import { extract } from '../services/extraction.mjs';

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
                    const [fence,head] = await Promise.all([diskFence(),readRange(source,0,15,()=>active(s))]);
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
                                    void storeMoov(cacheKey, compact, cacheEpoch, fence);
                            }
                            catch (e) {
                                ensure(s);
                                if (cacheEpoch === diskEpoch)
                                    await diskDrop(cacheKey, fence);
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
                            void storeMoov(s.diskAsset + ':moov', compact, cacheEpoch, fence);
                    }
                    ensure(s);
                    status(s, s.meta.tracks.length ? `检测到 ${s.meta.tracks.length} 条内嵌字幕${s.diskHit ? '（缓存）' : ''}` : '未找到内嵌字幕');
                    if (['export','cache','cacheManage'].includes(viewState.menuPage)) render();
                    return s.meta;
                }
                finally {
                    progressEnd(s, 'metadata', token);
                }
            })().catch(e => { s.metaPromise = null; if (active(s)) {
                s.metaError = e.message;
                status(s, `内嵌字幕检测失败：${e.message}（可手动重试）`);
                if(['export','cache','cacheManage'].includes(viewState.menuPage))render();
            } throw e; });
        }
        return s.metaPromise;
    }
    async function embedded(s, id, manual = true) { if (!active(s))
        return; if (manual) {
        s.localImport?.abort();
        s.cloudLoad?.abort();
        cancelAuto(s);
    } let intent = ++s.intent; try {
        const m = await metadata(s);
        ensure(s);
        if (intent !== s.intent)
            return;
        const t = m.tracks.find(x => x.id === id);
        assert(t && embeddedCodecSupported(t.codec), '此字幕格式暂不支持');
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
        const duration=Number.isFinite(s.video.duration)?Math.max(0,s.video.duration-s.offset):Infinity;
        const prime=(force&&!s.ready.size&&!s.task)||(s.loadingPrime&&s.loadingOrigin===win);
        const desired=preloadWindows(at,s.video.playbackRate,s.rangeLatency,{paused:s.video.paused,prime,duration});
        const missing = desired.filter(x => !s.ready.has(x) && !s.failedWindows?.has(x));
        if (s.task) {
            // Drop stale speculative work on seek or changed demand, but do
            // not abort a useful current-window request just to extend horizon.
            const current=s.loadingWindow;
            if ((current!=null&&!desired.includes(current)) || (missing.includes(win)&&current!=null&&current!==win)) {
                s.queued=missing.length>0;s.windowAbort?.abort();
            }
            return;
        }
        if (!missing.length)return;
        const ac = new AbortController();
        s.windowAbort = ac;
        s.loading = missing;s.loadingWindow=missing[0];s.loadingOrigin=win;s.loadingPrime=prime;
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
            const fence = await diskFence();
            for (const n of missing) {
                failedWindow = n;s.loadingWindow=n;
                const now=Math.max(0,s.video.currentTime-s.offset),nowWin=Math.floor(now/WINDOW);
                const stillNeeded=preloadWindows(now,s.video.playbackRate,s.rangeLatency,{paused:s.video.paused,prime:s.loadingPrime&&s.loadingOrigin===nowWin,duration});
                if(!stillNeeded.includes(n)){s.queued=true;break;}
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
                    await extract({ url: s.url, schedulerScope: rootSession(s), priority:n===Math.floor(Math.max(0,s.video.currentTime-s.offset)/WINDOW)?'playback':'background', signal: ac.signal, version: s.mediaVersion, onRetry: (id, event) => progressRetry(s, 'selection', token, id, event) }, idx, n * WINDOW, (n + 1) * WINDOW, cache, (done, total) => { if (!active(s) || s.job !== job || ac.signal.aborted || !total)
                        return; if (!token)
                        token = progressStart(s, 'selection', '正在加载字幕', 'embedded'); progressUpdate(s, 'selection', token, `正在加载字幕（${missing.indexOf(n) + 1}/${missing.length} 段） · ${done}/${total} 请求`, done, total); }, { at: Math.max(n * WINDOW, s.video.currentTime - s.offset), onRangeTiming:ms=>{if(!ac.signal.aborted)s.rangeLatency=Math.min(15000,.75*(s.rangeLatency??1000)+.25*ms);}, onBatch: batch => { if (active(s) && s.job === job && !ac.signal.aborted)
                            append(s, batch); } });
                }
                finally {
                    if (diskKey && cacheEpoch === diskEpoch) {
                        const entries = windowEntries(idx, n, cache);
                        if (entries.length > before)
                            void diskPut(diskKey, entries, new TextEncoder().encode(JSON.stringify(entries)).length + 256, cacheEpoch, fence);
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
                s.loading = null;s.loadingWindow=null;s.loadingOrigin=null;s.loadingPrime=false;
                if (s.queued && active(s) && s.job === job) {
                    s.queued = null;
                    void loadWindow(s);
                }
            }
        }
    }
    function retryWindow(s) { if (!active(s) || !s.selection?.startsWith('embedded:'))
        return; s.failedWindows?.clear(); status(s, '正在重试字幕加载…'); if (s.task) {
        s.queued = true;
        s.windowAbort?.abort();
    }
    else
        void loadWindow(s, true); }

export { metadata, embedded, loadWindow, retryWindow };
