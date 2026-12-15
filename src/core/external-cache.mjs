// A session owns imported source bytes, not a second persistent subtitle store.
// Local files are not evicted automatically (they may not be recoverable).
// Cloud files are recoverable and can be evicted in oldest-used order.
const EXTERNAL_BYTES_LIMIT=32*1024*1024,EXTERNAL_COUNT_LIMIT=32;
function externalCacheStats(local,cloud){let bytes=0;for(const map of [local,cloud])for(const f of map.values())bytes+=f.bytes.byteLength;return {count:local.size+cloud.size,bytes};}
function planExternalCache(local,cloud,key,bytes,pinned,limits={bytes:EXTERNAL_BYTES_LIMIT,count:EXTERNAL_COUNT_LIMIT}){
    const old=local.get(key)||cloud.get(key),stats=externalCacheStats(local,cloud),evict=[];
    let count=stats.count+(old?0:1),size=stats.bytes-(old?.bytes.byteLength||0)+bytes;
    for(const [id,f] of cloud){
        if(count<=limits.count&&size<=limits.bytes)break;
        if(id===key||pinned.has(id))continue;
        evict.push(id);count--;size-=f.bytes.byteLength;
    }
    if(count>limits.count||size>limits.bytes)throw Error('外挂字幕缓存已达上限，请在存储与自动化中清理未使用外挂字幕');
    return evict;
}
function clearUnusedExternal(local,cloud,pinned){let count=0;for(const map of [local,cloud])for(const id of map.keys())if(!pinned.has(id)){map.delete(id);count++;}return count;}
export { EXTERNAL_BYTES_LIMIT, EXTERNAL_COUNT_LIMIT, externalCacheStats, planExternalCache, clearUnusedExternal };
