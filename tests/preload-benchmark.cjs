// Deterministic, deliberately simplified window-level simulation: each cold
// window transfers 16 KiB in a fixed 3 or 8 s, one request at a time. No Quark or measured
// browser latency. This compares demand policies, not real network throughput.
const {preloadWindows}=require('./target.cjs');
const assert=require('node:assert/strict');
const old=(at,rate,ms,{paused,prime,duration})=>{
  const w=Math.floor(at/60);return [w,...(at%60>=35||prime?[w+1]:[])];
};
function simulate(policy,{speed,start,seconds,seekAt,seekTo,delay=3}){
  const ready=new Set(),entered=new Map();let job=null,requests=0,bytes=0,canceled=0,wait=0,at=start;
  const step=.25,latency=delay,size=16384;
  for(let t=0;t<=seconds+1e-6;t+=step){
    const seeking=t===seekAt;if(seeking)at=seekTo;
    const win=Math.floor(at/60),desired=policy(at,speed,latency*1000,{paused:false,prime:t===0||seeking,duration:1200});
    if(!entered.has(win))entered.set(win,t);
    if(job&&(!desired.includes(job.win)||(!ready.has(win)&&job.win!==win))){canceled++;bytes+=Math.round(size*Math.min(1,(t-job.start)/latency));job=null;}
    if(job&&t-job.start>=latency){ready.add(job.win);bytes+=size;job=null;}
    if(!job){const n=desired.find(x=>!ready.has(x));if(n!==undefined){job={win:n,start:t};requests++;}}
    if(!ready.has(win))wait+=step;
    at+=step*speed;
  }
  if(job)bytes+=Math.round(size*Math.min(1,(seconds-job.start)/latency));
  return {requests,bytes,canceled,unreadySeconds:wait};
}
const scenarios={slow:{speed:.5,start:34,seconds:25},fast:{speed:4,start:110,seconds:55},fastSlowNetwork:{speed:4,start:110,seconds:55,delay:8},seek:{speed:1,start:12,seconds:14,seekAt:4,seekTo:330}};
for(const [name,args] of Object.entries(scenarios)){
 const a=simulate(old,args),b=simulate(preloadWindows,args);
 assert.ok(a.requests>0&&b.requests>0&&Number.isFinite(b.unreadySeconds));
 console.log('SIMULATED',name,JSON.stringify({baseline:a,adaptive:b}));
}
