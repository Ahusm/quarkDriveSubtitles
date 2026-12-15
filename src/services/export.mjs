import { MiB, WINDOW, assert, readRange } from '../core/transport.mjs';
import { pool } from '../core/scheduling.mjs';
import { mergeWindow, sampleKey, windowEntries } from '../core/timeline.mjs';
import { chineseConverters, conversionModes } from '../core/conversion.mjs';
import { decode } from '../parsers/mp4.mjs';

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
    // Export is throughput-oriented: coalesce nearby samples without downloading
    // whole video chunks. Keep the extra-byte budget bounded per 8-window batch.
    function exportRanges(list) {
        const unique=[...new Map(list.map(x=>[sampleKey(x),x])).values()].sort((a,b)=>a.offset-b.offset);
        const out=[];let extra=0;
        for(const x of unique) {
            assert(x.size<=65536,'字幕样本过大');
            const end=x.offset+x.size-1,g=out.at(-1),gap=g?Math.max(0,x.offset-g.end-1):0;
            if(g&&gap<=65536&&g.extra+gap<=131072&&extra+gap<=2*MiB&&Math.max(g.end,end)-g.start+1<=262144) {
                g.end=Math.max(g.end,end);g.samples.push(x);g.extra+=gap;extra+=gap;
            } else out.push({start:x.offset,end,samples:[x],extra:0});
        }
        return out;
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
    async function collectTrackSamples(source, index, options={}) {
        const {playbackCache,getWindow=async()=>null,putWindow=async()=>{},valid=()=>true,onProgress=()=>{}}=options;
        const check=()=>assert(!source.signal?.aborted&&valid(),'导出已取消或播放源已变化');
        const ordered=index.filter(x=>Number.isFinite(x.start)&&Number.isFinite(x.end)&&x.end>Math.max(0,x.start)).sort((a,b)=>a.start-b.start||a.end-b.end||a.offset-b.offset);
        const windows=new Map(),allKeys=new Set();let references=0;
        // Every intersecting playback window receives the raw sample, including
        // long cues with no start inside that window. SRT serialization is once
        // per presentation cue (including valid edit-list duplicates).
        for(const x of ordered) {
            allKeys.add(sampleKey(x));
            const first=Math.max(0,Math.floor(x.start/WINDOW)),last=Math.max(first,Math.ceil(x.end/WINDOW)-1);
            assert(Number.isSafeInteger(last)&&last-first<10000,'字幕时间跨度异常');
            for(let n=first;n<=last;n++) {
                assert(++references<=2000000,'字幕索引超过导出安全限制');
                if(!windows.has(n))windows.set(n,[]);windows.get(n).push(x);
            }
        }
        assert(allKeys.size,'该轨道没有可导出的文本字幕');
        const ids=[...windows.keys()].sort((a,b)=>a-b),raw=new Map();
        const progress=()=>onProgress(raw.size,allKeys.size);
        progress();
        for(let i=0;i<ids.length;i+=8) {
            check();const batch=ids.slice(i,i+8),savedKeys=new Map();
            await Promise.all(batch.map(async n=>{
                const entries=windows.get(n),saved=await getWindow(n);check();
                const disk=new Map();mergeWindow(entries,n,disk,saved);savedKeys.set(n,disk.size);
                for(const x of entries) {
                    const k=sampleKey(x);
                    if(!raw.has(k)) {
                        if(playbackCache?.has(k))raw.set(k,playbackCache.get(k));
                        else if(disk.has(k))raw.set(k,disk.get(k));
                    }
                }
            }));
            check();progress();
            const missing=batch.flatMap(n=>windows.get(n)).filter(x=>!raw.has(sampleKey(x)));
            await pool(exportRanges(missing),6,async g=>{
                check();const a=await readRange(source,g.start,g.end,valid);check();
                for(const x of g.samples)raw.set(sampleKey(x),decode(a.subarray(x.offset-g.start,x.offset-g.start+x.size)));
                progress();
            });
            check();
            await Promise.all(batch.map(async n=>{
                const entries=windowEntries(windows.get(n),n,raw);
                if(entries.length>savedKeys.get(n))await putWindow(n,entries);
            }));
            check();
        }
        check();progress();
        return {ordered,raw};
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

export { exportRanges, collectTrackSamples, collectSrt, srtTime, srtBlock, exportFilename };
