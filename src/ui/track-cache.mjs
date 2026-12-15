import { embeddedCodecSupported } from '../core/identity.mjs';
import { coverageKeys, coverageLabel, trackCoverage } from '../core/cache-coverage.mjs';
import { diskCoverage, diskEpoch, diskRevision } from '../storage/subtitle-cache.mjs';
import { indexTrack } from '../parsers/mp4.mjs';
import { runtimeState } from '../browser/runtime.mjs';
import { active } from '../browser/session-utils.mjs';
import { viewState } from './style.mjs';

    const coverageViews=new WeakMap();
    function coverageView(root) {
        let state=coverageViews.get(root);
        if(!state){state={keys:new Map(),indexes:new Map(),counts:new Map(),disk:null,revision:-1,epoch:-1,asset:null,diskAt:0,at:0,pending:false};coverageViews.set(root,state);}
        return state;
    }
    function trackCacheRow(row,id) {
        row.classList.add('track-cache-row');
        const titleNode=document.createElement('span');titleNode.className='track-cache-title';titleNode.textContent=row.textContent;
        row.replaceChildren(titleNode,trackCacheBadge(id));
    }
    function trackCacheBadge(id) {
        const badge=document.createElement('span');badge.className='track-cache-state';badge.dataset.cacheTrack=String(id);badge.textContent='检测中…';return badge;
    }
    function paintTrackCoverage(root,state) {
        const sh=runtimeState.host?.shadowRoot;
        if(!sh||runtimeState.session!==root)return;
        for(const badge of sh.querySelectorAll('[data-cache-track]')) {
            const id=Number(badge.dataset.cacheTrack), keys=state.keys.get(id);
            if(!keys){badge.textContent='缓存未知';badge.title='无法读取该轨道索引';continue;}
            const memory=root.raw.get(id),disk=state.disk?.get(id);
            let snapshot=state.counts.get(id);
            if(!snapshot||snapshot.memory!==memory||snapshot.size!==memory?.size||snapshot.disk!==disk){snapshot={memory,size:memory?.size,disk,c:trackCoverage(keys,memory,disk)};state.counts.set(id,snapshot);}
            const c=snapshot.c;
            const known=state.disk!==null;
            badge.textContent=coverageLabel(c,known);
            badge.dataset.complete=String(c.total>0&&c.available===c.total);
            badge.title=`原始样本 ${c.available}/${c.total} · 内存 ${c.local}/${c.total} · 持久化 ${known?c.persisted+'/'+c.total:'未知'}。${c.persisted===c.total&&c.total?'当前磁盘缓存完整；有效期、清理和淘汰可能改变状态。':c.available===c.total&&c.total?'本次会话无需再次请求字幕样本；刷新后仅保留磁盘缓存。':!known?'持久化缓存不可用或未检测完成。':'缺失样本将在播放或导出时按需下载。'}`;
            badge.parentElement.title=badge.title;
        }
    }
    // Only scan when a track menu is visible. Reuse the disk snapshot across
    // redraws; periodically recheck TTL/other tabs, or sooner after local writes.
    function updateTrackCache(root,force=false) {
        if(!runtimeState.open||!active(root)||!root.meta||!['embedded','export','cache','cacheManage'].includes(viewState.menuPage))return;
        const state=coverageView(root),now=Date.now();
        if(state.epoch!==diskEpoch||state.asset!==root.diskAsset){state.counts.clear();state.disk=null;state.diskAt=0;state.epoch=diskEpoch;state.asset=root.diskAsset;}
        if(force||now-state.at>=1000){
            for(const t of root.meta.tracks)if(embeddedCodecSupported(t.codec)&&!state.keys.has(t.id)){
                try {const idx=root.indexes.get(t.id)||indexTrack(root.meta,t);root.indexes.set(t.id,idx);state.indexes.set(t.id,idx);state.keys.set(t.id,coverageKeys(idx));}catch{}
            }
            paintTrackCoverage(root,state);state.at=now;
        }
        if(state.pending||now-state.diskAt<3000||(state.revision===diskRevision&&now-state.diskAt<30000))return;
        state.pending=true;state.diskAt=now;
        const revision=diskRevision,epoch=diskEpoch,asset=root.diskAsset;
        void diskCoverage(asset,state.indexes,()=>active(root)&&runtimeState.open&&['embedded','export','cache','cacheManage'].includes(viewState.menuPage)).then(result=>{
            if(!active(root)||epoch!==diskEpoch||asset!==root.diskAsset){state.diskAt=0;return;}
            if(revision!==diskRevision)return;
            state.disk=result;state.revision=revision;
            if(runtimeState.open&&['embedded','export','cache','cacheManage'].includes(viewState.menuPage))paintTrackCoverage(root,state);
        }).catch(()=>{state.disk=null;}).finally(()=>{state.pending=false;});
    }

export { trackCacheBadge, trackCacheRow, updateTrackCache };
