const assert=require('node:assert/strict'),{preloadWindows}=require('./target.cjs');
assert.deepEqual(preloadWindows(40,.5,1000),[0]);
assert.deepEqual(preloadWindows(40,4,1000),[0,1]);
assert.deepEqual(preloadWindows(40,4,10000),[0,1,2]);
assert.deepEqual(preloadWindows(59,1,1000,{paused:true}),[0]);
assert.deepEqual(preloadWindows(0,1,1000,{paused:true,prime:true,duration:75}),[0,1]);
assert.deepEqual(preloadWindows(59,4,10000,{duration:60}),[0]);
assert.deepEqual(preloadWindows(65,-2,1000),[1,0]);
assert.deepEqual(preloadWindows(300,1,1000),[5]);
for(let i=0;i<100;i++)assert.ok(preloadWindows(i*13,8,60000).length<=3);
console.log('PASS bounded adaptive horizon: slower/faster, measured delay, paused, reverse, seek, end of media');
// Deterministic demand-only comparison (not network or end-to-end benchmark).
const old=(at,force=false)=>[Math.floor(at/60),...(at%60>=35||force?[Math.floor(at/60)+1]:[])];
const samples=[0,5,10,35,40,45,55,60,65,100,105,115];
const sum=fn=>samples.reduce((n,at)=>n+fn(at).length,0);
console.log('SIMULATED window demands (before ready-cache filtering): baseline',sum(at=>old(at)),'0.5x',sum(at=>preloadWindows(at,.5,1000)),'4x',sum(at=>preloadWindows(at,4,1000)));
