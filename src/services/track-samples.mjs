import { MiB, WINDOW, assert, readRange } from '../core/transport.mjs';
import { pool } from '../core/scheduling.mjs';
import { mergeWindow, sampleKey, windowEntries } from '../core/timeline.mjs';
import { decode } from '../parsers/mp4.mjs';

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
        const ids=[...windows.keys()].sort((a,b)=>a-b),raw=new Map(),total=allKeys.size;
        allKeys.clear();let rawBytes=0;
        // Conservative estimate for UTF-16 text, key and Map overhead. Cap a
        // full-track job before accumulating an unbounded raw sample map.
        const putRaw=(k,text)=>{if(raw.has(k)||typeof text!=='string')return;rawBytes+=2*(k.length+text.length)+64;assert(rawBytes<=64*MiB,'原始字幕样本超过 64 MiB 安全限制');raw.set(k,text);};
        const progress=()=>onProgress(raw.size,total);
        progress();
        for(let i=0;i<ids.length;i+=8) {
            check();const batch=ids.slice(i,i+8),savedKeys=new Map();
            await Promise.all(batch.map(async n=>{
                const entries=windows.get(n),saved=await getWindow(n);check();
                const disk=new Map();mergeWindow(entries,n,disk,saved);savedKeys.set(n,disk.size);
                for(const x of entries) {
                    const k=sampleKey(x);
                    if(!raw.has(k)) {
                        if(typeof playbackCache?.get(k)==='string')putRaw(k,playbackCache.get(k));
                        else if(disk.has(k))putRaw(k,disk.get(k));
                    }
                }
            }));
            check();progress();
            const missing=batch.flatMap(n=>windows.get(n)).filter(x=>!raw.has(sampleKey(x)));
            await pool(exportRanges(missing),6,async g=>{
                check();const a=await readRange(source,g.start,g.end,valid);check();
                for(const x of g.samples)putRaw(sampleKey(x),decode(a.subarray(x.offset-g.start,x.offset-g.start+x.size),x.codec));
                progress();
            });
            check();
            await Promise.all(batch.map(async n=>{
                const entries=windowEntries(windows.get(n),n,raw);
                if(entries.length>savedKeys.get(n))await putWindow(n,entries);
            }));
            check();for(const n of batch)windows.delete(n);
        }
        check();progress();
        return {ordered,raw};
    }

export { exportRanges, collectTrackSamples };
