import { MiB } from '../core/transport.mjs';
import { mergeWindow } from '../core/timeline.mjs';
import { createIdbConnection, idbReq, runIdbTransaction } from './idb.mjs';

    // ---- 02. Persistent cache ----
    // Versioned disk cache: no playback URL, credentials or translated cues stored.
    const DISK_NAME = 'qds-embedded-cache-v1', DISK_LIMIT = 128 * MiB, DISK_TTL = 30 * 86400000;
    let diskEpoch = 0, diskRevision = 0;
    // Bounded deletion journal in the same transaction as the data. A slow
    // writer older than the retained history is rejected conservatively.
    const DISK_FENCE = '!deletion-generation', FENCE_LIMIT=256;
    async function diskFenceState(data) {
        const record=await idbReq(data.get(DISK_FENCE));
        if(Number.isSafeInteger(record))return {seq:record,floor:record,changes:[]};
        return record&&Number.isSafeInteger(record.seq)&&Number.isSafeInteger(record.floor)&&Array.isArray(record.changes)?record:{seq:0,floor:0,changes:[]};
    }
    async function diskFence() {
        return diskRun('readonly', async data => (await diskFenceState(data)).seq);
    }
    function scopeMatches(key, asset, track) {
        return key.startsWith(asset + ':') && (track == null || key.startsWith(`${asset}:track:${track}:`));
    }
    async function diskWriteAllowed(data,key,fence) {
        if(fence===undefined)return true;
        const state=await diskFenceState(data);
        return Number.isSafeInteger(fence)&&fence>=state.floor&&fence<=state.seq&&!state.changes.some(c=>c.seq>fence&&scopeMatches(key,c.asset,c.track));
    }
    async function diskScopes() {
        return diskRun('readonly', async (data, cat) => {
            const assets = new Map(), now = Date.now();
            for (const e of await idbReq(cat.getAll())) {
                const match = /^([a-f0-9]{64}):(?:moov|track:(\d+):window:\d+)$/.exec(e.key);
                if (!match || now-e.at>DISK_TTL) continue;
                const asset=match[1], id=match[2] == null ? null : Number(match[2]);
                if (!assets.has(asset)) assets.set(asset,{asset,bytes:0,tracks:new Map()});
                const entry=assets.get(asset);entry.bytes+=e.bytes;
                if (id!==null) {const t=entry.tracks.get(id)||{id,bytes:0,windows:0};t.bytes+=e.bytes;t.windows++;entry.tracks.set(id,t);}
            }
            return [...assets.values()].map(e=>({...e,tracks:[...e.tracks.values()]}));
        });
    }
    async function diskDeleteScope(asset, track=null) {
        if (!/^[a-f0-9]{64}$/.test(asset) || (track!==null && (!Number.isSafeInteger(track)||track<0))) return false;
        return diskDeleteMatching(asset,track);
    }
    async function diskDeleteMatching(asset=null,track=null) {
        if(asset===null)diskEpoch++;
        const result=await diskRun('readwrite', async (data,cat)=>{
            const state=await diskFenceState(data);state.seq++;
            if(asset===null){data.clear();cat.clear();state.floor=state.seq;state.changes=[];}
            else {
                const prefix=track===null?asset+':':`${asset}:track:${track}:`;
                const range=IDBKeyRange.bound(prefix,prefix+'\uffff');
                for(const e of await idbReq(cat.getAll(range)))if(scopeMatches(e.key,asset,track)){data.delete(e.key);cat.delete(e.key);}
                state.changes.push({seq:state.seq,asset,track});
                while(state.changes.length>FENCE_LIMIT)state.floor=state.changes.shift().seq;
            }
            data.put(state,DISK_FENCE);
            return true;
        });
        if(result)diskRevision++;
        return result;
    }
    const openSubtitleDb = createIdbConnection(DISK_NAME, db => {
        db.createObjectStore('data'); db.createObjectStore('catalog', {keyPath:'key'});
    });
    function diskOpen() { return openSubtitleDb(); }
    // All read/write operations share one transaction so concurrent tabs cannot lose accounting.
    function diskRun(mode, fn) { return runIdbTransaction(diskOpen, ['data','catalog'], mode, fn); }
    async function diskGet(key) {
        return diskRun('readwrite', async (data, cat) => {
            const meta = await idbReq(cat.get(key));
            if (!meta)
                return null;
            if (Date.now() - meta.at > DISK_TTL) {
                data.delete(key);
                cat.delete(key);diskRevision++;
                return null;
            }
            const value = await idbReq(data.get(key));
            if (value === undefined) {
                cat.delete(key);diskRevision++;
                return null;
            }
            if(Date.now()-meta.at>=60000){meta.at = Date.now();cat.put(meta);}
            return value;
        });
    }
    async function diskPut(key, value, bytes, epoch = diskEpoch, fence = undefined) {
        if (epoch !== diskEpoch || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > DISK_LIMIT)
            return false;
        const result = await diskRun('readwrite', async (data, cat) => {
            if (epoch !== diskEpoch)
                return false;
            if (!await diskWriteAllowed(data,key,fence)) return false;
            const entries = await idbReq(cat.getAll());
            if (epoch !== diskEpoch)
                return false;
            // Playback and export may write the same raw window concurrently.
            // Preserve both sets in the same transaction; do not merge expired entries.
            let unchanged=false;
            const previous=entries.find(e=>e.key===key && Date.now()-e.at<=DISK_TTL);
            if (Array.isArray(value) && /:track:\d+:window:\d+$/.test(key) && previous) {
                const prior=await idbReq(data.get(key));
                if (Array.isArray(prior)) {
                    const merged=new Map(prior.filter(e=>Array.isArray(e)&&e.length===2&&typeof e[0]==='string'&&typeof e[1]==='string'));
                    unchanged=merged.size===prior.length&&value.every(([k,v])=>merged.has(k)&&merged.get(k)===v);
                    if(unchanged)bytes=previous.bytes;
                    else {for(const [k,v] of value)merged.set(k,v);value=[...merged];bytes=new TextEncoder().encode(JSON.stringify(value)).length+256;}
                }
            }
            if (epoch !== diskEpoch || bytes>DISK_LIMIT) return false;
            let used = bytes;
            const keep = [];
            for (const e of entries) {
                if (e.key === key)
                    continue;
                if (Date.now() - e.at > DISK_TTL) {
                    data.delete(e.key);
                    cat.delete(e.key);
                }
                else {
                    used += e.bytes;
                    keep.push(e);
                }
            }
            if(used>DISK_LIMIT)keep.sort((a, b) => a.at - b.at);
            for (const e of keep) {
                if (used <= DISK_LIMIT)
                    break;
                data.delete(e.key);
                cat.delete(e.key);
                used -= e.bytes;
            }
            if(!unchanged)data.put(value, key);
            cat.put({ key, bytes, at: Date.now() });
            return true;
        });
        if(result)diskRevision++;
        return result;
    }
    async function diskDrop(key, fence = undefined) { const result=await diskRun('readwrite', async (data, cat) => { if(!await diskWriteAllowed(data,key,fence))return false; data.delete(key); cat.delete(key); return true; }); if(result)diskRevision++; return result; }
    async function diskStats() { return diskRun('readwrite', async (data, cat) => { let bytes = 0, count = 0; const assets = new Set(); for (const e of await idbReq(cat.getAll())) {
        if (Date.now() - e.at > DISK_TTL) {
            data.delete(e.key);
            cat.delete(e.key);
            continue;
        }
        bytes += e.bytes;
        count++;
        assets.add(e.key.split(':')[0]);
    } return { bytes, count, assets: assets.size }; }); }
    async function diskClear() { return diskDeleteMatching(); }
    // Read only this validated media version, without touching LRU timestamps.
    // Validate the actual stored samples against their timeline window; old
    // caches need no migration and missing/corrupt records never count as hits.
    async function diskCoverage(asset, indexes, valid=()=>true) {
        if(!asset)return new Map();
        const epoch=diskEpoch, prefix=asset+':track:';
        return diskRun('readonly',async(data,cat)=>{
            const range=IDBKeyRange.bound(prefix,prefix+'\uffff');
            const records=await idbReq(cat.getAll(range)), result=new Map(), now=Date.now();
            for(const record of records) {
                if(epoch!==diskEpoch||!valid())return null;
                if(!record.key.startsWith(prefix)||now-record.at>DISK_TTL||!Number.isFinite(record.at))continue;
                const match=/^(\d+):window:(\d+)$/.exec(record.key.slice(prefix.length));
                if(!match)continue;
                const id=Number(match[1]), n=Number(match[2]), index=indexes.get(id);
                if(!index||!Number.isSafeInteger(n))continue;
                const saved=await idbReq(data.get(record.key)), accepted=new Map();
                mergeWindow(index,n,accepted,saved);
                if(!result.has(id))result.set(id,new Set());
                const keys=result.get(id);for(const k of accepted.keys())keys.add(k);
            }
            return epoch===diskEpoch&&valid()?result:null;
        });
    }
    async function assetKey(fid, url, version) {
        if (!/^[a-f0-9]{32}$/i.test(fid) || !version || !/^"[^"\r\n]+"$/.test(version.etag) || !Number.isSafeInteger(version.total) || version.total <= 0)
            return null;
        try {
            const u = new URL(url);
            const value = JSON.stringify([fid.toLowerCase(), u.hostname, u.pathname, version.etag, version.total]);
            const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
            return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, '0')).join('');
        }
        catch {
            return null;
        }
    }
    function windowKey(asset, id, n) { return `${asset}:track:${id}:window:${n}`; }

export { diskFence, diskScopes, diskDeleteScope, diskRevision, diskCoverage, diskEpoch, diskPut, diskOpen, diskGet, diskDrop, diskStats, diskClear, assetKey, windowKey, DISK_LIMIT };
