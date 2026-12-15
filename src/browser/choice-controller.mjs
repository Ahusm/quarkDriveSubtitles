import { PREF_KEY, matchPreference, readChoices, saveChoice, validChoice } from '../storage/choices.mjs';
import { validFid } from '../core/identity.mjs';
import { assert, log } from '../core/transport.mjs';
import { active, ensure, rootSession, status } from './session-utils.mjs';
import { runtimeState } from './runtime.mjs';
import { stopSelection } from '../renderers/native.mjs';
import { validHostSafe } from '../ui/geometry.mjs';
import { loadCloud } from './external.mjs';
import { embedded, metadata } from './embedded.mjs';
import { progressEnd, progressStart } from '../ui/progress.mjs';
import { api, autoMatches, automaticAllowed, listSubtitleFolder } from '../services/quark.mjs';
import { viewState } from '../ui/style.mjs';
import { render } from '../ui/menu.mjs';
import { restoreSecondary } from './session.mjs';

    const choiceState = { choices: readChoices({ getItem: k => localStorage.getItem(k) }), choiceEpoch: 0 };
    function persistChoices() { try {
        localStorage.setItem(PREF_KEY, JSON.stringify(choiceState.choices));
    }
    catch (e) {
        log('字幕偏好无法保存', e.message);
    } }
    // Rewrite legacy records once so the removed global preference is not retained.
    try {
        const raw = localStorage.getItem(PREF_KEY);
        if (raw && Object.hasOwn(JSON.parse(raw) || {}, 'preferred'))
            persistChoices();
    }
    catch { }
    function remember(s, choice) { if (active(s) && saveChoice(choiceState.choices, s.fid, choice, Date.now(), !!s.owner))
        persistChoices(); }
    function closeByUser(s) { if (runtimeState.session !== rootSession(s))
        return; s.localImport?.abort(); cancelAuto(s); stopSelection(s); if (s.awaitingSource) {
        if (saveChoice(choiceState.choices, s.fid, { kind: 'off' }, Date.now(), !!s.owner))
            persistChoices();
    }
    else
        remember(s, { kind: 'off' }); status(s, '字幕已关闭'); }
    async function restoreChoice(s, choice = null, sameVideo = false) {
        if (!active(s) || !validFid(s.fid) || !validHostSafe(s.url) || (!sameVideo && !choiceState.choices.enabled))
            return;
        const stored = (s.owner ? choiceState.choices.secondaryVideos : choiceState.choices.videos)[s.fid];
        const selected = choice || (choiceState.choices.enabled ? stored : null);
        if (!selected || selected.kind === 'off' || selected.kind === 'local')
            return;
        const exact = !!choice || !!stored, intent = s.intent, epoch = choiceState.choiceEpoch;
        if (selected.kind === 'cloud') {
            if (exact && validChoice(selected) && active(s) && s.intent === intent && epoch === choiceState.choiceEpoch)
                await loadCloud(s, { fid: selected.fid, file_name: selected.name }, false);
            return;
        }
        if (selected.kind !== 'embedded')
            return;
        try {
            const m = await metadata(s);
            if (!active(s) || s.intent !== intent || s.selection || epoch !== choiceState.choiceEpoch || (!sameVideo && !choiceState.choices.enabled))
                return;
            const t = matchPreference(m.tracks, selected, exact);
            if (t)
                await embedded(s, t.id, false);
        }
        catch { } // The existing metadata error/status and manual retry UI remain available.
    }
    function cancelAuto(s) { if (!s)
        return; s.autoCancelled = true; s.autoJob?.abort(); if (s.autoDownload && s.cloudLoad === s.autoDownload)
        s.autoDownload.abort(); }
    async function ensureDirectorySubtitles(s, retry = false) {
        if (!active(s) || !validFid(s.fid)) return [];
        if (s.directoryCandidates !== null) return s.directoryCandidates;
        if (s.directoryPromise) return s.directoryPromise;
        if (s.directoryError && !retry) throw Error(s.directoryError);
        s.directoryError = null;
        const token = progressStart(s, 'directory', '正在查找同目录字幕…', 'external');
        s.directoryPromise = (async () => {
            try {
                const info = s.fileInfo || (await api('/file/info', { fid: s.fid, _fetch_full_path: 0 }, s.life.signal)).data;
                ensure(s);
                const parent = String(info?.pdir_fid ?? '');
                assert(typeof info?.file_name === 'string' && (parent === '0' || validFid(parent)), '无法获取视频所在目录');
                s.fileInfo = info;
                const files = await listSubtitleFolder(parent, s.life.signal);
                ensure(s);
                s.directoryCandidates = files;
                s.autoCandidates = autoMatches(info.file_name, files);
                return files;
            }
            catch (e) {
                if (active(s)) s.directoryError = e.message;
                throw e;
            }
            finally {
                s.directoryPromise = null;
                progressEnd(s, 'directory', token);
                if (active(s) && viewState.menuPage === 'external') render();
            }
        })();
        return s.directoryPromise;
    }
    async function autoFind(s) {
        if (!active(s) || s.autoStarted || s.autoCancelled || !validFid(s.fid) || !validHostSafe(s.url) || !automaticAllowed(viewState.prefs.autoMatch, choiceState.choices.enabled && !!choiceState.choices.videos[s.fid], s.selection, s.intent))
            return;
        s.autoStarted = true;
        const ac = new AbortController();
        s.autoJob = ac;
        const intent = s.intent;
        const valid = () => active(s) && s.autoJob === ac && !ac.signal.aborted && !s.autoCancelled && viewState.prefs.autoMatch && s.intent === intent && !s.selection && !(choiceState.choices.enabled && choiceState.choices.videos[s.fid]);
        try {
            await ensureDirectorySubtitles(s);
            if (!valid()) return;
            if (s.autoCandidates.length === 1) {
                const f = s.autoCandidates[0], remembered = choiceState.choices.enabled ? choiceState.choices.secondaryVideos[s.fid] : null;
                // A remembered or currently selected secondary cloud file takes precedence
                // over the automatic primary selection; do not race to claim its track.
                if (!(remembered?.kind === 'cloud' && remembered.fid === f.fid) && s.secondary?.selection !== 'cloud:' + f.fid)
                    await loadCloud(s, f, false, true);
            }
        }
        catch (e) {
            if (valid()) log('自动匹配外挂字幕失败', e.message);
        }
        finally {
            s.autoFinished = true;
            if (s.autoJob === ac)
                s.autoJob = null;
        }
    }
    function startChoice(s) {
        if (!active(s) || !validFid(s.fid) || !validHostSafe(s.url)) return;
        // Start the primary first, but always restore the saved secondary independently.
        if (choiceState.choices.enabled && choiceState.choices.videos[s.fid]) void restoreChoice(s);
        else void autoFind(s);
        if (choiceState.choices.enabled && choiceState.choices.secondaryVideos[s.fid])
            void restoreSecondary(s, choiceState.choices.secondaryVideos[s.fid]);
    }

export { cancelAuto, remember, choiceState, persistChoices, restoreChoice, closeByUser, ensureDirectorySubtitles, startChoice, autoFind };
