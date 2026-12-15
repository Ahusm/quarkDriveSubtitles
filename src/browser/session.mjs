import { cancelAuto, choiceState, persistChoices, remember, restoreChoice } from './choice-controller.mjs';
import { stopSelection } from '../renderers/native.mjs';
import { active, rootSession, src } from './session-utils.mjs';
import { validChoice } from '../storage/choices.mjs';
import { validFid } from '../core/identity.mjs';
import { applyStyle, viewState } from '../ui/style.mjs';
import { render } from '../ui/menu.mjs';
import { currentFid } from '../services/quark.mjs';
import { ownedTracks, runtimeState } from './runtime.mjs';
import { loadWindow } from './embedded.mjs';
import { closeDialog, setOpen } from '../ui/geometry.mjs';
import { restoreNativeControls } from './controller.mjs';

    // Independent subtitle channel; media identity, metadata, raw samples and imported
    // bytes are shared. Jobs, cue objects, timing and failure state are not shared.
    function initializeSlotState(slot,status='') {
        Object.assign(slot,{progress:new Map(),ready:new Set(),failedWindows:new Map(),offset:0,
            encoding:'auto',intent:0,selection:null,status,autoCancelled:false});
    }
    function disposeSlot(slot) {
        slot.localImport?.abort();cancelAuto(slot);stopSelection(slot);
    }
    class SecondarySlot {
        constructor(owner) {
            this.owner = owner;
            initializeSlotState(this);
        }
        get video(){return this.owner.video;} get url(){return this.owner.url;} get fid(){return this.owner.fid;}
        get life(){return this.owner.life;} get awaitingSource(){return this.owner.awaitingSource;}
        get meta(){return this.owner.meta;} get metaError(){return this.owner.metaError;}
        get indexes(){return this.owner.indexes;} get raw(){return this.owner.raw;}
        get own(){return this.owner.own;} get local(){return this.owner.local;} get cloud(){return this.owner.cloud;}
        get localCount(){return this.owner.localCount;} set localCount(v){this.owner.localCount=v;}
        get diskAsset(){return this.owner.diskAsset;}
        get mediaVersion(){return this.owner.mediaVersion;}
        get directoryCandidates(){return this.owner.directoryCandidates;} get directoryPromise(){return this.owner.directoryPromise;}
        get directoryError(){return this.owner.directoryError;} get autoCandidates(){return this.owner.autoCandidates;}
        dispose(){disposeSlot(this);}
    }
    function setDual(s, enabled, persist = true) {
        const root = rootSession(s);
        if (!root || root.dualEnabled === enabled) return;
        root.dualEnabled = enabled;
        if (!enabled) {
            root.secondary.dispose(); root.editSlot = 'primary';
            if (persist && choiceState.choices.enabled && validFid(root.fid)) { delete choiceState.choices.secondaryVideos[root.fid]; persistChoices(); }
        } else {
            root.editSlot = 'secondary';
            if (persist) remember(root.secondary, {kind:'off'});
        }
        viewState.menuPage = 'main'; applyStyle(root,false); render();
    }
    async function restoreSecondary(s, choice) {
        if (!active(s) || !choice || !validChoice(choice)) return;
        setDual(s, true, false); s.editSlot='primary'; render();
        await restoreChoice(s.secondary, choice, true);
    }
    class PlaybackSession {
        constructor(video, { fid = currentFid(), url = src(video), awaitingSource = false } = {}) {
            this.video = video;
            this.url = url;
            this.fid = fid;
            this.awaitingSource = awaitingSource;
            this.life = new AbortController();
            this.events = [];
            this.meta = null;
            this.metaPromise = null;
            this.indexes = new Map();
            this.raw = new Map();
            this.local = new Map();
            this.cloud = new Map();
            this.localCount = 0;
            this.previous = new Map();
            this.own = ownedTracks(video);
            initializeSlotState(this,awaitingSource ? '等待视频播放源切换' : '点击检测内嵌字幕或加载外挂字幕');
            this.files = [];
            this.matches = [];
            this.autoCandidates = [];
            this.directoryCandidates = null;
            this.directoryPromise = null;
            this.directoryError = null;
            this.folderParents = new Map();
            this.browsing = false;
            this.autoStarted = false;
            this.autoFinished = false;
            this.autoCancelled = false;
            this.dualEnabled = false; this.editSlot = "primary"; this.secondary = new SecondarySlot(this);
        }
        matchesPlayback(video, fid, url) {
            return this.video === video && this.fid === fid && this.url === url;
        }
        bind() {
            for (const type of ['seeking', 'seeked', 'play', 'ratechange', 'timeupdate']) {
                const fn = () => { void loadWindow(this, type === 'seeking'); if(this.dualEnabled) void loadWindow(this.secondary, type === 'seeking'); };
                this.video.addEventListener(type, fn);
                this.events.push([type, fn]);
            }
        }
        dispose() {
            this.life.abort();
            this.exportJob?.ac.abort();
            this.browseJob?.abort();
            this.secondary.dispose();
            disposeSlot(this);
            this.video.removeAttribute('data-qds-styled');
            for (const [type, fn] of this.events)
                this.video.removeEventListener(type, fn);
            this.events.length = 0;
        }
    }
    function init(v, identity) {
        const old = runtimeState.session;
        // Close the old dialog before assigning a new session. Stale callbacks must
        // see a detached session even if the same video node is being reused.
        closeDialog();
        viewState.fileTarget=null;
        runtimeState.session = null;
        old?.dispose();
        if (!v) {
            setOpen(false);
            runtimeState.host?.remove();
            restoreNativeControls();
            return;
        }
        viewState.menuPage = 'main';
        runtimeState.session = new PlaybackSession(v, identity);
        runtimeState.session.bind();
        render();
    }

export { restoreSecondary, setDual, init };
