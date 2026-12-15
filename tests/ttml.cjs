const assert=require('node:assert/strict'),n=require('./target.cjs');
for(const [s,t] of [['01:02:03.25',3723.25],['2h',7200],['3m',180],['500ms',.5],['1.5s',1.5],['30f',1],['2t',2]])assert.equal(n.ttmlTime(s),t);
assert.equal(n.ttmlTime('00:00:01:15.1',{frame:30,sub:2,tick:60,nominal:30}),1+15.5/30);
assert.equal(n.ttmlTime('120t',{frame:30,sub:1,tick:60,nominal:30}),2);
for(const s of ['00:60:00','-1s','1x','1e3s','00:00:00:30','100000000000h'])assert.throws(()=>n.ttmlTime(s));
assert.ok(n.validChoice({kind:'cloud',fid:'a'.repeat(32),name:'movie.ttml'}));assert.equal(n.autoMatches('movie.mp4',[{fid:'a'.repeat(32),file_name:'movie.dfxp',file_type:1}]).length,1);
console.log('PASS: TTML media clock expressions, bounds, cloud identity and directory matching');
