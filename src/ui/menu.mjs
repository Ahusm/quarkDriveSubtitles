import { embeddedCodecSupported } from '../core/identity.mjs';
import { trackCacheBadge, trackCacheRow, updateTrackCache } from './track-cache.mjs';
import { HOST_ID, runtimeState } from '../browser/runtime.mjs';
import { closeDialog, fitPanel, hideSub, isSettingsPage, navigateSettings, openCloud, scheduleHoverClose, cancelHoverClose, setOpen } from './geometry.mjs';
import { applyStyle, button, node, viewState } from './style.mjs';
import { active, otherSlot, rootSession, selectedSlot, status, title } from '../browser/session-utils.mjs';
import { browse, external, loadCloud, localFiles, importedExternalStats, clearUnusedImported } from '../browser/external.mjs';
import { FONT_OPTIONS, defaults } from '../core/style.mjs';
import { refreshCues, updateConversion } from '../renderers/native.mjs';
import { normalizeAssScale } from '../core/conversion.mjs';
import { cancelAuto, choiceState, closeByUser, ensureDirectorySubtitles, persistChoices } from '../browser/choice-controller.mjs';
import { localAssFontCount, replaceLocalAssFonts, assCacheClear, assCacheStats, assEligible, reconcileAss, showAssDiagnostic, updateAssStatus } from '../renderers/ass.mjs';
import { DISK_LIMIT, diskClear, diskStats, diskScopes, diskDeleteScope } from '../storage/subtitle-cache.mjs';
import { MiB } from '../core/transport.mjs';
import { setDual } from '../browser/session.mjs';
import { embedded, metadata, retryWindow } from '../browser/embedded.mjs';
import { exportEmbedded, prefetchEmbedded } from '../browser/track-jobs.mjs';
import { exportEntryLabel, cacheEntryLabel, exportStatus } from './track-jobs.mjs';
import { validFid } from '../core/identity.mjs';
import { showProgress } from './progress.mjs';

    // ---- 16. Menu construction and view rendering ----
    function makeHost() {
        const el = document.createElement('div');
        el.id = HOST_ID;
        el.dataset.qdsOwned = 'true';
        const sh = el.attachShadow({ mode: 'open' });
        sh.innerHTML = `<style>
    :host([hidden]){display:none!important}
    :host{position:relative;display:inline-flex;align-items:center;flex:none;font:14px/1.45 system-ui,'Microsoft YaHei',sans-serif;color:#fff;z-index:100;pointer-events:auto}
    *{box-sizing:border-box}
    button,select,input{font:inherit}
    button{cursor:pointer;color:inherit}
    button:focus-visible{outline:1px solid #bbb}
    .trigger{background:none;border:0;padding:0 12px;height:32px;white-space:nowrap}
    .trigger:hover{color:#fff}
    .panel{position:absolute;bottom:79px;right:0;display:block;width:max-content;max-width:calc(100vw - 16px);color:#fff;transform-origin:bottom right;opacity:0;transform:scale(.96);transition:opacity .16s ease,transform .16s ease}
    .panel.visible{opacity:1;transform:scale(1)}
    .panel.leaving,.sub.leaving{pointer-events:none;transition-duration:.09s}
    .panel[hidden],.sub[hidden]{display:none}
    .pane{background:#151515;border:1px solid #ffffff18;border-radius:12px;box-shadow:0 6px 22px #0005;padding:7px;overflow:auto;max-height:var(--available,360px);scrollbar-width:none;-ms-overflow-style:none}
    .pane::-webkit-scrollbar,.files::-webkit-scrollbar{display:none;width:0;height:0}
    .content{width:min(224px,calc(100vw - 16px));flex:none}
    .sub{position:absolute;top:0;left:100%;width:252px;max-width:none;flex:none;overscroll-behavior:contain;opacity:0;transform:translateX(-4px);transition:opacity .16s ease,transform .16s ease}
    .sub[data-side=left]{transform:translateX(4px)}
    .sub.visible,.sub[data-side=left].visible{opacity:1;transform:translateX(0)}
    @media(prefers-reduced-motion:reduce){.panel,.sub{transition:none}
    }
    .content.settings-page{width:min(350px,calc(100vw - 16px))}
    .item{display:block;width:100%;padding:10px 12px;background:transparent;border:0;color:#fff;text-align:left;border-radius:6px;white-space:normal;overflow-wrap:anywhere}
    .item:hover,.item[data-open=true]{background:#ffffff12}
    .item[aria-checked=true],.item[aria-checked=true]:hover{background:hsla(0,0%,100%,.2);border-radius:8px}
    .parent{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .parent[data-loading=true] small{color:#fff;font-variant-numeric:tabular-nums}
    .parent small{color:#aaa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:104px}
    .dual-row{display:flex;align-items:center;justify-content:space-between;padding:6px 10px;gap:8px}
    .dual-seg{margin:3px 6px}.dual-seg button{flex:1;white-space:nowrap}.item:disabled{opacity:.45;cursor:default}
    .head{padding:5px 10px;color:#a6a6a6;font-size:12px;overflow-wrap:anywhere}
    .sep{border-top:1px solid #ffffff16;margin:5px 0}
    .settings{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:50px;padding:7px 10px}
    .settings select,.settings input[type=number]{background:#1e1e1e;color:#fff;border:1px solid #555;border-radius:6px;padding:6px;max-width:150px}
    .settings input[type=range]{width:112px;accent-color:#0d53ff}
    .settings .range-control{display:flex;align-items:center;justify-content:flex-end;gap:6px;min-width:0;flex:0 1 184px}
    .range-control input[type=range]{flex:1 1 90px;min-width:32px;width:90px;margin:0}
    .settings .range-control input[type=number]{width:62px;min-width:0;padding:4px 3px;text-align:right;font-variant-numeric:tabular-nums;appearance:textfield;-moz-appearance:textfield}
    .range-control input[type=number]::-webkit-inner-spin-button,.range-control input[type=number]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
    .range-control .range-unit{flex:none;color:#aaa;font-size:12px}
    [hidden]{display:none!important}
    .group-label{padding:8px 10px 2px;font-size:12px;color:#a6a6a6}
    .group-label:not(:first-child){margin-top:3px}
    .cache-management .settings{min-height:38px}
    .cache-management .cache-row[data-level=track]{padding-left:20px}
    .cache-management .cache-row[data-level=asset]{border-top:1px solid #ffffff16;font-weight:600}
    .settings input[type=color]{width:34px;height:28px;background:none;border:0}
    .seg{display:flex;background:#222;border-radius:7px;padding:2px}
    .seg button,.smallbtn{background:transparent;border:0;padding:6px 9px;border-radius:5px}
    .seg button[aria-pressed=true],.smallbtn:hover{background:#444}
    .export-status{min-height:29px;padding:5px 10px;color:#fff;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
    .export-list{max-height:min(390px,48vh);overflow:auto;overscroll-behavior:contain;scrollbar-width:none}
    .export-list::-webkit-scrollbar{display:none}
    .export-list .item{min-height:39px}
    .track-cache-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .track-cache-title{min-width:0;overflow-wrap:anywhere}
    .track-cache-state{flex:none;color:#aaa;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
    .track-cache-state[data-complete=true]{color:#c7d6ff}
    .setting-head [data-export-cancel]:disabled{opacity:.35;cursor:default}
    .settings.cache-row{gap:8px}
    .cache-row>span{flex:none;white-space:nowrap}
    .cache-management .cache-row>span{flex:1;min-width:0;white-space:normal;overflow-wrap:anywhere}
    .cache-management .cache-row>button{flex:none;width:auto}
    .cache-controls{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
    .memory-switch{position:relative;flex:none;width:44px;height:22px;padding:0;border:1px solid transparent;border-radius:100px;background:#52565e;transition:background-color .15s ease}
    .memory-switch::after{content:"";position:absolute;top:1px;left:1px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .15s ease}
    .memory-switch[aria-checked=true]{background:#0d53ff}
    .memory-switch[aria-checked=true]::after{transform:translateX(22px)}
    @media(prefers-reduced-motion:reduce){.memory-switch,.memory-switch::after{transition:none}
    }
    .cache-size{color:#aaa;font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
    .cache-clear{flex:none;white-space:nowrap;word-break:keep-all;min-width:48px;padding:6px 10px;background:#303030;border:0;border-radius:6px;line-height:1.4}
    .cache-clear:hover{background:#444}
    .cache-clear:disabled{opacity:.5;cursor:default}
    .setting-head{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #ffffff16;margin-bottom:4px}
    .setting-head button{background:none;border:0;padding:8px}
    .setting-head button:last-child{color:#aaa;font-size:12px}
    .shift{display:flex;align-items:center;gap:8px}
    .shift button{background:#303030;border:0;border-radius:100%;width:26px;height:26px}
    .shift input{width:74px;text-align:center}
    .dialog{width:min(660px,calc(100vw - 40px));max-height:80vh;padding:0;border:1px solid #555;border-radius:13px;background:#191919;color:#fff;box-shadow:0 16px 60px #0009;font:14px/1.5 system-ui,'Microsoft YaHei',sans-serif}
    .dialog::backdrop{background:#0008}
    .dialog-header,.dialog-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 20px;border-bottom:1px solid #ffffff20}
    .dialog-footer{border-bottom:0;border-top:1px solid #ffffff20}
    .dialog-header strong{font-size:17px}
    .dialog-header button,.nav button,.dialog-footer button{background:#303030;border:0;border-radius:6px;padding:8px 13px}
    .dialog-footer button.primary{background:#e8e8e8;color:#161616}
    .dialog-footer button:disabled{opacity:.4;cursor:default}
    .nav{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 20px}
    .files{height:min(44vh,340px);overflow:auto;padding:0 16px;scrollbar-width:none;-ms-overflow-style:none}
    .files .item{border-radius:5px;display:flex;align-items:center;gap:10px}
    .files .item[aria-checked=true]{background:hsla(0,0%,100%,.2);border-radius:8px}
    .file-icon{color:#bbb;width:22px;text-align:center;flex:none}
    .file-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dialog-status{color:#aaa;padding:8px 20px;font-size:12px}
    .selected-file{color:#bbb;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
    @media(max-width:520px){.panel{gap:2px}
    .content{width:min(170px,calc(100vw - 16px))}
    .sub{width:210px}
    .settings{gap:5px}
    .parent small{max-width:55px}
    .parent[data-loading=true] small{max-width:84px}
    }

    </style><button type="button" class="trigger" aria-expanded="false">字幕</button><div class="panel" hidden inert><div class="pane content"></div><div class="pane sub" hidden inert></div></div><input type="file" class="file" accept=".srt,.vtt,.ass,.ssa,.ttml,.dfxp" multiple hidden><dialog class="dialog" aria-label="选择网盘字幕"><div class="dialog-header"><strong>选择网盘字幕</strong><button class="close-dialog" aria-label="关闭">×</button></div><div class="nav"></div><div class="files"></div><div class="dialog-status" role="status"></div><div class="dialog-footer"><div class="selected-file">未选择文件</div><button class="cancel-dialog">取消</button><button class="primary confirm-dialog" disabled>导入字幕</button></div></dialog>`;
        for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'keydown', 'keyup'])
            el.addEventListener(type, e => e.stopPropagation());
        sh.querySelector('.trigger').onclick = () => setOpen(true);
        el.addEventListener('mouseenter', () => { cancelHoverClose(); if (!viewState.cloudOpen)
            setOpen(true); });
        el.addEventListener('mouseleave', scheduleHoverClose);
        el.addEventListener('pointerdown',e=>{if(e.composedPath()[0]?.matches?.('input[type=range]')){runtimeState.dragPointer=e.pointerId;cancelHoverClose();}});
        sh.querySelector('.file').onchange = e => { const s = viewState.fileTarget; viewState.fileTarget=null; if (active(s))
            void localFiles(s, [...e.target.files]); e.target.value = ''; };
        sh.querySelector('.content').addEventListener('scroll', fitPanel, { passive: true });
        const d = sh.querySelector('dialog');
        d.addEventListener('cancel', e => { e.preventDefault(); closeDialog(); });
        d.addEventListener('close', () => { if (viewState.cloudOpen)
            closeDialog(); });
        sh.querySelector('.close-dialog').onclick = sh.querySelector('.cancel-dialog').onclick = closeDialog;
        sh.querySelector('.confirm-dialog').onclick = () => { const f = viewState.cloudChoice, s = viewState.cloudTarget; if (f && active(s)) {
            closeDialog();
            void loadCloud(s, f);
        } };
        return el;
    }
    function renderCloud(s) {
        if (!runtimeState.host || !viewState.cloudOpen)
            return;
        const sh = runtimeState.host.shadowRoot, nav = sh.querySelector('.nav'), files = sh.querySelector('.files'), scroll = files.scrollTop;
        nav.replaceChildren();
        files.replaceChildren();
        const navbtn = (label, fn) => { const b = node('button', '', label); b.disabled = s.browseLoading; b.onclick = () => { viewState.cloudChoice = null; fn(); }; nav.append(b); };
        navbtn('网盘根目录', () => void browse(s, '0'));
        navbtn('视频所在目录', () => void browse(s, null));
        if (s.folder && s.folder !== '0')
            navbtn('返回上一级', () => void browse(s, null, true));
        const row = (f) => { const dir = f.dir || f.file_type === 0 || f.file_type === '0'; const b = button('', () => { if (dir) {
            viewState.cloudChoice = null;
            void browse(s, f.fid);
        }
        else {
            viewState.cloudChoice = f;
            renderCloud(s);
        } }, viewState.cloudChoice?.fid === f.fid); b.append(node('span', 'file-icon', dir ? '▰' : '▤'), node('span', 'file-title', f.file_name)); b.title = f.file_name; if (!dir)
            b.ondblclick = () => { const target=viewState.cloudTarget; viewState.cloudChoice = f; closeDialog(); if(active(target)) void loadCloud(target, f); }; files.append(b); };
        if (s.browseLoading)
            files.append(node('div', 'head', '正在读取目录…'));
        else {
            if (s.matches.length) {
                files.append(node('div', 'head', '同名字幕'));
                s.matches.forEach(row);
            }
            const matchIds=new Set(s.matches.map(x=>x.fid));
            const rest = s.files.filter(f => !matchIds.has(f.fid));
            if (rest.length) {
                files.append(node('div', 'head', '目录与字幕文件'));
                rest.forEach(row);
            }
            if (!s.files.length)
                files.append(node('div', 'head', '此目录没有可用字幕文件'));
        }
        files.scrollTop = scroll;
        sh.querySelector('.dialog-status').textContent = s.status;
        sh.querySelector('.selected-file').textContent = viewState.cloudChoice?.file_name || '未选择文件';
        sh.querySelector('.confirm-dialog').disabled = !viewState.cloudChoice || s.browseLoading;
    }
    function toggleControl(label, checked, title, change) {
        const b = node('button', 'memory-switch');
        b.type = 'button';
        b.setAttribute('role', 'switch');
        b.setAttribute('aria-label', label);
        b.setAttribute('aria-checked', String(checked));
        b.title = title;
        b.onclick = () => { const next = b.getAttribute('aria-checked') !== 'true'; change(next); b.setAttribute('aria-checked', String(next)); };
        return b;
    }
    // A single native range is the canonical min/max/step normalizer. Keep
    // incomplete numeric edits intact until Enter/blur, without applying them.
    function rangeControl(label,value,min,max,step,unit,update){
        const control=node('div','range-control'),slider=node('input'),number=node('input');
        slider.type='range';number.type='number';
        for(const input of [slider,number]){input.min=min;input.max=max;input.step=step;}
        slider.value=value;number.value=slider.value;
        slider.setAttribute('aria-label',label);
        number.setAttribute('aria-label',label+' 数值');number.dataset.rangeNumber='true';
        number.title=`${min}–${max}${unit}，步长 ${step}；回车确认`;
        const fromSlider=save=>{number.value=slider.value;update(+slider.value,save);};
        slider.oninput=()=>fromSlider(false);slider.onchange=()=>fromSlider(true);
        number.oninput=()=>{
            if(number.value!==''&&number.validity.valid){slider.value=number.value;update(+slider.value,true);}
        };
        const commit=()=>{
            const previous=slider.value;
            if(number.value!==''&&Number.isFinite(number.valueAsNumber))slider.value=number.value;
            number.value=slider.value;
            if(slider.value!==previous)update(+slider.value,true);
        };
        number.onfocus=cancelHoverClose;
        number.onblur=()=>{commit();queueMicrotask(scheduleHoverClose);};
        number.onchange=commit;
        number.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();commit();number.blur();}};
        control.append(slider,number,node('span','range-unit',unit));return control;
    }
    function renderSettings(s, p) {
        const header = node('div', 'setting-head'), back = node('button', '', '‹ 字幕设置'), reset = node('button', '', '恢复默认设置 ↻');
        back.onclick = () => navigateSettings('main');
        reset.onclick = () => { const root=rootSession(s); viewState.prefs = { ...defaults }; for(const slot of [root,root.secondary]) { const changed=slot.offset!==0;slot.offset=0;if(changed)refreshCues(slot);else updateConversion(slot); } applyStyle(root); render(); };
        header.append(back, reset);
        p.append(header);
        const group=(label,kind)=>{const h=node('div','group-label',label);if(kind)h.dataset.assControl=kind;p.append(h);};
        let rowParent=p;
        const row = (label, control, kind) => { const r = node('div', 'settings'); if(kind)r.dataset.assControl=kind; r.append(node('span', '', label), control); rowParent.append(r); };
        const select = (opts, value, change) => { const x = node('select'); for (const [val, label] of opts) {
            const o = node('option', '', label);
            o.value = val;
            x.append(o);
        } x.setAttribute('aria-label','外挂编码');x.value = value; x.onchange = () => change(x.value); return x; };
        group('普通字幕样式（主副共用）','native');
        const seg = node('div', 'seg');
        for (const [v, n] of [['small', '小'], ['normal', '标准'], ['large', '大'], ['huge', '极大']]) {
            const b = node('button', '', n);
            b.setAttribute('aria-pressed', String(viewState.prefs.size === v));
            b.onclick = () => { viewState.prefs.size = v; applyStyle(s); for (const x of seg.children)
                x.setAttribute('aria-pressed', String(x === b)); };
            seg.append(b);
        }
        row('字幕大小', seg,'native');
        const color = node('input');
        color.type = 'color';
        color.value = viewState.prefs.color;
        color.setAttribute('aria-label', '字幕颜色');
        color.oninput = () => { viewState.prefs.color = color.value; applyStyle(s); };
        row('字幕颜色', color,'native');
        const preferenceRange=(key,label,min,max,step,unit='%')=>rangeControl(label,viewState.prefs[key],min,max,step,unit,v=>{viewState.prefs[key]=v;applyStyle(s);});
        row('背景透明度',preferenceRange('opacity','背景透明度',0,100,1),'native');
        const advanced = button('高级样式 ›', () => navigateSettings('advanced'));
        advanced.dataset.assControl='native';p.append(advanced);
        group('位置与布局','layout');
        const positionSlider=(key,label)=>row(label,preferenceRange(key,label,0,100,1),'position');
        if (s.owner) {
            row('同步主字幕设置', toggleControl('同步主字幕设置', viewState.prefs.secondarySync, '副字幕跟随主字幕位置；ASS 原始特效采用上下分区，时间偏移仍独立', next => {
                viewState.prefs.secondarySync = next; applyStyle(s); render();
            }));
        }
        if (s.owner && viewState.prefs.secondarySync) {
            row('垂直间距',preferenceRange('secondaryGap','主副字幕垂直间距',0,10,.5));
        } else {
            positionSlider(s.owner ? 'secondaryX' : 'x', s.owner ? '副字幕水平位置' : '水平位置');
            positionSlider(s.owner ? 'secondaryY' : 'y', s.owner ? '副字幕垂直位置' : '垂直位置');
        }
        group(s.owner?'副字幕校准':'主字幕校准');
        const shift = node('div', 'shift'), minus = node('button', '', '−'), plus = node('button', '', '+'), input = node('input');
        input.type = 'number';
        input.step = '.1';
        input.min = -120;
        input.max = 120;
        input.value = s.offset.toFixed(2);
        input.setAttribute('aria-label', '偏移时间（秒）');
        const change = v => { s.offset = Math.max(-120, Math.min(120, Math.round(v * 100) / 100)); input.value = s.offset.toFixed(2); refreshCues(s); };
        minus.onclick = () => change(s.offset - .1);
        plus.onclick = () => change(s.offset + .1);
        input.onchange = () => change(Number(input.value) || 0);
        shift.append(minus, input, plus);
        row('偏移时间（秒）', shift);
        row('外挂编码', select(['auto', 'utf-8', 'gb18030', 'utf-16le', 'utf-16be', 'big5'].map(x => [x, x === 'auto' ? '自动检测' : x]), s.encoding, v => { const previous=s.encoding;s.encoding=v; const f = s.local.get(s.selection) || s.cloud.get(s.selection); if (f)
            void external(s, f.name, f.bytes, s.selection, null, false).catch(e => {if(active(s)&&s.encoding===v){s.encoding=previous;status(s,e.message);render();}}); }),'encoding');
        const root=rootSession(s),assSlots=root.dualEnabled?[root,root.secondary]:[root];
        const assGroup=node('div');assGroup.dataset.assControl='ass';p.append(assGroup);
        const assHead=node('div','group-label','ASS 原始特效');assGroup.append(assHead);rowParent=assGroup;

        row('ASS 原始特效',toggleControl('ASS 原始特效',viewState.prefs.assEffects,'主副字幕均支持原始特效与繁简转换；同步模式按上下区域等比缩放，关闭同步保留原始位置。首次开启后加载引擎与 CJK 字体，后续优先使用持久化缓存。',next=>{viewState.prefs.assEffects=next;const root=rootSession(s);root.assFailure=null;root.secondary.assFailure=null;applyStyle(s);render();}),'ass-toggle');
        if(viewState.prefs.assEffects){
        // Each role has its own persisted scale; linked positioning never links fonts.
        for(const slot of [rootSession(s),rootSession(s).secondary]){
            const role=slot.owner?'副字幕':'主字幕',scaleKey=slot.owner?'secondaryAssFontScale':'assFontScale';
            const control=rangeControl(role+' ASS 字号',viewState.prefs[scaleKey],50,200,5,'%',(value,save)=>{viewState.prefs[scaleKey]=normalizeAssScale(value);if(save)applyStyle(slot);else reconcileAss(slot);});
            row(role+' ASS 字号',control,slot.owner?'scale-secondary':'scale-primary');
        }
            const fontInput=node('input');fontInput.type='file';fontInput.accept='.ttf,.otf';fontInput.multiple=true;fontInput.hidden=true;
            const fontLabel=node('div','head',`本页本地字体：${localAssFontCount()} 个（不保存、不上传）`);fontLabel.setAttribute('role','status');
            const choose=button('选择本地 ASS 字体…',()=>fontInput.click()),clear=button('清除本地 ASS 字体',()=>void changeFonts([]));clear.hidden=!localAssFontCount();choose.dataset.assControl='ass-toggle';
            const changeFonts=async files=>{choose.disabled=clear.disabled=true;try{await replaceLocalAssFonts(files);fontLabel.textContent=`本页本地字体：${localAssFontCount()} 个（不保存、不上传）`;}catch(e){fontLabel.textContent='字体加载失败：'+e.message;}finally{choose.disabled=false;clear.disabled=false;clear.hidden=!localAssFontCount();}};
            fontInput.onchange=()=>{const files=Array.from(fontInput.files||[]);fontInput.value='';if(files.length)void changeFonts(files);};
            assGroup.append(fontInput,choose,clear,fontLabel);
            for(const slot of assSlots){const diagnostic=button('',showAssDiagnostic);diagnostic.dataset.assStatus=slot===s?'true':slot.owner?'secondary':'primary';diagnostic.setAttribute('aria-label',`${slot.owner?'副':'主'}字幕 ASS 特效诊断`);assGroup.append(diagnostic);}}else if(localAssFontCount()){assGroup.append(button('清除本地 ASS 字体',()=>void replaceLocalAssFonts([]).then(render)));}
        rowParent=p;
        p.append(node('div','sep'),button('存储与自动化 ›',()=>navigateSettings('storage')));
    }
    function renderStorage(s,p) {
        const header=node('div','setting-head'),back=button('‹ 存储与自动化',()=>navigateSettings('settings'));header.append(back);p.append(header);
        const row=(label,control)=>{const r=node('div','settings');r.append(node('span','',label),control);p.append(r);};
        const memory = node('div', 'cache-controls'), memoryMode = toggleControl('字幕记忆', choiceState.choices.enabled, '记忆当前视频的字幕选择', next => { choiceState.choices.enabled = next; choiceState.choiceEpoch++; persistChoices(); });
        const forget = node('button', 'cache-clear', '清除');
        forget.type = 'button';
        forget.setAttribute('aria-label', '清除字幕选择记忆');
        forget.title = '清除视频字幕选择，不清除字幕缓存';
        forget.onclick = () => { if (!confirm('清除所有视频字幕选择记录？'))
            return; choiceState.choices = { enabled: choiceState.choices.enabled, videos: {}, secondaryVideos: {} }; choiceState.choiceEpoch++; persistChoices();forget.hidden=true; };
        memory.append(memoryMode, forget);
        forget.hidden=!Object.keys(choiceState.choices.videos).length&&!Object.keys(choiceState.choices.secondaryVideos).length;
        row('字幕记忆', memory);
        const autoMode = toggleControl('自动匹配外挂字幕', viewState.prefs.autoMatch, '打开视频时查找同目录字幕，仅唯一匹配时自动加载', next => { viewState.prefs.autoMatch = next; if (!next)
            cancelAuto(rootSession(s)); applyStyle(s); });
        row('自动匹配外挂字幕', autoMode);
        const imported=importedExternalStats(s),clearImported=button(`清理未使用外挂字幕 · ${imported.count} 个 / ${formatCacheSize(imported.bytes)}`,()=>{if(confirm('清理当前会话未使用的本地及网盘字幕？本地文件需要重新导入，正在使用的主副字幕保留。')){clearUnusedImported(s);render();}});if(imported.count)p.append(clearImported);
    }
    function renderCacheManage(root,p) {
        const head=node('div','setting-head');head.append(button('‹ 缓存管理',()=>navigateSettings('tools')));p.append(head);
        p.append(node('div','group-label','按视频或轨道删除持久化缓存'),node('div','head','当前视频可按字幕名称删除；其他视频按媒体版本编号区分，打开对应视频即可确认。删除不会清除正在播放的字幕。'));
        const list=node('div','cache-management');p.append(list);
        const refresh=async()=>{
            const scopes=await diskScopes();if(!list.isConnected)return;
            list.replaceChildren();
            if(!scopes){list.append(node('div','settings','本地缓存不可用'));fitPanel();return;}
            if(!scopes.length){list.append(node('div','settings','暂无持久化字幕缓存'));fitPanel();return;}
            const remove=async(asset,id)=>{
                if(!confirm('删除此范围的持久化缓存？已加载的字幕不受影响。'))return;
                for(const b of list.querySelectorAll('button'))b.disabled=true;
                if(!await diskDeleteScope(asset,id)){list.append(node('div','settings','删除失败'));for(const b of list.querySelectorAll('button'))b.disabled=false;return;}
                await refresh();await refreshTotal();
            };
            scopes.sort((a,b)=>Number(b.asset===root.diskAsset)-Number(a.asset===root.diskAsset)||b.bytes-a.bytes);
            for(const e of scopes){
                const current=e.asset===root.diskAsset;
                const name=current?'当前视频'+(root.fileInfo?.file_name?' · '+root.fileInfo.file_name:''):`其他视频 · ${e.asset.slice(0,12)}`;
                const section=node('div','settings cache-row');section.title=e.asset;section.dataset.level='asset';
                const del=button(`${formatCacheSize(e.bytes)} · 删除视频`,()=>void remove(e.asset,null));del.setAttribute('aria-label','删除'+name+'全部缓存');del.dataset.cacheDeleteAsset=e.asset;section.append(node('span','',name),del);list.append(section);
                for(const t of e.tracks){
                    const track=current&&root.meta?.tracks.find(x=>x.id===t.id);
                    const row=node('div','settings cache-row'),label=node('span','',track?title(track):`轨道 ${t.id}`);if(embeddedCodecSupported(track?.codec))label.append(document.createElement('br'),trackCacheBadge(t.id));row.dataset.level='track';const delTrack=button(`${formatCacheSize(t.bytes)} · 删除轨道`,()=>void remove(e.asset,t.id));delTrack.setAttribute('aria-label',`删除${name} ${track?title(track):'轨道 '+t.id}缓存`);delTrack.dataset.cacheDeleteTrack=String(t.id);delTrack.dataset.cacheAsset=e.asset;row.append(label,delTrack);
                    row.title=`${t.windows} 个已存储窗口（不代表完整覆盖率）`;list.append(row);
                }
            }
            updateTrackCache(root,true);fitPanel();
        };
        p.append(node('div','sep'),node('div','group-label','全部缓存'));
        const refreshTotal=appendCacheRow(p,{
            label:'字幕缓存',read:diskStats,clear:async()=>{const ok=await diskClear();if(ok)await refresh();return ok;},
            prompt:'清空本地内嵌字幕缓存？当前已显示字幕不受影响。',
            detail:x=>`已用 ${formatCacheSize(x.bytes)} / ${DISK_LIMIT / MiB} MiB · ${x.assets} 个媒体版本`,
            unavailable:'本地字幕缓存不可用'
        });
        appendCacheRow(p,{
            label:'ASS 引擎缓存',read:assCacheStats,clear:assCacheClear,
            prompt:'清空 ASS 引擎及字体缓存？当前渲染不受影响，下次刷新后重新下载。',
            detail:x=>`${x.count}/4 个资源 · 90 天有效 · 与字幕缓存独立`,
            unavailable:'引擎缓存不可用，将使用网络加载'
        });
        void refresh();
    }
    const formatCacheSize=bytes=>bytes===0?'0 B':bytes<1024?`${bytes} B`:bytes<MiB?`${(bytes/1024).toFixed(1)} KiB`:`${(bytes/MiB).toFixed(1)} MiB`;
    function appendCacheRow(parent,{label,read,clear,prompt,detail,unavailable}) {
        const row=node('div','settings cache-row'),controls=node('div','cache-controls'),size=node('span','cache-size','读取中…'),button=node('button','cache-clear','清空');
        button.type='button';button.hidden=true;button.setAttribute('aria-label','清空'+label);size.setAttribute('aria-live','polite');
        controls.append(size,button);row.append(node('span','',label),controls);parent.append(row);
        let sequence=0;
        const refresh=async()=>{
            const generation=++sequence,x=await read();
            if(!size.isConnected||sequence!==generation)return;
            size.textContent=x?formatCacheSize(x.bytes):'不可用';size.title=x?detail(x):unavailable;button.hidden=!x||!x.bytes;
        };
        void refresh();
        button.onclick=async()=>{
            if(!confirm(prompt))return;
            button.disabled=true;sequence++;
            let ok=false;
            try{ok=await clear();await refresh();}
            finally{button.disabled=false;}
            if(!ok&&size.isConnected){size.textContent='清理失败';size.title='清理'+label+'失败';}
        };
        return refresh;
    }
    function renderAdvanced(s,p) {
        const header=node('div','setting-head'), back=node('button','','‹ 高级样式'), reset=node('button','','恢复默认样式 ↻');
        back.onclick=()=>navigateSettings('settings');
        reset.onclick=()=>{for(const key of ['font','bold','outlineWidth','outlineColor','shadow']) viewState.prefs[key]=defaults[key];applyStyle(s);render();};
        reset.dataset.assControl='native';header.append(back,reset);p.append(header);
        const row=(label,control)=>{const r=node('div','settings');r.dataset.assControl='native';r.append(node('span','',label),control);p.append(r);};
        const font=node('select');font.setAttribute('aria-label','字幕字体');
        for(const [key,[label]] of Object.entries(FONT_OPTIONS)){const o=node('option','',label);o.value=key;font.append(o);}
        font.value=viewState.prefs.font;font.onchange=()=>{viewState.prefs.font=font.value;applyStyle(s);};row('字幕字体',font);
        row('字幕加粗',toggleControl('字幕加粗',viewState.prefs.bold,'加粗主副字幕',next=>{viewState.prefs.bold=next;applyStyle(s);}));
        const color=node('input');color.type='color';color.value=viewState.prefs.outlineColor;color.setAttribute('aria-label','描边颜色');
        color.oninput=()=>{viewState.prefs.outlineColor=color.value;applyStyle(s);};row('描边颜色',color);
        const range=(key,label,max,step,unit)=>row(label,rangeControl(label,viewState.prefs[key],0,max,step,unit,v=>{viewState.prefs[key]=v;applyStyle(s);}));
        range('outlineWidth','描边粗细',4,.5,'px');
        range('shadow','阴影强度',100,5,'%');
    }
    function renderMain(s, p) {
        const root = rootSession(s);
        const dualRow=node('div','dual-row'); dualRow.append(node('span','','双字幕'),toggleControl('双字幕',root.dualEnabled,'同时显示主字幕和副字幕',v=>setDual(root,v)));p.append(dualRow);
        if(root.dualEnabled){const seg=node('div','seg dual-seg'); for(const [key,label] of [['primary','主字幕'],['secondary','副字幕']]){const b=node('button','',label);b.setAttribute('aria-pressed',String(root.editSlot===key));b.onclick=()=>{root.editSlot=key;viewState.menuPage='main';render();};seg.append(b);}p.append(seg,node('div','sep'));}
        const current = s.selection?.startsWith('embedded:') ? s.meta?.tracks.find(t => 'embedded:' + t.id === s.selection) : null;
        const ext = s.local.get(s.selection) || s.cloud.get(s.selection);
        const parent = (label, kind, value) => { const b = button('', () => { if (viewState.menuPage !== kind) {
            viewState.menuPage = kind;
            render();
        } }); b.classList.add('parent'); b.dataset.open = String(viewState.menuPage === kind); b.dataset.kind = kind; b.dataset.value = value || ''; b.append(node('span', '', label), node('small', '', value ? value + ' ›' : '›')); b.onmouseenter = () => { if (viewState.menuPage !== kind) {
            viewState.menuPage = kind;
            render();
        } }; p.append(b); };
        parent('内嵌字幕', 'embedded', current ? title(current) : '');
        parent('外挂字幕', 'external', ext?.name || '');
        parent('繁简转换', 'conversion', ({ original: '原始字幕', simplified: '简体', traditional: '繁体' })[viewState.prefs.conversion]);
        const toolsEntry=button(root.exportJob?`字幕工具（${root.exportJob.percent??0}%） ›`:'字幕工具 ›',()=>navigateSettings('tools'));toolsEntry.dataset.toolsEntry='true';p.append(toolsEntry);
        p.append(node('div', 'sep'), button('字幕设置 ›', () => navigateSettings('settings')));if(s.selection||s.cloudLoad||s.localImport||s.autoJob||s.awaitingSource||(!s.autoCancelled&&!s.owner&&viewState.prefs.autoMatch))p.append(button(root.dualEnabled ? (s.owner?'关闭副字幕':'关闭主字幕') : '关闭字幕', () => closeByUser(s)));
    }
    function renderTools(root,p) {
        const header=node('div','setting-head');header.append(button('‹ 字幕工具',()=>navigateSettings('main')));p.append(header);
        const exportEntry=button(exportEntryLabel(root.exportJob), () => { navigateSettings('export'); if(!root.meta&&!root.metaPromise)void metadata(root).catch(()=>{}); });exportEntry.dataset.exportEntry='true';p.append(exportEntry);
        const cacheEntry=button(cacheEntryLabel(root.exportJob),()=>{navigateSettings('cache');if(!root.meta&&!root.metaPromise)void metadata(root).catch(()=>{});});cacheEntry.dataset.cacheEntry='true';p.append(cacheEntry);
        p.append(button('按视频及轨道管理缓存 ›',()=>{navigateSettings('cacheManage');if(!root.meta&&!root.metaPromise)void metadata(root).then(()=>{if(active(root)&&viewState.menuPage==='cacheManage')render();}).catch(()=>{});}));
    }
    function renderExport(root,p) {
        const head=node('div','setting-head'), back=button('‹ 导出字幕',()=>navigateSettings('tools'));
        const cancel=button('取消导出',()=>{root.exportJob?.ac.abort();exportStatus(root);});cancel.dataset.exportCancel='true';
        head.append(back,cancel);p.append(head);
        const row=node('div','settings'),mode=node('select');mode.dataset.exportConversion='true';mode.setAttribute('aria-label','导出繁简转换');
        for(const [value,label] of [['original','原始字幕'],['simplified','转换为简体'],['traditional','转换为繁体']]){const o=node('option','',label);o.value=value;mode.append(o);}
        mode.value=root.exportConversion||'original';mode.onchange=()=>{root.exportConversion=mode.value;};row.append(node('span','','繁简转换'),mode);p.append(row);
        const state=node('div','export-status');state.dataset.exportStatus='true';state.setAttribute('role','status');p.append(state);
        const list=node('div','export-list');p.append(list);
        if(root.meta) {
            for(const t of root.meta.tracks) {
                const role=root.selection===`embedded:${t.id}`?'（主字幕）':root.dualEnabled&&root.secondary.selection===`embedded:${t.id}`?'（副字幕）':'';
                if(!embeddedCodecSupported(t.codec)){list.append(node('div','head',title(t)+'（暂不支持）'));continue;}
                const b=button(title(t)+role,()=>void exportEmbedded(root,t.id));
                b.dataset.exportTrackId=t.id;b.dataset.supported=String(embeddedCodecSupported(t.codec));b.title=title(t);if(embeddedCodecSupported(t.codec))trackCacheRow(b,t.id);list.append(b);
            }
            if(!root.meta.tracks.length)list.append(node('div','head','无内嵌字幕'));
        } else list.append(button(root.metaPromise?'正在检测内嵌字幕…':'检测 / 重试内嵌字幕',()=>void metadata(root).catch(()=>{})));
        exportStatus(root);
    }
    function renderCache(root,p) {
        const head=node('div','setting-head'),back=button('‹ 预缓存字幕',()=>navigateSettings('tools'));
        const cancel=button('取消缓存',()=>{if(root.exportJob?.kind==='cache')root.exportJob.ac.abort();exportStatus(root);});cancel.dataset.cacheCancel='true';head.append(back,cancel);p.append(head);
        const state=node('div','export-status');state.dataset.cacheStatus='true';state.setAttribute('role','status');p.append(state);
        const list=node('div','export-list');p.append(list);
        if(root.meta){
            for(const t of root.meta.tracks){if(!embeddedCodecSupported(t.codec)){list.append(node('div','head',title(t)+'（暂不支持）'));continue;}const b=button(title(t),()=>void prefetchEmbedded(root,t.id));b.dataset.cacheAction=String(t.id);b.dataset.supported=String(embeddedCodecSupported(t.codec));if(embeddedCodecSupported(t.codec))trackCacheRow(b,t.id);list.append(b);}
            if(!root.meta.tracks.length)list.append(node('div','head','无内嵌字幕'));
        }else list.append(button(root.metaPromise?'正在检测内嵌字幕…':'检测 / 重试内嵌字幕',()=>void metadata(root).catch(()=>{})));
        exportStatus(root);
    }
    function renderEmbedded(s, sub) {
        if (s.meta) {
            if (s.failedWindows?.size)
                sub.append(button('重试加载字幕', () => retryWindow(s)), node('div', 'sep'));
            for (const t of s.meta.tracks) {
                if(!embeddedCodecSupported(t.codec)){sub.append(node('div','head',title(t)+`（${t.codec} 暂不支持）`));continue;}
                if(otherSlot(s)?.selection===`embedded:${t.id}`)continue;
                const b = button(title(t), () => void embedded(s, t.id), s.selection === `embedded:${t.id}`);
                b.title = title(t);
                b.dataset.trackId = t.id;
                if(embeddedCodecSupported(t.codec))trackCacheRow(b,t.id);
                sub.append(b);
            }
            if (!s.meta.tracks.length)
                sub.append(node('div', 'head', '无内嵌字幕'));
        }
        else
            sub.append(button('检测 / 重试内嵌字幕', () => { if (active(s))
                void metadata(s).catch(() => { }); }));
    }
    function renderExternal(s, sub, sh) {
        if(viewState.prefs.assEffects&&s.assText){const d=button('',showAssDiagnostic);d.dataset.assStatus=s.owner?'secondary':'primary';d.setAttribute('aria-label','ASS 特效诊断');sub.append(d);if(s.assFailure&&assEligible(s))sub.append(button('特效加载失败 · 重试',()=>{s.assFailure=null;reconcileAss(s);render();}));}
        if (s.cloudRetry)
            sub.append(button('重试网盘字幕', () => void loadCloud(s, s.cloudRetry)), node('div', 'sep'));
        sub.append(button('从本地导入…', () => { cancelAuto(s); viewState.fileTarget=s; sh.querySelector('.file').click(); }), button('从网盘导入…', () => openCloud(s)));
        if (s.local.size || s.cloud.size)
            sub.append(node('div', 'sep'));
        for (const [key, f] of [...s.local, ...s.cloud]) { if(otherSlot(s)?.selection===key)continue; const b=button(f.name, () => { s.localImport?.abort(); cancelAuto(s); void external(s, f.name, f.bytes, key).catch(e => status(s, e.message)); }, s.selection === key); sub.append(b); }
        if (s.directoryCandidates === null && validFid(s.fid)) {
            if (s.directoryError) {
                sub.append(node('div', 'sep'), button('重试读取同目录字幕', () => { void ensureDirectorySubtitles(rootSession(s), true).catch(() => {}); render(); }));
            }
            else {
                if (!s.directoryPromise) void ensureDirectorySubtitles(rootSession(s)).catch(() => {});
                sub.append(node('div', 'sep'), node('div', 'head', '正在读取同目录字幕…'));
            }
        }
        const candidates = (s.directoryCandidates || s.autoCandidates).filter(f => !s.cloud.has('cloud:' + f.fid));
        if (candidates.length) {
            sub.append(node('div', 'sep'), node('div', 'head', '同目录字幕'));
            for (const f of candidates) {
                if(otherSlot(s)?.selection===`cloud:${f.fid}`)continue;
                const b = button(f.file_name, () => void loadCloud(s, f), s.selection === 'cloud:' + f.fid);
                b.title = f.file_name;
                b.dataset.directoryFid = f.fid;
                sub.append(b);
            }
        }
    }
    function renderConversion(s, sub) {
        for (const [mode, label] of [['original', '原始字幕'], ['simplified', '转换为简体'], ['traditional', '转换为繁体']])
            sub.append(button(label, () => { viewState.prefs.conversion = mode; const root=rootSession(s);updateConversion(root);updateConversion(root.secondary);applyStyle(root);render(); }, viewState.prefs.conversion === mode));
    }
    const submenuViews = { embedded: renderEmbedded, external: renderExternal, conversion: renderConversion };
    function render() {
        if (!runtimeState.host || !runtimeState.session)
            return;
        const root = runtimeState.session, s=selectedSlot(root), sh = runtimeState.host.shadowRoot;
        const p = sh.querySelector('.content'), sub = sh.querySelector('.sub'), panel = sh.querySelector('.panel');
        const scroll = sub.dataset.page === viewState.menuPage ? sub.scrollTop : 0;
        const mainScroll = p.dataset.page === viewState.menuPage ? p.scrollTop : 0;
        if (!runtimeState.open && panel.classList.contains('leaving')) {
            renderCloud(root);
            return;
        }
        const view = submenuViews[viewState.menuPage];
        const entering = !!view && (sub.hidden || sub.classList.contains('leaving'));
        p.replaceChildren();
        if (view) {
            clearTimeout(runtimeState.subHideTimer);
            sub.classList.remove('leaving');
            sub.hidden = false;
            sub.inert = false;
            sub.replaceChildren();
        }
        else if (!sub.classList.contains('leaving'))
            hideSub(sub, runtimeState.open && !panel.hidden);
        p.classList.toggle('settings-page', isSettingsPage());
        p.dataset.page = viewState.menuPage;
        sub.dataset.page = viewState.menuPage;
        if (viewState.menuPage === 'settings')
            renderSettings(s, p);
        else if (viewState.menuPage === 'advanced')
            renderAdvanced(s,p);
        else if (viewState.menuPage === 'storage')
            renderStorage(s,p);
        else if (viewState.menuPage === 'cacheManage')
            renderCacheManage(root,p);
        else if (viewState.menuPage === 'tools')
            renderTools(root,p);
        else if (viewState.menuPage === 'cache')
            renderCache(root,p);
        else if (viewState.menuPage === 'export')
            renderExport(root,p);
        else
            renderMain(s, p);
        if (view)
            view(s, sub, sh);
        p.scrollTop = mainScroll;
        sub.scrollTop = scroll;
        sh.querySelector('.trigger').title = s.status || '';
        renderCloud(root);
        showProgress(s);
        updateAssStatus();
        updateTrackCache(root,true);
        fitPanel();
        if (view) {
            if (entering)
                void sub.offsetWidth;
            sub.classList.add('visible');
        }
    }

export { render, makeHost };
