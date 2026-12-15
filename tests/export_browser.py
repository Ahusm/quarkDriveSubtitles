from export_fixture import *
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required']);c=b.new_context(viewport={'width':1280,'height':720},accept_downloads=True);p=c.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  if 'media.quark.cn' in r.request.url:
   rg=r.request.headers.get('range'); h={'content-type':'video/mp4','accept-ranges':'bytes'}
   if rg:
    m=re.match(r'bytes=(\d+)-(\d*)',rg);a=int(m[1]);z=min(int(m[2]) if m[2] else len(video)-1,len(video)-1);h['content-range']=f'bytes {a}-{z}/{len(video)}';r.fulfill(status=206,headers=h,body=video[a:z+1]);return
   r.fulfill(status=200,headers=h,body=video)
  else:r.fulfill(status=200,content_type='text/html',body=html)
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
 p.evaluate("""() => {const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false,secondarySync:true})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""")
 p.add_script_tag(content=mock);p.evaluate("""data=>{const v=document.querySelector('video');v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}));}""",base64.b64encode(video).decode());p.add_script_tag(content=source)
 print('page',p.url,flush=True)
 h=p.locator('#quark-subtitles-menu');h.wait_for();p.locator('.trigger').click();p.wait_for_timeout(500)
 print('menu',h.locator('.content').inner_text(),flush=True);print('media',p.evaluate('({state:document.querySelector("video").readyState,duration:document.querySelector("video").duration})'),flush=True)
 p.locator('.parent[data-kind=embedded]').hover();p.locator('[data-track-id]').first.wait_for();print('tracks',p.locator('[data-track-id]').all_text_contents(),flush=True)
 p.locator('[data-track-id]').first.click();p.wait_for_function('Array.from(document.querySelector("video").textTracks).some(t=>t.mode==="showing"&&t.cues.length>0)');print('cue loaded',flush=True)
 def check(cond,label):
  assert cond,label
  print('PASS',label,flush=True)
 def button(label):return h.get_by_role('button',name=label,exact=True)
 def openmenu():
  if h.locator('.panel').get_attribute('hidden') is not None:p.locator('.trigger').click()
 def main():
  openmenu()
  page=h.locator('.content').get_attribute('data-page')
  if page=='advanced':button('‹ 高级样式').click();page='settings'
  if page=='settings':button('‹ 字幕设置').click()
 def settings():
  main();button('字幕设置 ›').click()
 def advanced():
  settings();button('高级样式 ›').click()
 def choose_slot(label):
  main();button(label).click()
 def showtracks():
  return p.evaluate("""()=>Array.from(document.querySelector('video').textTracks).filter(t=>t.mode==='showing').map(t=>({label:t.label,cues:Array.from(t.cues).map(c=>({text:c.text,start:c.startTime,line:c.line,align:c.lineAlign,pos:c.position})),active:Array.from(t.activeCues||[]).map(c=>c.text)}))""")
 def waittracks(n):p.wait_for_function("n=>Array.from(document.querySelector('video').textTracks).filter(t=>t.mode==='showing'&&t.cues.length).length===n",arg=n,timeout=5000)
 def style():return p.evaluate("document.getElementById('qds-caption-style').textContent")
 def setrange(label,value):
  h.get_by_label(label,exact=True).evaluate('(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));}',str(value))
 def stored(key):return p.evaluate('k=>JSON.parse(localStorage.getItem(k))',key)
 check(h.count()==1 and p.locator('.Toolbar--subtitles-box--test').is_hidden(),'one unified entry')
 main();h.get_by_role('switch',name='双字幕',exact=True).click();p.locator('.parent[data-kind=embedded]').hover();p.locator('[data-track-id]').first.click();waittracks(2)
 p.wait_for_timeout(300);p.evaluate("document.querySelector('video').currentTime=2");p.wait_for_timeout(200)
 main();p.locator('.parent[data-kind=conversion]').hover();button('转换为简体').click();p.wait_for_timeout(200)
 check(any('繁体中文测试' in t['active'] for t in showtracks()),'simplified playback before export')
 main();snapshot=showtracks();saved=stored('qds-subtitle-choice-v1');styleBefore=stored('qds-subtitle-style');button('字幕工具 ›').click();button('导出字幕 ›').click();p.wait_for_timeout(200)
 check(p.locator('[data-export-track-id]').count()==2,'two available export tracks')
 check('主字幕' in p.locator('[data-export-track-id]').first.inner_text() and '副字幕' in p.locator('[data-export-track-id]').nth(1).inner_text(),'primary and secondary identified')
 p.mouse.move(5,5);h.locator('.panel').wait_for(state='hidden',timeout=2000);check(True,'export editor closes after mouse leaves');p.locator('.trigger').click();button('字幕工具 ›').click();button('导出字幕 ›').click()
 for i,text in [(0,'Primary later'),(1,'繁體中文測試')]:
  with p.expect_download(timeout=8000) as download:
   p.locator('[data-export-track-id]').nth(i).click()
  d=download.value; raw=Path(d.path()).read_bytes();content=raw.decode('utf-8-sig');print('file',d.suggested_filename,repr(content),flush=True)
  check(raw.startswith(b'\xef\xbb\xbf') and d.suggested_filename.startswith('movie.') and d.suggested_filename.endswith('.srt'),'actual UTF-8 SRT download '+str(i+1))
  check(text in content and '00:01:04,000 --> 00:01:10,000' in content and content.count(' --> ')==2,'complete original track '+str(i+1))
  p.wait_for_function("()=>document.querySelector('#quark-subtitles-menu').shadowRoot.querySelector('[data-export-status]').textContent.includes('已导出 2')")
 check(showtracks()==snapshot,'both visible tracks unchanged by export')
 check(stored('qds-subtitle-choice-v1')==saved and stored('qds-subtitle-style')==styleBefore,'no memory or style changes from export')
 # Export conversion is separate from playback conversion and raw text is reusable.
 for mode,expected,suffix in [('simplified','繁体中文测试','.zh-CN.srt'),('traditional','繁體中文測試','.zh-TW.srt'),('original','繁體中文測試','.srt')]:
  h.get_by_label('导出繁简转换').select_option(mode)
  before=p.evaluate('calls.filter(x=>x.range).length')
  with p.expect_download(timeout=8000) as download:p.locator('[data-export-track-id]').nth(1).click()
  d=download.value;check(expected in Path(d.path()).read_text(encoding='utf-8-sig') and d.suggested_filename.endswith(suffix),'conversion selection '+mode)
  check(p.evaluate('calls.filter(x=>x.range).length')==before,'warm raw memory avoids range '+mode)
 check(stored('qds-subtitle-style')==styleBefore and showtracks()==snapshot,'export conversion does not change playback settings')
 # Go to new video and export unselected track; no preloading the whole track.
 p.mouse.click(5,5);p.evaluate("location.hash='/video/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';window.mediaURL='https://media.quark.cn/other.mp4'");p.wait_for_timeout(850);p.locator('.trigger').click();button('字幕工具 ›').click();button('导出字幕 ›').click();p.locator('[data-export-track-id]').first.wait_for();check(not showtracks(),'unselected track can be exported')
 downloads=[];p.on('download',lambda d:downloads.append(d.suggested_filename));p.evaluate('window.requestDelay=1000');p.locator('[data-export-track-id]').first.click();p.wait_for_timeout(150);button('‹ 导出字幕').click();check(bool(re.search(r'\d+%',p.locator('[data-export-entry]').inner_text())),'main menu export percentage');p.locator('[data-export-entry]').click();p.locator('[data-export-cancel]').click();p.wait_for_function("()=>document.querySelector('#quark-subtitles-menu').shadowRoot.querySelector('[data-export-status]').textContent==='导出已取消'",timeout=5000);check(not downloads,'cancel yields no partial download');check(p.locator('[data-export-track-id]').first.is_enabled(),'can retry after cancellation')
 p.locator('[data-export-track-id]').first.click();p.wait_for_timeout(120);p.evaluate("location.hash='/video/cccccccccccccccccccccccccccccccc';window.mediaURL='https://media.quark.cn/third.mp4'");p.wait_for_timeout(1800);check(not downloads,'switching video cancels old export')
 p.evaluate('window.requestDelay=5');p.locator('.trigger').click();button('字幕工具 ›').click();button('导出字幕 ›').click();p.locator('[data-export-track-id]').first.wait_for()
 with p.expect_download(timeout=8000) as download:p.locator('[data-export-track-id]').first.click()
 check('Primary later' in Path(download.value.path()).read_text(encoding='utf-8-sig'),'export succeeds after switching video')
 check(not showtracks(),'export never activates unselected track')
 button('‹ 导出字幕').click();button('‹ 字幕工具').click();before=p.evaluate('calls.filter(x=>x.range).length');p.evaluate("document.querySelector('video').currentTime=66");p.locator('.parent[data-kind=embedded]').hover();p.locator('[data-track-id]').first.click();waittracks(1);p.wait_for_timeout(350)
 check(p.evaluate('calls.filter(x=>x.range).length')==before,'exported full track plays without new Range requests')

 check(not errors,'no unhandled browser errors')
 b.close()
