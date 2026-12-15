from ass_fixture import *
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64,json
mock_ass=mock_ass.replace("new Uint8Array([1,2,3,4])", "new TextEncoder().encode('/* mock script */')")
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox']);p=b.new_page(viewport={'width':1280,'height':720});errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
 p.evaluate("""()=>{const f='a'.repeat(32),at=Date.now();const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false,assEffects:true,secondarySync:true})],['qds-subtitle-choice-v1',JSON.stringify({enabled:true,videos:{[f]:{kind:'cloud',fid:'d'.repeat(32),name:'main.ass',at}},secondaryVideos:{[f]:{kind:'cloud',fid:'e'.repeat(32),name:'sub.ass',at}}})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/'+f;window.mediaURL='';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""")
 p.add_script_tag(content=mock);p.evaluate("""ass=>{const original=window.GM_xmlhttpRequest;window.GM_xmlhttpRequest=o=>{let u=new URL(o.url);if(u.pathname.endsWith('/file/download')||u.pathname.endsWith('.ass')){let payload=u.pathname.endsWith('/file/download')?JSON.stringify({status:200,data:[{download_url:'https://media.quark.cn/'+(String(o.data).includes('eeee')?'sub':'main')+'.ass'}]}):ass+(u.pathname.includes('sub')?'\\n; SECONDARY':'');let bytes=new TextEncoder().encode(payload);queueMicrotask(()=>o.onload({status:200,response:bytes.buffer,finalUrl:o.url,responseHeaders:''}));return{abort(){}};}return original(o);}}""",ass)
 p.evaluate(mock_ass);p.add_script_tag(content=source);p.wait_for_timeout(600)
 p.evaluate("""data=>{window.mediaURL='https://media.quark.cn/test.mp4';document.querySelector('video').src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}));}""",base64.b64encode(video).decode())
 p.wait_for_function("()=>Array.from(document.querySelectorAll('.qds-ass-overlay')).filter(x=>x.style.visibility==='visible').length===2",timeout=10000)
 print('PASS saved primary and secondary cloud ASS restored after delayed media address')
 assert p.evaluate("Array.from(document.querySelector('video').textTracks).filter(t=>t.mode==='hidden'&&t.cues.length>0).length")==2
 print('PASS both native fallbacks retain cues')
 assert not errors,errors
 print('PASS no unhandled errors');b.close()
