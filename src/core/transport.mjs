import { makeRangeScheduler } from './scheduling.mjs';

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
    async function readRangeDirect(source, start, end, valid = () => true) {
        assert(valid() && Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start, '无效 Range 或播放源已变化');
        const a = await request(source.url, { headers: { Range: `bytes=${start}-${end}` }, expectedRange: [start, end], limit: end - start + 1, signal: source.signal, onRetry: source.onRetry, onRangeInfo: info => { if (source.version) {
                assert(info.etag === source.version.etag && info.total === source.version.total, '媒体版本已变化，请刷新视频后重试');
            } source.onRangeInfo?.(info); } });
        assert(valid(), '播放源已变化');
        return a;
    }

    // Session-scoped, in-flight only: no extra byte cache or credential retention.
    const rangeSchedulers = new WeakMap();
    function createRangeScheduler(limit=4) {return makeRangeScheduler(readRangeDirect,cancelled,limit);}
    function readRange(source,start,end,valid=()=>true){
        if(!source.schedulerScope)return readRangeDirect(source,start,end,valid);
        if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start)return Promise.reject(Error('无效 Range'));
        let scheduler=rangeSchedulers.get(source.schedulerScope);
        if(!scheduler){scheduler=createRangeScheduler();rangeSchedulers.set(source.schedulerScope,scheduler);}
        return scheduler(source,start,end,valid);
    }

export { createRangeScheduler, MiB, WINDOW, assert, readRange, MAX_META, log, request, MAX_SUB, cancelled, validHost };
