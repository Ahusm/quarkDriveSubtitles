"""Real Chromium range/number editing, with synthetic player and mock Quark APIs."""
from browser_fixtures import *
with sync_playwright() as pw:
 b=launch(pw,['--no-sandbox','--disable-dev-shm-usage']);p=b.new_page(viewport={'width':1280,'height':720});errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
 p.evaluate("""()=>{const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false,secondarySync:false})]]);window.testDB=db;Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""")
 p.add_script_tag(content=mock);p.add_script_tag(content=source)
 h=p.locator('#quark-subtitles-menu');h.wait_for();panel=h.locator('.panel');content=h.locator('.content')
 def btn(s):return h.get_by_role('button',name=s,exact=True)
 def open_settings():
  if not panel.is_visible():h.locator('.trigger').click()
  btn('字幕设置 ›').click()
 def pref(k):return p.evaluate('k=>JSON.parse(testDB.get("qds-subtitle-style"))[k]',k)
 def pair(label):return h.get_by_role('slider',name=label,exact=True),h.get_by_role('spinbutton',name=label+' 数值',exact=True)
 def verify(label,key,value,slider_value):
  r,n=pair(label);n.click();n.fill(str(value));assert float(r.input_value())==value and pref(key)==value,(label,value,r.input_value(),pref(key));n.press('Enter');assert float(n.input_value())==value
  r.evaluate('(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}))}',slider_value);assert float(n.input_value())==slider_value and pref(key)==slider_value
  print('PASS bidirectional live numeric input',label,flush=True)
 open_settings();verify('背景透明度','opacity',34,62);verify('水平位置','x',20,80);verify('垂直位置','y',30,60)
 r,n=pair('背景透明度');n.click();n.fill('999');assert pref('opacity')==62;n.press('Enter');assert r.input_value()=='100' and n.input_value()=='100' and pref('opacity')==100
 n.click();n.fill('-10');n.press('Enter');assert r.input_value()=='0' and n.input_value()=='0' and pref('opacity')==0
 n.click();n.fill('');n.press('Enter');assert n.input_value()=='0' and pref('opacity')==0
 n.click();n.fill('45');p.mouse.move(2,2);p.wait_for_timeout(1100);assert panel.is_visible() and pref('opacity')==45,'typing retains editor';n.press('Enter');panel.wait_for(state='hidden',timeout=2000)
 print('PASS bounds, empty value, focus and hover dismissal',flush=True)
 open_settings();btn('高级样式 ›').click();verify('描边粗细','outlineWidth',1.5,2.5);verify('阴影强度','shadow',35,65)
 r,n=pair('描边粗细');n.click();n.fill('1.3');n.press('Enter');assert r.input_value()=='1.5' and n.input_value()=='1.5' and pref('outlineWidth')==1.5
 n.click();n.press('ArrowUp');n.press('Enter');assert float(r.input_value())==2 and pref('outlineWidth')==2
 btn('恢复默认样式 ↻').click();assert pair('描边粗细')[1].input_value()=='0' and pair('阴影强度')[1].input_value()=='0';print('PASS step rounding, keyboard arrow, reset',flush=True)
 btn('‹ 高级样式').click();btn('‹ 字幕设置').click();h.get_by_role('switch',name='双字幕',exact=True).click();btn('副字幕').click();open_settings();verify('副字幕水平位置','secondaryX',45,75);verify('副字幕垂直位置','secondaryY',12,22);h.get_by_role('switch',name='同步主字幕设置').click();verify('主副字幕垂直间距','secondaryGap',2.5,4.5)
 assert pref('x')==80 and pref('y')==60;print('PASS independent positions and linked gap',flush=True)
 # All current range elements must have a numeric partner, even when hidden.
 assert content.evaluate("e=>[...e.querySelectorAll('input[type=range]')].every(r=>r.parentElement.querySelector('input[data-range-number]'))")
 for w,hgt in [(520,380),(360,600)]:
  p.set_viewport_size({'width':w,'height':hgt});p.wait_for_timeout(200)
  assert content.evaluate("e=>e.scrollWidth<=e.clientWidth+1"),'horizontal overflow'
  print('PASS narrow layout',w,hgt,flush=True)
 assert not errors,errors;b.close()
