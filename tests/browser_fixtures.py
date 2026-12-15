from playwright.sync_api import sync_playwright
from pathlib import Path
import base64,json,re
import os, shutil
D=Path(__file__).resolve().parent/'fixtures'
source=(D.parent.parent/'quark-drive-subtitles.user.js').read_text(encoding='utf-8')
# Use a supplied/system Chromium if available; otherwise Playwright's installed browser.
def launch(pw, args):
    binary=os.environ.get('QDS_CHROMIUM') or shutil.which('chromium')
    return pw.chromium.launch(args=args, **({'executable_path':binary} if binary else {}))
video=(D/'fixture.mp4').read_bytes(); fid='a'*32; fid2='b'*32; parent='c'*32; subfid='d'*32
html='''<!doctype html><html><head><style>body{margin:0;background:#222;color:white}.video-js{width:100vw;height:100vh;position:relative}video{width:100%;height:calc(100% - 50px)}.vjs-control-bar{position:absolute;bottom:0;right:0;display:flex;align-items:center;height:44px;gap:10px;padding:0 30px}button{height:32px}</style></head><body><div class="video-js"><video preload="auto" src="https://media.quark.cn/test.mp4"></video><div class="vjs-control-bar Toolbar--foot-toolba-box--test"><button class="Toolbar--subtitles-box--test"><span class="Toolbar--subtitles-box-text--test">字幕</span></button><button>选集</button><button>倍速</button></div></div></body></html>'''
mock='''(() => {
const raw=Uint8Array.from(atob(VIDEO),c=>c.charCodeAt(0));
window.calls=[]; window.GM_registerMenuCommand=()=>{};
window.OpenCC={Converter:()=>s=>s.replaceAll('繁體','繁体').replaceAll('測試','测试')};
window.GM_xmlhttpRequest=o=>{let timer=setTimeout(()=>{
let status=200, headers='', bytes;const u=new URL(o.url);calls.push({url:o.url,range:o.headers?.Range});
if(o.headers?.Range){let [,a,b]=o.headers.Range.match(/bytes=(\\d+)-(\\d+)/).map(Number);bytes=raw.slice(a,b+1);status=206;headers=`content-range: bytes ${a}-${b}/${raw.length}\\r\\netag: "fixture"`;}
else if(u.pathname.endsWith('/file/info'))bytes=new TextEncoder().encode(JSON.stringify({status:200,data:{file_name:'movie.mp4',pdir_fid:PARENT}}));
else if(u.pathname.includes('/file/sort'))bytes=new TextEncoder().encode(JSON.stringify({status:200,data:{list:[{fid:SUBFID,file_name:'movie.srt',file_type:1,size:100},{fid:'e'.repeat(32),file_name:'other.srt',file_type:1,size:100}]},metadata:{_total:2}}));
else if(u.pathname.endsWith('/file/download'))bytes=new TextEncoder().encode(JSON.stringify({status:200,data:[{download_url:'https://media.quark.cn/caption.srt'}]}));
else bytes=new TextEncoder().encode('1\\n00:00:00,000 --> 00:00:08,000\\nCloud subtitle\\n');
o.onprogress?.({loaded:bytes.length,total:bytes.length});o.onload({status,response:bytes.buffer,responseHeaders:headers,finalUrl:o.url});
},5);return{abort(){clearTimeout(timer);o.onabort?.();}};};
})();'''.replace('VIDEO',json.dumps(base64.b64encode(video).decode())).replace('PARENT',json.dumps(parent)).replace('SUBFID',json.dumps(subfid))
