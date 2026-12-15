// ==UserScript==
// @name         夸克网盘网页字幕增强
// @namespace    local.quark.drive.subtitles
// @version      0.4.0
// @description  原播放器内嵌 tx3g 字幕、外挂字幕、网盘字幕选择、同目录匹配、双字幕、高级样式、SRT 导出及 ASS 原始特效
// @match        https://pan.quark.cn/*
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      quark.cn
// @connect      cdnjs.cloudflare.com
// @connect      cdn.jsdelivr.net
// @require      https://cdn.jsdelivr.net/npm/opencc-js@1.4.2/dist/umd/full.js
// @run-at       document-idle
// ==/UserScript==
(() => {
    'use strict';
    // ---- 01. Shared limits and transport ----
    const MiB = 1048576, MAX_META = 32 * MiB, WINDOW = 60, MAX_SUB = 8 * MiB;
    const assert = (ok, msg) => { if (!ok)
        throw Error(msg); };
    const log = (...a) => console.log('[夸克字幕]', ...a);
    const cancelled = () => Error('操作已取消');
    const validHost = url => { const u = new URL(url); return u.protocol === 'https:' && (u.hostname === 'quark.cn' || u.hostname.endsWith('.quark.cn')); };
    // Only retry transient transport / HTTP failures, never cancellation or invalid data.
    const transientStatus = n => [408, 425, 429, 500, 502, 503, 504].includes(n);
    function httpError(n, headers = '') {
        const e = Error(`HTTP ${n}`);
        e.retryable = transientStatus(n);
        const value = headers?.match(/^retry-after:\s*([^\r\n]+)/im)?.[1]?.trim();
        if (value) {
            const t = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
            if (Number.isFinite(t))
                e.retryAfter = Math.max(0, t);
        }
        e.httpStatus = n;
        return e;
    }
    function networkError(msg) { const e = Error(msg); e.retryable = true; return e; }
    function waitRetry(ms, signal) {
        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(cancelled());
                return;
            }
            let timer;
            const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(cancelled()); };
            signal?.addEventListener('abort', abort, { once: true });
            timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
        });
    }
    async function request(url, opts = {}) {
        const id = Symbol('request'), max = (opts.method == null || opts.method === 'GET' || opts.retryReadOnly === true) ? 2 : 0;
        let retrying = false;
        try {
            for (let i = 0;; i++) {
                if (opts.signal?.aborted)
                    throw cancelled();
                try {
                    return await requestOnce(url, opts);
                }
                catch (e) {
                    if (opts.signal?.aborted)
                        throw cancelled();
                    if (!e.retryable || i >= max)
                        throw e;
                    // Do not violate a long server-requested cooldown by capping it downwards.
                    const delay = Math.max(e.retryAfter || 0, (e.httpStatus === 429 ? 1500 : 500) * 2 ** i);
                    if (delay > 15000)
                        throw e;
                    retrying = true;
                    opts.onRetry?.(id, { attempt: i + 1, max, delay, message: e.message });
                    await waitRetry(delay, opts.signal);
                }
            }
        }
        finally {
            if (retrying)
                opts.onRetry?.(id, null);
        }
    }
    function requestOnce(url, opts = {}) {
        return new Promise((resolve, reject) => {
            assert(validHost(url), '不支持的请求域名');
            const { signal, limit = MAX_SUB, expectedRange, method = 'GET', data, headers = {} } = opts;
            if (signal?.aborted)
                return reject(cancelled());
            let req, done = false;
            const settle = (err, val) => { if (done)
                return; done = true; signal?.removeEventListener('abort', abort); err ? reject(err) : resolve(val); };
            const abort = () => { settle(cancelled()); req?.abort(); };
            signal?.addEventListener('abort', abort, { once: true });
            const fail = err => { settle(err instanceof Error ? err : Error(err)); req?.abort(); };
            try {
                req = GM_xmlhttpRequest({ method, url, data, headers, responseType: 'arraybuffer', timeout: 25000,
                    onreadystatechange(r) { if (r.readyState === 2 && r.status > 0 && (expectedRange ? r.status !== 206 : r.status < 200 || r.status >= 300))
                        fail(httpError(r.status, r.responseHeaders)); },
                    onprogress(r) { if (r.loaded > limit)
                        fail('响应超过大小限制');
                    else if (!done)
                        opts.onProgress?.(r.loaded, r.total > 0 ? r.total : null); },
                    onload(r) {
                        if (done) return;
                        try {
                            assert(!r.finalUrl || validHost(r.finalUrl), '响应跳转到非夸克域名');
                            if (expectedRange ? r.status !== 206 : r.status < 200 || r.status >= 300)
                                throw httpError(r.status, r.responseHeaders);
                            const bytes = new Uint8Array(r.response);
                            assert(bytes.length <= limit, '响应超过大小限制');
                            if (expectedRange) {
                                const [start, end] = expectedRange;
                                assert(r.status === 206, `HTTP ${r.status}`);
                                const m = r.responseHeaders?.match(/^content-range:\s*bytes\s+(\d+)-(\d+)\/(\d+)\s*$/im);
                                assert(m && +m[1] === start && +m[2] === end && +m[3] > end, 'Content-Range 缺失或不匹配');
                                assert(bytes.length === end - start + 1, 'Range 长度不符');
                                const etag = r.responseHeaders?.match(/^etag:\s*([^\r\n]+)/im)?.[1]?.trim() || '';
                                opts.onRangeInfo?.({ etag, total: +m[3] });
                            }
                            else
                                assert(r.status >= 200 && r.status < 300, `HTTP ${r.status}`);
                            settle(null, bytes);
                        }
                        catch (e) {
                            settle(e);
                        }
                    }, onerror: () => settle(networkError('网络请求失败')), ontimeout: () => settle(networkError('请求超时')), onabort: () => settle(cancelled()) });
            }
            catch (e) {
                settle(e);
            }
        });
    }
    async function readRange(source, start, end, valid = () => true) {
        assert(valid() && Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start, '无效 Range 或播放源已变化');
        const a = await request(source.url, { headers: { Range: `bytes=${start}-${end}` }, expectedRange: [start, end], limit: end - start + 1, signal: source.signal, onRetry: source.onRetry, onRangeInfo: info => { if (source.version) {
                assert(info.etag === source.version.etag && info.total === source.version.total, '媒体版本已变化，请刷新视频后重试');
            } source.onRangeInfo?.(info); } });
        assert(valid(), '播放源已变化');
        return a;
    }
    // ---- 02. Persistent cache ----
    // Versioned disk cache: no playback URL, credentials or translated cues stored.
    const DISK_NAME = 'qds-embedded-cache-v1', DISK_LIMIT = 128 * MiB, DISK_TTL = 30 * 86400000;
    let diskEpoch = 0;
    // Storage infrastructure shared by subtitle data and renderer assets. A
    // failed open is throttled, not memoized forever; late opens are closed.
    function createIdbConnection(name, upgrade) {
        let pending = null, retryAt = 0;
        return function open() {
            if (pending) return pending;
            if (Date.now() < retryAt) return Promise.resolve(null);
            pending = new Promise((resolve, reject) => {
                let req, expired = false;
                const timer = setTimeout(() => fail(Error('缓存数据库打开超时')), 1500);
                function fail(error) {
                    clearTimeout(timer); expired = true; reject(error);
                }
                try { req = indexedDB.open(name, 1); }
                catch (e) { fail(e); return; }
                req.onupgradeneeded = () => upgrade(req.result);
                req.onsuccess = () => {
                    clearTimeout(timer);
                    const db = req.result;
                    if (expired) { db.close(); return; }
                    const reset = () => { db.close(); pending = null; };
                    db.onversionchange = reset;
                    db.onclose = reset;
                    resolve(db);
                };
                req.onerror = () => fail(req.error || Error('缓存数据库不可用'));
                req.onblocked = () => fail(Error('缓存数据库被占用'));
            }).catch(() => { pending = null; retryAt = Date.now() + 5000; return null; });
            return pending;
        };
    }
    function idbReq(r) { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
    function idbDone(tx) { return new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error || Error('缓存事务取消')); tx.onerror = () => reject(tx.error || Error('缓存事务失败')); }); }
    async function runIdbTransaction(open, stores, mode, fn) {
        const db = await open();
        if (!db) return null;
        let tx;
        try {
            tx = db.transaction(stores, mode);
            const done = idbDone(tx);
            done.catch(() => {});
            const result = await fn(...stores.map(name => tx.objectStore(name)));
            await done;
            return result;
        } catch {
            try { tx?.abort(); } catch {}
            return null;
        }
    }
    const openSubtitleDb = createIdbConnection(DISK_NAME, db => {
        db.createObjectStore('data'); db.createObjectStore('catalog', {keyPath:'key'});
    });
    function diskOpen() { return openSubtitleDb(); }
    // All read/write operations share one transaction so concurrent tabs cannot lose accounting.
    function diskRun(mode, fn) { return runIdbTransaction(diskOpen, ['data','catalog'], mode, fn); }
    async function diskGet(key) {
        return diskRun('readwrite', async (data, cat) => {
            const meta = await idbReq(cat.get(key));
            if (!meta)
                return null;
            if (Date.now() - meta.at > DISK_TTL) {
                data.delete(key);
                cat.delete(key);
                return null;
            }
            const value = await idbReq(data.get(key));
            if (value === undefined) {
                cat.delete(key);
                return null;
            }
            meta.at = Date.now();
            cat.put(meta);
            return value;
        });
    }
    async function diskPut(key, value, bytes, epoch = diskEpoch) {
        if (epoch !== diskEpoch || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > DISK_LIMIT)
            return false;
        return diskRun('readwrite', async (data, cat) => {
            if (epoch !== diskEpoch)
                return false;
            const entries = await idbReq(cat.getAll());
            if (epoch !== diskEpoch)
                return false;
            // Playback and export may write the same raw window concurrently.
            // Preserve both sets in the same transaction; do not merge expired entries.
            if (Array.isArray(value) && /:track:\d+:window:\d+$/.test(key) && entries.some(e=>e.key===key && Date.now()-e.at<=DISK_TTL)) {
                const prior=await idbReq(data.get(key));
                if (Array.isArray(prior)) {
                    const merged=new Map(prior.filter(e=>Array.isArray(e)&&e.length===2&&typeof e[0]==='string'&&typeof e[1]==='string'));
                    for(const [k,v] of value)merged.set(k,v);
                    value=[...merged];bytes=new TextEncoder().encode(JSON.stringify(value)).length+256;
                }
            }
            if (epoch !== diskEpoch || bytes>DISK_LIMIT) return false;
            let used = bytes;
            const keep = [];
            for (const e of entries) {
                if (e.key === key)
                    continue;
                if (Date.now() - e.at > DISK_TTL) {
                    data.delete(e.key);
                    cat.delete(e.key);
                }
                else {
                    used += e.bytes;
                    keep.push(e);
                }
            }
            keep.sort((a, b) => a.at - b.at);
            for (const e of keep) {
                if (used <= DISK_LIMIT)
                    break;
                data.delete(e.key);
                cat.delete(e.key);
                used -= e.bytes;
            }
            data.put(value, key);
            cat.put({ key, bytes, at: Date.now() });
            return true;
        });
    }
    async function diskDrop(key) { return diskRun('readwrite', async (data, cat) => { data.delete(key); cat.delete(key); return true; }); }
    async function diskStats() { return diskRun('readwrite', async (data, cat) => { let bytes = 0, count = 0; const assets = new Set(); for (const e of await idbReq(cat.getAll())) {
        if (Date.now() - e.at > DISK_TTL) {
            data.delete(e.key);
            cat.delete(e.key);
            continue;
        }
        bytes += e.bytes;
        count++;
        assets.add(e.key.split(':')[0]);
    } return { bytes, count, assets: assets.size }; }); }
    async function diskClear() { diskEpoch++; return diskRun('readwrite', async (data, cat) => { data.clear(); cat.clear(); return true; }); }
    async function assetKey(fid, url, version) {
        if (!/^[a-f0-9]{32}$/i.test(fid) || !version || !/^"[^"\r\n]+"$/.test(version.etag) || !Number.isSafeInteger(version.total) || version.total <= 0)
            return null;
        try {
            const u = new URL(url);
            const value = JSON.stringify([fid.toLowerCase(), u.hostname, u.pathname, version.etag, version.total]);
            const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
            return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, '0')).join('');
        }
        catch {
            return null;
        }
    }
    function windowKey(asset, id, n) { return `${asset}:track:${id}:window:${n}`; }
    const timelineIndexes = new WeakMap();
    function registerTimeline(index) {
        const ends=new Float64Array(index.length);
        let max=-Infinity;
        for(let i=0;i<index.length;i++) ends[i]=max=Math.max(max,index[i].end);
        timelineIndexes.set(index,ends);
        return index;
    }
    function timelineWindow(index,begin,end) {
        const ends=timelineIndexes.get(index);
        if(!ends)return index.filter(x=>x.end>begin&&x.start<end);
        let lo=0,hi=ends.length;
        while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(ends[mid]<=begin)lo=mid+1;else hi=mid;}
        const out=[];
        for(let i=lo;i<index.length&&index[i].start<end;i++)if(index[i].end>begin)out.push(index[i]);
        return out;
    }
    function windowEntries(index, n, raw) { const entries = new Map(); for (const x of timelineWindow(index,n*WINDOW,(n+1)*WINDOW)) {
        if (x.end > n * WINDOW && x.start < (n + 1) * WINDOW) {
            const k = sampleKey(x);
            if (raw.has(k))
                entries.set(k, raw.get(k));
        }
    } return [...entries]; }
    function mergeWindow(index, n, raw, entries) { if (!Array.isArray(entries))
        return; const allowed = new Set(timelineWindow(index,n*WINDOW,(n+1)*WINDOW).map(sampleKey)); for (const e of entries)
        if (Array.isArray(e) && e.length === 2 && allowed.has(e[0]) && typeof e[1] === 'string' && !raw.has(e[0]))
            raw.set(e[0], e[1]); }
    // ---- 03. MP4 container and subtitle index ----
    const cc = (v, p) => String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + p, 4));
    function uint64(v, p) {
        const n = Number(v.getBigUint64(p));
        assert(Number.isSafeInteger(n), '64 位整数超出安全范围');
        return n;
    }
    function int64(v, p) {
        const n = Number(v.getBigInt64(p));
        assert(Number.isSafeInteger(n), '64 位整数超出安全范围');
        return n;
    }
    function boxes(v, start, end) {
        const a = [];
        for (let p = start; p + 8 <= end;) {
            let size = v.getUint32(p), h = 8;
            const type = cc(v, p + 4);
            if (size === 1) {
                assert(p + 16 <= end, 'Box 头不完整');
                size = uint64(v, p + 8);
                h = 16;
            }
            else if (size === 0)
                size = end - p;
            assert(size >= h && p + size <= end, `Box ${type} 长度异常`);
            a.push({ type, start: p, data: p + h, end: p + size });
            p += size;
        }
        return a;
    }
    const children = (v, b) => b ? boxes(v, b.data, b.end) : [];
    const child = (v, b, name) => children(v, b).find(x => x.type === name);
    function must(v, b, name) { const x = child(v, b, name); assert(x, `缺少 ${name}`); return x; }
    function clock(v, b) { return v.getUint32(b.data + (v.getUint8(b.data) === 1 ? 20 : 12)); }
    async function readMoov(url, valid, onProgress = () => { }, firstHead = null) {
        let pos = 0;
        for (let i = 0; i < 64; i++) {
            const head = pos === 0 && firstHead ? firstHead : await readRange(url, pos, pos + 15, valid);
            const v = new DataView(head.buffer);
            const type = cc(v, 4);
            let size = v.getUint32(0);
            if (size === 1)
                size = uint64(v, 8);
            assert(size >= 8, `不支持的顶层 Box ${type}`);
            if (type === 'moov') {
                assert(size <= MAX_META, 'moov 超出 32 MiB 测试限制');
                // Independent chunks of the same validated source; keep metadata progress monotonic.
                const a = new Uint8Array(size), chunks = [];
                const prefix = Math.min(head.length, size);
                a.set(head.subarray(0, prefix));
                let received = prefix;
                onProgress(received, size);
                for (let p = prefix; p < size; p += MiB)
                    chunks.push({ p, n: Math.min(size - p, MiB) });
                await pool(chunks, 4, async ({ p, n }) => {
                    a.set(await readRange(url, pos + p, pos + p + n - 1, valid), p);
                    received += n;
                    onProgress(received, size);
                });
                return { v: new DataView(a.buffer), size };
            }
            pos += size;
        }
        throw new Error('未找到 moov');
    }
    function info(v, trak) {
        const tkhd = must(v, trak, 'tkhd'), mdia = must(v, trak, 'mdia');
        const mdhd = must(v, mdia, 'mdhd'), hdlr = must(v, mdia, 'hdlr');
        const id = v.getUint32(tkhd.data + (v.getUint8(tkhd.data) === 1 ? 20 : 12));
        const lang = v.getUint16(mdhd.data + (v.getUint8(mdhd.data) === 1 ? 32 : 20));
        const language = String.fromCharCode(((lang >> 10) & 31) + 96, ((lang >> 5) & 31) + 96, (lang & 31) + 96);
        const stbl = child(v, child(v, mdia, 'minf'), 'stbl');
        const stsd = child(v, stbl, 'stsd');
        const codec = stsd && stsd.data + 16 <= stsd.end ? cc(v, stsd.data + 12) : '';
        return { id, language, codec, handler: cc(v, hdlr.data + 8), scale: clock(v, mdhd), stbl, trak };
    }
    function table(v, b, stride) {
        assert(b.data + 8 <= b.end, "样本表头不完整");
        const n = v.getUint32(b.data + 4);
        assert(b.data + 8 + n * stride <= b.end, '样本表长度异常');
        return n;
    }
    function samples(v, t) {
        const s = t.stbl, sz = must(v, s, 'stsz'), sc = must(v, s, 'stsc'), ts = must(v, s, 'stts');
        const co = child(v, s, 'co64') || must(v, s, 'stco');
        assert(sz.data+12<=sz.end,'stsz 表头不完整');
        const fixed = v.getUint32(sz.data + 4), n = v.getUint32(sz.data + 8);
        assert(n > 0 && n <= 200000, '样本数量超出测试限制');
        assert(fixed || sz.data + 12 + n * 4 <= sz.end, 'stsz 长度异常');
        const out = Array.from({ length: n }, (_, i) => ({ size: fixed || v.getUint32(sz.data + 12 + i * 4) }));
        const nc = table(v, co, co.type === 'co64' ? 8 : 4), ns = table(v, sc, 12);
        const runs = Array.from({ length: ns }, (_, i) => { const p = sc.data + 8 + i * 12; return [v.getUint32(p), v.getUint32(p + 4), v.getUint32(p + 8)]; });
        assert(runs.length && runs[0][0] === 1, 'stsc 起始 chunk 异常');
        let idx = 0, ri = 0;
        for (let c = 1; c <= nc; c++) {
            while (ri + 1 < runs.length && runs[ri + 1][0] <= c)
                ri++;
            const p = co.data + 8 + (c - 1) * (co.type === 'co64' ? 8 : 4);
            let off = co.type === 'co64' ? uint64(v, p) : v.getUint32(p);
            assert(runs[ri][2] === 1, '测试仅支持第一个 sample description');
            for (let j = 0; j < runs[ri][1]; j++) {
                assert(idx < n, 'chunk 样本数量异常');
                out[idx].offset = off;
                off += out[idx++].size;
                assert(Number.isSafeInteger(off),'字幕样本偏移超出安全范围');
            }
        }
        assert(idx === n, 'chunk 未覆盖所有样本');
        let dts = 0;
        idx = 0;
        for (let i = 0, count = table(v, ts, 8); i < count; i++) {
            const p = ts.data + 8 + i * 8, count = v.getUint32(p), dur = v.getUint32(p + 4);
            for (let j = 0; j < count; j++) {
                assert(idx < n, 'stts 样本数量异常');
                Object.assign(out[idx++], { pts: dts, dur });
                dts += dur;
                assert(Number.isSafeInteger(dts),'字幕时间轴超出安全范围');
            }
        }
        assert(idx === n, 'stts 未覆盖所有样本');
        const ct = child(v, s, 'ctts');
        if (ct) {
            idx = 0;
            const signed = v.getUint8(ct.data) === 1;
            for (let i = 0, count = table(v, ct, 8); i < count; i++) {
                const p = ct.data + 8 + i * 8, count = v.getUint32(p), delta = signed ? v.getInt32(p + 4) : v.getUint32(p + 4);
                for (let j = 0; j < count; j++) {
                    assert(idx < n, 'ctts 样本数量异常');
                    out[idx++].pts += delta;
                }
            }
            assert(idx === n, 'ctts 未覆盖所有样本');
        }
        return out;
    }
    function edits(v, t, movieScale) {
        const el = child(v, child(v, t.trak, 'edts'), 'elst');
        if (!el)
            return [{ at: 0, from: 0, duration: Infinity }];
        const ver = v.getUint8(el.data), stride = ver === 1 ? 20 : 12;
        assert(ver === 0 || ver === 1, '不支持的 elst 版本');
        let at = 0;
        const result = [];
        for (let i = 0, count = table(v, el, stride); i < count; i++) {
            const p = el.data + 8 + i * stride;
            const dur = (ver === 1 ? uint64(v, p) : v.getUint32(p)) / movieScale;
            const media = ver === 1 ? int64(v, p + 8) : v.getInt32(p + 4);
            const r = p + (ver === 1 ? 16 : 8);
            assert(v.getInt16(r) === 1 && v.getInt16(r + 2) === 0, '不支持非正常速率 edit list');
            if (media !== -1) {
                assert(media >= 0, '不支持负媒体时间');
                result.push({ at, from: media / t.scale, duration: dur });
            }
            at += dur;
        }
        return result;
    }
    function select(v, t, all, movieScale, begin, end) {
        const list = [];
        const ed = edits(v, t, movieScale);
        assert(all.length*Math.max(1,ed.length)<=20000000,'字幕 edit list 复杂度超限');
        for (const s of all) {
            if (s.size <= 2 || s.dur === 0)
                continue;
            const a = s.pts / t.scale, b = (s.pts + s.dur) / t.scale;
            for (const e of ed) {
                const lo = Math.max(a, e.from), hi = Math.min(b, e.from + e.duration);
                if (hi <= lo)
                    continue;
                const start = e.at + lo - e.from, finish = e.at + hi - e.from;
                if (finish > begin && start < end) {
                    assert(list.length<400000,'字幕时间索引超限');
                    list.push({ ...s, start, end: finish });
                }
            }
        }
        return { list, ed };
    }
    // Merge only bounded gaps. At most 128 KiB of unrelated data per window,
    // 32 KiB per merged request; large video gaps remain separate requests.
    function ranges(list) {
        const unique = [...new Map(list.map(s => [`${s.offset}:${s.size}`, s])).values()].sort((a, b) => a.offset - b.offset);
        const groups = [];
        let extra = 0;
        for (const s of unique) {
            const end = s.offset + s.size - 1, g = groups.at(-1);
            assert(s.size <= 65536, '字幕样本过大');
            const gap = g ? Math.max(0, s.offset - g.end - 1) : 0;
            if (g && gap <= 16384 && extra + gap <= 131072 && g.extra + gap <= 32768 && Math.max(g.end, end) - g.start + 1 <= 65536) {
                g.end = Math.max(g.end, end);
                g.samples.push(s);
                g.extra += gap;
                extra += gap;
            }
            else
                groups.push({ start: s.offset, end, samples: [s], extra: 0 });
        }
        return groups;
    }
    function decode(a) {
        assert(a.length >= 2, 'tx3g 数据不完整');
        const n = (a[0] << 8) | a[1];
        assert(n <= a.length - 2, 'tx3g 文本长度异常');
        const b = a.subarray(2, 2 + n);
        let encoding = 'utf-8';
        if (b[0] === 0xfe && b[1] === 0xff)
            encoding = 'utf-16be';
        if (b[0] === 0xff && b[1] === 0xfe)
            encoding = 'utf-16le';
        return new TextDecoder(encoding).decode(b).replace(/\r\n?/g, '\n');
    }
    function trackDescription(v, t) {
        const text = (a, b) => new TextDecoder().decode(new Uint8Array(v.buffer, v.byteOffset + a, Math.max(0, b - a))).replace(/^\uFEFF/, '').replace(/\0+$/, '').trim();
        const good = x => x && x.length <= 300 && !/[\u0000-\u001f\ufffd]/.test(x) && !/^(subtitlehandler|texthandler|subtitle|text|subtitles?|captionhandler|handler)$/i.test(x);
        const safe = (a, b) => { try {
            return boxes(v, a, b);
        }
        catch {
            return [];
        } };
        const named = (b) => {
            if (b.type === 'name')
                return text(b.data, b.end);
            if (b.type === '©nam' || b.type === 'titl') {
                if (b.type === 'titl' && b.end - b.data >= 6)
                    return text(b.data + 6, b.end);
                const inner = safe(b.data, b.end).find(x => x.type === 'data');
                if (inner && inner.data + 8 <= inner.end)
                    return text(inner.data + 8, inner.end);
                if (b.end - b.data >= 4) {
                    const n = v.getUint16(b.data);
                    if (n > 0 && b.data + 4 + n <= b.end)
                        return text(b.data + 4, b.data + 4 + n);
                }
                return text(b.data, b.end);
            }
            return '';
        };
        const findTitle = (list) => {
            for (const b of list) {
                const n = named(b);
                if (good(n))
                    return n;
            }
            for (const b of list.filter(b => b.type === 'udta' || b.type === 'meta')) {
                const nodes = safe(b.data + (b.type === 'meta' ? 4 : 0), b.end);
                if (b.type === 'meta') {
                    const ilst = nodes.find(x => x.type === 'ilst'), keys = nodes.find(x => x.type === 'keys');
                    if (ilst) {
                        const entries = safe(ilst.data, ilst.end);
                        for (const e of entries) {
                            const n = named(e);
                            if (good(n))
                                return n;
                        }
                        if (keys && keys.data + 8 <= keys.end) {
                            let p = keys.data + 8;
                            const count = v.getUint32(keys.data + 4);
                            for (let i = 1; i <= count && p + 8 <= keys.end; i++) {
                                const size = v.getUint32(p);
                                if (size < 8 || p + size > keys.end)
                                    break;
                                const k = text(p + 8, p + size);
                                if (/(?:^|\.)title$/i.test(k)) {
                                    const e = entries.find(x => v.getUint32(x.start + 4) === i);
                                    const d = e && safe(e.data, e.end).find(x => x.type === 'data');
                                    const n = d && d.data + 8 <= d.end ? text(d.data + 8, d.end) : '';
                                    if (good(n))
                                        return n;
                                }
                                p += size;
                            }
                        }
                    }
                }
                const n = findTitle(nodes);
                if (good(n))
                    return n;
            }
            return '';
        };
        const mdia = child(v, t.trak, 'mdia'), h = child(v, mdia, 'hdlr'), elng = child(v, mdia, 'elng');
        const handler = h && h.data + 24 < h.end ? text(h.data + 24, h.end) : '';
        const title = findTitle(children(v, t.trak));
        const extended = elng && elng.data + 4 < elng.end ? text(elng.data + 4, elng.end) : '';
        return { name: good(title) ? title : good(handler) ? handler : '', extendedLanguage: /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(extended) ? extended : '' };
    }
    function parseMetadata(v) {
        const moov = boxes(v, 0, v.byteLength)[0];
        assert(moov?.type === 'moov', '未找到 moov');
        const movieScale = clock(v, must(v, moov, 'mvhd'));
        assert(movieScale > 0, '无效时间基准');
        const tracks = children(v, moov).filter(b => b.type === 'trak').map(b => info(v, b)).filter(t => ['sbtl', 'subt', 'text', 'clcp'].includes(t.handler) || ['tx3g', 'wvtt', 'stpp', 'text'].includes(t.codec));
        for (const t of tracks)
            Object.assign(t, trackDescription(v, t));
        return { v, movieScale, tracks };
    }
    // Store only the movie clock and subtitle track boxes. Chunk offsets in
    // stco/co64 stay absolute to the original media, not this compact index.
    function compactMoov(meta) {
        const v = meta.v, root = boxes(v, 0, v.byteLength)[0];
        const parts = [must(v, root, 'mvhd'), ...meta.tracks.map(t => t.trak)];
        const size = 8 + parts.reduce((n, b) => n + b.end - b.start, 0);
        const buffer = new ArrayBuffer(size), out = new Uint8Array(buffer), view = new DataView(buffer);
        view.setUint32(0, size);
        out.set([109, 111, 111, 118], 4);
        let pos = 8;
        for (const b of parts) {
            out.set(new Uint8Array(v.buffer, v.byteOffset + b.start, b.end - b.start), pos);
            pos += b.end - b.start;
        }
        return buffer;
    }
    // Gzip only the compact subtitle index, never the network media or live cues.
    // Keep legacy raw ArrayBuffers readable and fall back to raw on older browsers.
    async function packMoov(buffer) {
        if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function' || buffer.byteLength < 1024)
            return buffer;
        try {
            const gzip = await new Response(new Blob([buffer]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
            if (gzip.byteLength + 64 < buffer.byteLength)
                return { encoding: 'gzip-moov-v1', size: buffer.byteLength, bytes: gzip };
        }
        catch (e) {
            log('字幕索引压缩不可用，使用原始索引', e.message);
        }
        return buffer;
    }
    async function unpackMoov(value) {
        if (value instanceof ArrayBuffer) {
            assert(value.byteLength <= MAX_META, '缓存索引超过大小限制');
            return value;
        }
        assert(value?.encoding === 'gzip-moov-v1' && value.bytes instanceof ArrayBuffer && Number.isSafeInteger(value.size) && value.size >= 8 && value.size <= MAX_META, '缓存索引格式异常');
        const reader = new Blob([value.bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), out = new Uint8Array(value.size);
        let pos = 0;
        try {
            while (true) {
                const { done, value: chunk } = await reader.read();
                if (done)
                    break;
                assert(pos + chunk.byteLength <= out.byteLength, '缓存索引解压长度异常');
                out.set(chunk, pos);
                pos += chunk.byteLength;
            }
            assert(pos === out.byteLength, '缓存索引解压长度不符');
            return out.buffer;
        }
        finally {
            try {
                await reader.cancel();
            }
            catch { }
            reader.releaseLock();
        }
    }
    async function storeMoov(key, buffer, epoch = diskEpoch) {
        if (epoch !== diskEpoch)
            return false;
        const value = await packMoov(buffer);
        return diskPut(key, value, (value instanceof ArrayBuffer ? value.byteLength : value.bytes.byteLength) + 256, epoch);
    }
    function indexTrack(meta, t) { assert(t.codec === 'tx3g' && t.scale > 0, '暂不支持该内嵌编码'); return registerTimeline(select(meta.v, t, samples(meta.v, t), meta.movieScale, 0, Infinity).list.sort((a, b) => a.start - b.start)); }
    // ---- 04. Range extraction and scheduling ----
    // Do not start additional requests after a failed batch; wait for the outstanding
    // requests to settle before the caller can retry the same window.
    async function pool(items, limit, fn) {
        let next = 0, error;
        const out = [];
        await Promise.all(Array.from({ length: Math.min(items.length, limit) }, async () => { while (!error && next < items.length) {
            const i = next++;
            try {
                out[i] = await fn(items[i]);
            }
            catch (e) {
                error ??= e;
            }
        } }));
        if (error)
            throw error;
        return out;
    }
    const sampleKey = s => `${s.offset}:${s.size}`;
    function priority(s, at) { return s.start <= at && s.end > at ? 0 : s.start > at ? 1 + s.start - at : 1e9 + at - s.end; }
    async function extract(source, index, begin, end, cache, onProgress = () => { }, options = {}) {
        const { at = begin, onBatch = () => { } } = options;
        const list = timelineWindow(index,begin,end), missing = list.filter(s => !cache.has(sampleKey(s)));
        const result = items => items.map(s => ({ start: s.start, end: s.end, text: cache.get(sampleKey(s)) })).filter(s => s.text?.trim());
        // The cached entries are available immediately. Keep edit-list duplicates
        // (same byte offset, different presentation time) in the rendered cues.
        onBatch(result(list.filter(s => cache.has(sampleKey(s)))));
        const byKey = new Map();
        for (const s of missing) {
            const k = sampleKey(s);
            if (!byKey.has(k))
                byKey.set(k, []);
            byKey.get(k).push(s);
        }
        const groups = ranges(missing);
        for (const g of groups) {
            g.priority = Infinity;
            for (const s of g.samples)
                for (const x of byKey.get(sampleKey(s)))
                    g.priority = Math.min(g.priority, priority(x, at));
        }
        groups.sort((a, b) => a.priority - b.priority || a.start - b.start);
        let done = 0;
        onProgress(0, groups.length);
        await pool(groups, 4, async (g) => {
            const a = await readRange(source, g.start, g.end), decoded = [];
            for (const s of g.samples)
                decoded.push([sampleKey(s), decode(a.subarray(s.offset - g.start, s.offset - g.start + s.size))]);
            for (const [k, text] of decoded)
                cache.set(k, text);
            onBatch(result(decoded.flatMap(([k]) => byKey.get(k))));
            onProgress(++done, groups.length);
        });
        return result(list);
    }
    // ---- 04b. Full-track SRT export (raw timeline, independent of playback) ----
    const MAX_EXPORT = 32 * MiB;
    function srtTime(ms) {
        const pad = (n, len=2) => String(n).padStart(len,'0');
        return `${pad(Math.floor(ms/3600000))}:${pad(Math.floor(ms/60000)%60)}:${pad(Math.floor(ms/1000)%60)},${pad(ms%1000,3)}`;
    }
    function srtBlock(cue, number) {
        const text = String(cue.text ?? '').replace(/\r\n?/g,'\n').replace(/\0/g,'').split('\n').filter(line=>line.trim()).join('\r\n').trim();
        if (!text || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= Math.max(0,cue.start)) return '';
        const start = Math.max(0,Math.round(cue.start*1000)), end = Math.max(start+1,Math.round(cue.end*1000));
        assert(Number.isSafeInteger(start) && Number.isSafeInteger(end),'字幕时间超出范围');
        return `${number}\r\n${srtTime(start)} --> ${srtTime(end)}\r\n${text}\r\n\r\n`;
    }
    function exportFilename(videoName, track) {
        const clean = x => String(x || '').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/[. ]+$/g,'').trim();
        const limitBytes=(value,max)=>{let out='',bytes=0;const encoder=new TextEncoder();for(const ch of value){const n=encoder.encode(ch).length;if(bytes+n>max)break;bytes+=n;out+=ch;}return out.replace(/[. ]+$/g,'');};
        let base = limitBytes(clean(String(videoName || 'video').replace(/\.[a-z0-9]{1,8}$/i,'')),140) || 'video';
        if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base))base='_'+base;
        const language = limitBytes(clean(track.extendedLanguage || track.language || 'und'),24)||'und';
        const name = limitBytes(clean(track.name),56);
        // Keep the track ID even if multiple tracks have identical language/name.
        return `${base}.${language}${name ? '.'+name : ''}.track-${track.id}.srt`;
    }
    // Export is throughput-oriented: coalesce nearby samples without downloading
    // whole video chunks. Keep the extra-byte budget bounded per 8-window batch.
    function exportRanges(list) {
        const unique=[...new Map(list.map(x=>[sampleKey(x),x])).values()].sort((a,b)=>a.offset-b.offset);
        const out=[];let extra=0;
        for(const x of unique) {
            assert(x.size<=65536,'字幕样本过大');
            const end=x.offset+x.size-1,g=out.at(-1),gap=g?Math.max(0,x.offset-g.end-1):0;
            if(g&&gap<=65536&&g.extra+gap<=131072&&extra+gap<=2*MiB&&Math.max(g.end,end)-g.start+1<=262144) {
                g.end=Math.max(g.end,end);g.samples.push(x);g.extra+=gap;extra+=gap;
            } else out.push({start:x.offset,end,samples:[x],extra:0});
        }
        return out;
    }
    function exportText(text, mode) {
        if(mode==='original'||!/\p{Script=Han}/u.test(text))return text;
        // Unlike playback, an explicitly requested export conversion must not
        // silently produce an unconverted file when OpenCC is unavailable.
        let converter=chineseConverters.get(mode);
        if(!converter) {
            const lib=typeof OpenCC!=='undefined'?OpenCC:globalThis.OpenCC;
            assert(typeof lib?.Converter==='function','OpenCC.js 未加载，无法转换，请重试或选择原始字幕');
            converter=lib.Converter(mode==='simplified'?{from:'t',to:'cn'}:{from:'cn',to:'t'});
            assert(typeof converter==='function','OpenCC.js 转换器初始化失败');
            chineseConverters.set(mode,converter);
        }
        return converter(text);
    }
    async function collectSrt(source, index, options={}) {
        const {playbackCache,getWindow=async()=>null,putWindow=async()=>{},valid=()=>true,onProgress=()=>{},conversion='original'}=options;
        assert(conversionModes.includes(conversion),'不支持的导出繁简转换模式');
        const check=()=>assert(!source.signal?.aborted&&valid(),'导出已取消或播放源已变化');
        const ordered=index.filter(x=>Number.isFinite(x.start)&&Number.isFinite(x.end)&&x.end>Math.max(0,x.start)).sort((a,b)=>a.start-b.start||a.end-b.end||a.offset-b.offset);
        const windows=new Map(),allKeys=new Set();let references=0;
        // Every intersecting playback window receives the raw sample, including
        // long cues with no start inside that window. SRT serialization is once
        // per presentation cue (including valid edit-list duplicates).
        for(const x of ordered) {
            allKeys.add(sampleKey(x));
            const first=Math.max(0,Math.floor(x.start/WINDOW)),last=Math.max(first,Math.ceil(x.end/WINDOW)-1);
            assert(Number.isSafeInteger(last)&&last-first<10000,'字幕时间跨度异常');
            for(let n=first;n<=last;n++) {
                assert(++references<=2000000,'字幕索引超过导出安全限制');
                if(!windows.has(n))windows.set(n,[]);windows.get(n).push(x);
            }
        }
        assert(allKeys.size,'该轨道没有可导出的文本字幕');
        const ids=[...windows.keys()].sort((a,b)=>a-b),raw=new Map(),encoder=new TextEncoder();
        const progress=()=>onProgress(raw.size,allKeys.size);
        progress();
        for(let i=0;i<ids.length;i+=8) {
            check();const batch=ids.slice(i,i+8),savedKeys=new Map();
            await Promise.all(batch.map(async n=>{
                const entries=windows.get(n),saved=await getWindow(n);check();
                const disk=new Map();mergeWindow(entries,n,disk,saved);savedKeys.set(n,disk.size);
                for(const x of entries) {
                    const k=sampleKey(x);
                    if(!raw.has(k)) {
                        if(playbackCache?.has(k))raw.set(k,playbackCache.get(k));
                        else if(disk.has(k))raw.set(k,disk.get(k));
                    }
                }
            }));
            check();progress();
            const missing=batch.flatMap(n=>windows.get(n)).filter(x=>!raw.has(sampleKey(x)));
            await pool(exportRanges(missing),6,async g=>{
                check();const a=await readRange(source,g.start,g.end,valid);check();
                for(const x of g.samples)raw.set(sampleKey(x),decode(a.subarray(x.offset-g.start,x.offset-g.start+x.size)));
                progress();
            });
            check();
            await Promise.all(batch.map(async n=>{
                const entries=windowEntries(windows.get(n),n,raw);
                if(entries.length>savedKeys.get(n))await putWindow(n,entries);
            }));
            check();
        }
        const parts=[];let count=0,bytes=0;
        for(const x of ordered) {
            check();const text=raw.get(sampleKey(x));
            const part=srtBlock({...x,text:exportText(text??'',conversion)},count+1);
            if(!part)continue;
            bytes+=encoder.encode(part).length;assert(bytes<=MAX_EXPORT,'导出字幕超过 32 MiB 限制');
            parts.push(part);count++;
        }
        check();assert(count>0,'该轨道没有可导出的文本字幕');progress();
        return {text:parts.join(''),count,bytes,raw};
    }
    // ---- 05. External subtitle formats ----
    function decodeFile(a, encoding = 'auto') {
        if (encoding !== 'auto')
            return new TextDecoder(encoding, { fatal: true }).decode(a);
        if (a[0] === 255 && a[1] === 254)
            return new TextDecoder('utf-16le').decode(a);
        if (a[0] === 254 && a[1] === 255)
            return new TextDecoder('utf-16be').decode(a);
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(a);
        }
        catch {
            return new TextDecoder('gb18030', { fatal: true }).decode(a);
        }
    }
    function timestamp(s) { const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/); assert(m && +m[2] < 60 && +m[3] < 60, '时间格式无效'); return (+m[1] || 0) * 3600 + (+m[2]) * 60 + (+m[3]) + Number('0.' + (m[4] || '0')); }
    function plainAssDialogue(text) {
        let drawing=false, cursor=0, out='';
        for(const match of text.matchAll(/\{[^}]*\}/g)){
            if(!drawing)out+=text.slice(cursor,match.index);
            drawing=assDrawingMode(match[0],drawing);
            cursor=match.index+match[0].length;
        }
        if(!drawing)out+=text.slice(cursor);
        return out.replace(/\\[Nn]/g,'\n').replace(/\\h/g,' ');
    }
    function parseExternal(text, name) {
        text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const out = [];let validDrawing=false;
        if (/\.(ass|ssa)$/i.test(name)) {
            let events = false, cols = [];
            for (const line of text.split('\n')) {
                if (/^\s*\[/.test(line)) {
                    events = /^\s*\[Events\]/i.test(line);
                    continue;
                }
                if (!events)
                    continue;
                if (/^\s*Format\s*:/i.test(line)) {
                    cols = line.split(':').slice(1).join(':').split(',').map(x => x.trim().toLowerCase());
                    continue;
                }
                if (!/^\s*Dialogue\s*:/i.test(line) || cols.at(-1)!=='text' || !cols.includes('start') || !cols.includes('end'))
                    continue;
                const val = line.slice(line.indexOf(':') + 1).trimStart(), parts = val.split(',');
                const values = parts.slice(0, cols.length - 1).concat(parts.slice(cols.length - 1).join(','));
                const get = k => values[cols.indexOf(k)];
                if (get('text') == null)
                    continue;
                let start,end;try{start=timestamp(get('start'));end=timestamp(get('end'));}catch{continue;}
                const raw=get('text'),body=plainAssDialogue(raw);
                if(end>start&&/\\p\s*[1-9]/.test(raw))validDrawing=true;
                if (end > start && body.trim())
                    out.push({ start, end, text: body });
            }
        }
        else {
            for (const block of text.split(/\n[ \t]*\n/)) {
                const lines = block.split('\n');
                if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0]))
                    continue;
                const i = lines.findIndex(l => l.includes('-->'));
                if (i < 0)
                    continue;
                const [a, b] = lines[i].split('-->');
                let start,end;try{start=timestamp(a);end=timestamp(b.trim().split(/\s+/)[0]);}catch{continue;}
                const body = lines.slice(i + 1).join('\n').replace(/\n+$/, '').replace(/<\/?(?:i|b|u|font|c|v|ruby|rt|lang)(?:[ .][^>]*)?>/gi, '');
                if (end > start && body.trim())
                    out.push({ start, end, text: body });
            }
        }
        assert(out.length||validDrawing, '未识别到有效字幕');
        assert(out.length <= 50000, '字幕数量超限');
        return out.sort((a, b) => a.start - b.start);
    }
    // ---- 06. Quark file service and matching ----
    const API = 'https://drive-pc.quark.cn/1/clouddrive';
    async function api(path, params, signal, body, onRetry) { const url = new URL(API + path); for (const [k, v] of Object.entries({ pr: 'ucpro', fr: 'pc', uc_param_str: '', ...params }))
        url.searchParams.set(k, v); const bytes = await request(url.href, { signal, method: body ? 'POST' : 'GET', data: body ? JSON.stringify(body) : undefined, headers: body ? { 'Content-Type': 'application/json' } : {}, onRetry, retryReadOnly: path === '/file/download' }); const j = JSON.parse(new TextDecoder().decode(bytes)); assert(j.status === 200 && j.data, '网盘接口返回异常'); return j; }
    const supported = name => /\.(srt|vtt|ass|ssa)$/i.test(name);
    const currentFid = () => location.hash.match(/\/video\/([\da-f]{32})(?:[/?#]|$)/i)?.[1] || '';
    async function listFolder(fid, signal) { let out = []; const seen = new Set(); for (let page = 1; page <= 100; page++) {
        const j = await api('/file/sort', { pdir_fid: fid, _page: page, _size: 100, _fetch_total: 1, _sort: 'file_type:asc,file_name:asc' }, signal);
        const a = j.data.list;
        assert(Array.isArray(a), '目录数据异常');
        let fresh = 0;
        for (const f of a) {
            if (!seen.has(f.fid)) {
                seen.add(f.fid);
                out.push(f);
                fresh++;
            }
        }
        const total = j.metadata?._total ?? j.data.metadata?._total;
        if (!a.length || !fresh || (total != null && out.length >= Number(total)) || (total == null && a.length < 100))
            return out;
        if (page === 100)
            throw Error('目录分页超限');
    } return out; }
    // Native Quark toolbar lists every subtitle in the video folder, not just
    // matching stems. Keep discovery separate from the conservative auto-load rule.
    function directorySubtitles(files) {
        const seen = new Set();
        return files.filter(f => {
            if (!f || !validFid(f.fid) || seen.has(f.fid) || f.dir || f.file_type === 0 || f.file_type === '0' || typeof f.file_name !== 'string' || !supported(f.file_name) || Number(f.size) > MAX_SUB)
                return false;
            seen.add(f.fid);
            return true;
        });
    }
    async function listSubtitleFolder(fid, signal) {
        try {
            const out = [], seen = new Set(), size = 30;
            for (let page = 1; page <= 100; page++) {
                const j = await api('/file/sort/extension', { pdir_fid: fid, _page: page, _size: size, _fetch_total: 1, file_ext: 'srt,vtt,ass,ssa' }, signal);
                const a = j.data.list;
                assert(Array.isArray(a), '字幕目录数据异常');
                let fresh = 0;
                for (const f of a) {
                    if (f?.fid && !seen.has(f.fid)) {
                        seen.add(f.fid);
                        out.push(f);
                        fresh++;
                    }
                }
                const total = j.metadata?._total ?? j.data.metadata?._total;
                if (!a.length || (total != null && out.length >= Number(total)) || (total == null && a.length < size))
                    return directorySubtitles(out);
                assert(fresh, '字幕目录分页未推进');
            }
            throw Error('字幕目录分页超限');
        }
        catch (e) {
            if (signal?.aborted || [401, 403].includes(e.httpStatus)) throw e;
            // Older service variants may not expose the filtered endpoint.
            return directorySubtitles(await listFolder(fid, signal));
        }
    }
    async function cloudFile(fid, signal, onProgress, onRetry) { assert(/^[\da-f]{32}$/i.test(fid), '无效文件 ID'); const j = await api('/file/download', { fids: fid }, signal, { fids: [fid] }, onRetry); const url = j.data[0]?.download_url; assert(url, '未返回字幕下载地址'); return request(url, { signal, onProgress, onRetry }); }
    function matching(name, files) { const base = name.replace(/\.[^.]+$/, '').toLowerCase(); return files.filter(f => supported(f.file_name) && [base, base + '.', base + '_', base + '-'].some((x, i) => i === 0 ? f.file_name.replace(/\.[^.]+$/, '').toLowerCase() === x : f.file_name.toLowerCase().startsWith(x))); }
    // Automatic matching is stricter than the browser's broad same-name suggestions.
    const subtitleStem = name => String(name || '').normalize('NFC').replace(/\.[^.]+$/, '').trim().toLowerCase();
    const subtitleSuffix = /^(?:zh|zho|chi|chs|cht|cn|tw|hk|hans|hant|sc|tc|eng|en|jpn|ja|kor|ko|fra|fre|fr|deu|ger|de|spa|es|rus|ru|ita|it|por|pt|ara|ar|tha|th|vie|vi|ind|id|yue|cmn|ukr|uk|pol|pl|nld|dut|nl|swe|sv|nor|no|dan|da|fin|fi|tur|tr|heb|he|hin|hi|msa|ms|ces|cze|cs|hrv|hr|ron|rum|ro|hun|hu|ell|gre|el|bul|bg|srp|sr|slk|slo|sk|slv|sl|us|gb|br|traditional|simplified|chinese|english|japanese|korean|forced|sdh|cc|signs|songs|default|简体|簡體|繁体|繁體|简中|簡中|繁中|中文|简体中文|簡體中文|繁体中文|繁體中文|中英|双语|雙語|中英双语|中英雙語|英文|英语|英語|日语|日語|韩语|韓語)$/iu;
    function autoMatches(name, files) {
        const base = subtitleStem(name);
        if (!base || !Array.isArray(files))
            return [];
        const seen = new Set(), out = [];
        for (const f of files) {
            if (!f || !validFid(f.fid) || seen.has(f.fid) || f.dir || f.file_type === 0 || f.file_type === '0' || typeof f.file_name !== 'string' || !supported(f.file_name))
                continue;
            const size = Number(f.size);
            if (Number.isFinite(size) && size > MAX_SUB)
                continue;
            const stem = subtitleStem(f.file_name);
            let exact = stem === base;
            if (!exact) {
                if (!stem.startsWith(base) || !/[._ -]/.test(stem.charAt(base.length)))
                    continue;
                const suffix = stem.slice(base.length).split(/[._ -]+/).filter(Boolean);
                if (!suffix.length || !suffix.every(x => subtitleSuffix.test(x)))
                    continue;
            }
            seen.add(f.fid);
            out.push(f);
        }
        return out;
    }
    function automaticAllowed(enabled, hasStored, selected, intent) { return enabled && !hasStored && !selected && intent === 0; }
    // ---- 07. Text conversion ----
    // OpenCC.js is loaded and cached by Tampermonkey through @require.
    // Use standard Traditional Chinese rather than regional vocabulary conversion.
    const conversionModes = ['original', 'simplified', 'traditional'];
    const chineseConverters = new Map();
    let conversionWarning = false;
    function convertChinese(text, mode = 'original') {
        if (mode === 'original' || !conversionModes.includes(mode) || !/\p{Script=Han}/u.test(text))
            return text;
        try {
            let converter = chineseConverters.get(mode);
            if (!converter) {
                const lib = typeof OpenCC !== 'undefined' ? OpenCC : globalThis.OpenCC;
                assert(typeof lib?.Converter === 'function', 'OpenCC.js 未加载');
                converter = lib.Converter(mode === 'simplified' ? { from: 't', to: 'cn' } : { from: 'cn', to: 't' });
                assert(typeof converter === 'function', 'OpenCC.js 转换器初始化失败');
                chineseConverters.set(mode, converter);
            }
            return converter(text);
        }
        catch (e) {
            if (!conversionWarning) {
                conversionWarning = true;
                console.warn('[夸克字幕] 繁简转换不可用，保留原文', e);
            }
            return text;
        }
    }
    const cueText = (text, mode) => convertChinese(text, mode).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // ASS is a structured document, not plain text. Convert only visible dialogue
    // spans; preserve every other byte (including line endings, tags and drawings).
    function convertAssPlainText(text, mode) {
        if (!/\p{Script=Han}/u.test(text)) return text;
        let converter = chineseConverters.get(mode);
        if (!converter) {
            const lib = typeof OpenCC !== 'undefined' ? OpenCC : globalThis.OpenCC;
            assert(typeof lib?.Converter === 'function', 'OpenCC.js 未加载');
            converter = lib.Converter(mode === 'simplified' ? { from: 't', to: 'cn' } : { from: 'cn', to: 't' });
            assert(typeof converter === 'function', 'OpenCC.js 转换器初始化失败');
            chineseConverters.set(mode, converter);
        }
        return converter(text);
    }
    function assDrawingMode(block, drawing) {
        let depth = 0;
        for (let i = 0; i < block.length; i++) {
            const ch = block[i];
            if (ch === '(') depth++;
            else if (ch === ')') depth = Math.max(0, depth - 1);
            else if (ch === '\\' && depth === 0) {
                const m = /^\\p\s*(-?\d+)/.exec(block.slice(i));
                if (m) drawing = Number(m[1]) > 0;
            }
        }
        return drawing;
    }
    function convertAssDialogue(text, mode, convert) {
        let drawing = false, cursor = 0, out = '';
        const tokens = /\\[Nnh{}]|\{[^}]*\}|\{[^}]*$/g;
        for (const m of text.matchAll(tokens)) {
            const span = text.slice(cursor, m.index);
            out += (drawing ? span : convert(span, mode)) + m[0];
            if (m[0][0] === '{') drawing = assDrawingMode(m[0], drawing);
            cursor = m.index + m[0].length;
        }
        const tail = text.slice(cursor);
        return out + (drawing ? tail : convert(tail, mode));
    }
    function convertAssDocument(text, mode = 'original', convert = convertAssPlainText) {
        if (mode === 'original' || !conversionModes.includes(mode)) return text;
        let events = false, fields = 0;
        return text.split(/(\r\n|\n|\r)/).map((line, i) => {
            if (i % 2) return line;
            const section = /^\s*\[([^\]]+)\]/.exec(line);
            if (section) { events = section[1].trim().toLowerCase() === 'events'; fields = 0; return line; }
            if (!events) return line;
            const format = /^\s*Format\s*:\s*(.*)$/i.exec(line);
            if (format) {
                const cols = format[1].split(',').map(x => x.trim().toLowerCase());
                // ASS/SSA require Text to be the final field; do not guess on malformed formats.
                fields = cols.length >= 2 && cols.at(-1) === 'text' && cols.includes('start') && cols.includes('end') ? cols.length : 0;
                return line;
            }
            const head = /^\s*Dialogue\s*:/i.exec(line);
            if (!head || !fields) return line;
            let end = head[0].length - 1;
            for (let n = 1; n < fields; n++) {
                end = line.indexOf(',', end + 1);
                if (end < 0) return line;
            }
            return line.slice(0, end + 1) + convertAssDialogue(line.slice(end + 1), mode, convert);
        }).join('');
    }
    // Global ASS font scaling is a document transform, never a Canvas zoom.
    // Scale style Fontsize and absolute \fs tags (including inside \t). Relative
    // \fs+/- tags, reset tags, \fscx/y, positions, drawings and timings are untouched.
    const normalizeAssScale = value => Number.isFinite(value) ? Math.round(Math.max(50,Math.min(200,value))/5)*5 : 100;
    function scaleAssDocument(text, value=100) {
        const factor=normalizeAssScale(value)/100;
        if(factor===1)return text;
        const scaled=n=>Number.isFinite(+n)&&+n>0?String(+(+n*factor).toFixed(4)):n;
        let section='',fontIndex=-1,fieldCount=0;
        return text.split(/(\r\n|\n|\r)/).map((line,i)=>{
            if(i%2)return line;
            const head=/^\s*\[([^\]]+)\]/.exec(line);
            if(head){section=head[1].trim().toLowerCase();fontIndex=['v4+ styles','v4 styles','v4++ styles'].includes(section)?2:-1;fieldCount=section==='events'?10:0;return line;}
            const styles=['v4+ styles','v4 styles','v4++ styles'].includes(section);
            if(!styles&&section!=='events')return line;
            const format=/^\s*Format\s*:\s*(.*)$/i.exec(line);
            if(format){const cols=format[1].split(',').map(x=>x.trim().toLowerCase());if(styles)fontIndex=cols.indexOf('fontsize');else fieldCount=cols.at(-1)==='text'&&cols.includes('start')&&cols.includes('end')?cols.length:0;return line;}
            if(styles&&fontIndex>=0){const m=/^\s*Style\s*:/i.exec(line);if(!m)return line;const parts=line.slice(m[0].length).split(',');if(fontIndex>=parts.length)return line;parts[fontIndex]=parts[fontIndex].replace(/^(\s*)(\d+(?:\.\d*)?|\.\d+)(\s*)$/,(all,a,n,b)=>a+scaled(n)+b);return m[0]+parts.join(',');}
            if(section!=='events'||!fieldCount)return line;
            const dialogue=/^\s*Dialogue\s*:/i.exec(line);if(!dialogue)return line;
            let end=dialogue[0].length-1;for(let n=1;n<fieldCount;n++){end=line.indexOf(',',end+1);if(end<0)return line;}
            return line.slice(0,end+1)+line.slice(end+1).replace(/\{[^}]*\}/g,block=>block.replace(/\\fs(\s*)(\d+(?:\.\d*)?|\.\d+)/g,(all,space,n)=>'\\fs'+space+scaled(n)));
        }).join('');
    }
    // ---- 08. Per-video choice persistence ----
    // Per-video choices are separate from the media cache and subtitle styling.
    const PREF_KEY = 'qds-subtitle-choice-v1', PREF_LIMIT = 500;
    const validFid = id => typeof id === 'string' && /^[a-f0-9]{32}$/i.test(id);
    const trackIdentity = t => ({ id: t.id, language: String(t.extendedLanguage || t.language || 'und').toLowerCase(), name: String(t.name || '').trim().slice(0, 300), codec: t.codec });
    function validChoice(x) {
        if (!x || typeof x !== 'object')
            return false;
        if (x.kind === 'off' || x.kind === 'local')
            return true;
        if (x.kind === 'cloud')
            return validFid(x.fid) && typeof x.name === 'string' && x.name.length <= 1000 && supported(x.name);
        const t = x.track;
        return x.kind === 'embedded' && Number.isSafeInteger(t?.id) && t.id > 0 && typeof t.language === 'string' && /^[a-z0-9-]{1,35}$/i.test(t.language) && typeof t.name === 'string' && t.name.length <= 300 && t.codec === 'tx3g';
    }
    function readChoices(storage) {
        const out = { enabled: true, videos: {}, secondaryVideos: {} };
        try {
            const x = JSON.parse(storage.getItem(PREF_KEY) || '{}');
            if (typeof x.enabled === 'boolean')
                out.enabled = x.enabled;
            for (const [fid, v] of Object.entries(x.videos || {}).filter(([id, v]) => validFid(id) && validChoice(v) && Number.isFinite(v.at)).sort((a, b) => b[1].at - a[1].at).slice(0, PREF_LIMIT))
                out.videos[fid] = v;
            for (const [fid, v] of Object.entries(x.secondaryVideos || {}).filter(([id, v]) => validFid(id) && validChoice(v) && Number.isFinite(v.at)).sort((a,b)=>b[1].at-a[1].at).slice(0,PREF_LIMIT)) out.secondaryVideos[fid]=v;
        }
        catch { }
        return out;
    }
    function saveChoice(db, fid, choice, at = Date.now(), secondary = false) {
        if (!db.enabled || !validFid(fid) || !validChoice(choice))
            return false;
        const field = secondary ? "secondaryVideos" : "videos";
        db[field] ??= {};
        db[field][fid] = { ...choice, at };
        db[field] = Object.fromEntries(Object.entries(db[field]).sort((a, b) => b[1].at - a[1].at).slice(0, PREF_LIMIT));
        return true;
    }
    function matchPreference(tracks, choice, sameVideo = false) {
        // Track identities are meaningful only within the same video.
        if (!sameVideo || !validChoice(choice) || choice.kind !== 'embedded')
            return null;
        const wanted = choice.track, eligible = tracks.filter(t => t.codec === 'tx3g'), describe = t => trackIdentity(t);
        const language = t => describe(t).language === wanted.language;
        const name = t => describe(t).name.toLowerCase() === wanted.name.toLowerCase();
        const exact = eligible.find(t => t.id === wanted.id && language(t) && name(t));
        if (exact)
            return exact;
        if (wanted.language === 'und' && !wanted.name)
            return null;
        const matchingLanguage = eligible.filter(language);
        if (wanted.name) {
            const named = matchingLanguage.filter(name);
            if (named.length === 1)
                return named[0];
            if (named.length > 1)
                return null;
        }
        if (matchingLanguage.length === 1 && (!wanted.name || name(matchingLanguage[0])))
            return matchingLanguage[0];
        return null;
    }
    // ---- Caption style schema (shared by native cues, measurement and settings) ----
    const FONT_OPTIONS = Object.freeze({
        default: ['默认字体', ''],
        sans: ['无衬线', 'Arial, "Microsoft YaHei", "PingFang SC", sans-serif'],
        yahei: ['微软雅黑', '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'],
        heiti: ['黑体', 'SimHei, "Heiti SC", "Noto Sans CJK SC", sans-serif'],
        song: ['宋体', 'SimSun, Songti SC, "Noto Serif CJK SC", serif'],
        kai: ['楷体', 'KaiTi, "Kaiti SC", "Noto Serif CJK SC", serif'],
        serif: ['衬线', '"Times New Roman", SimSun, serif'],
        mono: ['等宽', 'Consolas, monospace']
    });
    const defaults = Object.freeze({ color: '#ffffff', x: 50, y: 100, size: 'normal', opacity: 50, conversion: 'original', autoMatch: true, secondaryX: 50, secondaryY: 8, secondarySync: false, secondaryGap: 1, font: 'default', bold: false, outlineWidth: 0, outlineColor: '#000000', shadow: 0, assEffects: false, assFontScale: 100 });
    const clampPercent = v => Math.max(0, Math.min(100, v));
    const sizeFactors = Object.freeze({small:.75, normal:1, large:1.3, huge:1.6});
    const validColor = x => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
    function normalizeStyle(x) {
        const out = {...defaults};
        if (!x || typeof x !== 'object') return out;
        for (const key of ['color','outlineColor']) if (validColor(x[key])) out[key]=x[key];
        for (const key of ['x','y','opacity','secondaryX','secondaryY','shadow']) if (Number.isFinite(x[key])) out[key]=clampPercent(x[key]);
        if (!Number.isFinite(x.y) && ['top','middle','bottom'].includes(x.position)) out.y={top:8,middle:50,bottom:100}[x.position];
        if (Object.hasOwn(sizeFactors,x.size)) out.size=x.size;
        if (conversionModes.includes(x.conversion)) out.conversion=x.conversion;
        for (const key of ['autoMatch','secondarySync','bold','assEffects']) if (typeof x[key]==='boolean') out[key]=x[key];
        out.assFontScale=normalizeAssScale(x.assFontScale);
        if (Number.isFinite(x.secondaryGap)) out.secondaryGap=Math.max(0,Math.min(10,x.secondaryGap));
        if (typeof x.font==='string' && Object.hasOwn(FONT_OPTIONS,x.font)) out.font=x.font;
        if (Number.isFinite(x.outlineWidth)) out.outlineWidth=Math.round(Math.max(0,Math.min(4,x.outlineWidth))*2)/2;
        return out;
    }
    function readStyle(storage) {
        try { return normalizeStyle(JSON.parse(storage.getItem('qds-subtitle-style') || '{}')); }
        catch { return {...defaults}; }
    }
    // WebVTT supports text-shadow but not -webkit-text-stroke. Use a circular
    // set of zero-blur shadows, plus an optional independent soft shadow.
    function captionShadow(style) {
        const parts=[];
        const r=style.outlineWidth;
        if(r>0) {
            const count=r>2?16:8;
            for(let i=0;i<count;i++) {
                const a=2*Math.PI*i/count;
                parts.push(`${+(r*Math.cos(a)).toFixed(2)}px ${+(r*Math.sin(a)).toFixed(2)}px 0 ${style.outlineColor}`);
            }
        }
        if(style.shadow>0) parts.push(`0 2px 4px rgba(0,0,0,${style.shadow/100})`);
        return parts.join(', ') || 'none';
    }
    function captionCss(style) {
        const font=FONT_OPTIONS[style.font][1];
        return `color:${style.color};background-color:rgba(0,0,0,${1-style.opacity/100});font-size:${sizeFactors[style.size]*100}%;${font?`font-family:${font};`:''}${style.bold?'font-weight:bold;':''}text-shadow:${captionShadow(style)};`;
    }
    function measureFont(style,h) {
        return `${style.bold?'bold ':''}${Math.max(12,h*.05)*sizeFactors[style.size]}px ${FONT_OPTIONS[style.font][1] || 'sans-serif'}`;
    }
    // Node test harness imports the exact shipped implementation, not a copy.
    if (typeof module === 'object' && module.exports) {
        module.exports = { registerTimeline, timelineWindow, scaleAssDocument, normalizeAssScale, convertAssDocument, exportRanges, collectSrt, srtTime, srtBlock, exportFilename, normalizeStyle, readStyle, captionShadow, captionCss, measureFont, directorySubtitles, listSubtitleFolder, autoMatches, automaticAllowed, readChoices, saveChoice, matchPreference, trackIdentity, validChoice, diskOpen, diskGet, diskPut, diskDrop, diskStats, diskClear, assetKey, windowKey, windowEntries, mergeWindow, convertChinese, cueText, trackDescription, request, readRange, readMoov, parseMetadata, compactMoov, packMoov, unpackMoov, storeMoov, indexTrack, extract, decode, decodeFile, parseExternal, pool, ranges, matching, listFolder, cloudFile };
        return;
    }
    // ---- 09. Browser controller and lifecycle ----
    // DOM ownership is shared across userscript sandboxes. Recognize Quark's
    // native toolbar by its HAR-confirmed CSS module classes, never by label alone.
    const instanceRoot = document.documentElement;
    const instanceAttr = 'data-qds-controller-active';
    if (instanceRoot.hasAttribute(instanceAttr))
        return;
    instanceRoot.setAttribute(instanceAttr, '');
    const HOST_ID = 'quark-subtitles-menu';
    const HOST_SELECTOR = `[id="${HOST_ID}"]`;
    let session = null, host = null;
    let open = false, closeTimer = 0, panelHideTimer = 0, subHideTimer = 0, hoverGraceUntil = 0;
    const videoTracks = new WeakMap();
    let controller = null;
    function removeDuplicateHosts(root = document) {
        if (root.nodeType === 1 && root.matches(HOST_SELECTOR) && root !== host) {
            root.remove();
            return;
        }
        for (const el of root.querySelectorAll?.(HOST_SELECTOR) || []) {
            if (el !== host)
                el.remove();
        }
    }
    // Track ownership survives source/quality changes on the same HTMLVideoElement.
    // TextTrack has no removal API; reusing ours prevents accumulation on SPA playback.
    function ownedTracks(video) {
        if (!videoTracks.has(video))
            videoTracks.set(video, new Map());
        return videoTracks.get(video);
    }
    let choices = readChoices({ getItem: k => localStorage.getItem(k) });
    function persistChoices() { try {
        localStorage.setItem(PREF_KEY, JSON.stringify(choices));
    }
    catch (e) {
        log('字幕偏好无法保存', e.message);
    } }
    // Rewrite legacy records once so the removed global preference is not retained.
    try {
        const raw = localStorage.getItem(PREF_KEY);
        if (raw && Object.hasOwn(JSON.parse(raw) || {}, 'preferred'))
            persistChoices();
    }
    catch { }
    function remember(s, choice) { if (active(s) && saveChoice(choices, s.fid, choice, Date.now(), !!s.owner))
        persistChoices(); }
    function closeByUser(s) { if (session !== rootSession(s))
        return; s.localImport?.abort(); cancelAuto(s); stopSelection(s); if (s.awaitingSource) {
        if (saveChoice(choices, s.fid, { kind: 'off' }, Date.now(), !!s.owner))
            persistChoices();
    }
    else
        remember(s, { kind: 'off' }); status(s, '字幕已关闭'); }
    async function restoreChoice(s, choice = null, sameVideo = false) {
        if (!active(s) || !validFid(s.fid) || !validHostSafe(s.url) || (!sameVideo && !choices.enabled))
            return;
        const stored = (s.owner ? choices.secondaryVideos : choices.videos)[s.fid];
        const selected = choice || (choices.enabled ? stored : null);
        if (!selected || selected.kind === 'off' || selected.kind === 'local')
            return;
        const exact = !!choice || !!stored, intent = s.intent, epoch = choiceEpoch;
        if (selected.kind === 'cloud') {
            if (exact && validChoice(selected) && active(s) && s.intent === intent && epoch === choiceEpoch)
                await loadCloud(s, { fid: selected.fid, file_name: selected.name }, false);
            return;
        }
        if (selected.kind !== 'embedded')
            return;
        try {
            const m = await metadata(s);
            if (!active(s) || s.intent !== intent || s.selection || epoch !== choiceEpoch || (!sameVideo && !choices.enabled))
                return;
            const t = matchPreference(m.tracks, selected, exact);
            if (t)
                await embedded(s, t.id, false);
        }
        catch { } // The existing metadata error/status and manual retry UI remain available.
    }
    let choiceEpoch = 0;
    function cancelAuto(s) { if (!s)
        return; s.autoCancelled = true; s.autoJob?.abort(); if (s.autoDownload && s.job === s.autoDownload)
        s.autoDownload.abort(); }
    async function ensureDirectorySubtitles(s, retry = false) {
        if (!active(s) || !validFid(s.fid)) return [];
        if (s.directoryCandidates !== null) return s.directoryCandidates;
        if (s.directoryPromise) return s.directoryPromise;
        if (s.directoryError && !retry) throw Error(s.directoryError);
        s.directoryError = null;
        const token = progressStart(s, 'directory', '正在查找同目录字幕…', 'external');
        s.directoryPromise = (async () => {
            try {
                const info = s.fileInfo || (await api('/file/info', { fid: s.fid, _fetch_full_path: 0 }, s.life.signal)).data;
                ensure(s);
                const parent = String(info?.pdir_fid ?? '');
                assert(typeof info?.file_name === 'string' && (parent === '0' || validFid(parent)), '无法获取视频所在目录');
                s.fileInfo = info;
                const files = await listSubtitleFolder(parent, s.life.signal);
                ensure(s);
                s.directoryCandidates = files;
                s.autoCandidates = autoMatches(info.file_name, files);
                return files;
            }
            catch (e) {
                if (active(s)) s.directoryError = e.message;
                throw e;
            }
            finally {
                s.directoryPromise = null;
                progressEnd(s, 'directory', token);
                if (active(s) && menuPage === 'external') render();
            }
        })();
        return s.directoryPromise;
    }
    async function autoFind(s) {
        if (!active(s) || s.autoStarted || s.autoCancelled || !validFid(s.fid) || !validHostSafe(s.url) || !automaticAllowed(prefs.autoMatch, choices.enabled && !!choices.videos[s.fid], s.selection, s.intent))
            return;
        s.autoStarted = true;
        const ac = new AbortController();
        s.autoJob = ac;
        const intent = s.intent;
        const valid = () => active(s) && s.autoJob === ac && !ac.signal.aborted && !s.autoCancelled && prefs.autoMatch && s.intent === intent && !s.selection && !(choices.enabled && choices.videos[s.fid]);
        try {
            await ensureDirectorySubtitles(s);
            if (!valid()) return;
            if (s.autoCandidates.length === 1) {
                const f = s.autoCandidates[0], remembered = choices.enabled ? choices.secondaryVideos[s.fid] : null;
                // A remembered or currently selected secondary cloud file takes precedence
                // over the automatic primary selection; do not race to claim its track.
                if (!(remembered?.kind === 'cloud' && remembered.fid === f.fid) && s.secondary?.selection !== 'cloud:' + f.fid)
                    await loadCloud(s, f, false, true);
            }
        }
        catch (e) {
            if (valid()) log('自动匹配外挂字幕失败', e.message);
        }
        finally {
            s.autoFinished = true;
            if (s.autoJob === ac)
                s.autoJob = null;
        }
    }
    function startChoice(s) {
        if (!active(s) || !validFid(s.fid) || !validHostSafe(s.url)) return;
        // Start the primary first, but always restore the saved secondary independently.
        if (choices.enabled && choices.videos[s.fid]) void restoreChoice(s);
        else void autoFind(s);
        if (choices.enabled && choices.secondaryVideos[s.fid])
            void restoreSecondary(s, choices.secondaryVideos[s.fid]);
    }
    const labels = new Intl.DisplayNames(['zh-CN'], { type: 'language', fallback: 'code' });
    function langName(l) { try {
        return l === 'und' ? '未知语言' : labels.of(l) || l;
    }
    catch {
        return l || '未知语言';
    } }
    function title(t) { const language = langName(t.extendedLanguage || t.language); return t.name && t.name.toLowerCase() !== language.toLowerCase() ? `${language}（${t.name}）` : language; }
    const src = v => v?.currentSrc || v?.src || '';
    function chooseVideo() { const fs = document.fullscreenElement; return [...document.querySelectorAll('video')].filter(v => { const r = v.getBoundingClientRect(); return r.width > 80 && r.height > 60 && (!fs || fs === v || fs.contains(v)); }).sort((a, b) => { const score = v => v.clientWidth * v.clientHeight * (v.paused ? 1 : 2); return score(b) - score(a); })[0] || null; }
    function rootSession(s) { return s?.owner || s; }
    function otherSlot(s) { return s?.owner || s?.secondary; }
    function selectedSlot(s = session) { return s?.dualEnabled && s.editSlot === "secondary" ? s.secondary : s; }
    function active(s) { return !!s && session === rootSession(s) && (!s.owner || s.owner.dualEnabled) && !s.awaitingSource && !s.life.signal.aborted && s.video.isConnected && src(s.video) === s.url && currentFid() === s.fid; }
    function ensure(s) { assert(active(s), '播放源已变化'); }
    function status(s, msg) { if (active(s)) {
        s.status = msg;
        if (host && selectedSlot(session) === s) host.shadowRoot.querySelector('.trigger').title = msg;
        if (!isSettingsPage() || cloudOpen) render();
    } }
    // One progress owner per operation; stale callbacks cannot replace a newer operation.
    // ---- 10. Operation progress ----
    function progressStart(s, key, label, kind = key === 'metadata' ? 'embedded' : 'external') { const token = { label, done: 0, total: null, kind }; s.progress ??= new Map(); s.progress.set(key, token); showProgress(s); return token; }
    function progressUpdate(s, key, token, label, done, total) { if (!active(s) || s.progress?.get(key) !== token)
        return; Object.assign(token, { label, done, total }); showProgress(s); }
    function progressRetry(s, key, token, id, event) { if (!token || !active(s) || s.progress?.get(key) !== token)
        return; token.retries ??= new Map(); if (event)
        token.retries.set(id, event);
    else
        token.retries.delete(id); showProgress(s); }
    function progressEnd(s, key, token) { if (s.progress?.get(key) !== token)
        return; s.progress.delete(key); showProgress(s); }
    function showProgress(s) {
        if (session !== rootSession(s) || !host) return;
        const root = rootSession(s); s = selectedSlot(root);
        const tasks = [...(s.owner ? root.progress.values() : [])].filter(t => t === root.progress.get("metadata")).concat([...s.progress.values()]);
        for (const kind of ['embedded', 'external']) {
            const item = host.shadowRoot.querySelector(`.parent[data-kind="${kind}"]`);
            if (!item)
                continue;
            const small = item.querySelector('small'), task = tasks.filter(t => t.kind === kind).at(-1);
            if (!task) {
                const failure = kind === 'embedded' ? (s.metaError || s.failedWindows?.size) : s.cloudRetry;
                small.textContent = failure ? '加载失败 ›' : item.dataset.value ? item.dataset.value + ' ›' : '›';
                item.removeAttribute('data-loading');
                if (failure)
                    item.title = '加载失败，可在二级菜单重试';
                else
                    item.removeAttribute('title');
                continue;
            }
            const known = Number.isFinite(task.total) && task.total > 0, pct = known ? Math.max(0, Math.min(100, Math.floor(task.done / task.total * 100))) : null;
            const segment = task.label.match(/（(\d+\/\d+) 段）/);
            const stage = task.label.includes('索引') ? '检测' : '加载';
            const retry = [...task.retries?.values() || []].sort((a, b) => b.attempt - a.attempt)[0];
            small.textContent = retry ? `重试 ${retry.attempt}/${retry.max}${known ? ' ' + pct + '%' : ''} ›` : (segment ? segment[1] + ' ' : stage + ' ') + (known ? pct + '%' : '中…') + ' ›';
            item.dataset.loading = 'true';
            item.title = task.label + (known ? ` ${pct}%` : '') + (retry ? ` · ${retry.message}，重试 ${retry.attempt}/${retry.max}` : '');
        }
    }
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
    function releaseAssAssets(){const pending=assAssetsPromise;assAssetsPromise=null;assAssetsAbort?.abort();assAssetsAbort=null;pending?.then(x=>{for(const url of x.urls)URL.revokeObjectURL(url);},()=>{});}
    function assBlockReason(s){
        if(!s||!active(s))return '无活动视频';
        if(!prefs.assEffects)return '特效开关已关闭';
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
        if(s.assRender?.ready)return {short:'特效引擎已就绪',detail:'Worker 已报告就绪；繁简模式：'+s.assRender.mode+'；字号：'+s.assRender.scale+'%；是否实际显示特效需观察视频画面。'};
        return {short:'特效加载中…',detail:s.assRender?.stage||assAssetStage};
    }
    function updateAssSettingsAvailability(){
        if(!host||!session)return;
        const slot=selectedSlot(session),slots=session.dualEnabled?[session,session.secondary]:[session];
        const ready=slots.filter(x=>x.assRender?.ready),hasNative=slots.some(x=>x.track&&!x.assRender?.ready);
        const nativeDisabled=ready.length>0&&!hasNative;
        const linked=session.dualEnabled&&prefs.secondarySync&&session.track&&session.secondary.track;
        const eligible=slots.some(x=>assEligible(x));
        for(const row of host.shadowRoot.querySelectorAll('[data-ass-control]')){
            const kind=row.dataset.assControl;
            const disabled=kind==='native'?nativeDisabled:kind==='position'?!!slot.assRender?.ready&&!linked:kind==='scale'?!eligible:false;
            row.dataset.unavailable=String(disabled);
            row.title=kind==='native'?(nativeDisabled?'ASS 原始特效使用文件自身的样式':ready.length?'仅影响普通文本字幕':''):kind==='position'&&disabled?'ASS 原始特效使用文件自身的位置':kind==='scale'?'调整所有 ASS 特效字幕的原始字号比例，不改变普通字幕；松开滑块后生效':'';
            if(row.matches('button,input,select'))row.disabled=disabled;
            for(const el of row.querySelectorAll('input,select,button'))el.disabled=disabled;
            if(kind==='scale')row.hidden=!eligible;
        }
    }
    function updateAssStatus(){
        if(!host||!session)return;
        for(const e of host.shadowRoot.querySelectorAll('[data-ass-status]')){
            const slot=e.dataset.assStatus==='secondary'?session.secondary:e.dataset.assStatus==='primary'?session:selectedSlot(session);
            const x=assState(slot);e.textContent=x.short;e.title=x.detail;
        }
        updateAssSettingsAvailability();
    }
    function showAssDiagnostic(){
        const s=session,slots=s?.dualEnabled?[s,s.secondary]:[s];
        const text=['ASS 特效诊断 · v0.4.0',...slots.flatMap(slot=>{const x=assState(slot);return [(slot?.owner?'副字幕：':'主字幕：')+x.short,x.detail];}),'资源阶段：'+assAssetStage,'引擎缓存命中：'+assCacheHits+'/'+(assCacheHits+assCacheMisses),'双字幕：'+(s?.dualEnabled?'开启':'关闭'),'同步分区：'+(prefs.secondarySync?'开启':'关闭'),'繁简转换：'+prefs.conversion].join('\n');
        log(text);window.prompt('请复制诊断内容（不包含字幕正文或视频地址）',text);
    }
    function disposeAss(s,restore=true){
        const a=s?.assRender;if(!a)return;
        s.assRender=null;a.dead=true;clearTimeout(a.timeout);cancelAnimationFrame(a.frame);a.observer?.disconnect();for(const release of a.listeners||[])release();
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
            g={left:full.left+(full.width-width)*prefs.x/100,top:full.top+full.height*band.start/100+(areaH-height)/2,width,height};
        }
        const op=a.layer.offsetParent,origin=op?.getBoundingClientRect()||container.getBoundingClientRect();
        const sx=op?.offsetWidth?origin.width/op.offsetWidth:1,sy=op?.offsetHeight?origin.height/op.offsetHeight:1;
        const dx=sx>0?sx:1,dy=sy>0?sy:1;
        const left=(g.left-origin.left)/dx+(op?.scrollLeft||0)-(op?.clientLeft||0),top=(g.top-origin.top)/dy+(op?.scrollTop||0)-(op?.clientTop||0);
        const clip=full.clip,clipPath=`inset(${Math.max(0,clip.top-g.top)/dy}px ${Math.max(0,g.left+g.width-clip.right)/dx}px ${Math.max(0,g.top+g.height-clip.bottom)/dy}px ${Math.max(0,clip.left-g.left)/dx}px)`;
        const boxKey=[left,top,g.width/dx,g.height/dy,clipPath].join(':');
        if(boxKey!==a.box){Object.assign(a.layer.style,{left:left+'px',top:top+'px',width:g.width/dx+'px',height:g.height/dy+'px',clipPath});a.box=boxKey;}
        // Preserve the authored aspect ratio; cap pixel workload in fullscreen.
        const scale=Math.min(1,1080/full.height,1920/full.width),w=Math.max(1,Math.round(full.width*scale)),h=Math.max(1,Math.round(full.height*scale));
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
        const mode=prefs.conversion,scale=prefs.assFontScale;
        if(s.assConversionMode!==mode||s.assFontScale!==scale){disposeAss(s);s.assFailure=null;s.assConversionMode=mode;s.assFontScale=scale;}
        if(s.assFailure||s.assRender)return;
        const a={track:s.track,mode,scale,dead:false,ready:false,frame:0,time:-1,size:''};s.assRender=a;
        const valid=()=>s.assRender===a&&!a.dead&&s.track===a.track&&prefs.conversion===a.mode&&prefs.assFontScale===a.scale&&assEligible(s);
        const failed=err=>{
            if(!valid())return;
            s.assFailure=(a.stage||assAssetStage)+'：'+String(err?.message||err?.type||err||'ASS 引擎初始化失败');disposeAss(s);log('ASS 原始特效回退：',s.assFailure);updateAssStatus();
            if(open&&menuPage==='external')render();
        };
        a.timeout=setTimeout(()=>failed(Error('ASS 渲染初始化超时')),90000);updateAssStatus();
        loadAssAssets().then(({Octopus,workerUrl,fontUrl})=>{
            if(!valid())return;
            a.stage='处理 ASS 字幕正文';updateAssStatus();
            const content=scaleAssDocument(convertAssDocument(s.assText,a.mode),a.scale);
            if(!valid())return;
            a.stage='创建 Worker / 初始化 libass';updateAssStatus();
            const layer=document.createElement('div'),canvas=document.createElement('canvas');
            const initial=assGeometry(s.video),initialScale=Math.min(1,1080/initial.height,1920/initial.width);canvas.width=Math.max(1,Math.round(initial.width*initialScale));canvas.height=Math.max(1,Math.round(initial.height*initialScale));
            layer.className='qds-ass-overlay';layer.dataset.slot=s.owner?'secondary':'primary';layer.style.cssText='position:absolute;pointer-events:none;z-index:2;overflow:hidden;visibility:hidden;';
            canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';layer.append(canvas);a.layer=layer;a.canvas=canvas;
            const container=assContainer(s.video);assert(container,'播放器容器不可用');container.append(layer);
            a.engine=new Octopus({canvas,subContent:content,workerUrl,fallbackFont:fontUrl,fonts:[],renderMode:'wasm-blend',targetFps:24,libassMemoryLimit:64,libassGlyphLimit:32,maxRenderHeight:1080,
                onReady:()=>queueMicrotask(()=>{if(!valid())return;try{a.ready=true;syncAssFrame(s,a,true);if(!valid())return;clearTimeout(a.timeout);a.track.mode='hidden';a.stage='渲染中';bindAssClock(s,a,failed);layoutLinked(s);updateAssStatus();
                    let last=0;const frame=now=>{if(!valid())return;try{if(now-last>=40){syncAssFrame(s,a);last=now;}if(valid())a.frame=requestAnimationFrame(frame);}catch(e){failed(e);}};a.frame=requestAnimationFrame(frame);
                    if(open&&menuPage==='external')render();}catch(e){failed(e);}}),onError:err=>queueMicrotask(()=>failed(err))});
        }).catch(failed);
    }
    // ---- 11. Subtitle selection and rendering ----
    function stopSelection(s) {
        disposeAss(s,false);s.assText=null;s.assFailure=null;s.assConversionMode=null;s.assFontScale=null;
        s.intent++;
        s.job?.abort();
        s.windowAbort?.abort();
        s.job = null;
        s.task = null;
        s.windowAbort = null;
        s.loading = null;
        s.progress.delete('selection');
        s.selection = null;
        s.failedWindows.clear();
        s.cloudRetry = null;
        s.ready.clear();
        s.queued = null;
        s.externalCues = null;
        clearTrack(s);
        showProgress(s);
    }
    function clearTrack(s) { disposeAss(s,false);const root=rootSession(s); if (s.track) {
        if (s.cueLayoutListener) s.track.removeEventListener('cuechange', s.cueLayoutListener);
        s.cueLayoutListener = null;
        s.track.mode = 'hidden';
        for (const cue of Array.from(s.track.cues || []))
            s.track.removeCue(cue);
        s.track.mode = 'disabled';
        s.track = null;
        s.cueOriginal?.clear();
    } if (!root.track && !root.secondary?.track) { for (const [t, mode] of root.previous) {
        if (t.mode === 'disabled') t.mode = mode;
    } root.previous.clear(); s.video.removeAttribute('data-qds-styled'); } else if (prefs.secondarySync) applyStyle(root,false); }
    function activate(s, key, label, language) {
        assert(otherSlot(s)?.selection !== key, "主副字幕不能选择同一轨道");
        const root = rootSession(s);
        stopSelection(s);
        s.job = new AbortController();
        s.selection = key;
        s.ready = new Set();
        for (const t of Array.from(s.video.textTracks || [])) {
            if (t.mode === 'showing' && ![...root.own.values()].includes(t)) {
                root.previous.set(t, t.mode);
                t.mode = 'disabled';
            }
        }
        // Reuse only matching label/language on the same video. Avoid mutating other extensions' tracks.
        const k = JSON.stringify([s.owner ? 'secondary' : 'primary', key.startsWith('embedded:') ? key : 'external', language, label]);
        let track = s.own.get(k);
        if (!track) {
            track = s.video.addTextTrack('subtitles', s.owner ? `副字幕 · ${label}` : label, language);
            s.own.set(k, track);
        }
        s.track = track;
        s.cueLayoutListener = () => { if(active(s)) layoutLinked(s); };
        track.addEventListener('cuechange', s.cueLayoutListener);
        s.cueOriginal = new Map();
        track.mode = 'hidden';
        for (const cue of Array.from(track.cues || []))
            track.removeCue(cue);
        s.cueKeys = new Set();
        track.mode = 'showing';
        applyStyle(s, false);
        if (!isSettingsPage() || menuPage==='export' || cloudOpen) render();
        else updateAssStatus();
        return s.job;
    }
    function append(s, cues) { const t = s.track; if (!t)
        return; for (const c of cues) {
        const key = JSON.stringify([c.start, c.end, c.text]);
        if (s.cueKeys.has(key))
            continue;
        const start = Math.max(0, c.start + s.offset), end = c.end + s.offset;
        if (end <= start)
            continue;
        const body = cueText(c.text, prefs.conversion);
        const cue = new VTTCue(start, end, body);
        positionCue(cue, s.video, s);
        t.addCue(cue);
        s.cueOriginal.set(cue, c.text);
        s.cueKeys.add(key);
    } layoutLinked(s); }
    function updateConversion(s) { for (const [cue, raw] of s.cueOriginal || []) {
        cue.text = cueText(raw, prefs.conversion);
        positionCue(cue, s.video, s);
    } }
    function refreshCues(s) { if(s.assRender?.ready){try{syncAssFrame(s,s.assRender,true);}catch(e){disposeAss(s);s.assFailure=e.message;}} if (!s.track)
        return; s.track.mode = 'hidden'; for (const c of Array.from(s.track.cues || []))
        s.track.removeCue(c); s.cueKeys.clear(); s.cueOriginal?.clear(); s.ready.clear(); s.failedWindows?.clear(); s.track.mode = 'showing'; if (s.externalCues) {
        append(s, s.externalCues);if(s.assRender?.ready)s.track.mode='hidden';
    }
    else if (s.task) {
        s.queued = true;
        s.windowAbort?.abort();
    }
    else {
        void loadWindow(s, true);
    } }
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
                    if (menuPage === 'export') render();
                    return s.meta;
                }
                finally {
                    progressEnd(s, 'metadata', token);
                }
            })().catch(e => { s.metaPromise = null; if (active(s)) {
                s.metaError = e.message;
                status(s, `内嵌字幕检测失败：${e.message}（可手动重试）`);
                if(menuPage==='export')render();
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
    function exportEntryLabel(job) { return job?`导出字幕（${job.percent??0}%） ›`:'导出字幕 ›'; }
    function exportStatus(root) {
        if (!root || session!==root || !host) return;
        const job=root.exportJob, sh=host.shadowRoot;
        const entry=sh.querySelector('[data-export-entry]');if(entry)entry.textContent=exportEntryLabel(job);
        const indicator=sh.querySelector('[data-export-status]');
        if (indicator) { indicator.textContent=job ? job.label : root.exportResult || '选择内嵌字幕轨道'; indicator.title=indicator.textContent; }
        const cancel=sh.querySelector('[data-export-cancel]'); if(cancel) cancel.disabled=!job || job.ac.signal.aborted;
        const conversion=sh.querySelector('[data-export-conversion]');if(conversion)conversion.disabled=!!job;
        for(const row of sh.querySelectorAll('[data-export-track-id]')) row.disabled=!!job || row.dataset.supported!=='true';
    }
    function saveSrtFile(text, name) {
        const url=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'application/x-subrip;charset=utf-8'}));
        const a=document.createElement('a');a.href=url;a.download=name;a.hidden=true;
        try { document.body.append(a);a.click(); } finally { a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000); }
    }
    async function exportEmbedded(s,id) {
        const root=rootSession(s);
        if(!active(root)||root.exportJob)return;
        const ac=new AbortController(), job={ac,label:'正在读取字幕索引…',percent:0,conversion:root.exportConversion||'original'};
        const cacheEpoch=diskEpoch;
        root.exportJob=job;root.exportResult='';exportStatus(root);
        const valid=()=>active(root)&&root.exportJob===job&&!ac.signal.aborted;
        const check=()=>assert(valid(),'导出已取消或播放源已变化');
        try {
            const m=await metadata(root);check();
            const t=m.tracks.find(x=>x.id===id);assert(t?.codec==='tx3g','此字幕格式暂不支持导出');
            if(!root.indexes.has(id))root.indexes.set(id,indexTrack(m,t));
            let name=root.fileInfo?.file_name;
            if(!name && validFid(root.fid)) {
                try { name=(await api('/file/info',{fid:root.fid,_fetch_full_path:0},ac.signal)).data?.file_name; }catch{} check();
            }
            let lastPercent=-1, retrying=new Map();
            const show=(done,total)=>{if(!valid())return;const pct=total?Math.min(99,Math.floor(done/total*100)):0;
                if(pct!==lastPercent||retrying.size){lastPercent=pct;job.percent=pct;job.label=retrying.size?`导出重试中 · ${pct}%`:`正在导出 · ${pct}%`;exportStatus(root);}};
            const key=n=>root.diskAsset&&cacheEpoch===diskEpoch?windowKey(root.diskAsset,id,n):null;
            const result=await collectSrt({url:root.url,signal:ac.signal,version:root.mediaVersion,onRetry:(rid,event)=>{if(event)retrying.set(rid,event);else retrying.delete(rid);lastPercent=-1;show(job.done||0,job.total||1);}},root.indexes.get(id),{
                playbackCache:root.raw.get(id),valid,conversion:job.conversion,
                getWindow:async n=>{const k=key(n);return k?diskGet(k):null;},
                putWindow:async(n,entries)=>{const k=key(n);if(k&&valid())await diskPut(k,entries,new TextEncoder().encode(JSON.stringify(entries)).length+256,cacheEpoch);},
                onProgress:(done,total)=>{job.done=done;job.total=total;show(done,total);}
            });
            check();
            // Publish raw samples only after a successful full export, retaining
            // the same Map object if playback is currently using the track.
            let cache=root.raw.get(id);if(!cache){cache=new Map();root.raw.set(id,cache);}
            for(const [k,v] of result.raw)if(!cache.has(k))cache.set(k,v);
            job.percent=100;job.label='正在保存 · 100%';exportStatus(root);
            const filename=exportFilename(name||`video-${root.fid||'subtitle'}`,t);
            saveSrtFile(result.text,job.conversion==='original'?filename:filename.replace(/\.srt$/,job.conversion==='simplified'?'.zh-CN.srt':'.zh-TW.srt'));
            root.exportResult=`已导出 ${result.count} 条字幕`;
        } catch(e) {
            if(session===root)root.exportResult=ac.signal.aborted?'导出已取消':`导出失败：${e.message}`;
        } finally {
            if(root.exportJob===job)root.exportJob=null;
            exportStatus(root);
        }
    }
    function retryWindow(s) { if (!active(s) || !s.selection?.startsWith('embedded:'))
        return; s.failedWindows?.clear(); status(s, '正在重试字幕加载…'); if (s.task) {
        s.queued = true;
        s.windowAbort?.abort();
    }
    else
        void loadWindow(s, true); }
    // ---- 13. External subtitles and cloud browsing ----
    async function external(s, name, bytes, key, job = null, manual = true) { if (!active(s) || (job && job !== s.job))
        return; assert(bytes.length <= MAX_SUB, '字幕文件超过 8 MiB'); const text=decodeFile(bytes,s.encoding);const cues = parseExternal(text, name); if (job) {
        if (job !== s.job)
            return;
        clearTrack(s);
    } activate(s, key, name, 'und'); s.externalCues = cues; append(s, cues); if(/\.(ass|ssa)$/i.test(name)){s.assText=text;reconcileAss(s);} if (manual)
        remember(s, key.startsWith('cloud:') ? { kind: 'cloud', fid: key.slice(6), name } : { kind: 'local' }); status(s, `${name} · ${cues.length} 条`); }
    async function readLocalFile(file, signal, onProgress) {
        return new Promise((resolve, reject) => {
            if (signal.aborted) {
                reject(cancelled());
                return;
            }
            const reader = new FileReader();
            const abort = () => reader.abort();
            const finish = (error, bytes) => {
                signal.removeEventListener('abort', abort);
                error ? reject(error) : resolve(bytes);
            };
            reader.onprogress = onProgress;
            reader.onload = () => finish(null, new Uint8Array(reader.result));
            reader.onerror = () => finish(reader.error || Error('本地字幕读取失败'));
            reader.onabort = () => finish(cancelled());
            signal.addEventListener('abort', abort, { once: true });
            try {
                reader.readAsArrayBuffer(file);
            }
            catch (e) {
                finish(e);
            }
        });
    }
    async function localFiles(s, files) {
        if (!active(s))
            return;
        cancelAuto(s);
        s.localImport?.abort();
        const ac = new AbortController();
        s.localImport = ac;
        let intent = ++s.intent;
        const valid = () => active(s) && s.localImport === ac && !ac.signal.aborted && s.intent === intent;
        try {
            for (const f of files) {
                if (!valid())
                    return;
                if (!supported(f.name)) {
                    status(s, '仅支持 SRT/VTT/ASS/SSA');
                    continue;
                }
                try {
                    assert(f.size <= MAX_SUB, '字幕文件超过 8 MiB');
                    const token = progressStart(s, 'selection', '正在读取本地字幕…');
                    let bytes;
                    try {
                        bytes = await readLocalFile(f, ac.signal, e => {
                            if (valid())
                                progressUpdate(s, 'selection', token, '正在读取本地字幕', e.loaded, e.lengthComputable ? e.total : null);
                        });
                    }
                    finally {
                        progressEnd(s, 'selection', token);
                    }
                    if (!valid())
                        return;
                    const key = 'local:' + Date.now() + ':' + ++s.localCount;
                    s.local.set(key, { name: f.name, bytes });
                    await external(s, f.name, bytes, key);
                    intent = s.intent;
                }
                catch (e) {
                    if (active(s) && s.localImport===ac && !ac.signal.aborted)
                        status(s, e.message);
                }
            }
        }
        finally {
            if (s.localImport === ac)
                s.localImport = null;
        }
    }
    async function browse(s, fid = null, up = false) {
        if (!active(s))
            return;
        s.browseJob?.abort();
        const ac = new AbortController();
        s.browseJob = ac;
        const valid = () => active(s) && s.browseJob === ac && !ac.signal.aborted;
        try {
            s.browsing = true;
            s.browseLoading = true;
            status(s, '正在读取网盘目录…');
            if (!s.fileInfo && s.fid) {
                const j = await api('/file/info', { fid: s.fid, _fetch_full_path: 0 }, ac.signal);
                if (!valid())
                    return;
                s.fileInfo = j.data;
            }
            let target = fid ?? s.fileInfo?.pdir_fid ?? '0';
            if (up) {
                const current = s.folder;
                if (!current || current === '0')
                    return;
                let parent = s.folderParents.get(current);
                if (parent == null) {
                    const j = await api('/file/info', { fid: current, _fetch_full_path: 0 }, ac.signal);
                    if (!valid())
                        return;
                    parent = j.data?.pdir_fid;
                    assert(parent != null && String(parent) !== current && (/^[\da-f]{32}$/i.test(String(parent)) || String(parent) === '0'), '无法获取当前目录的上一级目录');
                    s.folderParents.set(current, String(parent));
                }
                target = parent;
            }
            target = String(target);
            const files = await listFolder(target, ac.signal);
            if (!valid())
                return;
            for (const f of files) {
                if ((f.dir || f.file_type === 0 || f.file_type === '0') && f.fid && String(f.fid) !== target)
                    s.folderParents.set(String(f.fid), target);
            }
            s.folder = target;
            s.files = files.filter(f => f.dir || f.file_type === 0 || f.file_type === '0' || supported(f.file_name));
            s.matches = matching(s.fileInfo?.file_name || '', files.filter(f => !f.dir && f.file_type !== 0 && f.file_type !== '0'));
            s.browsing = true;
            s.browseLoading = false;
            status(s, `目录：${s.files.length} 项`);
        }
        catch (e) {
            if (valid()) {
                s.browseLoading = false;
                status(s, `网盘读取失败：${e.message}`);
            }
        }
        finally {
            if (valid() && s.browseLoading) {
                s.browseLoading = false;
                render();
            }
        }
    }
    async function loadCloud(s, f, manual = true, auto = false) { if (!active(s))
        return; if (manual) {
        s.localImport?.abort();
        cancelAuto(s);
    } if (auto && (!prefs.autoMatch || s.autoCancelled))
        return; let job, token, intent, epoch = choiceEpoch; try {
        const key = 'cloud:' + f.fid;
        if (otherSlot(s)?.selection === key) { status(s, "主副字幕不能选择同一轨道"); return; }
        stopSelection(s);
        intent = s.intent;
        job = new AbortController();
        s.job = job;
        if (auto)
            s.autoDownload = job;
        status(s, '正在下载字幕…');
        let bytes = s.cloud.get(key)?.bytes;
        if (!bytes) {
            token = progressStart(s, 'selection', '正在下载网盘字幕…');
            bytes = await cloudFile(f.fid, job.signal, (done, total) => progressUpdate(s, 'selection', token, total ? '正在下载网盘字幕' : `正在下载网盘字幕 · ${(done / 1024).toFixed(1)} KiB`, done, total), (id, event) => progressRetry(s, 'selection', token, id, event));
        }
        if (!active(s) || s.job !== job || s.intent !== intent || job.signal.aborted || (!manual && epoch !== choiceEpoch) || (auto && (!prefs.autoMatch || s.autoCancelled)))
            return;
        s.cloud.set(key, { name: f.file_name, bytes });
        await external(s, f.file_name, bytes, key, job, manual);
    }
    catch (e) {
        if (active(s) && s.job === job && s.intent === intent && (manual || epoch === choiceEpoch) && !job?.signal.aborted) {
            s.cloudRetry = f;
            status(s, `网盘字幕失败：${e.message}（可手动重试）`);
        }
    }
    finally {
        if (token)
            progressEnd(s, 'selection', token);
        if (auto && s.autoDownload === job)
            s.autoDownload = null;
    } }
    // Independent subtitle channel; media identity, metadata, raw samples and imported
    // bytes are shared. Jobs, cue objects, timing and failure state are not shared.
    function initializeSlotState(slot,status='') {
        Object.assign(slot,{progress:new Map(),ready:new Set(),failedWindows:new Map(),offset:0,
            encoding:'auto',intent:0,selection:null,status,autoCancelled:false});
    }
    function disposeSlot(slot) {
        slot.localImport?.abort();cancelAuto(slot);stopSelection(slot);
    }
    class SecondarySlot {
        constructor(owner) {
            this.owner = owner;
            initializeSlotState(this);
        }
        get video(){return this.owner.video;} get url(){return this.owner.url;} get fid(){return this.owner.fid;}
        get life(){return this.owner.life;} get awaitingSource(){return this.owner.awaitingSource;}
        get meta(){return this.owner.meta;} get metaError(){return this.owner.metaError;}
        get indexes(){return this.owner.indexes;} get raw(){return this.owner.raw;}
        get own(){return this.owner.own;} get local(){return this.owner.local;} get cloud(){return this.owner.cloud;}
        get localCount(){return this.owner.localCount;} set localCount(v){this.owner.localCount=v;}
        get diskAsset(){return this.owner.diskAsset;}
        get mediaVersion(){return this.owner.mediaVersion;}
        get directoryCandidates(){return this.owner.directoryCandidates;} get directoryPromise(){return this.owner.directoryPromise;}
        get directoryError(){return this.owner.directoryError;} get autoCandidates(){return this.owner.autoCandidates;}
        dispose(){disposeSlot(this);}
    }
    function setDual(s, enabled, persist = true) {
        const root = rootSession(s);
        if (!root || root.dualEnabled === enabled) return;
        root.dualEnabled = enabled;
        if (!enabled) {
            root.secondary.dispose(); root.editSlot = 'primary';
            if (persist && choices.enabled && validFid(root.fid)) { delete choices.secondaryVideos[root.fid]; persistChoices(); }
        } else {
            root.editSlot = 'secondary';
            if (persist) remember(root.secondary, {kind:'off'});
        }
        menuPage = 'main'; applyStyle(root,false); render();
    }
    async function restoreSecondary(s, choice) {
        if (!active(s) || !choice || !validChoice(choice)) return;
        setDual(s, true, false); s.editSlot='primary'; render();
        await restoreChoice(s.secondary, choice, true);
    }
    class PlaybackSession {
        constructor(video, { fid = currentFid(), url = src(video), awaitingSource = false } = {}) {
            this.video = video;
            this.url = url;
            this.fid = fid;
            this.awaitingSource = awaitingSource;
            this.life = new AbortController();
            this.events = [];
            this.meta = null;
            this.metaPromise = null;
            this.indexes = new Map();
            this.raw = new Map();
            this.local = new Map();
            this.cloud = new Map();
            this.localCount = 0;
            this.previous = new Map();
            this.own = ownedTracks(video);
            initializeSlotState(this,awaitingSource ? '等待视频播放源切换' : '点击检测内嵌字幕或加载外挂字幕');
            this.files = [];
            this.matches = [];
            this.autoCandidates = [];
            this.directoryCandidates = null;
            this.directoryPromise = null;
            this.directoryError = null;
            this.folderParents = new Map();
            this.browsing = false;
            this.autoStarted = false;
            this.autoFinished = false;
            this.autoCancelled = false;
            this.dualEnabled = false; this.editSlot = "primary"; this.secondary = new SecondarySlot(this);
        }
        matchesPlayback(video, fid, url) {
            return this.video === video && this.fid === fid && this.url === url;
        }
        bind() {
            for (const type of ['seeking', 'seeked', 'play', 'ratechange', 'timeupdate']) {
                const fn = () => { void loadWindow(this, type === 'seeking'); if(this.dualEnabled) void loadWindow(this.secondary, type === 'seeking'); };
                this.video.addEventListener(type, fn);
                this.events.push([type, fn]);
            }
        }
        dispose() {
            this.life.abort();
            this.exportJob?.ac.abort();
            this.browseJob?.abort();
            this.secondary.dispose();
            disposeSlot(this);
            this.video.removeAttribute('data-qds-styled');
            for (const [type, fn] of this.events)
                this.video.removeEventListener(type, fn);
            this.events.length = 0;
        }
    }
    function init(v, identity) {
        const old = session;
        // Close the old dialog before assigning a new session. Stale callbacks must
        // see a detached session even if the same video node is being reused.
        closeDialog();
        fileTarget=null;
        session = null;
        old?.dispose();
        if (!v) {
            setOpen(false);
            host?.remove();
            restoreNativeControls();
            return;
        }
        menuPage = 'main';
        session = new PlaybackSession(v, identity);
        session.bind();
        render();
    }
    // ---- 14. Menu state and subtitle styling ----
    let menuPage = 'main', cloudChoice = null, cloudOpen = false, cloudTarget = null, fileTarget = null;
    let prefs;
    try { prefs = readStyle(localStorage); }
    catch { prefs = {...defaults}; }
    let measureContext;
    const cueMetrics = new WeakMap();
    function measureCue(c, v) {
        const vw=v.clientWidth||1,vh=v.clientHeight||1,ratio=v.videoWidth&&v.videoHeight?v.videoWidth/v.videoHeight:vw/vh;
        const w=Math.max(1,Math.min(vw,vh*ratio)),h=Math.max(1,Math.min(vh,vw/ratio));
        const font=Math.max(12,h*.05)*sizeFactors[prefs.size];
        const key=[w,h,measureFont(prefs,h),prefs.outlineWidth,prefs.shadow,c.text].join('\u0000');
        const cached=cueMetrics.get(c);
        if(cached?.key===key)return cached;
        let widths;
        try{
            measureContext??=document.createElement('canvas').getContext('2d');
            if(measureContext){measureContext.font=measureFont(prefs,h);widths=c.text.split(/\r?\n/).map(line=>measureContext.measureText(line).width);}
        }catch{}
        widths??=c.text.split(/\r?\n/).map(line=>Array.from(line).length*font);
        const result={key,w,h,font,widths};cueMetrics.set(c,result);return result;
    }
    function cueHorizontal(c, v, x) {
        // Use the available horizontal travel rather than placing a zero-width cue at an edge.
        // Native WebVTT still controls final wrapping and collision avoidance.
        let half = 5;
        if (v && v.clientWidth && v.clientHeight && x !== 50) {
            const {w,widths}=measureCue(c,v);
            const width=widths.reduce((max,n)=>Math.max(max,n),0);
            half=Math.min(50,Math.max(5,(width+2*prefs.outlineWidth+(prefs.shadow>0?8:0))/w*50+3));
        }
        return half + (100 - 2 * half) * x / 100;
    }
    function positionCue(c, v, slot) {
        const linked = !!(prefs.secondarySync && rootSession(slot)?.dualEnabled && rootSession(slot)?.track && rootSession(slot)?.secondary?.track);
        const x = slot?.owner && !linked ? prefs.secondaryX : prefs.x, y = slot?.owner && !linked ? prefs.secondaryY : prefs.y;
        c.align = 'center'; c.positionAlign = 'center'; c.size = 100;
        c.position = cueHorizontal(c,v,x);
        if (y === 100) {
            c.snapToLines = true;
            c.line = 'auto';
            c.lineAlign = 'start';
        }
        else {
            c.snapToLines = false;
            c.line = y;
            c.lineAlign = y === 0 ? 'start' : 'center';
        }
    }
    // In linked mode the two tracks share a vertical boundary: primary cues end
    // above it and secondary cues start below it. Only the viewport clamp needs
    // a conservative estimate of the block heights; the gap itself is explicit.
    function cueBlockHeight(c,v) {
        const {w,h,font,widths}=measureCue(c,v);
        const available=Math.max(font,w*Math.min(.9,2*Math.min(c.position,100-c.position)/100));
        const rows=widths.reduce((sum,width)=>sum+Math.max(1,Math.ceil(width/available)),0);
        return Math.min(95,Math.max(1,(rows*font*1.35+2*prefs.outlineWidth+(prefs.shadow>0?6:0))/h*100));
    }
    function currentCues(slot) {
        if (!slot?.track) return [];
        const active = Array.from(slot.track.activeCues || []);
        // A video without loaded media has no activeCues yet; supports startup
        // and synthetic-player tests without changing normal playback behavior.
        if (active.length || slot.video.readyState > 0) return active;
        const at = slot.video.currentTime;
        return Array.from(slot.track.cues || []).filter(c => c.startTime <= at && at < c.endTime);
    }
    // ASS can contain arbitrary coordinates, motion and full-frame drawings.
    // A linked pair therefore gets non-overlapping regions, with aspect-preserving
    // ASS scaling. Never rewrite \pos, \move, \clip or vector drawing coordinates.
    function assLinkedBands(root) {
        if(!root?.dualEnabled||!prefs.secondarySync||!root.track||!root.secondary.track)return null;
        const mainAss=!!root.assRender?.ready,subAss=!!root.secondary.assRender?.ready;
        if(!mainAss&&!subAss)return null;
        const gap=prefs.secondaryGap,cap=98-gap;
        const natural=(slot,isAss)=>isAss?(mainAss&&subAss?44:68):Math.max(8,currentCues(slot).reduce((sum,c)=>sum+cueBlockHeight(c,root.video),0));
        let a=natural(root,mainAss),b=natural(root.secondary,subAss);
        // Preserve ordinary text's needed region first; leave a usable region
        // for ASS even when very long native lines occupy most of the screen.
        if(mainAss!==subAss){if(mainAss){b=Math.min(b,cap-12);a=Math.min(a,cap-b);}else{a=Math.min(a,cap-12);b=Math.min(b,cap-a);}}
        else if(a+b>cap){const k=cap/(a+b);a*=k;b*=k;}
        const height=a+b+gap;
        const start=Math.max(1,Math.min(99-height,prefs.y===100?99-height:prefs.y-a/2));
        return {primary:{start,end:start+a},secondary:{start:start+a+gap,end:start+height}};
    }
    function invalidateAssGeometry(root) {
        for(const slot of [root,root?.secondary])if(slot?.assRender?.ready)slot.assRender.geometryAt=-Infinity;
    }
    function layoutLinked(s) {
        const root = rootSession(s);
        invalidateAssGeometry(root);
        if (!root?.dualEnabled || !prefs.secondarySync || !root.track || !root.secondary.track) return;
        const main = currentCues(root), sub = currentCues(root.secondary);
        const v = root.video, gap = prefs.secondaryGap;
        const all = [...main,...sub];
        if (all.length) {
            const xs=all.map(c=>cueHorizontal(c,v,prefs.x));
            const x=prefs.x<50 ? Math.max(...xs) : Math.min(...xs);
            for(const c of all) if(c.position!==x)c.position=x;
        }
        const a = main.map(c=>cueBlockHeight(c,v)), b = sub.map(c=>cueBlockHeight(c,v));
        const bands=assLinkedBands(root);
        if(bands){
            // Native tracks use the region adjacent to the inter-track gap.
            // ASS overlays are positioned independently in syncAssFrame.
            const placeNative=(slot,cues,heights,band,bottom)=>{
                if(slot.assRender?.ready)return;
                const h=heights.reduce((x,y)=>x+y,0);
                let y=bottom?Math.max(band.start,band.end-h):band.start;
                for(let i=0;i<cues.length;i++){
                    const c=cues[i],line=Math.max(0,Math.min(99,y));
                    if(c.snapToLines)c.snapToLines=false;if(c.lineAlign!=='start')c.lineAlign='start';if(c.line!==line)c.line=line;
                    y+=heights[i];
                }
            };
            placeNative(root,main,a,bands.primary,true);
            placeNative(root.secondary,sub,b,bands.secondary,false);
            return;
        }
        const ah = a.reduce((x,y)=>x+y,0), bh = b.reduce((x,y)=>x+y,0);
        const lo = Math.min(98, ah + 1), hi = Math.max(1, 99 - bh - gap);
        // Primary's chosen y is the group anchor. At the bottom move the group
        // upward to make space for the secondary, rather than overlapping it.
        const preferred = prefs.y === 100 ? hi : prefs.y + (a[0] || 0)/2;
        const boundary = lo <= hi ? Math.max(lo, Math.min(hi, preferred)) : Math.max(1, Math.min(98, hi));
        // Chromium can treat percentage line alignment as a top anchor even
        // when lineAlign is "end". Explicitly position both groups from their
        // top edges. The measured main block is reserved above the boundary.
        let y = boundary - ah;
        for (let i=0;i<main.length;i++) {
            const c=main[i], line=Math.max(0, Math.min(100,y)); if(c.snapToLines)c.snapToLines=false; if(c.lineAlign!=='start')c.lineAlign='start'; if(c.line!==line)c.line=line; y+=a[i];
        }
        y = boundary + gap;
        for (let i=0;i<sub.length;i++) {
            const c=sub[i], line=Math.max(0, Math.min(100,y)); if(c.snapToLines)c.snapToLines=false; if(c.lineAlign!=='start')c.lineAlign='start'; if(c.line!==line)c.line=line; y+=b[i];
        }
    }
    function applyStyle(s, save = true) { if (!s)
        return; s=rootSession(s); if (save)
        try {
            localStorage.setItem('qds-subtitle-style', JSON.stringify(prefs));
        }
        catch { } ; let style = document.getElementById('qds-caption-style'); if (!style) {
        style = document.createElement('style');
        style.id = 'qds-caption-style';
        document.head.append(style);
    } if (s.track || s.secondary?.track)
        s.video.setAttribute('data-qds-styled', '');
    else
        s.video.removeAttribute('data-qds-styled'); {const css=`video[data-qds-styled]::cue {${captionCss(prefs)}}`;if(style.textContent!==css)style.textContent=css;} for (const slot of [s,s.secondary].filter(Boolean)) for (const c of Array.from(slot.track?.cues || [])) positionCue(c,s.video,slot); layoutLinked(s);reconcileAss(s);invalidateAssGeometry(s); }
    function button(text, fn, selected = false) { const b = document.createElement('button'); b.type = 'button'; b.className = 'item'; b.textContent = text; b.setAttribute('aria-checked', String(selected)); b.addEventListener('click', fn); return b; }
    function node(tag, cls, text) { const n = document.createElement(tag); if (cls)
        n.className = cls; if (text != null)
        n.textContent = text; return n; }
    // ---- 15. Menu geometry and transitions ----
    function fitPanel() {
        if (!open || !host || host.hidden)
            return;
        const sh = host.shadowRoot, p = sh.querySelector('.panel'), main = sh.querySelector('.content'), sub = sh.querySelector('.sub'), r = host.getBoundingClientRect();
        const margin = 8, gap = 4, vw = window.innerWidth, vh = window.innerHeight;
        // The primary panel is sized and positioned independently of its flyout.
        // Quark's native top-right popover uses 37px bottom padding + 10px margin.
        // Measure from the TOP of the trigger, not the bottom of its host.
        const clearance = 47, bottom = Math.max(margin + 1, Math.min(vh - margin, r.top - clearance));
        // Use the same viewport bottom edge for the panel and flyout.
        p.style.bottom = (r.bottom - bottom) + 'px';
        p.style.setProperty('--available', Math.max(1, bottom - margin) + 'px');
        p.style.left = 'auto';
        p.style.right = '0';
        const w = p.offsetWidth, left = Math.max(margin, Math.min(r.right - w, vw - w - margin));
        p.style.left = (left - r.left) + 'px';
        p.style.right = 'auto';
        if (sub.hidden || sub.classList.contains('leaving'))
            return;
        const anchor = main.querySelector('.parent[data-open="true"]');
        if (!anchor)
            return;
        // Keep the submenu within the usable area above the controls, opening
        // to the right when possible or to the left when space is tighter.
        const rightSpace = Math.max(0, vw - margin - left - w - gap), leftSpace = Math.max(0, left - margin - gap);
        const preferred = vw <= 520 ? 210 : 252;
        const onRight = rightSpace >= preferred || rightSpace >= leftSpace;
        const space = onRight ? rightSpace : leftSpace;
        sub.style.width = Math.min(preferred, Math.max(1, space)) + 'px';
        let maxHeight = Math.max(1, bottom - margin);
        if (menuPage === 'external') maxHeight = Math.min(maxHeight, Math.max(1, Math.floor(vh * 0.60)));
        if (menuPage === 'embedded') {
            // Limit the track flyout, not the primary menu or settings panel.
            // Measure real row heights so wrapped titles and browser zoom are respected.
            maxHeight = Math.min(maxHeight, Math.max(1, Math.floor(vh * 0.60)));
            const rows = sub.querySelectorAll('[data-track-id]');
            if (rows.length > 10) {
                const tenth = rows[9], css = getComputedStyle(sub);
                const limit = tenth.offsetTop + tenth.offsetHeight + parseFloat(css.paddingBottom) + parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth);
                maxHeight = Math.min(maxHeight, Math.ceil(limit));
            }
        }
        sub.style.maxHeight = maxHeight + 'px';
        const panelTop = r.top + p.offsetTop;
        const anchorCenter = panelTop + anchor.offsetTop - main.scrollTop + anchor.offsetHeight / 2;
        const h = sub.offsetHeight;
        const top = Math.max(margin, Math.min(anchorCenter - h / 2, bottom - h));
        sub.style.left = onRight ? (w + gap) + 'px' : (-sub.offsetWidth - gap) + 'px';
        sub.style.top = (top - panelTop) + 'px';
        sub.dataset.side = onRight ? 'right' : 'left';
    }
    const menuMotionMs = 90;
    function finishSubHide(sub) { clearTimeout(subHideTimer); sub.hidden = true; sub.inert = true; sub.classList.remove('visible', 'leaving'); sub.replaceChildren(); }
    function hideSub(sub, animate) { clearTimeout(subHideTimer); sub.inert = true; if (sub.hidden)
        return; if (!animate) {
        finishSubHide(sub);
        return;
    } sub.classList.remove('visible'); sub.classList.add('leaving'); subHideTimer = setTimeout(() => finishSubHide(sub), menuMotionMs + 20); }
    // Click-open settings are interactive editors, not transient hover flyouts.
    // Their height can change (including after a switch or a reset), putting
    // a stationary pointer outside the new rectangle. Native select/color
    // pickers can also move focus outside the card while editing.
    function isSettingsPage() { return menuPage === 'settings' || menuPage === 'advanced' || menuPage === 'export'; }
    function scheduleHoverClose() {
        clearTimeout(closeTimer);
        if (!open || cloudOpen || isSettingsPage()) return;
        closeTimer = setTimeout(() => {
            if (open && !cloudOpen && !isSettingsPage() && host && !host.matches(':hover')) setOpen(false);
        }, Math.max(220, hoverGraceUntil - performance.now()));
    }
    function navigateSettings(page) {
        clearTimeout(closeTimer);
        // Returning to the shorter main menu can also move it away from the
        // pointer. Give the user time to reach it, then resume hover dismissal.
        hoverGraceUntil = page === 'main' ? performance.now() + 1000 : 0;
        menuPage = page;
        render();
        if (page === 'main') scheduleHoverClose();
    }
    function setOpen(value) { const changed = open !== value; open = value; clearTimeout(closeTimer); if (!value) {
        menuPage = 'main'; hoverGraceUntil = 0;
    } if (host) {
        const panel = host.shadowRoot.querySelector('.panel'), sub = host.shadowRoot.querySelector('.sub');
        host.shadowRoot.querySelector('.trigger').setAttribute('aria-expanded', String(value));
        if (value) {
            clearTimeout(panelHideTimer);
            panel.classList.remove('leaving');
            panel.inert = false;
            panel.hidden = false;
            if (changed)
                render();
            void panel.offsetWidth;
            panel.classList.add('visible');
        }
        else if (changed || host.hidden || !host.isConnected) {
            clearTimeout(panelHideTimer);
            panel.inert = true;
            panel.classList.remove('visible');
            const finish = () => { panel.hidden = true; panel.classList.remove('leaving'); finishSubHide(sub); if (session && host?.shadowRoot?.querySelector('.panel') === panel)
                render(); };
            if (panel.hidden || host.hidden || !host.isConnected)
                finish();
            else {
                panel.classList.add('leaving');
                panelHideTimer = setTimeout(finish, menuMotionMs + 20);
            }
        }
    } if (value)
        fitPanel(); if (value && active(session) && !session.meta && !session.metaPromise && !session.metaError && validHostSafe(session.url))
        void metadata(session).catch(() => { }); }
    function validHostSafe(url) { try {
        return validHost(url);
    }
    catch {
        return false;
    } }
    function closeDialog() { cloudOpen = false; cloudChoice = null; cloudTarget = null; if (session) {
        session.browseJob?.abort();
        session.browsing = false;
    } const d = host?.shadowRoot.querySelector('dialog'); if (d?.open)
        d.close(); }
    function openCloud(s) { cancelAuto(s); cloudTarget = s; s = rootSession(s); cloudChoice = null; cloudOpen = true; s.browsing = true; setOpen(false); render(); const d = host.shadowRoot.querySelector('dialog'); if (!d.open)
        d.showModal(); void browse(s, null); }
    // ---- 16. Menu construction and view rendering ----
    function makeHost() {
        const el = document.createElement('div');
        el.id = HOST_ID;
        el.dataset.qdsOwned = 'true';
        const sh = el.attachShadow({ mode: 'open' });
        sh.innerHTML = `<style>
    :host([hidden]){display:none!important}
    :host{position:relative;display:inline-flex;align-items:center;flex:none;font:14px/1.45 system-ui,'Microsoft YaHei',sans-serif;color:#fff;z-index:100;pointer-events:auto}
    *{box-sizing:border-box}
    button,select,input{font:inherit}
    button{cursor:pointer;color:inherit}
    button:focus-visible{outline:1px solid #bbb}
    .trigger{background:none;border:0;padding:0 12px;height:32px;white-space:nowrap}
    .trigger:hover{color:#fff}
    .panel{position:absolute;bottom:79px;right:0;display:block;width:max-content;max-width:calc(100vw - 16px);color:#fff;transform-origin:bottom right;opacity:0;transform:scale(.96);transition:opacity .16s ease,transform .16s ease}
    .panel.visible{opacity:1;transform:scale(1)}
    .panel.leaving,.sub.leaving{pointer-events:none;transition-duration:.09s}
    .panel[hidden],.sub[hidden]{display:none}
    .pane{background:#151515;border:1px solid #ffffff18;border-radius:12px;box-shadow:0 6px 22px #0005;padding:7px;overflow:auto;max-height:var(--available,360px);scrollbar-width:none;-ms-overflow-style:none}
    .pane::-webkit-scrollbar,.files::-webkit-scrollbar{display:none;width:0;height:0}
    .content{width:min(224px,calc(100vw - 16px));flex:none}
    .sub{position:absolute;top:0;left:100%;width:252px;max-width:none;flex:none;overscroll-behavior:contain;opacity:0;transform:translateX(-4px);transition:opacity .16s ease,transform .16s ease}
    .sub[data-side=left]{transform:translateX(4px)}
    .sub.visible,.sub[data-side=left].visible{opacity:1;transform:translateX(0)}
    @media(prefers-reduced-motion:reduce){.panel,.sub{transition:none}
    }
    .content.settings-page{width:min(350px,calc(100vw - 16px))}
    .item{display:block;width:100%;padding:10px 12px;background:transparent;border:0;color:#fff;text-align:left;border-radius:6px;white-space:normal;overflow-wrap:anywhere}
    .item:hover,.item[data-open=true]{background:#ffffff12}
    .item[aria-checked=true],.item[aria-checked=true]:hover{background:hsla(0,0%,100%,.2);border-radius:8px}
    .parent{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .parent[data-loading=true] small{color:#fff;font-variant-numeric:tabular-nums}
    .parent small{color:#aaa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:104px}
    .dual-row{display:flex;align-items:center;justify-content:space-between;padding:6px 10px;gap:8px}
    .dual-seg{margin:3px 6px}.dual-seg button{flex:1;white-space:nowrap}.item:disabled{opacity:.45;cursor:default}
    .head{padding:5px 10px;color:#a6a6a6;font-size:12px;overflow-wrap:anywhere}
    .sep{border-top:1px solid #ffffff16;margin:5px 0}
    .settings{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:50px;padding:7px 10px}
    .settings select,.settings input[type=number]{background:#1e1e1e;color:#fff;border:1px solid #555;border-radius:6px;padding:6px;max-width:150px}
    .settings input[type=range]{width:112px;accent-color:#0d53ff}
    [data-ass-control][data-unavailable=true]{opacity:.45}
    [data-ass-control][data-unavailable=true] :disabled{cursor:default}
    .settings[hidden]{display:none}
    .position-value{min-width:40px;text-align:right;font-variant-numeric:tabular-nums;color:#aaa}
    .settings input[type=color]{width:34px;height:28px;background:none;border:0}
    .seg{display:flex;background:#222;border-radius:7px;padding:2px}
    .seg button,.smallbtn{background:transparent;border:0;padding:6px 9px;border-radius:5px}
    .seg button[aria-pressed=true],.smallbtn:hover{background:#444}
    .export-status{min-height:29px;padding:5px 10px;color:#fff;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    .export-list{max-height:min(390px,48vh);overflow:auto;overscroll-behavior:contain;scrollbar-width:none}
    .export-list::-webkit-scrollbar{display:none}
    .export-list .item{min-height:39px}
    .setting-head [data-export-cancel]:disabled{opacity:.35;cursor:default}
    .settings.cache-row{gap:8px}
    .cache-row>span{flex:none;white-space:nowrap}
    .cache-controls{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
    .memory-switch{position:relative;flex:none;width:44px;height:22px;padding:0;border:1px solid transparent;border-radius:100px;background:#52565e;transition:background-color .15s ease}
    .memory-switch::after{content:"";position:absolute;top:1px;left:1px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .15s ease}
    .memory-switch[aria-checked=true]{background:#0d53ff}
    .memory-switch[aria-checked=true]::after{transform:translateX(22px)}
    @media(prefers-reduced-motion:reduce){.memory-switch,.memory-switch::after{transition:none}
    }
    .cache-size{color:#aaa;font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
    .cache-clear{flex:none;white-space:nowrap;word-break:keep-all;min-width:48px;padding:6px 10px;background:#303030;border:0;border-radius:6px;line-height:1.4}
    .cache-clear:hover{background:#444}
    .cache-clear:disabled{opacity:.5;cursor:default}
    .setting-head{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #ffffff16;margin-bottom:4px}
    .setting-head button{background:none;border:0;padding:8px}
    .setting-head button:last-child{color:#aaa;font-size:12px}
    .shift{display:flex;align-items:center;gap:8px}
    .shift button{background:#303030;border:0;border-radius:100%;width:26px;height:26px}
    .shift input{width:74px;text-align:center}
    .dialog{width:min(660px,calc(100vw - 40px));max-height:80vh;padding:0;border:1px solid #555;border-radius:13px;background:#191919;color:#fff;box-shadow:0 16px 60px #0009;font:14px/1.5 system-ui,'Microsoft YaHei',sans-serif}
    .dialog::backdrop{background:#0008}
    .dialog-header,.dialog-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 20px;border-bottom:1px solid #ffffff20}
    .dialog-footer{border-bottom:0;border-top:1px solid #ffffff20}
    .dialog-header strong{font-size:17px}
    .dialog-header button,.nav button,.dialog-footer button{background:#303030;border:0;border-radius:6px;padding:8px 13px}
    .dialog-footer button.primary{background:#e8e8e8;color:#161616}
    .dialog-footer button:disabled{opacity:.4;cursor:default}
    .nav{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 20px}
    .files{height:min(44vh,340px);overflow:auto;padding:0 16px;scrollbar-width:none;-ms-overflow-style:none}
    .files .item{border-radius:5px;display:flex;align-items:center;gap:10px}
    .files .item[aria-checked=true]{background:hsla(0,0%,100%,.2);border-radius:8px}
    .file-icon{color:#bbb;width:22px;text-align:center;flex:none}
    .file-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dialog-status{color:#aaa;padding:8px 20px;font-size:12px}
    .selected-file{color:#bbb;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
    @media(max-width:520px){.panel{gap:2px}
    .content{width:min(170px,calc(100vw - 16px))}
    .sub{width:210px}
    .settings{gap:5px}
    .parent small{max-width:55px}
    .parent[data-loading=true] small{max-width:84px}
    }
    
    </style><button type="button" class="trigger" aria-expanded="false">字幕</button><div class="panel" hidden inert><div class="pane content"></div><div class="pane sub" hidden inert></div></div><input type="file" class="file" accept=".srt,.vtt,.ass,.ssa" multiple hidden><dialog class="dialog" aria-label="选择网盘字幕"><div class="dialog-header"><strong>选择网盘字幕</strong><button class="close-dialog" aria-label="关闭">×</button></div><div class="nav"></div><div class="files"></div><div class="dialog-status" role="status"></div><div class="dialog-footer"><div class="selected-file">未选择文件</div><button class="cancel-dialog">取消</button><button class="primary confirm-dialog" disabled>导入字幕</button></div></dialog>`;
        for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'keydown', 'keyup'])
            el.addEventListener(type, e => e.stopPropagation());
        sh.querySelector('.trigger').onclick = () => setOpen(true);
        el.addEventListener('mouseenter', () => { clearTimeout(closeTimer); if (!cloudOpen)
            setOpen(true); });
        el.addEventListener('mouseleave', scheduleHoverClose);
        sh.querySelector('.file').onchange = e => { const s = fileTarget; fileTarget=null; if (active(s))
            void localFiles(s, [...e.target.files]); e.target.value = ''; };
        sh.querySelector('.content').addEventListener('scroll', fitPanel, { passive: true });
        const d = sh.querySelector('dialog');
        d.addEventListener('cancel', e => { e.preventDefault(); closeDialog(); });
        d.addEventListener('close', () => { if (cloudOpen)
            closeDialog(); });
        sh.querySelector('.close-dialog').onclick = sh.querySelector('.cancel-dialog').onclick = closeDialog;
        sh.querySelector('.confirm-dialog').onclick = () => { const f = cloudChoice, s = cloudTarget; if (f && active(s)) {
            closeDialog();
            void loadCloud(s, f);
        } };
        return el;
    }
    function renderCloud(s) {
        if (!host || !cloudOpen)
            return;
        const sh = host.shadowRoot, nav = sh.querySelector('.nav'), files = sh.querySelector('.files'), scroll = files.scrollTop;
        nav.replaceChildren();
        files.replaceChildren();
        const navbtn = (label, fn) => { const b = node('button', '', label); b.disabled = s.browseLoading; b.onclick = () => { cloudChoice = null; fn(); }; nav.append(b); };
        navbtn('网盘根目录', () => void browse(s, '0'));
        navbtn('视频所在目录', () => void browse(s, null));
        if (s.folder && s.folder !== '0')
            navbtn('返回上一级', () => void browse(s, null, true));
        const row = (f) => { const dir = f.dir || f.file_type === 0 || f.file_type === '0'; const b = button('', () => { if (dir) {
            cloudChoice = null;
            void browse(s, f.fid);
        }
        else {
            cloudChoice = f;
            renderCloud(s);
        } }, cloudChoice?.fid === f.fid); b.append(node('span', 'file-icon', dir ? '▰' : '▤'), node('span', 'file-title', f.file_name)); b.title = f.file_name; if (!dir)
            b.ondblclick = () => { const target=cloudTarget; cloudChoice = f; closeDialog(); if(active(target)) void loadCloud(target, f); }; files.append(b); };
        if (s.browseLoading)
            files.append(node('div', 'head', '正在读取目录…'));
        else {
            if (s.matches.length) {
                files.append(node('div', 'head', '同名字幕'));
                s.matches.forEach(row);
            }
            const matchIds=new Set(s.matches.map(x=>x.fid));
            const rest = s.files.filter(f => !matchIds.has(f.fid));
            if (rest.length) {
                files.append(node('div', 'head', '目录与字幕文件'));
                rest.forEach(row);
            }
            if (!s.files.length)
                files.append(node('div', 'head', '此目录没有可用字幕文件'));
        }
        files.scrollTop = scroll;
        sh.querySelector('.dialog-status').textContent = s.status;
        sh.querySelector('.selected-file').textContent = cloudChoice?.file_name || '未选择文件';
        sh.querySelector('.confirm-dialog').disabled = !cloudChoice || s.browseLoading;
    }
    function toggleControl(label, checked, title, change) {
        const b = node('button', 'memory-switch');
        b.type = 'button';
        b.setAttribute('role', 'switch');
        b.setAttribute('aria-label', label);
        b.setAttribute('aria-checked', String(checked));
        b.title = title;
        b.onclick = () => { const next = b.getAttribute('aria-checked') !== 'true'; change(next); b.setAttribute('aria-checked', String(next)); };
        return b;
    }
    function renderSettings(s, p) {
        const header = node('div', 'setting-head'), back = node('button', '', '‹ 字幕设置'), reset = node('button', '', '恢复默认设置 ↻');
        back.onclick = () => navigateSettings('main');
        reset.onclick = () => { const root=rootSession(s); prefs = { ...defaults }; for(const slot of [root,root.secondary]) { const changed=slot.offset!==0;slot.offset=0;if(changed)refreshCues(slot);else updateConversion(slot); } applyStyle(root); render(); };
        header.append(back, reset);
        p.append(header);
        const row = (label, control, kind) => { const r = node('div', 'settings'); if(kind)r.dataset.assControl=kind; r.append(node('span', '', label), control); p.append(r); };
        const select = (opts, value, change) => { const x = node('select'); for (const [val, label] of opts) {
            const o = node('option', '', label);
            o.value = val;
            x.append(o);
        } x.value = value; x.onchange = () => change(x.value); return x; };
        const color = node('input');
        color.type = 'color';
        color.value = prefs.color;
        color.setAttribute('aria-label', '字幕颜色');
        color.oninput = () => { prefs.color = color.value; applyStyle(s); };
        row('字幕颜色', color,'native');
        const positionSlider = (key, label) => { const control = node('div', 'shift position-control'), slider = node('input'), pct = node('span', 'position-value', prefs[key] + '%'); slider.type = 'range'; slider.min = 0; slider.max = 100; slider.step = 1; slider.value = prefs[key]; slider.setAttribute('aria-label', label); slider.oninput = () => { prefs[key] = clampPercent(+slider.value); pct.textContent = prefs[key] + '%'; applyStyle(s); }; control.append(slider, pct); row(label, control,'position'); };
        if (s.owner) {
            row('同步主字幕设置', toggleControl('同步主字幕设置', prefs.secondarySync, '副字幕跟随主字幕位置；ASS 原始特效采用上下分区，时间偏移仍独立', next => {
                prefs.secondarySync = next; applyStyle(s); render();
            }));
        }
        if (s.owner && prefs.secondarySync) {
            const control = node('div','shift position-control'), slider = node('input'), pct = node('span','position-value',prefs.secondaryGap+'%');
            slider.type='range'; slider.min=0; slider.max=10; slider.step=.5; slider.value=prefs.secondaryGap;
            slider.setAttribute('aria-label','主副字幕垂直间距');
            slider.oninput=()=>{prefs.secondaryGap=+slider.value;pct.textContent=prefs.secondaryGap+'%';applyStyle(s);};
            control.append(slider,pct);row('垂直间距',control);
        } else {
            positionSlider(s.owner ? 'secondaryX' : 'x', s.owner ? '副字幕水平位置' : '水平位置');
            positionSlider(s.owner ? 'secondaryY' : 'y', s.owner ? '副字幕垂直位置' : '垂直位置');
        }
        const seg = node('div', 'seg');
        for (const [v, n] of [['small', '小'], ['normal', '标准'], ['large', '大'], ['huge', '极大']]) {
            const b = node('button', '', n);
            b.setAttribute('aria-pressed', String(prefs.size === v));
            b.onclick = () => { prefs.size = v; applyStyle(s); for (const x of seg.children)
                x.setAttribute('aria-pressed', String(x === b)); };
            seg.append(b);
        }
        row('字幕大小', seg,'native');
        const scaleControl=node('div','shift position-control'),scaleSlider=node('input'),scaleValue=node('span','position-value',prefs.assFontScale+'%');
        scaleSlider.type='range';scaleSlider.min=50;scaleSlider.max=200;scaleSlider.step=5;scaleSlider.value=prefs.assFontScale;scaleSlider.setAttribute('aria-label','ASS 字号缩放');
        scaleSlider.oninput=()=>{scaleValue.textContent=scaleSlider.value+'%';};
        scaleSlider.onchange=()=>{prefs.assFontScale=normalizeAssScale(+scaleSlider.value);scaleValue.textContent=prefs.assFontScale+'%';applyStyle(s);};
        scaleControl.append(scaleSlider,scaleValue);row('ASS 字号缩放',scaleControl,'scale');
        const advanced = button('高级样式 ›', () => navigateSettings('advanced'));
        advanced.dataset.assControl='native';p.append(advanced);
        const opacity = node('div', 'shift'), slider = node('input'), pct = node('span', '', prefs.opacity + '%');
        slider.type = 'range';
        slider.min = 0;
        slider.max = 100;
        slider.value = prefs.opacity;
        slider.setAttribute('aria-label', '背景透明度');
        slider.oninput = () => { prefs.opacity = +slider.value; pct.textContent = prefs.opacity + '%'; applyStyle(s); };
        opacity.append(slider, pct);
        row('背景透明度', opacity,'native');
        const shift = node('div', 'shift'), minus = node('button', '', '−'), plus = node('button', '', '+'), input = node('input');
        input.type = 'number';
        input.step = '.1';
        input.min = -120;
        input.max = 120;
        input.value = s.offset.toFixed(2);
        input.setAttribute('aria-label', '偏移时间（秒）');
        const change = v => { s.offset = Math.max(-120, Math.min(120, Math.round(v * 100) / 100)); input.value = s.offset.toFixed(2); refreshCues(s); };
        minus.onclick = () => change(s.offset - .1);
        plus.onclick = () => change(s.offset + .1);
        input.onchange = () => change(Number(input.value) || 0);
        shift.append(minus, input, plus);
        row('偏移时间（秒）', shift);
        row('外挂编码', select(['auto', 'utf-8', 'gb18030', 'utf-16le', 'utf-16be', 'big5'].map(x => [x, x === 'auto' ? '自动检测' : x]), s.encoding, v => { s.encoding = v; const f = s.local.get(s.selection) || s.cloud.get(s.selection); if (f)
            void external(s, f.name, f.bytes, s.selection, null, false).catch(e => status(s, e.message)); }));
        const memory = node('div', 'cache-controls'), memoryMode = toggleControl('字幕记忆', choices.enabled, '记忆当前视频的字幕选择', next => { choices.enabled = next; choiceEpoch++; persistChoices(); });
        const forget = node('button', 'cache-clear', '清除');
        forget.type = 'button';
        forget.setAttribute('aria-label', '清除字幕选择记忆');
        forget.title = '清除视频字幕选择，不清除字幕缓存';
        forget.onclick = () => { if (!confirm('清除所有视频字幕选择记录？'))
            return; choices = { enabled: choices.enabled, videos: {}, secondaryVideos: {} }; choiceEpoch++; persistChoices(); };
        memory.append(memoryMode, forget);
        row('字幕记忆', memory);
        const autoMode = toggleControl('自动匹配外挂字幕', prefs.autoMatch, '打开视频时查找同目录字幕，仅唯一匹配时自动加载', next => { prefs.autoMatch = next; if (!next)
            cancelAuto(rootSession(s)); applyStyle(s); });
        row('自动匹配外挂字幕', autoMode);
        row('ASS 原始特效',toggleControl('ASS 原始特效',prefs.assEffects,'主副字幕均支持原始特效与繁简转换；同步模式按上下区域等比缩放，关闭同步保留原始位置。首次开启后加载引擎与 CJK 字体，后续优先使用持久化缓存。',next=>{prefs.assEffects=next;const root=rootSession(s);root.assFailure=null;root.secondary.assFailure=null;applyStyle(s);render();}));
        if(prefs.assEffects){const diagnostic=button('',showAssDiagnostic);diagnostic.dataset.assStatus='true';diagnostic.setAttribute('aria-label','ASS 特效诊断');p.append(diagnostic);}
        appendCacheRow(p,{
            label:'字幕缓存',read:diskStats,clear:diskClear,
            prompt:'清空本地内嵌字幕缓存？当前已显示字幕不受影响。',
            detail:x=>`已用 ${formatCacheSize(x.bytes)} / ${DISK_LIMIT / MiB} MiB · ${x.assets} 个媒体版本`,
            unavailable:'本地字幕缓存不可用'
        });
        appendCacheRow(p,{
            label:'ASS 引擎缓存',read:assCacheStats,clear:assCacheClear,
            prompt:'清空 ASS 引擎及字体缓存？当前渲染不受影响，下次刷新后重新下载。',
            detail:x=>`${x.count}/4 个资源 · 90 天有效 · 与字幕缓存独立`,
            unavailable:'引擎缓存不可用，将使用网络加载'
        });
    }
    const formatCacheSize=bytes=>bytes===0?'0 B':bytes<1024?`${bytes} B`:bytes<MiB?`${(bytes/1024).toFixed(1)} KiB`:`${(bytes/MiB).toFixed(1)} MiB`;
    function appendCacheRow(parent,{label,read,clear,prompt,detail,unavailable}) {
        const row=node('div','settings cache-row'),controls=node('div','cache-controls'),size=node('span','cache-size','读取中…'),button=node('button','cache-clear','清空');
        button.type='button';button.setAttribute('aria-label','清空'+label);size.setAttribute('aria-live','polite');
        controls.append(size,button);row.append(node('span','',label),controls);parent.append(row);
        let sequence=0;
        const refresh=async()=>{
            const generation=++sequence,x=await read();
            if(!size.isConnected||sequence!==generation)return;
            size.textContent=x?formatCacheSize(x.bytes):'不可用';size.title=x?detail(x):unavailable;
        };
        void refresh();
        button.onclick=async()=>{
            if(!confirm(prompt))return;
            button.disabled=true;sequence++;
            let ok=false;
            try{ok=await clear();await refresh();}
            finally{button.disabled=false;}
            if(!ok&&size.isConnected){size.textContent='清理失败';size.title='清理'+label+'失败';}
        };
    }
    function renderAdvanced(s,p) {
        const header=node('div','setting-head'), back=node('button','','‹ 高级样式'), reset=node('button','','恢复默认样式 ↻');
        back.onclick=()=>navigateSettings('settings');
        reset.onclick=()=>{for(const key of ['font','bold','outlineWidth','outlineColor','shadow']) prefs[key]=defaults[key];applyStyle(s);render();};
        reset.dataset.assControl='native';header.append(back,reset);p.append(header);
        const row=(label,control)=>{const r=node('div','settings');r.dataset.assControl='native';r.append(node('span','',label),control);p.append(r);};
        const font=node('select');font.setAttribute('aria-label','字幕字体');
        for(const [key,[label]] of Object.entries(FONT_OPTIONS)){const o=node('option','',label);o.value=key;font.append(o);}
        font.value=prefs.font;font.onchange=()=>{prefs.font=font.value;applyStyle(s);};row('字幕字体',font);
        row('字幕加粗',toggleControl('字幕加粗',prefs.bold,'加粗主副字幕',next=>{prefs.bold=next;applyStyle(s);}));
        const color=node('input');color.type='color';color.value=prefs.outlineColor;color.setAttribute('aria-label','描边颜色');
        color.oninput=()=>{prefs.outlineColor=color.value;applyStyle(s);};row('描边颜色',color);
        const range=(key,label,max,step,unit)=>{
            const control=node('div','shift position-control'), slider=node('input'), pct=node('span','position-value',prefs[key]+unit);
            slider.type='range';slider.min=0;slider.max=max;slider.step=step;slider.value=prefs[key];slider.setAttribute('aria-label',label);
            slider.oninput=()=>{prefs[key]=+slider.value;pct.textContent=prefs[key]+unit;applyStyle(s);};control.append(slider,pct);row(label,control);
        };
        range('outlineWidth','描边粗细',4,.5,'px');
        range('shadow','阴影强度',100,5,'%');
    }
    function renderMain(s, p) {
        const root = rootSession(s);
        const dualRow=node('div','dual-row'); dualRow.append(node('span','','双字幕'),toggleControl('双字幕',root.dualEnabled,'同时显示主字幕和副字幕',v=>setDual(root,v)));p.append(dualRow);
        if(root.dualEnabled){const seg=node('div','seg dual-seg'); for(const [key,label] of [['primary','主字幕'],['secondary','副字幕']]){const b=node('button','',label);b.setAttribute('aria-pressed',String(root.editSlot===key));b.onclick=()=>{root.editSlot=key;menuPage='main';render();};seg.append(b);}p.append(seg,node('div','sep'));}
        const current = s.selection?.startsWith('embedded:') ? s.meta?.tracks.find(t => 'embedded:' + t.id === s.selection) : null;
        const ext = s.local.get(s.selection) || s.cloud.get(s.selection);
        const parent = (label, kind, value) => { const b = button('', () => { if (menuPage !== kind) {
            menuPage = kind;
            render();
        } }); b.classList.add('parent'); b.dataset.open = String(menuPage === kind); b.dataset.kind = kind; b.dataset.value = value || ''; b.append(node('span', '', label), node('small', '', value ? value + ' ›' : '›')); b.onmouseenter = () => { if (menuPage !== kind) {
            menuPage = kind;
            render();
        } }; p.append(b); };
        parent('内嵌字幕', 'embedded', current ? title(current) : '');
        parent('外挂字幕', 'external', ext?.name || '');
        parent('繁简转换', 'conversion', ({ original: '原始字幕', simplified: '简体', traditional: '繁体' })[prefs.conversion]);
        const exportEntry=button(exportEntryLabel(root.exportJob), () => { navigateSettings('export'); if(!root.meta&&!root.metaPromise)void metadata(root).catch(()=>{}); });exportEntry.dataset.exportEntry='true';p.append(exportEntry);
        p.append(node('div', 'sep'), button('字幕设置 ›', () => navigateSettings('settings')), button(root.dualEnabled ? (s.owner?'关闭副字幕':'关闭主字幕') : '关闭字幕', () => closeByUser(s), !s.selection));
    }
    function renderExport(root,p) {
        const head=node('div','setting-head'), back=button('‹ 导出字幕',()=>navigateSettings('main'));
        const cancel=button('取消导出',()=>{root.exportJob?.ac.abort();exportStatus(root);});cancel.dataset.exportCancel='true';
        head.append(back,cancel);p.append(head);
        const row=node('div','settings'),mode=node('select');mode.dataset.exportConversion='true';mode.setAttribute('aria-label','导出繁简转换');
        for(const [value,label] of [['original','原始字幕'],['simplified','转换为简体'],['traditional','转换为繁体']]){const o=node('option','',label);o.value=value;mode.append(o);}
        mode.value=root.exportConversion||'original';mode.onchange=()=>{root.exportConversion=mode.value;};row.append(node('span','','繁简转换'),mode);p.append(row);
        const state=node('div','export-status');state.dataset.exportStatus='true';state.setAttribute('role','status');p.append(state);
        const list=node('div','export-list');p.append(list);
        if(root.meta) {
            for(const t of root.meta.tracks) {
                const role=root.selection===`embedded:${t.id}`?'（主字幕）':root.dualEnabled&&root.secondary.selection===`embedded:${t.id}`?'（副字幕）':'';
                const b=button(title(t)+role+(t.codec!=='tx3g'?'（暂不支持）':''),()=>void exportEmbedded(root,t.id));
                b.dataset.exportTrackId=t.id;b.dataset.supported=String(t.codec==='tx3g');b.title=title(t);list.append(b);
            }
            if(!root.meta.tracks.length)list.append(node('div','head','无内嵌字幕'));
        } else list.append(button(root.metaPromise?'正在检测内嵌字幕…':'检测 / 重试内嵌字幕',()=>void metadata(root).catch(()=>{})));
        exportStatus(root);
    }
    function renderEmbedded(s, sub) {
        if (s.meta) {
            if (s.failedWindows?.size)
                sub.append(button('重试加载字幕', () => retryWindow(s)), node('div', 'sep'));
            for (const t of s.meta.tracks) {
                const b = button(title(t) + (t.codec !== 'tx3g' ? `（${t.codec} 暂不支持）` : ''), () => void embedded(s, t.id), s.selection === `embedded:${t.id}`);
                b.title = title(t);
                b.dataset.trackId = t.id;
                b.disabled = otherSlot(s)?.selection === `embedded:${t.id}`;
                sub.append(b);
            }
            if (!s.meta.tracks.length)
                sub.append(node('div', 'head', '无内嵌字幕'));
        }
        else
            sub.append(button('检测 / 重试内嵌字幕', () => { if (active(s))
                void metadata(s).catch(() => { }); }));
    }
    function renderExternal(s, sub, sh) {
        if(prefs.assEffects&&s.assText){const d=button('',showAssDiagnostic);d.dataset.assStatus=s.owner?'secondary':'primary';d.setAttribute('aria-label','ASS 特效诊断');sub.append(d);if(s.assFailure&&assEligible(s))sub.append(button('特效加载失败 · 重试',()=>{s.assFailure=null;reconcileAss(s);render();}));}
        if (s.cloudRetry)
            sub.append(button('重试网盘字幕', () => void loadCloud(s, s.cloudRetry)), node('div', 'sep'));
        sub.append(button('从本地导入…', () => { cancelAuto(s); fileTarget=s; sh.querySelector('.file').click(); }), button('从网盘导入…', () => openCloud(s)));
        if (s.local.size || s.cloud.size)
            sub.append(node('div', 'sep'));
        for (const [key, f] of [...s.local, ...s.cloud]) { const b=button(f.name, () => { s.localImport?.abort(); cancelAuto(s); void external(s, f.name, f.bytes, key).catch(e => status(s, e.message)); }, s.selection === key); b.disabled=otherSlot(s)?.selection===key;sub.append(b); }
        if (s.directoryCandidates === null && validFid(s.fid)) {
            if (s.directoryError) {
                sub.append(node('div', 'sep'), button('重试读取同目录字幕', () => { void ensureDirectorySubtitles(rootSession(s), true).catch(() => {}); render(); }));
            }
            else {
                if (!s.directoryPromise) void ensureDirectorySubtitles(rootSession(s)).catch(() => {});
                sub.append(node('div', 'sep'), node('div', 'head', '正在读取同目录字幕…'));
            }
        }
        const candidates = (s.directoryCandidates || s.autoCandidates).filter(f => !s.cloud.has('cloud:' + f.fid));
        if (candidates.length) {
            sub.append(node('div', 'sep'), node('div', 'head', '同目录字幕'));
            for (const f of candidates) {
                const b = button(f.file_name, () => void loadCloud(s, f), s.selection === 'cloud:' + f.fid);
                b.title = f.file_name;
                b.dataset.directoryFid = f.fid;
                b.disabled=otherSlot(s)?.selection===`cloud:${f.fid}`;
                sub.append(b);
            }
        }
    }
    function renderConversion(s, sub) {
        for (const [mode, label] of [['original', '原始字幕'], ['simplified', '转换为简体'], ['traditional', '转换为繁体']])
            sub.append(button(label, () => { prefs.conversion = mode; const root=rootSession(s);updateConversion(root);updateConversion(root.secondary);applyStyle(root);render(); }, prefs.conversion === mode));
    }
    const submenuViews = { embedded: renderEmbedded, external: renderExternal, conversion: renderConversion };
    function render() {
        if (!host || !session)
            return;
        const root = session, s=selectedSlot(root), sh = host.shadowRoot;
        const p = sh.querySelector('.content'), sub = sh.querySelector('.sub'), panel = sh.querySelector('.panel');
        const scroll = sub.dataset.page === menuPage ? sub.scrollTop : 0;
        const mainScroll = p.dataset.page === menuPage ? p.scrollTop : 0;
        if (!open && panel.classList.contains('leaving')) {
            renderCloud(root);
            return;
        }
        const view = submenuViews[menuPage];
        const entering = !!view && (sub.hidden || sub.classList.contains('leaving'));
        p.replaceChildren();
        if (view) {
            clearTimeout(subHideTimer);
            sub.classList.remove('leaving');
            sub.hidden = false;
            sub.inert = false;
            sub.replaceChildren();
        }
        else if (!sub.classList.contains('leaving'))
            hideSub(sub, open && !panel.hidden);
        p.classList.toggle('settings-page', isSettingsPage());
        p.dataset.page = menuPage;
        sub.dataset.page = menuPage;
        if (menuPage === 'settings')
            renderSettings(s, p);
        else if (menuPage === 'advanced')
            renderAdvanced(s,p);
        else if (menuPage === 'export')
            renderExport(root,p);
        else
            renderMain(s, p);
        if (view)
            view(s, sub, sh);
        p.scrollTop = mainScroll;
        sub.scrollTop = scroll;
        sh.querySelector('.trigger').title = s.status || '';
        renderCloud(root);
        showProgress(s);
        updateAssStatus();
        fitPanel();
        if (view) {
            if (entering)
                void sub.offsetWidth;
            sub.classList.add('visible');
        }
    }
    // ---- 17. Control mounting and playback reconciliation ----
    const NATIVE_CONTROL = '[class*="Toolbar--subtitles-box--"]';
    const NATIVE_FOOTER = '[class*="Toolbar--foot-toolba-box--"]';
    const NATIVE_MARK = 'data-qds-native-control';
    const NATIVE_STYLE_ID = 'qds-native-control-style';
    function restoreNativeControls(keep = []) {
        const retained = new Set(keep);
        for (const el of document.querySelectorAll(`[${NATIVE_MARK}]`))
            if (!retained.has(el)) el.removeAttribute(NATIVE_MARK);
    }
    function nativeControls(player, scope, anchor) {
        // Exact module-class prefixes from Quark 4.6.11's captured index.js.
        // Restrict lookup to the active player's own footer (including siblings).
        const container = player.closest('#videoContainer') || scope || null;
        const anchorFooter = anchor?.closest(NATIVE_FOOTER);
        const footers = anchorFooter ? [anchorFooter] : [...(container || player).querySelectorAll(NATIVE_FOOTER)];
        if (!footers.length && anchor?.parentElement?.matches(NATIVE_FOOTER)) footers.push(anchor.parentElement);
        const footer = footers.find(el => (!scope || scope.contains(el)) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
        if (!footer) return [];
        return [...footer.querySelectorAll(NATIVE_CONTROL)].filter(el => el.parentElement === footer && el.querySelector('[class*="Toolbar--subtitles-box-text--"]'));
    }
    function replaceNativeControls(controls) {
        restoreNativeControls(controls);
        if (!controls.length) return;
        if (!document.getElementById(NATIVE_STYLE_ID)) {
            const style = document.createElement('style');
            style.id = NATIVE_STYLE_ID;
            style.textContent = `[${NATIVE_MARK}]{display:none!important}`;
            (document.head || document.documentElement).append(style);
        }
        for (const el of controls) el.setAttribute(NATIVE_MARK, '');
    }
    function findAnchor(player, fs) {
        const visible = e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
        const bar = player.querySelector('.vjs-control-bar');
        const roots = [bar, player];
        let parent = player.parentElement;
        for (let i = 0; parent && i < 4; i++, parent = parent.parentElement)
            roots.push(parent);
        if (fs)
            roots.push(fs);
        for (const label of ['选集', '倍速'])
            for (const root of roots) {
                if (!root || (fs && !fs.contains(root)))
                    continue;
                const leaves = [...root.querySelectorAll('button,[role="button"],span,div,a')].filter(e => e.textContent.trim() === label && visible(e) && ![...e.children].some(c => c.textContent.trim() === label && visible(c)));
                for (const leaf of leaves) {
                    let control = leaf.closest('button,[role="button"],a');
                    if (control && !root.contains(control))
                        control = null;
                    if (!control) {
                        control = leaf;
                        while (control.parentElement && control.parentElement !== root && control.parentElement.textContent.trim() === label)
                            control = control.parentElement;
                    }
                    if (bar?.contains(control)) {
                        while (control.parentElement !== bar && control.parentElement && bar.contains(control.parentElement) && control.parentElement.textContent.trim() === label)
                            control = control.parentElement;
                    }
                    if (control.parentElement && visible(control.parentElement))
                        return control;
                }
            }
        if (bar && visible(bar))
            return bar.querySelector('.vjs-playback-rate,.vjs-fullscreen-control') || null;
        return null;
    }
    function place(s) {
        const v = s.video, player = v.closest('.video-js') || v.parentElement, fs = document.fullscreenElement;
        if (!player || fs === v) {
            restoreNativeControls();
            if (host) {
                host.hidden = true;
                setOpen(false);
            }
            return;
        }
        const scope = fs && fs.contains(v) ? fs : null;
        const anchor = findAnchor(player, scope);
        const bar = player.querySelector('.vjs-control-bar') || (scope && scope.querySelector('.vjs-control-bar'));
        const native = nativeControls(player, scope, anchor);
        let parent = null, before = null;
        if (native.length) {
            before = native[0];
            parent = before.parentElement;
        }
        else if (anchor && (!scope || scope.contains(anchor))) {
            parent = anchor.parentElement;
            before = anchor;
        }
        else if (bar && (!scope || scope.contains(bar))) {
            parent = bar;
            const candidate = bar.querySelector('.vjs-playback-rate,.vjs-fullscreen-control');
            if (candidate?.parentElement === bar)
                before = candidate;
        }
        if (!parent) {
            restoreNativeControls();
            if (host) {
                host.hidden = true;
                if (open)
                    setOpen(false);
            }
            return;
        }
        if (!host) {
            host = makeHost();
            render();
        }
        // A native player may clone or rebuild controls. Always move the one live
        // host rather than generating a second trigger, and discard only our clones.
        if (host.parentElement !== parent || (before && host.nextElementSibling !== before)) {
            parent.insertBefore(host, before);
        }
        host.hidden = false;
        // Preserve React's native DOM node; hiding is reversible on dispose or
        // a failed mount. The unified external submenu uses the same file service.
        replaceNativeControls(host.isConnected ? native : []);
        showProgress(s);
    }
    function resumePlayback(s, snapshot) {
        if (s.awaitingSource)
            return;
        if (!snapshot.same || snapshot.deferredSource) {
            startChoice(s);
            return;
        }
        s.offset = snapshot.offset;
        s.encoding = snapshot.encoding;
        s.autoCandidates = snapshot.candidates;
        s.directoryCandidates = snapshot.directoryCandidates;
        s.fileInfo = snapshot.fileInfo;
        // A quality change must not forget local imports or turn a user's explicit
        // close into a new automatic search, even with persistence disabled.
        s.local = snapshot.local;
        s.cloud = snapshot.cloud;
        s.localCount = snapshot.localCount;
        if(snapshot.dual){
            setDual(s,true,false);s.editSlot=snapshot.editSlot||'primary';
            const sub=s.secondary, saved=snapshot.secondary;
            sub.offset=saved.offset;sub.encoding=saved.encoding;
            if(saved.track) void restoreChoice(sub,{kind:'embedded',track:saved.track},true);
            else if(saved.file) void external(sub,saved.file.name,saved.file.bytes,saved.choice,null,false).catch(e=>status(sub,e.message));
            else if(choices.enabled && choices.secondaryVideos[s.fid] && (saved.pending || !saved.choice)) void restoreChoice(sub,choices.secondaryVideos[s.fid],true);
            render();
        }
        if (snapshot.track) {
            void restoreChoice(s, { kind: 'embedded', track: snapshot.track }, true);
            return;
        }
        if (snapshot.file) {
            void external(s, snapshot.file.name, snapshot.file.bytes, snapshot.choice, null, false).catch(e => status(s, e.message));
            return;
        }
        if (snapshot.blockAuto) {
            s.autoCancelled = true;
            s.intent = 1;
            return;
        }
        if (snapshot.restartAuto) {
            if (!snapshot.dual) startChoice(s);
            else if (choices.enabled && choices.videos[s.fid]) void restoreChoice(s);
            else void autoFind(s);
            return;
        }
        if (choices.enabled && choices.videos[s.fid]) void restoreChoice(s);
        if (!snapshot.dual && choices.enabled && choices.secondaryVideos[s.fid])
            void restoreSecondary(s, choices.secondaryVideos[s.fid]);
    }
    function snapshotPlayback(old, fid) {
        const same = !!(old && old.fid && old.fid === fid);
        if (!same)
            return { same: false };
        const choice = old.selection;
        const track = choice?.startsWith('embedded:') && old.meta?.tracks.find(t => `embedded:${t.id}` === choice);
        const sub=old.secondary, subTrack=sub.selection?.startsWith('embedded:')&&old.meta?.tracks.find(t=>`embedded:${t.id}`===sub.selection);
        return { same, deferredSource: old.awaitingSource || !validHostSafe(old.url), choice, track: track ? trackIdentity(track) : null,
            dual:old.dualEnabled,editSlot:old.editSlot,secondary:{choice:sub.selection,track:subTrack?trackIdentity(subTrack):null,file:old.local.get(sub.selection)||old.cloud.get(sub.selection),offset:sub.offset,encoding:sub.encoding,pending:!!sub.job&&!sub.selection},
            file: old.local.get(choice) || old.cloud.get(choice), offset: old.offset, encoding: old.encoding,
            local: old.local, cloud: old.cloud, localCount: old.localCount, candidates: old.autoCandidates || [],
            directoryCandidates: old.directoryCandidates, fileInfo: old.fileInfo,
            restartAuto: old.awaitingSource || old.autoDeferred || (old.autoStarted && !old.autoFinished && !old.autoCancelled && (old.intent === 0 || old.autoDownload && old.job === old.autoDownload)),
            blockAuto: old.autoCancelled && !choice };
    }
    function reconcilePlayback(v) {
        const fid = currentFid(), url = src(v), old = session;
        if (old?.matchesPlayback(v, fid, url))
            return;
        const snapshot = snapshotPlayback(old, fid);
        // SPA updates the route before updating currentSrc. Do not associate old
        // media bytes with the new fid during this intermediate state.
        const awaitingSource = !!(old && validFid(old.fid) && !snapshot.same && old.video === v && old.url && old.url === url);
        init(v, { fid, url, awaitingSource });
        resumePlayback(session, snapshot);
    }
    class BrowserController {
        constructor() {
            this.timer = 0;
            this.observer = null;
            this.disposers = [];
        }
        listen(target, type, fn, options) { target.addEventListener(type, fn, options); this.disposers.push(() => target.removeEventListener(type, fn, options)); }
        tick() {
            const v = chooseVideo();
            if (!v) {
                if (session)
                    init(null);
                return;
            }
            reconcilePlayback(v);
            place(session);
            fitPanel();
            const layout = [v.clientWidth, v.clientHeight, v.videoWidth, v.videoHeight].join(':');
            if (session.layout !== layout) {
                session.layout = layout;
                applyStyle(session, false);
            }
            reconcileAss(session);
            void loadWindow(session);
            if(session.dualEnabled) { void loadWindow(session.secondary); layoutLinked(session); }
        }
        start() {
            removeDuplicateHosts();
            this.observer = new MutationObserver(records => {
                for (const r of records)
                    for (const n of r.addedNodes)
                        if (n.nodeType === 1)
                            removeDuplicateHosts(n);
            });
            this.observer.observe(instanceRoot, { childList: true, subtree: true });
            this.listen(document, 'fullscreenchange', tick);
            this.listen(document, 'pointerdown', e => { if (open && host && !e.composedPath().includes(host))
                setOpen(false); }, true);
            // Page replacement can remove the focused control. Escape must
            // still dismiss settings even when focus has returned to the page.
            this.listen(document, 'keydown', e => { if (e.key === 'Escape' && open && !cloudOpen)
                setOpen(false); }, true);
            this.listen(window, 'hashchange', tick);
            this.listen(window, 'resize', ()=>{fitPanel();if(session)reconcileAss(session);});
            this.listen(document, 'enterpictureinpicture', tick, true);
            this.listen(document, 'leavepictureinpicture', tick, true);
            this.listen(window, 'pagehide', event => { if (!event.persisted)
                this.dispose(); });
            GM_registerMenuCommand('字幕菜单 / 检测内嵌字幕', () => { tick(); setOpen(true); });
            GM_registerMenuCommand('ASS 特效诊断',showAssDiagnostic);
            GM_registerMenuCommand('关闭脚本字幕', () => { if (session)
                {closeByUser(session);if(session.dualEnabled)closeByUser(session.secondary);} });
            this.timer = setInterval(tick, 500);
            tick();
        }
        dispose() {
            clearInterval(this.timer);
            this.observer?.disconnect();
            for (const release of this.disposers.splice(0))
                release();
            init(null);
            releaseAssAssets();
            clearTimeout(closeTimer);
            clearTimeout(panelHideTimer);
            clearTimeout(subHideTimer);
            host?.remove();
            host = null;
            restoreNativeControls();
            document.getElementById(NATIVE_STYLE_ID)?.remove();
            document.getElementById('qds-caption-style')?.remove();
            instanceRoot.removeAttribute(instanceAttr);
        }
    }
    function tick() { controller?.tick(); }
    controller = new BrowserController();
    try {
        controller.start();
    }
    catch (error) {
        controller.dispose();
        throw error;
    }
})();
