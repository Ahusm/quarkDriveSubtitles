import { embeddedCodecSupported } from '../core/identity.mjs';
import { MAX_META, MiB, assert, log, readRange } from '../core/transport.mjs';
import { pool } from '../core/scheduling.mjs';
import { diskEpoch, diskPut } from '../storage/subtitle-cache.mjs';
import { registerTimeline } from '../core/timeline.mjs';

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
    // MP4 WebVTT samples hold simultaneous cues. Preserve their visible text
    // and container timing; native style controls apply, not WebVTT CSS/regions.
    function plainWebVtt(text){
        const entities={amp:'&',lt:'<',gt:'>',nbsp:'\u00a0',lrm:'\u200e',rlm:'\u200f'};
        return text.replace(/<\/?(?:b|i|u|c|v|ruby|rt|lang)(?=[.\s>])[^>]*>|<(?:\d+:)?\d{2}:\d{2}\.\d{3}>/gi,'').replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g,(_,key)=>entities[key]).replace(/\r\n?/g,'\n');
    }
    function decodeWvtt(a){
        assert(a.length>=8&&a.length<=65536,'WebVTT 样本长度异常');
        const v=new DataView(a.buffer,a.byteOffset,a.byteLength),decoder=new TextDecoder('utf-8',{fatal:true}),out=[];
        const strictBoxes=(start,end)=>{const list=boxes(v,start,end);assert((list.at(-1)?.end??start)===end,'WebVTT Box 不完整');return list;};
        let gap=false;
        for(const box of strictBoxes(0,v.byteLength)){
            if(box.type==='vtte'){assert(box.data===box.end,'WebVTT 空样本异常');gap=true;continue;}
            if(box.type==='vtta')continue;
            assert(box.type==='vttc','WebVTT 样本包含未知 Box');
            const payload=strictBoxes(box.data,box.end).filter(x=>x.type==='payl');assert(payload.length===1,'WebVTT 缺少或重复文本 Box');
            const b=payload[0],text=plainWebVtt(decoder.decode(a.subarray(b.data,b.end)));
            if(text.trim())out.push(text);
        }
        assert(!gap||!out.length,'WebVTT 空样本和文本冲突');
        return out.join('\n');
    }
    function decode(a,codec='tx3g') {
        if(codec==='wvtt')return decodeWvtt(a);
        assert(codec==='tx3g','暂不支持该内嵌编码');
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
    async function storeMoov(key, buffer, epoch = diskEpoch, fence = undefined) {
        if (epoch !== diskEpoch)
            return false;
        const value = await packMoov(buffer);
        return diskPut(key, value, (value instanceof ArrayBuffer ? value.byteLength : value.bytes.byteLength) + 256, epoch, fence);
    }
    function indexTrack(meta, t) { assert(embeddedCodecSupported(t.codec) && t.scale > 0, '暂不支持该内嵌编码'); const list=select(meta.v, t, samples(meta.v, t), meta.movieScale, 0, Infinity).list.sort((a,b)=>a.start-b.start);if(t.codec!=='tx3g')for(const x of list)x.codec=t.codec;return registerTimeline(list); }

export { plainWebVtt, ranges, decode, trackDescription, readMoov, parseMetadata, compactMoov, packMoov, unpackMoov, storeMoov, indexTrack };
