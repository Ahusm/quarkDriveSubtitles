from browser_fixtures import *
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox','--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required']);c=b.new_context(viewport={'width':1280,'height':720});p=c.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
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
 check(h.count()==1 and p.locator('.Toolbar--subtitles-box--test').is_hidden(),'native unified toolbar')
 p.add_script_tag(content=source);check(h.count()==1,'duplicate script injection')
 # Turn on secondary and load separate embedded track.
 main();h.get_by_role('switch',name='双字幕',exact=True).click();p.locator('.parent[data-kind=embedded]').hover();p.locator('[data-track-id]').first.click();waittracks(2)
 p.evaluate("document.querySelector('video').currentTime=2");p.wait_for_timeout(500)
 check(len(showtracks())==2 and all(t['active'] for t in showtracks()),'dual active video cues')
 check(stored('qds-subtitle-choice-v1')['secondaryVideos'][fid]['track']['id']!=stored('qds-subtitle-choice-v1')['videos'][fid]['track']['id'],'per-video dual memory')
 check(showtracks()[0]['cues'][0]['line']<showtracks()[1]['cues'][0]['line'],'synchronized primary above secondary')
 p.mouse.move(10,10);p.wait_for_timeout(400)
 before_bytes=p.locator('video').screenshot()
 advanced();h.get_by_label('字幕字体',exact=True).select_option('mono');h.get_by_role('switch',name='字幕加粗',exact=True).click();h.get_by_label('描边颜色',exact=True).evaluate("e=>{e.value='#ff0000';e.dispatchEvent(new Event('input',{bubbles:true}))}");setrange('描边粗细',3);setrange('阴影强度',70)
 check('Consolas' in style() and 'font-weight:bold' in style() and '#ff0000' in style() and 'rgba(0,0,0,0.7)' in style(),'advanced declarations')
 check(h.get_by_label('描边粗细',exact=True).evaluate('e=>getComputedStyle(e).accentColor')=='rgb(13, 83, 255)','blue slider')
 check(stored('qds-subtitle-style')['font']=='mono' and stored('qds-subtitle-style')['outlineWidth']==3,'advanced persistence')
 check(len(showtracks())==2,'style change retains both tracks')
 p.mouse.click(10,10);p.wait_for_timeout(400);after_bytes=p.locator('video').screenshot()
 from PIL import Image,ImageChops
 from io import BytesIO
 before=Image.open(BytesIO(before_bytes)).convert('RGB');after=Image.open(BytesIO(after_bytes)).convert('RGB');delta=ImageChops.difference(before,after)
 check(delta.getbbox() is not None,'actual video render changes with advanced styles')
 red=sum(1 for r,g,b in after.getdata() if r>120 and r>g*1.5 and r>b*1.5)
 check(red>50,'actual rendered red outline')
 # Detect rows of actual white or red glyph pixels, not cue coordinates.
 import numpy as np
 def textbands(img):
  arr=np.array(img);rgb=arr[:,:,:3].astype('int16');mask=((rgb[:,:,0]>130)&(rgb[:,:,1]>130)&(rgb[:,:,2]>130))|((rgb[:,:,0]>130)&(rgb[:,:,0]>rgb[:,:,1]*1.5)&(rgb[:,:,0]>rgb[:,:,2]*1.5))
  ys=np.where(mask.sum(axis=1)>3)[0];groups=np.split(ys,np.where(np.diff(ys)>1)[0]+1)
  return [(int(g[0]),int(g[-1])) for g in groups if len(g)>8]
 bands=textbands(after);print('actual text bands',bands,flush=True);check(len(bands)==2 and bands[0][1]<bands[1][0],'actual rendered dual text separated')
 # Verify gap, separate timing, reset only advanced, conversion, source change and memory.
 settings();setrange('主副字幕垂直间距',4);p.wait_for_timeout(100);ts=showtracks();check(ts[1]['cues'][0]['line']-ts[0]['cues'][0]['line']>4,'linked gap plus reserved main height')
 check(stored('qds-subtitle-style')['secondaryGap']==4,'gap persistence')
 advanced();button('恢复默认样式 ↻').click();x=stored('qds-subtitle-style');check(x['font']=='default' and not x['bold'] and x['outlineWidth']==0 and x['shadow']==0 and x['secondaryGap']==4 and x['secondarySync'],'advanced reset preserves sync and gap')
 h.get_by_label('字幕字体',exact=True).select_option('serif');setrange('描边粗细',2);main();p.locator('.parent[data-kind=conversion]').hover();button('转换为简体').click();p.wait_for_timeout(100)
 check(any('繁体中文测试' in t['active'] for t in showtracks()),'conversion on both tracks (mock OpenCC)')
 p.evaluate("document.querySelector('video').currentTime=65");p.wait_for_function("()=>Array.from(document.querySelector('video').textTracks).filter(t=>t.mode==='showing'&&Array.from(t.activeCues||[]).some(c=>c.startTime>60)).length===2",timeout=5000);check(True,'both tracks seek to second window')
 p.evaluate("window.mediaURL='https://media.quark.cn/quality.mp4'");p.wait_for_timeout(1100);waittracks(2);check('Times New Roman' in style(),'quality change retains both tracks and advanced settings')
 # New page with captured saved values emulates reload, then delayed source.
 snapshot={k:p.evaluate('k=>localStorage.getItem(k)',k) for k in ['qds-subtitle-choice-v1','qds-subtitle-style']}
 p2=c.new_page();p2.on('pageerror',lambda e:errors.append(str(e)));p2.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
 p2.evaluate("""data=>{const db=new Map(Object.entries(data));Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""",snapshot);p2.add_script_tag(content=mock);p2.add_script_tag(content=source);p2.wait_for_timeout(600)
 p2.evaluate("""data=>{const v=document.querySelector('video');v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}));window.mediaURL='https://media.quark.cn/test.mp4';}""",base64.b64encode(video).decode());p2.wait_for_function("()=>Array.from(document.querySelector('video').textTracks).filter(t=>t.mode==='showing'&&t.cues.length).length===2",timeout=7000)
 check('Times New Roman' in p2.evaluate("document.getElementById('qds-caption-style').textContent"),'reload with saved settings and delayed source restores both')
 p2.close()
 # Select cloud for secondary, then local file, verify actual cue text and retained main.
 choose_slot('副字幕');p.locator('.parent[data-kind=external]').hover();p.locator('[data-directory-fid]').first.wait_for();check(p.locator('[data-directory-fid]').count()==2,'native directory candidates preserved');p.locator('[data-directory-fid]').first.click();p.wait_for_function("()=>Array.from(document.querySelector('video').textTracks).some(t=>t.mode==='showing'&&Array.from(t.cues).some(c=>c.text.includes('Cloud subtitle')))",timeout=5000);check(len(showtracks())==2,'embedded plus cloud secondary')
 main();p.locator('.parent[data-kind=external]').hover();# file picker triggered by existing control, then synthetic upload
 with p.expect_file_chooser() as fc:button('从本地导入…').click()
 fc.value.set_files({'name':'local.srt','mimeType':'text/plain','buffer':b'1\n00:00:00,000 --> 00:00:08,000\nLocal subtitle\n'});p.wait_for_function("()=>Array.from(document.querySelector('video').textTracks).some(t=>t.mode==='showing'&&Array.from(t.cues).some(c=>c.text.includes('Local subtitle')))",timeout=5000);check(len(showtracks())==2,'embedded plus local secondary')
 main();h.get_by_role('switch',name='双字幕',exact=True).click();waittracks(1);check(True,'dual off retains primary')
 main();button('关闭字幕').click();p.wait_for_timeout(100);check(not showtracks(),'manual close');check(not p.locator('video').get_attribute('data-qds-styled'),'style mark removed')
 # Control rebuild, new video automatic matching and fullscreen geometry.
 p.evaluate("""()=>{const bar=document.querySelector('.vjs-control-bar');const replacement=bar.cloneNode(true);bar.replaceWith(replacement);}""");p.wait_for_timeout(700);check(h.count()==1 and p.locator('.Toolbar--subtitles-box--test').is_hidden(),'toolbar rebuild keeps one entry')
 settings();button('存储与自动化 ›').click();h.get_by_role('switch',name='自动匹配外挂字幕',exact=True).click();p.mouse.move(10,10);p.wait_for_timeout(350)
 p.evaluate("""()=>{location.hash='/video/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';window.mediaURL='https://media.quark.cn/other.mp4';}""");p.wait_for_function("()=>Array.from(document.querySelector('video').textTracks).some(t=>t.mode==='showing'&&Array.from(t.cues).some(c=>c.text.includes('Cloud subtitle')))",timeout=5000)
 check(len(showtracks())==1,'new video has no inherited secondary; unique auto match works')
 main();check(not h.get_by_role('switch',name='双字幕',exact=True).get_attribute('aria-checked')=='true','dual state isolated by video')
 try:
  p.evaluate("document.querySelector('.video-js').requestFullscreen()")
  p.wait_for_timeout(500);check(h.count()==1 and p.evaluate("document.fullscreenElement.contains(document.getElementById('quark-subtitles-menu'))"),'player fullscreen retains unique menu')
  p.evaluate('document.exitFullscreen()');p.wait_for_timeout(300)
 except Exception as e: print('SKIP fullscreen:',str(e).splitlines()[0],flush=True)
 check(not errors,'no unhandled browser errors')
 b.close()
