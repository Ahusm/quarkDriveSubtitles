import { disposeAss, syncAssFrame, updateAssStatus } from './ass.mjs';
import { showProgress } from '../ui/progress.mjs';
import { active, otherSlot, rootSession } from '../browser/session-utils.mjs';
import { applyStyle, layoutLinked, positionCue, viewState } from '../ui/style.mjs';
import { assert } from '../core/transport.mjs';
import { isSettingsPage } from '../ui/geometry.mjs';
import { render } from '../ui/menu.mjs';
import { cueText } from '../core/conversion.mjs';
import { loadWindow } from '../browser/embedded.mjs';

    // ---- 11. Subtitle selection and rendering ----
    function stopSelection(s) {
        disposeAss(s,false);s.assText=null;s.assFontDeclaration=null;s.assFailure=null;s.assConversionMode=null;s.assFontScale=null;
        s.intent++;
        s.cloudLoad?.abort();s.cloudLoad=null;
        s.job?.abort();
        s.windowAbort?.abort();
        s.job = null;
        s.task = null;
        s.windowAbort = null;
        s.loading = null;s.loadingWindow=null;s.loadingOrigin=null;s.loadingPrime=false;
        s.progress.delete('selection');s.progress.delete('cloudLoad');
        s.selection = null;
        s.failedWindows.clear();
        s.cloudRetry = null;
        s.ready.clear();
        s.queued = null;
        s.externalCues = null;
        clearTrack(s);
        showProgress(s);
    }
    function clearTrack(s) { disposeAss(s,false);const root=rootSession(s); if (s.track) {
        if (s.cueLayoutListener) s.track.removeEventListener('cuechange', s.cueLayoutListener);
        s.cueLayoutListener = null;
        s.track.mode = 'hidden';
        for (const cue of Array.from(s.track.cues || []))
            s.track.removeCue(cue);
        s.track.mode = 'disabled';
        s.track = null;
        s.cueOriginal?.clear();
    } if (!root.track && !root.secondary?.track) { for (const [t, mode] of root.previous) {
        if (t.mode === 'disabled') t.mode = mode;
    } root.previous.clear(); s.video.removeAttribute('data-qds-styled'); } else if (viewState.prefs.secondarySync) applyStyle(root,false); }
    function activate(s, key, label, language) {
        assert(otherSlot(s)?.selection !== key, "主副字幕不能选择同一轨道");
        const root = rootSession(s);
        stopSelection(s);
        s.job = new AbortController();
        s.selection = key;
        s.ready = new Set();
        for (const t of Array.from(s.video.textTracks || [])) {
            if (t.mode === 'showing' && ![...root.own.values()].includes(t)) {
                root.previous.set(t, t.mode);
                t.mode = 'disabled';
            }
        }
        // Reuse only matching label/language on the same video. Avoid mutating other extensions' tracks.
        const k = JSON.stringify([s.owner ? 'secondary' : 'primary', key.startsWith('embedded:') ? key : 'external', language, label]);
        let track = s.own.get(k);
        if (!track) {
            track = s.video.addTextTrack('subtitles', s.owner ? `副字幕 · ${label}` : label, language);
            s.own.set(k, track);
        }
        s.track = track;
        s.cueLayoutListener = () => { if(active(s)) layoutLinked(s); };
        track.addEventListener('cuechange', s.cueLayoutListener);
        s.cueOriginal = new Map();
        track.mode = 'hidden';
        for (const cue of Array.from(track.cues || []))
            track.removeCue(cue);
        s.cueKeys = new Set();
        track.mode = 'showing';
        applyStyle(s, false);
        if (!isSettingsPage() || viewState.menuPage==='export' || viewState.cloudOpen) render();
        else updateAssStatus();
        return s.job;
    }
    function append(s, cues) { const t = s.track; if (!t)
        return; for (const c of cues) {
        const key = JSON.stringify([c.start, c.end, c.text]);
        if (s.cueKeys.has(key))
            continue;
        const start = Math.max(0, c.start + s.offset), end = c.end + s.offset;
        if (end <= start)
            continue;
        const body = cueText(c.text, viewState.prefs.conversion);
        const cue = new VTTCue(start, end, body);
        positionCue(cue, s.video, s);
        t.addCue(cue);
        s.cueOriginal.set(cue, c.text);
        s.cueKeys.add(key);
    } layoutLinked(s); }
    function updateConversion(s) { for (const [cue, raw] of s.cueOriginal || []) {
        cue.text = cueText(raw, viewState.prefs.conversion);
        positionCue(cue, s.video, s);
    } }
    function refreshCues(s) { if(s.assRender?.ready){try{syncAssFrame(s,s.assRender,true);}catch(e){disposeAss(s);s.assFailure=e.message;}} if (!s.track)
        return; s.track.mode = 'hidden'; for (const c of Array.from(s.track.cues || []))
        s.track.removeCue(c); s.cueKeys.clear(); s.cueOriginal?.clear(); s.ready.clear(); s.failedWindows?.clear(); s.track.mode = 'showing'; if (s.externalCues) {
        append(s, s.externalCues);if(s.assRender?.ready)s.track.mode='hidden';
    }
    else if (s.task) {
        s.queued = true;
        s.windowAbort?.abort();
    }
    else {
        void loadWindow(s, true);
    } }

export { stopSelection, activate, append, clearTrack, refreshCues, updateConversion };
