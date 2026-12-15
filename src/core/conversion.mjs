import { assert } from './transport.mjs';

    // ---- 07. Text conversion ----
    // OpenCC.js is loaded and cached by Tampermonkey through @require.
    // Use standard Traditional Chinese rather than regional vocabulary conversion.
    const conversionModes = ['original', 'simplified', 'traditional'];
    const chineseConverters = new Map();
    let conversionWarning = false;
    function convertChinese(text, mode = 'original') {
        if (mode === 'original' || !conversionModes.includes(mode) || !/\p{Script=Han}/u.test(text))
            return text;
        try {
            let converter = chineseConverters.get(mode);
            if (!converter) {
                const lib = typeof OpenCC !== 'undefined' ? OpenCC : globalThis.OpenCC;
                assert(typeof lib?.Converter === 'function', 'OpenCC.js 未加载');
                converter = lib.Converter(mode === 'simplified' ? { from: 't', to: 'cn' } : { from: 'cn', to: 't' });
                assert(typeof converter === 'function', 'OpenCC.js 转换器初始化失败');
                chineseConverters.set(mode, converter);
            }
            return converter(text);
        }
        catch (e) {
            if (!conversionWarning) {
                conversionWarning = true;
                console.warn('[夸克字幕] 繁简转换不可用，保留原文', e);
            }
            return text;
        }
    }
    const cueText = (text, mode) => convertChinese(text, mode).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // ASS is a structured document, not plain text. Convert only visible dialogue
    // spans; preserve every other byte (including line endings, tags and drawings).
    function convertAssPlainText(text, mode) {
        if (!/\p{Script=Han}/u.test(text)) return text;
        let converter = chineseConverters.get(mode);
        if (!converter) {
            const lib = typeof OpenCC !== 'undefined' ? OpenCC : globalThis.OpenCC;
            assert(typeof lib?.Converter === 'function', 'OpenCC.js 未加载');
            converter = lib.Converter(mode === 'simplified' ? { from: 't', to: 'cn' } : { from: 'cn', to: 't' });
            assert(typeof converter === 'function', 'OpenCC.js 转换器初始化失败');
            chineseConverters.set(mode, converter);
        }
        return converter(text);
    }
    function assDrawingMode(block, drawing) {
        let depth = 0;
        for (let i = 0; i < block.length; i++) {
            const ch = block[i];
            if (ch === '(') depth++;
            else if (ch === ')') depth = Math.max(0, depth - 1);
            else if (ch === '\\' && depth === 0) {
                const m = /^\\p\s*(-?\d+)/.exec(block.slice(i));
                if (m) drawing = Number(m[1]) > 0;
            }
        }
        return drawing;
    }
    function convertAssDialogue(text, mode, convert) {
        let drawing = false, cursor = 0, out = '';
        const tokens = /\\[Nnh{}]|\{[^}]*\}|\{[^}]*$/g;
        for (const m of text.matchAll(tokens)) {
            const span = text.slice(cursor, m.index);
            out += (drawing ? span : convert(span, mode)) + m[0];
            if (m[0][0] === '{') drawing = assDrawingMode(m[0], drawing);
            cursor = m.index + m[0].length;
        }
        const tail = text.slice(cursor);
        return out + (drawing ? tail : convert(tail, mode));
    }
    function convertAssDocument(text, mode = 'original', convert = convertAssPlainText) {
        if (mode === 'original' || !conversionModes.includes(mode)) return text;
        let events = false, fields = 0;
        return text.split(/(\r\n|\n|\r)/).map((line, i) => {
            if (i % 2) return line;
            const section = /^\s*\[([^\]]+)\]/.exec(line);
            if (section) { events = section[1].trim().toLowerCase() === 'events'; fields = 0; return line; }
            if (!events) return line;
            const format = /^\s*Format\s*:\s*(.*)$/i.exec(line);
            if (format) {
                const cols = format[1].split(',').map(x => x.trim().toLowerCase());
                // ASS/SSA require Text to be the final field; do not guess on malformed formats.
                fields = cols.length >= 2 && cols.at(-1) === 'text' && cols.includes('start') && cols.includes('end') ? cols.length : 0;
                return line;
            }
            const head = /^\s*Dialogue\s*:/i.exec(line);
            if (!head || !fields) return line;
            let end = head[0].length - 1;
            for (let n = 1; n < fields; n++) {
                end = line.indexOf(',', end + 1);
                if (end < 0) return line;
            }
            return line.slice(0, end + 1) + convertAssDialogue(line.slice(end + 1), mode, convert);
        }).join('');
    }
    // Global ASS font scaling is a document transform, never a Canvas zoom.
    // Scale style Fontsize and absolute \fs tags (including inside \t). Relative
    // \fs+/- tags, reset tags, \fscx/y, positions, drawings and timings are untouched.
    const normalizeAssScale = value => Number.isFinite(value) ? Math.round(Math.max(50,Math.min(200,value))/5)*5 : 100;
    function scaleAssDocument(text, value=100) {
        const factor=normalizeAssScale(value)/100;
        if(factor===1)return text;
        const scaled=n=>Number.isFinite(+n)&&+n>0?String(+(+n*factor).toFixed(4)):n;
        let section='',fontIndex=-1,fieldCount=0;
        return text.split(/(\r\n|\n|\r)/).map((line,i)=>{
            if(i%2)return line;
            const head=/^\s*\[([^\]]+)\]/.exec(line);
            if(head){section=head[1].trim().toLowerCase();fontIndex=['v4+ styles','v4 styles','v4++ styles'].includes(section)?2:-1;fieldCount=section==='events'?10:0;return line;}
            const styles=['v4+ styles','v4 styles','v4++ styles'].includes(section);
            if(!styles&&section!=='events')return line;
            const format=/^\s*Format\s*:\s*(.*)$/i.exec(line);
            if(format){const cols=format[1].split(',').map(x=>x.trim().toLowerCase());if(styles)fontIndex=cols.indexOf('fontsize');else fieldCount=cols.at(-1)==='text'&&cols.includes('start')&&cols.includes('end')?cols.length:0;return line;}
            if(styles&&fontIndex>=0){const m=/^\s*Style\s*:/i.exec(line);if(!m)return line;const parts=line.slice(m[0].length).split(',');if(fontIndex>=parts.length)return line;parts[fontIndex]=parts[fontIndex].replace(/^(\s*)(\d+(?:\.\d*)?|\.\d+)(\s*)$/,(all,a,n,b)=>a+scaled(n)+b);return m[0]+parts.join(',');}
            if(section!=='events'||!fieldCount)return line;
            const dialogue=/^\s*Dialogue\s*:/i.exec(line);if(!dialogue)return line;
            let end=dialogue[0].length-1;for(let n=1;n<fieldCount;n++){end=line.indexOf(',',end+1);if(end<0)return line;}
            return line.slice(0,end+1)+line.slice(end+1).replace(/\{[^}]*\}/g,block=>block.replace(/\\fs(\s*)(\d+(?:\.\d*)?|\.\d+)/g,(all,space,n)=>'\\fs'+space+scaled(n)));
        }).join('');
    }

export { chineseConverters, conversionModes, assDrawingMode, normalizeAssScale, scaleAssDocument, convertAssDocument, convertChinese, cueText };
