from ass_fixture import *
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64,json
# Reuse the accepted v0.4.0-beta.3 harness and resource mock; emulate the
# rendering API with colored canvas drawings so the CSS geometry is measurable.
mock_ass=mock_ass.replace("window.lastAss=this;", "window.lastAss=this;(window.engines??=[]).push(this);this.dead=false;").replace("resize(w,h,t,l){assCalls.push(['resize',w,h,t,l]);}","resize(w,h,t,l){assCalls.push(['resize',w,h,t,l]);this.o.canvas.width=w;this.o.canvas.height=h;}").replace("setCurrentTime(t){assCalls.push(['time',t]);}","setCurrentTime(t){this.time=t;assCalls.push(['time',t]);const c=this.o.canvas.getContext('2d'),w=this.o.canvas.width,h=this.o.canvas.height;c.clearRect(0,0,w,h);c.fillStyle=this.o.subContent.includes('SECONDARY')?'#00ff00':'#ff0000';c.fillRect(0,0,w,h);}").replace("dispose(){assCalls.push(['dispose']);}","dispose(){this.dead=true;assCalls.push(['dispose']);}")
mock_ass=mock_ass.replace("resize(w,h,t,l){", "setTrack(content){this.o.subContent=content;assCalls.push(['setTrack',content]);}resize(w,h,t,l){")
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
 upload('primary.ass',ass);visible(1)
 setting();sl=h.get_by_role('slider',name='主字幕 ASS 字号');check(sl.is_visible() and sl.is_enabled(),'ASS scale available');check(sl.input_value()=='100','old style defaults to 100 percent');check(not h.get_by_role('button',name='标准',exact=True,include_hidden=True).is_visible(),'ordinary size hidden for ASS only');check(not h.get_by_role('button',name='高级样式 ›',include_hidden=True).is_visible(),'ordinary advanced style hidden for ASS only');check(not h.get_by_role('slider',name='水平位置',exact=True,include_hidden=True).is_visible(),'original ASS positioning hidden without linking');
 def scale(v):
  sl.evaluate('(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}))}',v);visible(1);p.wait_for_timeout(150)
 old=p.evaluate('engines.filter(e=>!e.dead)[0].o.subContent');p.evaluate("document.querySelector('video').currentTime=3");p.wait_for_timeout(100)
 scale(150);new=p.evaluate('engines.filter(e=>!e.dead)[0].o.subContent');check(new!=old and 'Arial,36,' in new,'style font scaled by 150 percent');check(p.evaluate('JSON.parse(testDB.get("qds-subtitle-style")).assFontScale')==150,'scale persisted');check(p.evaluate('assAssets.length')==8,'scale reuses loaded resources');check(p.evaluate('engines.length')==1,'same worker reused during scale');check(abs(p.evaluate('engines.filter(e=>!e.dead)[0].time')-3)<.05,'current timeline preserved');
 scale(100);check(p.evaluate('engines.filter(e=>!e.dead)[0].o.subContent')==old,'100 restores exact original document');scale(150);select_conversion('转换为简体');visible(1);p.wait_for_timeout(150);check(p.evaluate(r"""engines.filter(e=>!e.dead)[0].o.subContent.includes('繁体测试') && engines.filter(e=>!e.dead)[0].o.subContent.includes('Arial,36,')"""),'conversion and scaling coexist');
 main();h.get_by_role('switch',name='双字幕',exact=True).click();upload('secondary.srt','1\n00:00:00,000 --> 00:00:10,000\nSECONDARY plain\n');visible(1);setting();check(h.get_by_role('button',name='标准',exact=True).is_enabled(),'native size enabled in mixed mode');check(sl.is_enabled(),'scale available in mixed mode');check(h.get_by_role('button',name='高级样式 ›').is_enabled(),'advanced controls enabled in mixed mode');
 count=p.evaluate('engines.length');h.get_by_role('button',name='大',exact=True).click();check(p.evaluate('engines.length')==count,'native size change does not recreate ASS');
 upload('secondary.ass',ass.replace('繁體測試','SECONDARY 繁體測試'));visible(2);setting();check(not h.get_by_role('button',name='标准',exact=True,include_hidden=True).is_visible(),'native size hidden for dual ASS');check(h.get_by_role('slider',name='主副字幕垂直间距').is_enabled(),'linked gap remains enabled');
 secondary=h.get_by_role('slider',name='副字幕 ASS 字号');check(secondary.input_value()=='100','secondary retains independent initial scale');count=p.evaluate('engines.length')
 secondary.evaluate('(e)=>{e.value=125;e.dispatchEvent(new Event("input",{bubbles:true}))}');p.wait_for_function("engines.filter(e=>!e.dead&&e.o.subContent.includes('SECONDARY'))[0].o.subContent.includes('Arial,30,')");check(p.evaluate("engines.filter(e=>!e.dead&&!e.o.subContent.includes('SECONDARY'))[0].o.subContent.includes('Arial,36,')"),'input previews secondary before change without altering primary');check(p.evaluate('engines.length')==count,'preview reuses worker');secondary.evaluate('(e)=>e.dispatchEvent(new Event("change",{bubbles:true}))');check(p.evaluate('JSON.parse(testDB.get("qds-subtitle-style")).secondaryAssFontScale')==125,'secondary scale persisted');
 # Real pointer drag: observe engine content while the mouse is still held.
 sl.scroll_into_view_if_needed();box=sl.bounding_box();y=box['y']+box['height']/2
 p.mouse.move(box['x']+box['width']*.65,y);p.mouse.down();p.mouse.move(box['x']+box['width']*.17,y,steps=6)
 p.wait_for_function("()=>{const e=engines.filter(e=>!e.dead&&!e.o.subContent.includes('SECONDARY'))[0];return !e.o.subContent.includes('Arial,36,')}")
 check(p.evaluate("engines.filter(e=>!e.dead&&e.o.subContent.includes('SECONDARY'))[0].o.subContent.includes('Arial,30,')"),'actual held pointer previews primary independently');p.mouse.up()
 sl.evaluate('(e)=>{e.value=75;e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}))}');p.wait_for_function("engines.filter(e=>!e.dead&&!e.o.subContent.includes('SECONDARY'))[0].o.subContent.includes('Arial,18,')");check(p.evaluate("engines.filter(e=>!e.dead&&e.o.subContent.includes('SECONDARY'))[0].o.subContent.includes('Arial,30,')"),'primary scale leaves secondary unchanged');
 # Numeric fields must update the same worker, independent of the other role.
 primaryNum=h.get_by_role('spinbutton',name='主字幕 ASS 字号 数值');secondaryNum=h.get_by_role('spinbutton',name='副字幕 ASS 字号 数值');primaryNum.fill('175');p.wait_for_function("engines.filter(e=>!e.dead&&!e.o.subContent.includes('SECONDARY'))[0].o.subContent.includes('Arial,42,')");check(sl.input_value()=='175' and secondary.input_value()=='125','primary numeric input previews and syncs only its own slider');primaryNum.press('Enter');secondaryNum.fill('999');secondaryNum.press('Enter');p.wait_for_function("engines.filter(e=>!e.dead&&e.o.subContent.includes('SECONDARY'))[0].o.subContent.includes('Arial,48,')");check(secondary.input_value()=='200' and secondaryNum.input_value()=='200' and sl.input_value()=='175','secondary numeric clamp and independent primary');check(p.evaluate('JSON.parse(testDB.get("qds-subtitle-style")).secondaryAssFontScale')==200,'numeric scale persisted');
 h.get_by_role('switch',name='ASS 原始特效').click();visible(0);check(h.get_by_role('button',name='标准',exact=True).is_enabled(),'text controls restored on fallback');check(not sl.is_visible(),'ASS scale hidden when disabled');check(not errors,'no browser errors');b.close()
