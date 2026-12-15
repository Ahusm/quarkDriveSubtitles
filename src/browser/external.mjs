import { planExternalCache, clearUnusedExternal } from '../core/external-cache.mjs';
import { active, otherSlot, rootSession, status } from './session-utils.mjs';
import { MAX_SUB, assert, cancelled } from '../core/transport.mjs';
import { decodeFile, parseExternal } from '../parsers/external.mjs';
import { activate, append } from '../renderers/native.mjs';
import { reconcileAss } from '../renderers/ass.mjs';
import { cancelAuto, choiceState, remember } from './choice-controller.mjs';
import { api, cloudFile, listFolder, matching } from '../services/quark.mjs';
import { supported } from '../core/identity.mjs';
import { progressEnd, progressRetry, progressStart, progressUpdate } from '../ui/progress.mjs';
import { render } from '../ui/menu.mjs';
import { viewState } from '../ui/style.mjs';

    // ---- 13. External subtitles and cloud browsing ----
    function pinnedExternal(s){const root=rootSession(s);return new Set([root.selection,root.secondary.selection]);}
    function importedExternalStats(s){const pinned=pinnedExternal(s);let count=0,bytes=0;for(const map of [s.local,s.cloud])for(const [id,f] of map)if(!pinned.has(id)){count++;bytes+=f.bytes.byteLength;}return {count,bytes};}
    function clearUnusedImported(s){return clearUnusedExternal(s.local,s.cloud,pinnedExternal(s));}
    async function external(s, name, bytes, key, job = null, manual = true) {
        if(!active(s)||(job&&job!==s.cloudLoad))return;
        if(!job&&manual)s.cloudLoad?.abort();
        assert(bytes.length<=MAX_SUB,'字幕文件超过 8 MiB');
        assert(otherSlot(s)?.selection!==key,'主副字幕不能选择同一轨道');
        // Parse and plan retention before replacing any currently visible track.
        const text=decodeFile(bytes,s.encoding),cues=parseExternal(text,name);
        const evict=planExternalCache(s.local,s.cloud,key,bytes.byteLength,pinnedExternal(s));
        activate(s,key,name,'und');
        for(const id of evict)s.cloud.delete(id);
        const map=key.startsWith('cloud:')?s.cloud:s.local;
        if(map===s.cloud)map.delete(key); // cloud LRU, local order stays stable
        map.set(key,{name,bytes});
        s.externalCues=cues;append(s,cues);
        if(/\.(ass|ssa)$/i.test(name)){s.assText=text;reconcileAss(s);}
        if(manual)remember(s,key.startsWith('cloud:')?{kind:'cloud',fid:key.slice(6),name}:{kind:'local'});
        status(s,`${name} · ${cues.length} 条`);
    }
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
        s.cloudLoad?.abort();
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
                    status(s, '仅支持 SRT/VTT/ASS/SSA/TTML/DFXP');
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
    } if (auto && (!viewState.prefs.autoMatch || s.autoCancelled))
        return; let job, token, intent, epoch = choiceState.choiceEpoch; try {
        const key = 'cloud:' + f.fid;
        s.cloudLoad?.abort();
        if (otherSlot(s)?.selection === key) { status(s, "主副字幕不能选择同一轨道"); return; }
        intent = ++s.intent;
        job = new AbortController();
        s.cloudLoad = job;
        s.cloudRetry=null;
        if (auto)
            s.autoDownload = job;
        status(s, '正在下载字幕…');
        let bytes = s.cloud.get(key)?.bytes;
        if (!bytes) {
            token = progressStart(s, 'cloudLoad', '正在下载网盘字幕…');
            bytes = await cloudFile(f.fid, job.signal, (done, total) => progressUpdate(s, 'cloudLoad', token, total ? '正在下载网盘字幕' : `正在下载网盘字幕 · ${(done / 1024).toFixed(1)} KiB`, done, total), (id, event) => progressRetry(s, 'cloudLoad', token, id, event));
        }
        if (!active(s) || s.cloudLoad !== job || s.intent !== intent || job.signal.aborted || (!manual && epoch !== choiceState.choiceEpoch) || (auto && (!viewState.prefs.autoMatch || s.autoCancelled)))
            return;
        await external(s, f.file_name, bytes, key, job, manual);
    }
    catch (e) {
        if (active(s) && s.cloudLoad === job && s.intent === intent && (manual || epoch === choiceState.choiceEpoch) && !job?.signal.aborted) {
            s.cloudRetry = f;
            status(s, `网盘字幕失败：${e.message}（可手动重试）`);
        }
    }
    finally {
        if (token)
            progressEnd(s, 'cloudLoad', token);
        if(s.cloudLoad===job)s.cloudLoad=null;
        if (auto && s.autoDownload === job)
            s.autoDownload = null;
    } }

export { importedExternalStats, clearUnusedImported, loadCloud, browse, localFiles, external };
