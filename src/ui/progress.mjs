import { active, rootSession, selectedSlot } from '../browser/session-utils.mjs';
import { runtimeState } from '../browser/runtime.mjs';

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
        if (runtimeState.session !== rootSession(s) || !runtimeState.host) return;
        const root = rootSession(s); s = selectedSlot(root);
        const tasks = [...(s.owner ? root.progress.values() : [])].filter(t => t === root.progress.get("metadata")).concat([...s.progress.values()]);
        for (const kind of ['embedded', 'external']) {
            const item = runtimeState.host.shadowRoot.querySelector(`.parent[data-kind="${kind}"]`);
            if (!item)
                continue;
            const value = item.querySelector('.item-value'), task = tasks.filter(t => t.kind === kind).at(-1);
            if (!task) {
                const failure = kind === 'embedded' ? (s.metaError || s.failedWindows?.size) : s.cloudRetry;
                value.textContent = failure ? '加载失败 ›' : item.dataset.value ? item.dataset.value + ' ›' : '›';
                item.removeAttribute('data-loading');
                if (failure)
                    item.title = '加载失败 · 重试';
                else
                    item.removeAttribute('title');
                continue;
            }
            const known = Number.isFinite(task.total) && task.total > 0, pct = known ? Math.max(0, Math.min(100, Math.floor(task.done / task.total * 100))) : null;
            const segment = task.label.match(/（(\d+\/\d+) 段）/);
            const stage = task.label.includes('索引') ? '检测' : '加载';
            const retry = [...task.retries?.values() || []].sort((a, b) => b.attempt - a.attempt)[0];
            value.textContent = retry ? `重试 ${retry.attempt}/${retry.max}${known ? ' ' + pct + '%' : ''} ›` : (segment ? segment[1] + ' ' : stage + ' ') + (known ? pct + '%' : '中…') + ' ›';
            item.dataset.loading = 'true';
            item.title = task.label + (known ? ` ${pct}%` : '') + (retry ? ` · ${retry.message}，重试 ${retry.attempt}/${retry.max}` : '');
        }
    }

export { progressStart, progressEnd, showProgress, progressRetry, progressUpdate };
