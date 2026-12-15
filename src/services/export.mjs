import { MiB, assert } from '../core/transport.mjs';
import { sampleKey } from '../core/timeline.mjs';
import { collectTrackSamples } from './track-samples.mjs';
import { chineseConverters, conversionModes } from '../core/conversion.mjs';

    // ---- 04b. Full-track SRT export (raw timeline, independent of playback) ----
    const MAX_EXPORT = 32 * MiB;
    function srtTime(ms) {
        const pad = (n, len=2) => String(n).padStart(len,'0');
        return `${pad(Math.floor(ms/3600000))}:${pad(Math.floor(ms/60000)%60)}:${pad(Math.floor(ms/1000)%60)},${pad(ms%1000,3)}`;
    }
    function srtBlock(cue, number) {
        const text = String(cue.text ?? '').replace(/\r\n?/g,'\n').replace(/\0/g,'').split('\n').filter(line=>line.trim()).join('\r\n').trim();
        if (!text || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= Math.max(0,cue.start)) return '';
        const start = Math.max(0,Math.round(cue.start*1000)), end = Math.max(start+1,Math.round(cue.end*1000));
        assert(Number.isSafeInteger(start) && Number.isSafeInteger(end),'字幕时间超出范围');
        return `${number}\r\n${srtTime(start)} --> ${srtTime(end)}\r\n${text}\r\n\r\n`;
    }
    function exportFilename(videoName, track) {
        const clean = x => String(x || '').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/[. ]+$/g,'').trim();
        const limitBytes=(value,max)=>{let out='',bytes=0;const encoder=new TextEncoder();for(const ch of value){const n=encoder.encode(ch).length;if(bytes+n>max)break;bytes+=n;out+=ch;}return out.replace(/[. ]+$/g,'');};
        let base = limitBytes(clean(String(videoName || 'video').replace(/\.[a-z0-9]{1,8}$/i,'')),140) || 'video';
        if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base))base='_'+base;
        const language = limitBytes(clean(track.extendedLanguage || track.language || 'und'),24)||'und';
        const name = limitBytes(clean(track.name),56);
        // Keep the track ID even if multiple tracks have identical language/name.
        return `${base}.${language}${name ? '.'+name : ''}.track-${track.id}.srt`;
    }
    function exportText(text, mode) {
        if(mode==='original'||!/\p{Script=Han}/u.test(text))return text;
        // Unlike playback, an explicitly requested export conversion must not
        // silently produce an unconverted file when OpenCC is unavailable.
        let converter=chineseConverters.get(mode);
        if(!converter) {
            const lib=typeof OpenCC!=='undefined'?OpenCC:globalThis.OpenCC;
            assert(typeof lib?.Converter==='function','OpenCC.js 未加载，无法转换，请重试或选择原始字幕');
            converter=lib.Converter(mode==='simplified'?{from:'t',to:'cn'}:{from:'cn',to:'t'});
            assert(typeof converter==='function','OpenCC.js 转换器初始化失败');
            chineseConverters.set(mode,converter);
        }
        return converter(text);
    }
    async function collectSrt(source,index,options={}) {
        const {conversion='original',valid=()=>true}=options;
        assert(conversionModes.includes(conversion),'不支持的导出繁简转换模式');
        const check=()=>assert(!source.signal?.aborted&&valid(),'导出已取消或播放源已变化');
        const {ordered,raw}=await collectTrackSamples(source,index,options);
        const encoder=new TextEncoder();
        const parts=[];let count=0,bytes=0;
        for(const x of ordered) {
            check();const text=raw.get(sampleKey(x));
            const part=srtBlock({...x,text:exportText(text??'',conversion)},count+1);
            if(!part)continue;
            bytes+=encoder.encode(part).length;assert(bytes<=MAX_EXPORT,'导出字幕超过 32 MiB 限制');
            parts.push(part);count++;
        }
        check();assert(count>0,'该轨道没有可导出的文本字幕');
        return {text:parts.join(''),count,bytes,raw};
    }

export { collectSrt, srtTime, srtBlock, exportFilename };
