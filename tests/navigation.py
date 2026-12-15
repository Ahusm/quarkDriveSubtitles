from browser_fixtures import *
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox','--disable-dev-shm-usage']);
 for w,h in [(1280,720),(1600,1080),(520,380)]:
  p=b.new_page(viewport={'width':w,'height':h});errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
  p.evaluate("""() => {const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false,secondarySync:true})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""")
  p.add_script_tag(content=mock);p.add_script_tag(content=source)
  host=p.locator('#quark-subtitles-menu');host.wait_for();tr=host.locator('.trigger');panel=host.locator('.panel');content=host.locator('.content')
  def btn(s):return host.get_by_role('button',name=s,exact=True)
  def open_menu():tr.click();p.wait_for_timeout(180)
  def page(*labels):
   open_menu()
   for label in labels:btn(label).click()
  def text_style():
   bad=host.evaluate("""e=>{const sh=e.shadowRoot, selectors='.head,.group-label,.item-value,.range-unit,.track-cache-state,.cache-size,.setting-head button,.export-status,.dialog-status,.selected-file';return [...sh.querySelectorAll(selectors)].filter(x=>x.getClientRects().length&&x.textContent.trim()).map(x=>({text:x.textContent,color:getComputedStyle(x).color,size:parseFloat(getComputedStyle(x).fontSize)})).filter(x=>x.color!=='rgb(255, 255, 255)'||x.size<14)}""")
   assert not bad,bad
   assert host.locator('.parent small').count()==0
  def leave():
   p.mouse.move(2,2);panel.wait_for(state='hidden',timeout=2200)
   assert tr.get_attribute('aria-expanded')=='false'
  # Check EVERY menu page, including settings pages and flyouts; reopening
  # must always start at main and not restore the stale hidden panel.
  for labels in [('字幕设置 ›',),('字幕设置 ›','高级样式 ›'),('字幕设置 ›','存储与自动化 ›'),('字幕工具 ›',),('字幕工具 ›','导出字幕 ›'),('字幕工具 ›','预缓存字幕 ›')]:
   page(*labels);assert panel.is_visible();text_style();leave();open_menu();assert content.get_attribute('data-page')=='main';leave()
  for kind in ['embedded','external','conversion']:
   open_menu();host.locator(f'.parent[data-kind={kind}]').hover();host.locator('.sub').wait_for();text_style();leave()
  page('字幕设置 ›','高级样式 ›');font=host.get_by_label('字幕字体',exact=True);font.select_option('mono');assert font.input_value()=='mono'
  slider=host.get_by_label('描边粗细',exact=True);slider.scroll_into_view_if_needed();r=slider.bounding_box();p.mouse.move(r['x']+r['width']*.3,r['y']+r['height']/2);p.mouse.down();p.mouse.move(2,2,steps=8);p.wait_for_timeout(1050);assert panel.is_visible(),'drag outside must not close editor';p.mouse.up();panel.wait_for(state='hidden',timeout=2000)
  page('字幕设置 ›','高级样式 ›');btn('‹ 高级样式').click();assert content.get_attribute('data-page')=='settings';btn('‹ 字幕设置').click();assert content.get_attribute('data-page')=='main';leave()
  page('字幕设置 ›');p.mouse.click(2,2);panel.wait_for(state='hidden');page('字幕设置 ›');p.keyboard.press('Escape');panel.wait_for(state='hidden')
  # Simulate the native control bar disappearing via opacity rather than DOM removal.
  page('字幕设置 ›');p.evaluate("document.querySelector('.vjs-control-bar').style.opacity='0'");panel.wait_for(state='hidden',timeout=3000)
  p.mouse.move(2,2);p.evaluate("document.querySelector('.vjs-control-bar').style.opacity='1'");p.wait_for_timeout(400);assert not panel.is_visible(),'bar reappearance cannot reopen settings';open_menu();assert content.get_attribute('data-page')=='main';leave()
  assert not errors,errors
  print(f'PASS {w}x{h}: all pages hover close, reopen, slider drag, back, outside click, Escape, toolbar hide/show',flush=True);p.close()
 b.close()
