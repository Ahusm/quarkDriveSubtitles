import { runtimeState } from '../browser/runtime.mjs';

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

export { exportEntryLabel, cacheEntryLabel, exportStatus };
