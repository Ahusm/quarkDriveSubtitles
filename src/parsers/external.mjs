import { plainWebVtt } from './webvtt.mjs';
import { parseTtml } from './ttml.mjs';
import { assert } from '../core/transport.mjs';
import { assDrawingMode } from '../core/conversion.mjs';

    // ---- 05. External subtitle formats ----
    function decodeFile(a, encoding = 'auto') {
        if (encoding !== 'auto')
            return new TextDecoder(encoding, { fatal: true }).decode(a);
        if (a[0] === 255 && a[1] === 254)
            return new TextDecoder('utf-16le').decode(a);
        if (a[0] === 254 && a[1] === 255)
            return new TextDecoder('utf-16be').decode(a);
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(a);
        }
        catch {
            return new TextDecoder('gb18030', { fatal: true }).decode(a);
        }
    }
    function timestamp(s) { const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/); assert(m && +m[2] < 60 && +m[3] < 60, '时间格式无效'); const t=(+m[1] || 0) * 3600 + (+m[2]) * 60 + (+m[3]) + Number('0.' + (m[4] || '0')); assert(Number.isFinite(t)&&t<=1e8,'字幕时间超出范围'); return t; }
    function plainAssDialogue(text) {
        let drawing=false, cursor=0, out='';
        for(const match of text.matchAll(/\{[^}]*\}/g)){
            if(!drawing)out+=text.slice(cursor,match.index);
            drawing=assDrawingMode(match[0],drawing);
            cursor=match.index+match[0].length;
        }
        if(!drawing)out+=text.slice(cursor);
        return out.replace(/\\[Nn]/g,'\n').replace(/\\h/g,' ');
    }
    function parseExternal(text, name) {
        if(/\.(ttml|dfxp)$/i.test(name))return parseTtml(text);
        text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const out = [];let validDrawing=false;
        const addCue=(start,end,text)=>{assert(out.length<50000,'字幕数量超限');out.push({start,end,text});};
        if (/\.(ass|ssa)$/i.test(name)) {
            let events = false, cols = [];
            for (const line of text.split('\n')) {
                if (/^\s*\[/.test(line)) {
                    events = /^\s*\[Events\]/i.test(line);
                    continue;
                }
                if (!events)
                    continue;
                if (/^\s*Format\s*:/i.test(line)) {
                    cols = line.split(':').slice(1).join(':').split(',').map(x => x.trim().toLowerCase());
                    continue;
                }
                if (!/^\s*Dialogue\s*:/i.test(line) || cols.at(-1)!=='text' || !cols.includes('start') || !cols.includes('end'))
                    continue;
                const val = line.slice(line.indexOf(':') + 1).trimStart(), parts = val.split(',');
                const values = parts.slice(0, cols.length - 1).concat(parts.slice(cols.length - 1).join(','));
                const get = k => values[cols.indexOf(k)];
                if (get('text') == null)
                    continue;
                let start,end;try{start=timestamp(get('start'));end=timestamp(get('end'));}catch{continue;}
                const raw=get('text'),body=plainAssDialogue(raw);
                if(end>start&&/\\p\s*[1-9]/.test(raw))validDrawing=true;
                if (end > start && body.trim())
                    addCue(start,end,body);
            }
        }
        else {
            for (const block of text.split(/\n[ \t]*\n/)) {
                const lines = block.split('\n');
                if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0]))
                    continue;
                const i = lines.findIndex(l => l.includes('-->'));
                if (i < 0)
                    continue;
                const [a, b] = lines[i].split('-->');
                let start,end;try{start=timestamp(a);end=timestamp(b.trim().split(/\s+/)[0]);}catch{continue;}
                const raw=lines.slice(i+1).join('\n').replace(/\n+$/, '');
                const body=/\.vtt$/i.test(name)?plainWebVtt(raw):raw.replace(/<\/?(?:i|b|u|font|c|v|ruby|rt|lang)(?:[ .][^>]*)?>/gi, '');
                if (end > start && body.trim())
                    addCue(start,end,body);
            }
        }
        assert(out.length||validDrawing, '未识别到有效字幕');
        return out.sort((a, b) => a.start - b.start);
    }

export { decodeFile, parseExternal };
