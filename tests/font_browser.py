from ass_fixture import *
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64,json
# Reuse the accepted v0.4.0-beta.3 harness and resource mock; emulate the
# rendering API with colored canvas drawings so the CSS geometry is measurable.
mock_ass=mock_ass.replace("window.lastAss=this;", "window.lastAss=this;(window.engines??=[]).push(this);this.dead=false;").replace("resize(w,h,t,l){assCalls.push(['resize',w,h,t,l]);}","resize(w,h,t,l){assCalls.push(['resize',w,h,t,l]);this.o.canvas.width=w;this.o.canvas.height=h;}").replace("setCurrentTime(t){assCalls.push(['time',t]);}","setCurrentTime(t){this.time=t;assCalls.push(['time',t]);const c=this.o.canvas.getContext('2d'),w=this.o.canvas.width,h=this.o.canvas.height;c.clearRect(0,0,w,h);c.fillStyle=this.o.subContent.includes('SECONDARY')?'#00ff00':'#ff0000';c.fillRect(0,0,w,h);}").replace("dispose(){assCalls.push(['dispose']);}","dispose(){this.dead=true;assCalls.push(['dispose']);}")
mock_ass=mock_ass.replace("new Uint8Array([1,2,3,4])", "new TextEncoder().encode('/* mock script */')")
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox','--disable-dev-shm-usage']);p=b.new_page(viewport={'width':1280,'height':720});errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
 p.evaluate("""()=>{const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false,assEffects:true,secondarySync:true})]]);window.testDB=db;Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""")
 p.add_script_tag(content=mock);p.evaluate(r'''()=>{window.OpenCC={Converter:({from})=>s=>from==='t'?s.replaceAll('繁體','繁体').replaceAll('測試','测试'):s.replaceAll('繁体','繁體').replaceAll('测试','測試')}}''');p.evaluate(mock_ass);p.evaluate("""data=>{document.querySelector('video').src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}));}""",base64.b64encode(video).decode());p.add_script_tag(content=source)
 h=p.locator('#quark-subtitles-menu');h.wait_for()
 def check(x,label):assert x,label;print('PASS',label,flush=True)
 def button(label):return h.get_by_role('button',name=label,exact=True)
 def main():
  if not h.locator('.panel').is_visible():h.locator('.trigger').click()
  page=h.locator('.content').get_attribute('data-page')
  if page=='settings':button('‹ 字幕设置').click()
 def setting():main();button('字幕设置 ›').click()
 def role(label):main();button(label).click()
 def external():main();h.locator('.parent[data-kind=external]').hover()
 def upload(name,text):
  external()
  with p.expect_file_chooser() as fc:button('从本地导入…').click()
  fc.value.set_files({'name':name,'mimeType':'text/plain','buffer':text.encode()});p.wait_for_timeout(250)
 def visible(n):p.wait_for_function(f"()=>Array.from(document.querySelectorAll('.qds-ass-overlay')).filter(e=>e.style.visibility==='visible').length==={n}",timeout=6000)
 def boxes():return p.evaluate("""()=>Object.fromEntries(Array.from(document.querySelectorAll('.qds-ass-overlay')).map(e=>{const r=e.getBoundingClientRect();return [e.dataset.slot,{x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,visible:e.style.visibility}]}))""")
 def tracks():return p.evaluate("""()=>Array.from(document.querySelector('video').textTracks).filter(t=>t.mode==='showing').map(t=>({label:t.label,cues:Array.from(t.cues).map(c=>({text:c.text,line:c.line}))}))""")
 def setrange(label,v):h.get_by_role('slider',name=label).evaluate('(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}))}',v)
 def select_conversion(label):main();h.locator('.parent[data-kind=conversion]').hover();button(label).click()
 def close_current():main();button('关闭副字幕' if h.locator('.dual-seg button[aria-pressed=true]').inner_text()=='副字幕' else '关闭主字幕').click()
 upload('primary.ass',ass);visible(1);setting()
 import struct
 font=bytearray(128);struct.pack_into('>IH',font,0,0x10000,3)
 for i,(tag,offset,size) in enumerate([(b'name',60,40),(b'head',100,1),(b'cmap',101,1)]):struct.pack_into('>4sIII',font,12+16*i,tag,0,offset,size)
 struct.pack_into('>HHH',font,60,0,1,18);struct.pack_into('>HHHHHH',font,66,3,1,0,1,10,0);font[78:88]='Arial'.encode('utf-16be')
 check('字体待确认 1' in h.locator('[data-ass-status="true"]').inner_text(),'unknown Arial reported before local import')
 def select_font(name,data):
  with p.expect_file_chooser() as fc:button('选择本地 ASS 字体…').click()
  fc.value.set_files({'name':name,'mimeType':'application/octet-stream','buffer':bytes(data)})
  p.wait_for_timeout(250)
 select_font('local.ttf',font);visible(1);check(p.evaluate('engines.filter(e=>!e.dead)[0].o.fonts.length')==1,'one selected font passed to mock engine')
 url=p.evaluate('engines.filter(e=>!e.dead)[0].o.fonts[0]');check(p.evaluate('async u=>(await (await fetch(u)).arrayBuffer()).byteLength',url)==128,'real Chromium blob contains selected bytes')
 check('字体待确认' not in h.locator('[data-ass-status="true"]').inner_text(),'local family name matched, without claiming glyph coverage')
 select_font('bad.ttf',b'wrong');check('字体加载失败' in h.locator('[role=status]').filter(has_text='字体加载失败').inner_text(),'bad font visibly rejected');check(p.evaluate('engines.filter(e=>!e.dead)[0].o.fonts[0]')==url,'invalid replacement preserves existing font')
 button('清除本地 ASS 字体').click();visible(1);check(p.evaluate('engines.filter(e=>!e.dead)[0].o.fonts.length')==0,'clear restarts with default font');check(p.evaluate('async u=>{try{await fetch(u);return false}catch{return true}}',url),'old font blob URL revoked')
 check('字体待确认 1' in h.locator('[data-ass-status="true"]').inner_text(),'unknown font reappears after clear')
 check(p.evaluate('engines.filter(e=>!e.dead).length')==1,'exactly one live renderer');check(not errors,'no browser errors');b.close()
