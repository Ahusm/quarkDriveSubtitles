import { runtimeState } from './runtime.mjs';
import { currentFid } from '../services/quark.mjs';
import { assert } from '../core/transport.mjs';
import { isSettingsPage } from '../ui/geometry.mjs';
import { viewState } from '../ui/style.mjs';
import { render } from '../ui/menu.mjs';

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
    function selectedSlot(s = runtimeState.session) { return s?.dualEnabled && s.editSlot === "secondary" ? s.secondary : s; }
    function active(s) { return !!s && runtimeState.session === rootSession(s) && (!s.owner || s.owner.dualEnabled) && !s.awaitingSource && !s.life.signal.aborted && s.video.isConnected && src(s.video) === s.url && currentFid() === s.fid; }
    function ensure(s) { assert(active(s), '播放源已变化'); }
    function status(s, msg) { if (active(s)) {
        s.status = msg;
        if (runtimeState.host && selectedSlot(runtimeState.session) === s) runtimeState.host.shadowRoot.querySelector('.trigger').title = msg;
        if (!isSettingsPage() || viewState.cloudOpen) render();
    } }
    // One progress owner per operation; stale callbacks cannot replace a newer operation.

export { active, rootSession, status, ensure, selectedSlot, otherSlot, title, src, chooseVideo };
