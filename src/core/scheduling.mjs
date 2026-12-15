    // Do not start additional requests after a failed batch; wait for the outstanding
    // requests to settle before the caller can retry the same window.
    async function pool(items, limit, fn) {
        let next = 0, error;
        const out = [];
        await Promise.all(Array.from({ length: Math.min(items.length, limit) }, async () => { while (!error && next < items.length) {
            const i = next++;
            try {
                out[i] = await fn(items[i]);
            }
            catch (e) {
                error ??= e;
            }
        } }));
        if (error)
            throw error;
        return out;
    }

    function makeRangeScheduler(read,abortError,limit=4) {
        const entries=new Set();let running=0,background=0;
        const pump=()=>{
            while(running<limit){
                const waiting=[...entries].filter(e=>!e.started&&e.subs.size);
                const e=waiting.find(e=>e.priority===0)|| (background<Math.max(1,limit-1)?waiting[0]:null);
                if(!e)return;
                e.started=true;e.background=e.priority!==0;running++;if(e.background)background++;
                const notify=(id,event)=>{e.retryEvent=event?{id,event}:null;for(const sub of e.subs){try{sub.retry?.(id,event);}catch{}}};
                void read({...e.source,signal:e.ac.signal,onRetry:notify},e.start,e.end).then(
                    bytes=>finish(e,null,bytes),error=>finish(e,error));
            }
        };
        function finish(e,error,bytes){
            entries.delete(e);running--;if(e.background)background--;
            for(const sub of e.subs){sub.cleanup();try{if(error)sub.reject(error);else if(!sub.valid())sub.reject(abortError());else sub.resolve(bytes.subarray(sub.start-e.start,sub.end-e.start+1));}catch(err){sub.reject(err);}}
            e.subs.clear();pump();
        }
        function subscribe(source,start,end,valid=()=>true){
            if(source.signal?.aborted||!valid())return Promise.reject(abortError());
            // Only a strong, validated version can share bytes. URL is part of
            // identity so changes to the authorized media source stay isolated.
            const v=source.version,identity=v&&/^"[^"\r\n]+"$/.test(v.etag)&&Number.isSafeInteger(v.total)&&v.total>end&&!source.onRangeInfo?JSON.stringify([source.url,v.etag,v.total]):null;
            // Split only around already queued/in-flight bytes. No speculative
            // expansion, and cap assembly size to subtitle-range limits.
            const covering=identity&&[...entries].find(x=>x.identity===identity&&!x.ac.signal.aborted&&x.start<=start&&x.end>=end);
            const overlap=!covering&&identity&&end-start<262144&&[...entries].find(x=>x.identity===identity&&!x.ac.signal.aborted&&x.start<=end&&x.end>=start&&!(x.start<=start&&x.end>=end));
            if(overlap){
                const a=Math.max(start,overlap.start),b=Math.min(end,overlap.end),parts=[];
                const ac=new AbortController(),relay=()=>ac.abort();source.signal?.addEventListener('abort',relay,{once:true});
                const scoped={...source,signal:ac.signal};
                parts.push([a,b]);if(start<a)parts.push([start,a-1]);if(b<end)parts.push([b+1,end]);
                return Promise.all(parts.map(async ([lo,hi])=>[lo,await subscribe(scoped,lo,hi,valid)]))
                    .then(chunks=>{const out=new Uint8Array(end-start+1);for(const [lo,bytes] of chunks)out.set(bytes,lo-start);return out;})
                    .catch(error=>{ac.abort();throw error;}).finally(()=>source.signal?.removeEventListener('abort',relay));
            }
            const priority=source.priority==='background'?1:0;
            let e=covering;
            if(!e){e={identity,source:{url:source.url,version:v,onRangeInfo:source.onRangeInfo},start,end,priority,started:false,ac:new AbortController(),subs:new Set()};entries.add(e);}
            e.priority=Math.min(e.priority,priority);
            return new Promise((resolve,reject)=>{
                const sub={start,end,resolve,reject,valid,priority,retry:source.onRetry,cleanup:()=>source.signal?.removeEventListener('abort',abort)};
                const abort=()=>{sub.cleanup();e.subs.delete(sub);if(e.subs.size)e.priority=Math.min(...[...e.subs].map(x=>x.priority));if(e.retryEvent){try{sub.retry?.(e.retryEvent.id,null);}catch{}}reject(abortError());if(!e.subs.size){entries.delete(e);e.ac.abort();}pump();};
                e.subs.add(sub);source.signal?.addEventListener('abort',abort,{once:true});if(e.retryEvent){try{sub.retry?.(e.retryEvent.id,e.retryEvent.event);}catch{}}pump();
            });
        }
        return subscribe;
    }

export { pool, makeRangeScheduler };
