import { conversionModes, normalizeAssScale } from './conversion.mjs';

    // ---- Caption style schema (shared by native cues, measurement and settings) ----
    const FONT_OPTIONS = Object.freeze({
        default: ['默认字体', ''],
        sans: ['无衬线', 'Arial, "Microsoft YaHei", "PingFang SC", sans-serif'],
        yahei: ['微软雅黑', '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'],
        heiti: ['黑体', 'SimHei, "Heiti SC", "Noto Sans CJK SC", sans-serif'],
        song: ['宋体', 'SimSun, Songti SC, "Noto Serif CJK SC", serif'],
        kai: ['楷体', 'KaiTi, "Kaiti SC", "Noto Serif CJK SC", serif'],
        serif: ['衬线', '"Times New Roman", SimSun, serif'],
        mono: ['等宽', 'Consolas, monospace']
    });
    const defaults = Object.freeze({ color: '#ffffff', x: 50, y: 100, size: 'normal', opacity: 50, conversion: 'original', autoMatch: true, secondaryX: 50, secondaryY: 8, secondarySync: false, secondaryGap: 1, font: 'default', bold: false, outlineWidth: 0, outlineColor: '#000000', shadow: 0, assEffects: false, assFontScale: 100, secondaryAssFontScale: null });
    const clampPercent = v => Math.max(0, Math.min(100, v));
    const sizeFactors = Object.freeze({small:.75, normal:1, large:1.3, huge:1.6});
    const validColor = x => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
    function normalizeStyle(x) {
        const out = {...defaults};
        if (!x || typeof x !== 'object') return out;
        for (const key of ['color','outlineColor']) if (validColor(x[key])) out[key]=x[key];
        for (const key of ['x','y','opacity','secondaryX','secondaryY','shadow']) if (Number.isFinite(x[key])) out[key]=clampPercent(x[key]);
        if (!Number.isFinite(x.y) && ['top','middle','bottom'].includes(x.position)) out.y={top:8,middle:50,bottom:100}[x.position];
        if (Object.hasOwn(sizeFactors,x.size)) out.size=x.size;
        if (conversionModes.includes(x.conversion)) out.conversion=x.conversion;
        for (const key of ['autoMatch','secondarySync','bold','assEffects']) if (typeof x[key]==='boolean') out[key]=x[key];
        out.assFontScale=normalizeAssScale(x.assFontScale);
        out.secondaryAssFontScale=Number.isFinite(x.secondaryAssFontScale)?normalizeAssScale(x.secondaryAssFontScale):null;
        if (Number.isFinite(x.secondaryGap)) out.secondaryGap=Math.max(0,Math.min(10,x.secondaryGap));
        if (typeof x.font==='string' && Object.hasOwn(FONT_OPTIONS,x.font)) out.font=x.font;
        if (Number.isFinite(x.outlineWidth)) out.outlineWidth=Math.round(Math.max(0,Math.min(4,x.outlineWidth))*2)/2;
        return out;
    }
    function assScaleFor(style,secondary=false){return secondary&&Number.isFinite(style.secondaryAssFontScale)?normalizeAssScale(style.secondaryAssFontScale):normalizeAssScale(style.assFontScale);}
    function readStyle(storage) {
        try { return normalizeStyle(JSON.parse(storage.getItem('qds-subtitle-style') || '{}')); }
        catch { return {...defaults}; }
    }
    // WebVTT supports text-shadow but not -webkit-text-stroke. Use a circular
    // set of zero-blur shadows, plus an optional independent soft shadow.
    function captionShadow(style) {
        const parts=[];
        const r=style.outlineWidth;
        if(r>0) {
            const count=r>2?16:8;
            for(let i=0;i<count;i++) {
                const a=2*Math.PI*i/count;
                parts.push(`${+(r*Math.cos(a)).toFixed(2)}px ${+(r*Math.sin(a)).toFixed(2)}px 0 ${style.outlineColor}`);
            }
        }
        if(style.shadow>0) parts.push(`0 2px 4px rgba(0,0,0,${style.shadow/100})`);
        return parts.join(', ') || 'none';
    }
    function captionCss(style) {
        const font=FONT_OPTIONS[style.font][1];
        return `color:${style.color};background-color:rgba(0,0,0,${1-style.opacity/100});font-size:${sizeFactors[style.size]*100}%;${font?`font-family:${font};`:''}${style.bold?'font-weight:bold;':''}text-shadow:${captionShadow(style)};`;
    }
    function measureFont(style,h) {
        return `${style.bold?'bold ':''}${Math.max(12,h*.05)*sizeFactors[style.size]}px ${FONT_OPTIONS[style.font][1] || 'sans-serif'}`;
    }

export { assScaleFor, normalizeStyle, readStyle, captionShadow, captionCss, measureFont, defaults, sizeFactors, clampPercent, FONT_OPTIONS };
