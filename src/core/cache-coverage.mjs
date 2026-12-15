import { sampleKey } from './timeline.mjs';

    // Count unique raw samples, not cues/windows or bytes. An empty decoded
    // sample is a valid cache hit and edit-list duplicates count only once.
    function coverageKeys(index) {
        const keys=new Set();for(const x of index)if(Number.isFinite(x.start)&&Number.isFinite(x.end)&&x.end>Math.max(0,x.start))keys.add(sampleKey(x));return keys;
    }
    function trackCoverage(keys, memory, disk) {
        let local=0,persisted=0,available=0;
        for(const k of keys) {
            const m=typeof memory?.get(k)==='string',d=!!disk?.has(k);
            local+=Number(m);persisted+=Number(d);available+=Number(m||d);
        }
        const total=keys.size;
        return {total,local,persisted,available,percent:total?Math.min(available===total?100:99,Math.floor(available/total*100)):0};
    }
    function coverageLabel(c, diskKnown) {
        if(!c.total)return '无样本';
        if(c.persisted===c.total)return '已缓存';
        if(c.available===c.total)return c.local===c.total?'内存已缓存':'已缓存（混合）';
        if(!diskKnown)return c.available?`至少 ${c.percent}%`:'缓存未知';
        return c.available?`缓存 ${c.percent}%`:'未缓存';
    }

export { coverageKeys, trackCoverage, coverageLabel };
