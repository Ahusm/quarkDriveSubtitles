import { MAX_SUB, assert, request } from '../core/transport.mjs';
import { supported, validFid } from '../core/identity.mjs';

    // ---- 06. Quark file service and matching ----
    const API = 'https://drive-pc.quark.cn/1/clouddrive';
    async function api(path, params, signal, body, onRetry) { const url = new URL(API + path); for (const [k, v] of Object.entries({ pr: 'ucpro', fr: 'pc', uc_param_str: '', ...params }))
        url.searchParams.set(k, v); const bytes = await request(url.href, { signal, method: body ? 'POST' : 'GET', data: body ? JSON.stringify(body) : undefined, headers: body ? { 'Content-Type': 'application/json' } : {}, onRetry, retryReadOnly: path === '/file/download' }); const j = JSON.parse(new TextDecoder().decode(bytes)); assert(j.status === 200 && j.data, '网盘接口返回异常'); return j; }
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

export { directorySubtitles, listSubtitleFolder, autoMatches, automaticAllowed, matching, listFolder, cloudFile, api, currentFid };
