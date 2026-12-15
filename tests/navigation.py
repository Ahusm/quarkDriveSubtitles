from browser_fixtures import *
import sys
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox','--disable-dev-shm-usage']);
 for w,h in [(1280,720),(1600,1080),(520,380)]:
  p=b.new_page(viewport={'width':w,'height':h});errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
  p.evaluate("""() => {const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false,secondarySync:true})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""")
  p.add_script_tag(content=mock);p.add_script_tag(content=source)
  host=p.locator('#quark-subtitles-menu');host.wait_for();tr=host.locator('.trigger');panel=host.locator('.panel');content=host.locator('.content');tr.click();p.wait_for_timeout(250)
  def btn(s):return host.get_by_role('button',name=s,exact=True)
  btn('字幕设置 ›').click();p.wait_for_timeout(80)
  # scroll into view first, then click with physical mouse (no auto retry)
  adv=btn('高级样式 ›');adv.scroll_into_view_if_needed();a=adv.bounding_box();x=a['x']+a['width']/2;y=a['y']+a['height']/2;p.mouse.move(x,y);p.mouse.click(x,y);p.wait_for_timeout(850)
  print(w,h,'advanced click at',round(x),round(y),'open',panel.is_visible(),'page',content.get_attribute('data-page'),flush=True)
  if '--repro' in sys.argv: p.close();continue
  assert panel.is_visible() and content.get_attribute('data-page')=='advanced'
  # settings page survives moving outside even when pointer no longer overlaps card
  p.mouse.move(10,10);p.wait_for_timeout(500);assert panel.is_visible()
  font=host.get_by_label('字幕字体',exact=True);font.select_option('mono');assert font.input_value()=='mono'
  slider=host.get_by_label('描边粗细',exact=True);slider.scroll_into_view_if_needed();r=slider.bounding_box();p.mouse.move(r['x']+r['width']*.3,r['y']+r['height']/2);p.mouse.down();p.mouse.move(r['x']+r['width']*.8,r['y']+r['height']/2,steps=8);p.mouse.up();assert float(slider.input_value())>0
  btn('‹ 高级样式').click();p.wait_for_timeout(450);assert panel.is_visible() and content.get_attribute('data-page')=='settings'
  btn('‹ 字幕设置').click();p.wait_for_timeout(250);assert panel.is_visible() and content.get_attribute('data-page')=='main'
  p.mouse.move(10,10);p.wait_for_timeout(1300);assert not panel.is_visible(),'main hover close'
  tr.click();btn('字幕设置 ›').click();p.mouse.click(10,10);p.wait_for_timeout(300);assert not panel.is_visible(),'outside click closes settings'
  tr.click();btn('字幕设置 ›').click();p.keyboard.press('Escape');p.wait_for_timeout(300);assert not panel.is_visible(),'escape closes settings'
  assert not errors,errors
  print('PASS mouse navigation, slider, back, hover, outside click, Escape',flush=True);p.close()
 b.close()
