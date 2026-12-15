import { WINDOW } from './transport.mjs';

    const sampleKey = s => `${s.offset}:${s.size}`;
    const timelineIndexes = new WeakMap();
    function registerTimeline(index) {
        const ends=new Float64Array(index.length);
        let max=-Infinity;
        for(let i=0;i<index.length;i++) ends[i]=max=Math.max(max,index[i].end);
        timelineIndexes.set(index,ends);
        return index;
    }
    function timelineWindow(index,begin,end) {
        const ends=timelineIndexes.get(index);
        if(!ends)return index.filter(x=>x.end>begin&&x.start<end);
        let lo=0,hi=ends.length;
        while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(ends[mid]<=begin)lo=mid+1;else hi=mid;}
        const out=[];
        for(let i=lo;i<index.length&&index[i].start<end;i++)if(index[i].end>begin)out.push(index[i]);
        return out;
    }
    function windowEntries(index, n, raw) { const entries = new Map(); for (const x of timelineWindow(index,n*WINDOW,(n+1)*WINDOW)) {
        if (x.end > n * WINDOW && x.start < (n + 1) * WINDOW) {
            const k = sampleKey(x);
            if (raw.has(k))
                entries.set(k, raw.get(k));
        }
    } return [...entries]; }
    function mergeWindow(index, n, raw, entries) { if (!Array.isArray(entries))
        return; const allowed = new Set(timelineWindow(index,n*WINDOW,(n+1)*WINDOW).map(sampleKey)); for (const e of entries)
        if (Array.isArray(e) && e.length === 2 && allowed.has(e[0]) && typeof e[1] === 'string' && !raw.has(e[0]))
            raw.set(e[0], e[1]); }

    // Persistent window keys stay fixed. The demand horizon alone changes.
    function preloadWindows(at, rate=1, latencyMs=1000, {paused=false, prime=false, duration=Infinity}={}) {
        at=Math.max(0,Number.isFinite(at)?at:0);
        const speed=Math.max(.25,Math.min(8,Math.abs(Number(rate)||1))), direction=rate<0?-1:1;
        const win=Math.floor(at/WINDOW), desired=[win];
        if(paused&&!prime)return desired;
        const delay=Math.max(0,Math.min(15000,Number(latencyMs)||0))/1000;
        const horizon=Math.min(2*WINDOW,Math.max(5,speed*(8+2*delay)));
        const limit=Number.isFinite(duration)?Math.max(0,Math.ceil(duration/WINDOW)-1):Infinity;
        const edge=direction<0?Math.floor(Math.max(0,at-horizon)/WINDOW):Math.floor((at+horizon)/WINDOW);
        const count=Math.min(2,Math.max(prime?1:0,Math.abs(edge-win)));
        for(let i=1;i<=count;i++){const n=win+i*direction;if(n>=0&&n<=limit)desired.push(n);}
        return desired;
    }

export { preloadWindows, sampleKey, registerTimeline, timelineWindow, mergeWindow, windowEntries };
