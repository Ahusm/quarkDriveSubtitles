from browser_fixtures import *
mock='''(() => {
const raw=Uint8Array.from(atob(VIDEO),c=>c.charCodeAt(0));
window.calls=[]; window.GM_registerMenuCommand=()=>{};
window.OpenCC={Converter:({to})=>s=>to==='cn'?s.replaceAll('繁體','繁体').replaceAll('測試','测试'):s.replaceAll('繁体','繁體').replaceAll('测试','測試')};
window.GM_xmlhttpRequest=o=>{let timer=setTimeout(()=>{
let status=200, headers='', bytes;const u=new URL(o.url);calls.push({url:o.url,range:o.headers?.Range});
if(o.headers?.Range){let [,a,b]=o.headers.Range.match(/bytes=(\\d+)-(\\d+)/).map(Number);bytes=raw.slice(a,b+1);status=206;headers=`content-range: bytes ${a}-${b}/${raw.length}\\r\\netag: "fixture"`;}
else if(u.pathname.endsWith('/file/info'))bytes=new TextEncoder().encode(JSON.stringify({status:200,data:{file_name:'movie.mp4',pdir_fid:PARENT}}));
else if(u.pathname.includes('/file/sort'))bytes=new TextEncoder().encode(JSON.stringify({status:200,data:{list:[{fid:SUBFID,file_name:'movie.srt',file_type:1,size:100},{fid:'e'.repeat(32),file_name:'other.srt',file_type:1,size:100}]},metadata:{_total:2}}));
else if(u.pathname.endsWith('/file/download'))bytes=new TextEncoder().encode(JSON.stringify({status:200,data:[{download_url:'https://media.quark.cn/caption.srt'}]}));
else bytes=new TextEncoder().encode('1\\n00:00:00,000 --> 00:00:08,000\\nCloud subtitle\\n');
o.onprogress?.({loaded:bytes.length,total:bytes.length});o.onload({status,response:bytes.buffer,responseHeaders:headers,finalUrl:o.url});
},window.requestDelay||5);return{abort(){clearTimeout(timer);o.onabort?.();}};};
})();'''.replace('VIDEO',json.dumps(base64.b64encode(video).decode())).replace('PARENT',json.dumps(parent)).replace('SUBFID',json.dumps(subfid))
