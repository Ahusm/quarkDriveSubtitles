import { embeddedCodecSupported } from '../core/identity.mjs';
import { active, rootSession } from './session-utils.mjs';
import { runtimeState } from './runtime.mjs';
import { metadata } from './embedded.mjs';
import { assert } from '../core/transport.mjs';
import { validFid } from '../core/identity.mjs';
import { indexTrack } from '../parsers/mp4.mjs';
import { api } from '../services/quark.mjs';
import { collectSrt, exportFilename } from '../services/export.mjs';
import { collectTrackSamples } from '../services/track-samples.mjs';
import { diskEpoch, diskFence, diskGet, diskPut, windowKey } from '../storage/subtitle-cache.mjs';
import { exportStatus } from '../ui/track-jobs.mjs';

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
            const fence=await diskFence();check();
            const m=await metadata(root);check();
            const t=m.tracks.find(x=>x.id===id);assert(embeddedCodecSupported(t?.codec),'此字幕格式暂不支持导出');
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
            const result=await (caching?collectTrackSamples:collectSrt)({url:root.url,schedulerScope:root,priority:'background',signal:ac.signal,version:root.mediaVersion,onRetry:(rid,event)=>{if(event)retrying.set(rid,event);else retrying.delete(rid);lastPercent=-1;show(job.done||0,job.total||1);}},root.indexes.get(id),{
                playbackCache:root.raw.get(id),valid,conversion:job.conversion,
                getWindow:async n=>{const k=key(n);return k?diskGet(k):null;},
                putWindow:async(n,entries)=>{const k=key(n);if(k&&valid()){if(!await diskPut(k,entries,new TextEncoder().encode(JSON.stringify(entries)).length+256,cacheEpoch,fence))persisted=false;}else persisted=false;},
                onProgress:(done,total)=>{job.done=done;job.total=total;show(done,total);}
            });
            check();
            // Publish raw samples only after a successful full export, retaining
            // the same Map object if playback is currently using the track.
            const cache=root.raw.get(id);
            if(!cache)root.raw.set(id,result.raw);
            else for(const [k,v] of result.raw)if(!cache.has(k))cache.set(k,v);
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

export { exportEmbedded, prefetchEmbedded };
