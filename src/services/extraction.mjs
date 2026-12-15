import { sampleKey, timelineWindow } from '../core/timeline.mjs';
import { decode, ranges } from '../parsers/mp4.mjs';
import { readRange } from '../core/transport.mjs';
import { pool } from '../core/scheduling.mjs';

    // ---- 04. Range extraction and scheduling ----
    function priority(s, at) { return s.start <= at && s.end > at ? 0 : s.start > at ? 1 + s.start - at : 1e9 + at - s.end; }
    async function extract(source, index, begin, end, cache, onProgress = () => { }, options = {}) {
        const { at = begin, onBatch = () => { }, onRangeTiming = () => {} } = options;
        const list = timelineWindow(index,begin,end), missing = list.filter(s => !cache.has(sampleKey(s)));
        const result = items => items.map(s => ({ start: s.start, end: s.end, text: cache.get(sampleKey(s)) })).filter(s => s.text?.trim());
        // The cached entries are available immediately. Keep edit-list duplicates
        // (same byte offset, different presentation time) in the rendered cues.
        onBatch(result(list.filter(s => cache.has(sampleKey(s)))));
        const byKey = new Map();
        for (const s of missing) {
            const k = sampleKey(s);
            if (!byKey.has(k))
                byKey.set(k, []);
            byKey.get(k).push(s);
        }
        const groups = ranges(missing);
        for (const g of groups) {
            g.priority = Infinity;
            for (const s of g.samples)
                for (const x of byKey.get(sampleKey(s)))
                    g.priority = Math.min(g.priority, priority(x, at));
        }
        groups.sort((a, b) => a.priority - b.priority || a.start - b.start);
        let done = 0;
        onProgress(0, groups.length);
        await pool(groups, 4, async (g) => {
            const started = performance.now();
            const a = await readRange(source, g.start, g.end), decoded = [];
            onRangeTiming(performance.now()-started);
            for (const s of g.samples)
                decoded.push([sampleKey(s), decode(a.subarray(s.offset - g.start, s.offset - g.start + s.size),s.codec)]);
            for (const [k, text] of decoded)
                cache.set(k, text);
            onBatch(result(decoded.flatMap(([k]) => byKey.get(k))));
            onProgress(++done, groups.length);
        });
        return result(list);
    }

export { extract };
