const assert=require('node:assert/strict'),n=require('./target.cjs');
const font=()=>{const b=Buffer.alloc(64);b.writeUInt32BE(0x10000,0);b.writeUInt16BE(3,4);['name','head','cmap'].forEach((tag,i)=>{const p=12+16*i;b.write(tag,p);b.writeUInt32BE(60+i,p+8);b.writeUInt32BE(1,p+12);});return b;};
assert.equal(n.assFontTable(font()).tables.size,3);
const broken=font();broken.writeUInt32BE(9999,20);assert.throws(()=>n.assFontTable(broken));assert.throws(()=>n.assFontTable(Buffer.from('fake')));
n.validateAssFontFiles([{name:'test.ttf',size:100}]);assert.throws(()=>n.validateAssFontFiles([{name:'test.exe',size:100}]));assert.throws(()=>n.validateAssFontFiles(Array.from({length:5},()=>({name:'test.ttf',size:1}))));assert.throws(()=>n.validateAssFontFiles(Array.from({length:3},()=>({name:'test.otf',size:8*1024*1024}))));
console.log('PASS: local SFNT font structure and size/count bounds');
