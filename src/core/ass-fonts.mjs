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
        if(offset>v.byteLength||size>v.byteLength-offset||tables.has(tag))throw Error('字体表损坏');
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
export { assFontTable, validateAssFontFiles };
