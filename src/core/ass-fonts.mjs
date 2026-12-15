// Local fonts are deliberately session-only. Validate SFNT structure before
// handing bytes to the third-party font parser; do not infer names from filenames.
const ASS_LOCAL_FONT_LIMIT=8*1024*1024, ASS_LOCAL_TOTAL_LIMIT=16*1024*1024, ASS_LOCAL_FONT_COUNT=4;
function assFontTable(bytes){
    if(!(bytes instanceof Uint8Array)||bytes.byteLength<12||bytes.byteLength>ASS_LOCAL_FONT_LIMIT)throw Error('字体为空或超过 8 MiB');
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),magic=v.getUint32(0),count=v.getUint16(4);
    if(![0x00010000,0x4f54544f].includes(magic)||!count||count>256||12+count*16>v.byteLength)throw Error('不是受支持的单体 TTF / OTF 字体');
    const tables=new Map();
    for(let i=0;i<count;i++){
        const p=12+i*16,tag=v.getUint32(p),offset=v.getUint32(p+8),size=v.getUint32(p+12);
        if(offset<12+count*16||offset>v.byteLength||size>v.byteLength-offset||tables.has(tag))throw Error('字体表损坏');
        tables.set(tag,{offset,size});
    }
    if(!tables.has(0x6e616d65)||!tables.has(0x636d6170)||!tables.has(0x68656164))throw Error('字体缺少必要数据表');
    return {v,tables};
}
function validateAssFontFiles(files){
    if(files.length>ASS_LOCAL_FONT_COUNT)throw Error('最多选择 4 个字体');
    let total=0;
    for(const f of files){if(!/\.(ttf|otf)$/i.test(f.name)||!Number.isSafeInteger(f.size)||f.size<=0||f.size>ASS_LOCAL_FONT_LIMIT)throw Error('仅支持不超过 8 MiB 的 TTF / OTF 字体');total+=f.size;}
    if(total>ASS_LOCAL_TOTAL_LIMIT)throw Error('字体总大小不能超过 16 MiB');
}
function normalizeAssFontName(value){return value.trim().replace(/^@/,'').normalize('NFKC').toLowerCase();}
// Read Unicode/Windows SFNT name records only. Legacy encodings, actual
// glyph coverage and fontconfig matching are not inferred from these names.
function assFontNames(bytes){
    const {v,tables}=assFontTable(bytes),{offset,size}=tables.get(0x6e616d65),names=new Set();
    if(size<6)return [];
    const count=v.getUint16(offset+2),base=v.getUint16(offset+4);
    if(count>4096||6+count*12>size||base<6+count*12||base>size)return [];
    const decoder=new TextDecoder('utf-16be');
    for(let i=0;i<count&&names.size<128;i++){
        const p=offset+6+i*12,platform=v.getUint16(p),id=v.getUint16(p+6),len=v.getUint16(p+8),start=base+v.getUint16(p+10);
        if(![0,3].includes(platform)||![1,4,6,16,21].includes(id)||!len||len%2||len>512||start>size||len>size-start)continue;
        const name=normalizeAssFontName(decoder.decode(bytes.subarray(offset+start,offset+start+len)));
        if(name&&!/[\u0000-\u001f\ufffd]/.test(name))names.add(name);
    }
    return [...names];
}
function assDeclaredFonts(text){
    const names=new Set();let section='',font=-1,fields=0,truncated=false;
    const add=value=>{const name=normalizeAssFontName(value);if(!name||name.length>256)return;if(names.size<128)names.add(name);else if(!names.has(name))truncated=true;};
    for(const match of text.matchAll(/[^\r\n]+/g)){
        const line=match[0];
        const header=/^\s*\[([^\]]+)\]/.exec(line);
        if(header){section=header[1].trim().toLowerCase();font=-1;fields=0;continue;}
        const format=/^\s*Format\s*:\s*(.*)$/i.exec(line);
        if(format){const cols=format[1].split(',').map(x=>x.trim().toLowerCase());if(/^v4\+? styles$/.test(section))font=cols.indexOf('fontname');if(section==='events')fields=cols.at(-1)==='text'?cols.length:0;continue;}
        if(font>=0&&/^\s*Style\s*:/i.test(line)){const value=line.slice(line.indexOf(':')+1).split(',',font+1)[font];if(value!==undefined)add(value);}
        if(section==='events'&&fields&&/^\s*Dialogue\s*:/i.test(line)){
            let start=line.indexOf(':')+1;
            for(let i=1;i<fields;i++){const comma=line.indexOf(',',start);if(comma<0){start=-1;break;}start=comma+1;}
            if(start<0)continue;
            for(const block of line.slice(start).matchAll(/\{[^}]*\}/g))for(const m of block[0].matchAll(/\\fn([^\\{}()]*)/gi))add(m[1]);
        }
    }
    return {names:[...names],truncated};
}
function assFontReport(text,localNames){
    const declared=typeof text==='string'?assDeclaredFonts(text):text,known=new Set(['noto sans cjk sc',...localNames]);
    return {unknown:declared.names.filter(name=>!known.has(name)),matched:declared.names.filter(name=>known.has(name)),truncated:declared.truncated};
}
export { assFontTable, validateAssFontFiles, assFontNames, assDeclaredFonts, assFontReport };
