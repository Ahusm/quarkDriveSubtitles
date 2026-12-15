import { captionCss, defaults, measureFont, readStyle, sizeFactors } from '../core/style.mjs';
import { rootSession } from '../browser/session-utils.mjs';
import { reconcileAss } from '../renderers/ass.mjs';

    // ---- 14. Menu state and subtitle styling ----
    // View state is separate from playback and renderer state.
    const viewState = { menuPage: 'main', cloudChoice: null, cloudOpen: false, cloudTarget: null, fileTarget: null, prefs: null };
    try { viewState.prefs = readStyle(localStorage); }
    catch { viewState.prefs = {...defaults}; }
    let measureContext;
    const cueMetrics = new WeakMap();
    function measureCue(c, v) {
        const vw=v.clientWidth||1,vh=v.clientHeight||1,ratio=v.videoWidth&&v.videoHeight?v.videoWidth/v.videoHeight:vw/vh;
        const w=Math.max(1,Math.min(vw,vh*ratio)),h=Math.max(1,Math.min(vh,vw/ratio));
        const font=Math.max(12,h*.05)*sizeFactors[viewState.prefs.size];
        const key=[w,h,measureFont(viewState.prefs,h),viewState.prefs.outlineWidth,viewState.prefs.shadow,c.text].join('\u0000');
        const cached=cueMetrics.get(c);
        if(cached?.key===key)return cached;
        let widths;
        try{
            measureContext??=document.createElement('canvas').getContext('2d');
            if(measureContext){measureContext.font=measureFont(viewState.prefs,h);widths=c.text.split(/\r?\n/).map(line=>measureContext.measureText(line).width);}
        }catch{}
        widths??=c.text.split(/\r?\n/).map(line=>Array.from(line).length*font);
        const result={key,w,h,font,widths};cueMetrics.set(c,result);return result;
    }
    function cueHorizontal(c, v, x) {
        // Use the available horizontal travel rather than placing a zero-width cue at an edge.
        // Native WebVTT still controls final wrapping and collision avoidance.
        let half = 5;
        if (v && v.clientWidth && v.clientHeight && x !== 50) {
            const {w,widths}=measureCue(c,v);
            const width=widths.reduce((max,n)=>Math.max(max,n),0);
            half=Math.min(50,Math.max(5,(width+2*viewState.prefs.outlineWidth+(viewState.prefs.shadow>0?8:0))/w*50+3));
        }
        return half + (100 - 2 * half) * x / 100;
    }
    function positionCue(c, v, slot) {
        const linked = !!(viewState.prefs.secondarySync && rootSession(slot)?.dualEnabled && rootSession(slot)?.track && rootSession(slot)?.secondary?.track);
        const x = slot?.owner && !linked ? viewState.prefs.secondaryX : viewState.prefs.x, y = slot?.owner && !linked ? viewState.prefs.secondaryY : viewState.prefs.y;
        c.align = 'center'; c.positionAlign = 'center'; c.size = 100;
        c.position = cueHorizontal(c,v,x);
        if (y === 100) {
            c.snapToLines = true;
            c.line = 'auto';
            c.lineAlign = 'start';
        }
        else {
            c.snapToLines = false;
            c.line = y;
            c.lineAlign = y === 0 ? 'start' : 'center';
        }
    }
    // In linked mode the two tracks share a vertical boundary: primary cues end
    // above it and secondary cues start below it. Only the viewport clamp needs
    // a conservative estimate of the block heights; the gap itself is explicit.
    function cueBlockHeight(c,v) {
        const {w,h,font,widths}=measureCue(c,v);
        const available=Math.max(font,w*Math.min(.9,2*Math.min(c.position,100-c.position)/100));
        const rows=widths.reduce((sum,width)=>sum+Math.max(1,Math.ceil(width/available)),0);
        return Math.min(95,Math.max(1,(rows*font*1.35+2*viewState.prefs.outlineWidth+(viewState.prefs.shadow>0?6:0))/h*100));
    }
    function currentCues(slot) {
        if (!slot?.track) return [];
        const active = Array.from(slot.track.activeCues || []);
        // A video without loaded media has no activeCues yet; supports startup
        // and synthetic-player tests without changing normal playback behavior.
        if (active.length || slot.video.readyState > 0) return active;
        const at = slot.video.currentTime;
        return Array.from(slot.track.cues || []).filter(c => c.startTime <= at && at < c.endTime);
    }
    // ASS can contain arbitrary coordinates, motion and full-frame drawings.
    // A linked pair therefore gets non-overlapping regions, with aspect-preserving
    // ASS scaling. Never rewrite \pos, \move, \clip or vector drawing coordinates.
    function assLinkedBands(root) {
        if(!root?.dualEnabled||!viewState.prefs.secondarySync||!root.track||!root.secondary.track)return null;
        const mainAss=!!root.assRender?.ready,subAss=!!root.secondary.assRender?.ready;
        if(!mainAss&&!subAss)return null;
        const gap=viewState.prefs.secondaryGap,cap=98-gap;
        const natural=(slot,isAss)=>isAss?(mainAss&&subAss?44:68):Math.max(8,currentCues(slot).reduce((sum,c)=>sum+cueBlockHeight(c,root.video),0));
        let a=natural(root,mainAss),b=natural(root.secondary,subAss);
        // Preserve ordinary text's needed region first; leave a usable region
        // for ASS even when very long native lines occupy most of the screen.
        if(mainAss!==subAss){if(mainAss){b=Math.min(b,cap-12);a=Math.min(a,cap-b);}else{a=Math.min(a,cap-12);b=Math.min(b,cap-a);}}
        else if(a+b>cap){const k=cap/(a+b);a*=k;b*=k;}
        const height=a+b+gap;
        const start=Math.max(1,Math.min(99-height,viewState.prefs.y===100?99-height:viewState.prefs.y-a/2));
        return {primary:{start,end:start+a},secondary:{start:start+a+gap,end:start+height}};
    }
    function invalidateAssGeometry(root) {
        for(const slot of [root,root?.secondary])if(slot?.assRender?.ready)slot.assRender.geometryAt=-Infinity;
    }
    function layoutLinked(s) {
        const root = rootSession(s);
        invalidateAssGeometry(root);
        if (!root?.dualEnabled || !viewState.prefs.secondarySync || !root.track || !root.secondary.track) return;
        const main = currentCues(root), sub = currentCues(root.secondary);
        const v = root.video, gap = viewState.prefs.secondaryGap;
        const all = [...main,...sub];
        if (all.length) {
            const xs=all.map(c=>cueHorizontal(c,v,viewState.prefs.x));
            const x=viewState.prefs.x<50 ? Math.max(...xs) : Math.min(...xs);
            for(const c of all) if(c.position!==x)c.position=x;
        }
        const a = main.map(c=>cueBlockHeight(c,v)), b = sub.map(c=>cueBlockHeight(c,v));
        const bands=assLinkedBands(root);
        if(bands){
            // Native tracks use the region adjacent to the inter-track gap.
            // ASS overlays are positioned independently in syncAssFrame.
            const placeNative=(slot,cues,heights,band,bottom)=>{
                if(slot.assRender?.ready)return;
                const h=heights.reduce((x,y)=>x+y,0);
                let y=bottom?Math.max(band.start,band.end-h):band.start;
                for(let i=0;i<cues.length;i++){
                    const c=cues[i],line=Math.max(0,Math.min(99,y));
                    if(c.snapToLines)c.snapToLines=false;if(c.lineAlign!=='start')c.lineAlign='start';if(c.line!==line)c.line=line;
                    y+=heights[i];
                }
            };
            placeNative(root,main,a,bands.primary,true);
            placeNative(root.secondary,sub,b,bands.secondary,false);
            return;
        }
        const ah = a.reduce((x,y)=>x+y,0), bh = b.reduce((x,y)=>x+y,0);
        const lo = Math.min(98, ah + 1), hi = Math.max(1, 99 - bh - gap);
        // Primary's chosen y is the group anchor. At the bottom move the group
        // upward to make space for the secondary, rather than overlapping it.
        const preferred = viewState.prefs.y === 100 ? hi : viewState.prefs.y + (a[0] || 0)/2;
        const boundary = lo <= hi ? Math.max(lo, Math.min(hi, preferred)) : Math.max(1, Math.min(98, hi));
        // Chromium can treat percentage line alignment as a top anchor even
        // when lineAlign is "end". Explicitly position both groups from their
        // top edges. The measured main block is reserved above the boundary.
        let y = boundary - ah;
        for (let i=0;i<main.length;i++) {
            const c=main[i], line=Math.max(0, Math.min(100,y)); if(c.snapToLines)c.snapToLines=false; if(c.lineAlign!=='start')c.lineAlign='start'; if(c.line!==line)c.line=line; y+=a[i];
        }
        y = boundary + gap;
        for (let i=0;i<sub.length;i++) {
            const c=sub[i], line=Math.max(0, Math.min(100,y)); if(c.snapToLines)c.snapToLines=false; if(c.lineAlign!=='start')c.lineAlign='start'; if(c.line!==line)c.line=line; y+=b[i];
        }
    }
    function applyStyle(s, save = true) { if (!s)
        return; s=rootSession(s); if (save)
        try {
            localStorage.setItem('qds-subtitle-style', JSON.stringify(viewState.prefs));
        }
        catch { } ; let style = document.getElementById('qds-caption-style'); if (!style) {
        style = document.createElement('style');
        style.id = 'qds-caption-style';
        document.head.append(style);
    } if (s.track || s.secondary?.track)
        s.video.setAttribute('data-qds-styled', '');
    else
        s.video.removeAttribute('data-qds-styled'); {const css=`video[data-qds-styled]::cue {${captionCss(viewState.prefs)}}`;if(style.textContent!==css)style.textContent=css;} for (const slot of [s,s.secondary].filter(Boolean)) for (const c of Array.from(slot.track?.cues || [])) positionCue(c,s.video,slot); layoutLinked(s);reconcileAss(s);invalidateAssGeometry(s); }
    function button(text, fn, selected = false) { const b = document.createElement('button'); b.type = 'button'; b.className = 'item'; b.textContent = text; b.setAttribute('aria-checked', String(selected)); b.addEventListener('click', fn); return b; }
    function node(tag, cls, text) { const n = document.createElement(tag); if (cls)
        n.className = cls; if (text != null)
        n.textContent = text; return n; }

export { viewState, layoutLinked, assLinkedBands, applyStyle, positionCue, node, button };
