import { runtimeState } from '../browser/runtime.mjs';
import { viewState } from './style.mjs';
import { render } from './menu.mjs';
import { active, rootSession } from '../browser/session-utils.mjs';
import { metadata } from '../browser/embedded.mjs';
import { validHost } from '../core/transport.mjs';
import { cancelAuto } from '../browser/choice-controller.mjs';
import { browse } from '../browser/external.mjs';

    // ---- 15. Menu geometry and transitions ----
    function fitPanel() {
        if (!runtimeState.open || !runtimeState.host || runtimeState.host.hidden)
            return;
        // A control-bar fade/hide is not a reason to retain an open editor.
        if(runtimeState.host.checkVisibility&&!runtimeState.host.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})){setOpen(false);return;}
        const sh = runtimeState.host.shadowRoot, p = sh.querySelector('.panel'), main = sh.querySelector('.content'), sub = sh.querySelector('.sub'), r = runtimeState.host.getBoundingClientRect();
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
        if (viewState.menuPage === 'external') maxHeight = Math.min(maxHeight, Math.max(1, Math.floor(vh * 0.60)));
        if (viewState.menuPage === 'embedded') {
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
    function finishSubHide(sub) { clearTimeout(runtimeState.subHideTimer); sub.hidden = true; sub.inert = true; sub.classList.remove('visible', 'leaving'); sub.replaceChildren(); }
    function hideSub(sub, animate) { clearTimeout(runtimeState.subHideTimer); sub.inert = true; if (sub.hidden)
        return; if (!animate) {
        finishSubHide(sub);
        return;
    } sub.classList.remove('visible'); sub.classList.add('leaving'); runtimeState.subHideTimer = setTimeout(() => finishSubHide(sub), menuMotionMs + 20); }
    // Settings and flyouts share one dismissal policy. Editor pages are only
    // special for rendering (status updates must not replace active controls).
    function isSettingsPage() { return ['settings','advanced','export','tools','storage','cache','cacheManage'].includes(viewState.menuPage); }
    function cancelHoverClose(){clearTimeout(runtimeState.closeTimer);runtimeState.closeTimer=0;}
    const editingRangeNumber=()=>!!runtimeState.host?.shadowRoot?.activeElement?.matches?.("input[data-range-number]:not([hidden])");
    function scheduleHoverClose() {
        if(!runtimeState.open||viewState.cloudOpen||runtimeState.dragPointer!==null||editingRangeNumber()||runtimeState.closeTimer)return;
        runtimeState.closeTimer=setTimeout(()=>{
            runtimeState.closeTimer=0;
            if(runtimeState.open&&!viewState.cloudOpen&&runtimeState.dragPointer===null&&!editingRangeNumber()&&runtimeState.host&&!runtimeState.host.matches(':hover'))setOpen(false);
        },Math.max(220,runtimeState.hoverGraceUntil-performance.now()));
    }
    function menuPointerMove(e){
        if(!runtimeState.open||!runtimeState.host||e.pointerType==='touch')return;
        if(e.composedPath().includes(runtimeState.host))cancelHoverClose();
        else scheduleHoverClose();
    }
    function releaseMenuDrag(e){
        if(runtimeState.dragPointer===null||(e?.pointerId!=null&&runtimeState.dragPointer!==e.pointerId))return;
        runtimeState.dragPointer=null;
        if(!runtimeState.host?.matches(':hover'))scheduleHoverClose();
    }
    function navigateSettings(page) {
        cancelHoverClose();
        // The new panel may move away from a stationary cursor. A bounded
        // grace interval permits crossing the gap; it never pins the page.
        runtimeState.hoverGraceUntil=performance.now()+750;
        viewState.menuPage=page;
        render();
        scheduleHoverClose();
    }
    function setOpen(value) { const changed = runtimeState.open !== value; runtimeState.open = value; cancelHoverClose(); if (!value) {
        runtimeState.dragPointer=null;
        viewState.menuPage = 'main'; runtimeState.hoverGraceUntil = 0;
    } if (runtimeState.host) {
        const panel = runtimeState.host.shadowRoot.querySelector('.panel'), sub = runtimeState.host.shadowRoot.querySelector('.sub');
        runtimeState.host.shadowRoot.querySelector('.trigger').setAttribute('aria-expanded', String(value));
        if (value) {
            clearTimeout(runtimeState.panelHideTimer);
            panel.classList.remove('leaving');
            panel.inert = false;
            panel.hidden = false;
            if (changed)
                render();
            void panel.offsetWidth;
            panel.classList.add('visible');
        }
        else if (changed || runtimeState.host.hidden || !runtimeState.host.isConnected) {
            clearTimeout(runtimeState.panelHideTimer);
            panel.inert = true;
            panel.classList.remove('visible');
            const finish = () => { panel.hidden = true; panel.classList.remove('leaving'); finishSubHide(sub); if (runtimeState.session && runtimeState.host?.shadowRoot?.querySelector('.panel') === panel)
                render(); };
            if (panel.hidden || runtimeState.host.hidden || !runtimeState.host.isConnected)
                finish();
            else {
                panel.classList.add('leaving');
                runtimeState.panelHideTimer = setTimeout(finish, menuMotionMs + 20);
            }
        }
    } if (value)
        fitPanel(); if (value && active(runtimeState.session) && !runtimeState.session.meta && !runtimeState.session.metaPromise && !runtimeState.session.metaError && validHostSafe(runtimeState.session.url))
        void metadata(runtimeState.session).catch(() => { }); }
    function validHostSafe(url) { try {
        return validHost(url);
    }
    catch {
        return false;
    } }
    function closeDialog() { viewState.cloudOpen = false; viewState.cloudChoice = null; viewState.cloudTarget = null; if (runtimeState.session) {
        runtimeState.session.browseJob?.abort();
        runtimeState.session.browsing = false;
    } const d = runtimeState.host?.shadowRoot.querySelector('dialog'); if (d?.open)
        d.close(); }
    function openCloud(s) { cancelAuto(s); viewState.cloudTarget = s; s = rootSession(s); viewState.cloudChoice = null; viewState.cloudOpen = true; s.browsing = true; setOpen(false); render(); const d = runtimeState.host.shadowRoot.querySelector('dialog'); if (!d.open)
        d.showModal(); void browse(s, null); }

export { validHostSafe, isSettingsPage, closeDialog, setOpen, scheduleHoverClose, cancelHoverClose, menuPointerMove, releaseMenuDrag, fitPanel, navigateSettings, openCloud, hideSub };
