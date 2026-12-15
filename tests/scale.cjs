const assert=require('node:assert/strict'),fs=require('node:fs');
const n=require('./target.cjs');
let count=0;function ok(name,fn){fn();console.log('PASS',name);count++}
const raw=fs.readFileSync(__dirname+'/fixtures/ASS-effects-test.ass','utf8');
ok('100 percent byte-for-byte identity',()=>assert.equal(n.scaleAssDocument(raw,100),raw));
ok('old stored settings migrate; bad values clamp',()=>{assert.equal(n.normalizeStyle({}).assFontScale,100);assert.equal(n.normalizeStyle({assFontScale:2}).assFontScale,50);assert.equal(n.normalizeStyle({assFontScale:900}).assFontScale,200);assert.equal(n.normalizeStyle({assFontScale:122}).assFontScale,120);assert.equal(n.normalizeStyle({assFontScale:'150'}).assFontScale,100)});
const scaled=n.scaleAssDocument(raw,150);
ok('authored font size ratio and inline absolute size',()=>{assert.match(scaled,/Style: Default,Arial,63,/);assert.match(scaled,/Style: Effect,Arial,90,/);assert.match(scaled,/\\fs57\}/)});
ok('all other document data is preserved',()=>{assert.equal(scaled.replace(/^(Style: [^,]+,[^,]+,)([\d.]+),/gm,(_,a,b)=>a+Number(b)/1.5+',').replace(/\\fs57\}/g,'\\fs38}'),raw)});
const body=String.raw`{\fs20\fscx90\fsp2\fs+4\fs-2\fs\t(0,300,\fs40\frz180)\rDefault\move(10,20,30,40)\clip(0,0,400,500)}Test, text {\p1}m 0 0 l 40 50{\p0}`;
const base='\uFEFF[V4 Styles]\r\nFormat: Name, Fontname, Fontsize\r\nStyle: Default,Arial,30\r\n[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:00.00,0:00:01.00,Default,,0,0,0,,';
ok('SSA and nested transforms preserve tags and relative sizes',()=>assert.equal(n.scaleAssDocument(base+body,200),base.replace('Arial,30','Arial,60')+body.replace('\\fs20','\\fs40').replace('\\fs40\\frz','\\fs80\\frz')));
ok('reordered fields and decimal sizes',()=>assert.equal(n.scaleAssDocument('[V4+ Styles]\nFormat: Fontsize, Name, Fontname\nStyle:  12.5 ,Default,Arial',150),'[V4+ Styles]\nFormat: Fontsize, Name, Fontname\nStyle:  18.75 ,Default,Arial'));
ok('invalid event format and comments preserved',()=>{let a='[Events]\nFormat: Text, Name\nDialogue: {\\fs20}hi,foo\nComment: {\\fs20}bye';assert.equal(n.scaleAssDocument(a,200),a)});
console.log(count+' tests passed');
ok('secondary ASS scale inherits legacy setting until explicitly separated',()=>{let p=n.normalizeStyle({assFontScale:150});assert.equal(p.secondaryAssFontScale,null);assert.equal(n.assScaleFor(p,true),150);p=n.normalizeStyle({assFontScale:150,secondaryAssFontScale:82});assert.equal(n.assScaleFor(p),150);assert.equal(n.assScaleFor(p,true),80);assert.equal(n.normalizeStyle({secondaryAssFontScale:'125'}).secondaryAssFontScale,null);});
