import { updateTrackCache } from '../ui/track-cache.mjs';
import { removeDuplicateHosts, runtimeState } from './runtime.mjs';
import { fitPanel, setOpen, validHostSafe, menuPointerMove, releaseMenuDrag, cancelHoverClose } from '../ui/geometry.mjs';
import { makeHost, render } from '../ui/menu.mjs';
import { showProgress } from '../ui/progress.mjs';
import { autoFind, choiceState, closeByUser, restoreChoice, startChoice } from './choice-controller.mjs';
import { init, restoreSecondary, setDual } from './session.mjs';
import { external } from './external.mjs';
import { chooseVideo, src, status } from './session-utils.mjs';
import { trackIdentity } from '../storage/choices.mjs';
import { validFid } from '../core/identity.mjs';
import { currentFid } from '../services/quark.mjs';
import { applyStyle, layoutLinked, viewState } from '../ui/style.mjs';
import { reconcileAss, releaseAssAssets, showAssDiagnostic } from '../renderers/ass.mjs';
import { loadWindow } from './embedded.mjs';
import { instanceAttr, instanceRoot } from './bootstrap.mjs';

    // ---- 17. Control mounting and playback reconciliation ----
    const NATIVE_CONTROL = '[class*="Toolbar--subtitles-box--"]';
    const NATIVE_FOOTER = '[class*="Toolbar--foot-toolba-box--"]';
    const NATIVE_MARK = 'data-qds-native-control';
    const NATIVE_STYLE_ID = 'qds-native-control-style';
    function restoreNativeControls(keep = []) {
        const retained = new Set(keep);
        for (const el of document.querySelectorAll(`[${NATIVE_MARK}]`))
            if (!retained.has(el)) el.removeAttribute(NATIVE_MARK);
    }
    function nativeControls(player, scope, anchor) {
        // Exact module-class prefixes from Quark 4.6.11's captured index.js.
        // Restrict lookup to the active player's own footer (including siblings).
        const container = player.closest('#videoContainer') || scope || null;
        const anchorFooter = anchor?.closest(NATIVE_FOOTER);
        const footers = anchorFooter ? [anchorFooter] : [...(container || player).querySelectorAll(NATIVE_FOOTER)];
        if (!footers.length && anchor?.parentElement?.matches(NATIVE_FOOTER)) footers.push(anchor.parentElement);
        const footer = footers.find(el => (!scope || scope.contains(el)) && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
        if (!footer) return [];
        return [...footer.querySelectorAll(NATIVE_CONTROL)].filter(el => el.parentElement === footer && el.querySelector('[class*="Toolbar--subtitles-box-text--"]'));
    }
    function replaceNativeControls(controls) {
        restoreNativeControls(controls);
        if (!controls.length) return;
        if (!document.getElementById(NATIVE_STYLE_ID)) {
            const style = document.createElement('style');
            style.id = NATIVE_STYLE_ID;
            style.textContent = `[${NATIVE_MARK}]{display:none!important}`;
            (document.head || document.documentElement).append(style);
        }
        for (const el of controls) el.setAttribute(NATIVE_MARK, '');
    }
    function findAnchor(player, fs) {
        const visible = e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
        const bar = player.querySelector('.vjs-control-bar');
        const roots = [bar, player];
        let parent = player.parentElement;
        for (let i = 0; parent && i < 4; i++, parent = parent.parentElement)
            roots.push(parent);
        if (fs)
            roots.push(fs);
        for (const label of ['选集', '倍速'])
            for (const root of roots) {
                if (!root || (fs && !fs.contains(root)))
                    continue;
                const leaves = [...root.querySelectorAll('button,[role="button"],span,div,a')].filter(e => e.textContent.trim() === label && visible(e) && ![...e.children].some(c => c.textContent.trim() === label && visible(c)));
                for (const leaf of leaves) {
                    let control = leaf.closest('button,[role="button"],a');
                    if (control && !root.contains(control))
                        control = null;
                    if (!control) {
                        control = leaf;
                        while (control.parentElement && control.parentElement !== root && control.parentElement.textContent.trim() === label)
                            control = control.parentElement;
                    }
                    if (bar?.contains(control)) {
                        while (control.parentElement !== bar && control.parentElement && bar.contains(control.parentElement) && control.parentElement.textContent.trim() === label)
                            control = control.parentElement;
                    }
                    if (control.parentElement && visible(control.parentElement))
                        return control;
                }
            }
        if (bar && visible(bar))
            return bar.querySelector('.vjs-playback-rate,.vjs-fullscreen-control') || null;
        return null;
    }
    function place(s) {
        const v = s.video, player = v.closest('.video-js') || v.parentElement, fs = document.fullscreenElement;
        if (!player || fs === v) {
            restoreNativeControls();
            if (runtimeState.host) {
                runtimeState.host.hidden = true;
                setOpen(false);
            }
            return;
        }
        const scope = fs && fs.contains(v) ? fs : null;
        const anchor = findAnchor(player, scope);
        const bar = player.querySelector('.vjs-control-bar') || (scope && scope.querySelector('.vjs-control-bar'));
        const native = nativeControls(player, scope, anchor);
        let parent = null, before = null;
        if (native.length) {
            before = native[0];
            parent = before.parentElement;
        }
        else if (anchor && (!scope || scope.contains(anchor))) {
            parent = anchor.parentElement;
            before = anchor;
        }
        else if (bar && (!scope || scope.contains(bar))) {
            parent = bar;
            const candidate = bar.querySelector('.vjs-playback-rate,.vjs-fullscreen-control');
            if (candidate?.parentElement === bar)
                before = candidate;
        }
        if (!parent) {
            restoreNativeControls();
            if (runtimeState.host) {
                runtimeState.host.hidden = true;
                if (runtimeState.open)
                    setOpen(false);
            }
            return;
        }
        if (!runtimeState.host) {
            runtimeState.host = makeHost();
            render();
        }
        // A native player may clone or rebuild controls. Always move the one live
        // host rather than generating a second trigger, and discard only our clones.
        if (runtimeState.host.parentElement !== parent || (before && runtimeState.host.nextElementSibling !== before)) {
            parent.insertBefore(runtimeState.host, before);
        }
        runtimeState.host.hidden = false;
        // Preserve React's native DOM node; hiding is reversible on dispose or
        // a failed mount. The unified external submenu uses the same file service.
        replaceNativeControls(runtimeState.host.isConnected ? native : []);
        showProgress(s);
    }
    function resumePlayback(s, snapshot) {
        if (s.awaitingSource)
            return;
        if (!snapshot.same || snapshot.deferredSource) {
            startChoice(s);
            return;
        }
        s.offset = snapshot.offset;
        s.encoding = snapshot.encoding;
        s.autoCandidates = snapshot.candidates;
        s.directoryCandidates = snapshot.directoryCandidates;
        s.fileInfo = snapshot.fileInfo;
        // A quality change must not forget local imports or turn a user's explicit
        // close into a new automatic search, even with persistence disabled.
        s.local = snapshot.local;
        s.cloud = snapshot.cloud;
        s.localCount = snapshot.localCount;
        if(snapshot.dual){
            setDual(s,true,false);s.editSlot=snapshot.editSlot||'primary';
            const sub=s.secondary, saved=snapshot.secondary;
            sub.offset=saved.offset;sub.encoding=saved.encoding;
            if(saved.track) void restoreChoice(sub,{kind:'embedded',track:saved.track},true);
            else if(saved.file) void external(sub,saved.file.name,saved.file.bytes,saved.choice,null,false).catch(e=>status(sub,e.message));
            else if(choiceState.choices.enabled && choiceState.choices.secondaryVideos[s.fid] && (saved.pending || !saved.choice)) void restoreChoice(sub,choiceState.choices.secondaryVideos[s.fid],true);
            render();
        }
        if (snapshot.track) {
            void restoreChoice(s, { kind: 'embedded', track: snapshot.track }, true);
            return;
        }
        if (snapshot.file) {
            void external(s, snapshot.file.name, snapshot.file.bytes, snapshot.choice, null, false).catch(e => status(s, e.message));
            return;
        }
        if (snapshot.blockAuto) {
            s.autoCancelled = true;
            s.intent = 1;
            return;
        }
        if (snapshot.restartAuto) {
            if (!snapshot.dual) startChoice(s);
            else if (choiceState.choices.enabled && choiceState.choices.videos[s.fid]) void restoreChoice(s);
            else void autoFind(s);
            return;
        }
        if (choiceState.choices.enabled && choiceState.choices.videos[s.fid]) void restoreChoice(s);
        if (!snapshot.dual && choiceState.choices.enabled && choiceState.choices.secondaryVideos[s.fid])
            void restoreSecondary(s, choiceState.choices.secondaryVideos[s.fid]);
    }
    function snapshotPlayback(old, fid) {
        const same = !!(old && old.fid && old.fid === fid);
        if (!same)
            return { same: false };
        const choice = old.selection;
        const track = choice?.startsWith('embedded:') && old.meta?.tracks.find(t => `embedded:${t.id}` === choice);
        const sub=old.secondary, subTrack=sub.selection?.startsWith('embedded:')&&old.meta?.tracks.find(t=>`embedded:${t.id}`===sub.selection);
        return { same, deferredSource: old.awaitingSource || !validHostSafe(old.url), choice, track: track ? trackIdentity(track) : null,
            dual:old.dualEnabled,editSlot:old.editSlot,secondary:{choice:sub.selection,track:subTrack?trackIdentity(subTrack):null,file:old.local.get(sub.selection)||old.cloud.get(sub.selection),offset:sub.offset,encoding:sub.encoding,pending:!!(sub.job||sub.cloudLoad)&&!sub.selection},
            file: old.local.get(choice) || old.cloud.get(choice), offset: old.offset, encoding: old.encoding,
            local: old.local, cloud: old.cloud, localCount: old.localCount, candidates: old.autoCandidates || [],
            directoryCandidates: old.directoryCandidates, fileInfo: old.fileInfo,
            restartAuto: old.awaitingSource || old.autoDeferred || (old.autoStarted && !old.autoFinished && !old.autoCancelled && (old.intent === 0 || old.autoDownload && old.cloudLoad === old.autoDownload)),
            blockAuto: old.autoCancelled && !choice };
    }
    function reconcilePlayback(v) {
        const fid = currentFid(), url = src(v), old = runtimeState.session;
        if (old?.matchesPlayback(v, fid, url))
            return;
        const snapshot = snapshotPlayback(old, fid);
        // SPA updates the route before updating currentSrc. Do not associate old
        // media bytes with the new fid during this intermediate state.
        const awaitingSource = !!(old && validFid(old.fid) && !snapshot.same && old.video === v && old.url && old.url === url);
        init(v, { fid, url, awaitingSource });
        resumePlayback(runtimeState.session, snapshot);
    }
    class BrowserController {
        constructor() {
            this.timer = 0;
            this.observer = null;
            this.disposers = [];
        }
        listen(target, type, fn, options) { target.addEventListener(type, fn, options); this.disposers.push(() => target.removeEventListener(type, fn, options)); }
        tick() {
            const v = chooseVideo();
            if (!v) {
                if (runtimeState.session)
                    init(null);
                return;
            }
            reconcilePlayback(v);
            place(runtimeState.session);
            fitPanel();
            const layout = [v.clientWidth, v.clientHeight, v.videoWidth, v.videoHeight].join(':');
            if (runtimeState.session.layout !== layout) {
                runtimeState.session.layout = layout;
                applyStyle(runtimeState.session, false);
            }
            reconcileAss(runtimeState.session);
            updateTrackCache(runtimeState.session);
            void loadWindow(runtimeState.session);
            if(runtimeState.session.dualEnabled) { void loadWindow(runtimeState.session.secondary); layoutLinked(runtimeState.session); }
        }
        start() {
            removeDuplicateHosts();
            this.observer = new MutationObserver(records => {
                for (const r of records)
                    for (const n of r.addedNodes)
                        if (n.nodeType === 1)
                            removeDuplicateHosts(n);
            });
            this.observer.observe(instanceRoot, { childList: true, subtree: true });
            this.listen(document, 'fullscreenchange', tick);
            this.listen(document,'pointermove',menuPointerMove,{capture:true,passive:true});
            this.listen(document,'pointerup',releaseMenuDrag,true);
            this.listen(document,'pointercancel',releaseMenuDrag,true);
            this.listen(window,'blur',releaseMenuDrag);
            this.listen(document, 'pointerdown', e => { if (runtimeState.open && runtimeState.host && !e.composedPath().includes(runtimeState.host))
                setOpen(false); }, true);
            // Page replacement can remove the focused control. Escape must
            // still dismiss settings even when focus has returned to the page.
            this.listen(document, 'keydown', e => { if (e.key === 'Escape' && runtimeState.open && !viewState.cloudOpen)
                setOpen(false); }, true);
            this.listen(window, 'hashchange', tick);
            this.listen(window, 'resize', ()=>{fitPanel();if(runtimeState.session)reconcileAss(runtimeState.session);});
            this.listen(document, 'enterpictureinpicture', tick, true);
            this.listen(document, 'leavepictureinpicture', tick, true);
            this.listen(window, 'pagehide', event => { if (!event.persisted)
                this.dispose(); });
            GM_registerMenuCommand('字幕菜单 / 检测内嵌字幕', () => { tick(); setOpen(true); });
            GM_registerMenuCommand('ASS 特效诊断',showAssDiagnostic);
            GM_registerMenuCommand('关闭脚本字幕', () => { if (runtimeState.session)
                {closeByUser(runtimeState.session);if(runtimeState.session.dualEnabled)closeByUser(runtimeState.session.secondary);} });
            this.timer = setInterval(tick, 500);
            tick();
        }
        dispose() {
            clearInterval(this.timer);
            this.observer?.disconnect();
            for (const release of this.disposers.splice(0))
                release();
            init(null);
            releaseAssAssets();
            cancelHoverClose();
            clearTimeout(runtimeState.panelHideTimer);
            clearTimeout(runtimeState.subHideTimer);
            runtimeState.host?.remove();
            runtimeState.host = null;
            restoreNativeControls();
            document.getElementById(NATIVE_STYLE_ID)?.remove();
            document.getElementById('qds-caption-style')?.remove();
            instanceRoot.removeAttribute(instanceAttr);
        }
    }
    function tick() { runtimeState.controller?.tick(); }

export { restoreNativeControls, BrowserController };
