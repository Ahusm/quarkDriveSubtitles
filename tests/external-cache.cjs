const assert=require('node:assert/strict'),n=require('./target.cjs'),f=size=>({bytes:new Uint8Array(size)});
const local=new Map([['local:1',f(4)]]),cloud=new Map([['cloud:1',f(3)],['cloud:2',f(3)]]),limits={bytes:10,count:3};
assert.deepEqual(n.externalCacheStats(local,cloud),{count:3,bytes:10});
assert.deepEqual(n.planExternalCache(local,cloud,'local:2',3,new Set(['cloud:1']),limits),['cloud:2']);
assert.throws(()=>n.planExternalCache(local,cloud,'local:2',4,new Set(['cloud:1']),limits));assert.equal(cloud.size,2);assert.equal(local.size,1);
assert.deepEqual(n.planExternalCache(local,cloud,'local:1',4,new Set(),limits),[]);
assert.equal(n.clearUnusedExternal(local,cloud,new Set(['local:1','cloud:2'])),1);assert.deepEqual(n.externalCacheStats(local,cloud),{count:2,bytes:7});
console.log('PASS: external import count/byte budget, protected selections, recoverable LRU and explicit cleanup');
