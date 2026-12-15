from browser_fixtures import *
source=source.replace('    startBrowser();','    window.auditExternal={root:()=>runtimeState.session,external,loadCloud};\n    startBrowser();')
with sync_playwright() as pw:
 b=launch(pw,['--no-sandbox','--disable-dev-shm-usage']);p=b.new_page(viewport={'width':1280,'height':720});errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.on('dialog',lambda d:d.accept())
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''));p.evaluate('''()=>{const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';Object.defineProperty(document.querySelector('video'),'currentSrc',{get:()=>window.mediaURL});}''');p.add_script_tag(content=mock)
 p.evaluate('''()=>{const orig=GM_xmlhttpRequest;window.GM_xmlhttpRequest=o=>{if(!o.url.endsWith('/caption.srt'))return orig(o);const timer=setTimeout(()=>{const bytes=new TextEncoder().encode(window.badCloud?'not a subtitle':'1\\n00:00:00,000 --> 00:00:05,000\\nCloud');o.onload({status:200,response:bytes.buffer,finalUrl:o.url,responseHeaders:''});},window.cloudDelay||10);return{abort(){clearTimeout(timer);o.onabort?.()}}};}''')
 p.evaluate('''data=>document.querySelector('video').src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}))''',base64.b64encode(video).decode());p.add_script_tag(content=source)
 h=p.locator('#quark-subtitles-menu');h.wait_for();h.locator('.trigger').click()
 def check(v,label):assert v,label;print('PASS',label,flush=True)
 def upload(name,body):
  if not h.locator('.panel').is_visible():h.locator('.trigger').click()
  h.locator('.parent[data-kind=external]').hover()
  with p.expect_file_chooser() as fc:h.get_by_role('button',name='从本地导入…',exact=True).click()
  fc.value.set_files({'name':name,'mimeType':'text/plain','buffer':body.encode()});p.wait_for_timeout(220)
 good='1\n00:00:00,000 --> 00:00:05,000\nLocal'
 upload('good.srt',good);selected=p.evaluate('auditExternal.root().selection');check(p.evaluate('auditExternal.root().local.size')==1,'valid local stored')
 upload('bad.srt','invalid');check(p.evaluate('auditExternal.root().selection')==selected and p.evaluate('auditExternal.root().local.size')==1,'invalid local preserves selected track and is not retained')
 p.evaluate("window.badCloud=true;window.cloudDelay=500;void auditExternal.loadCloud(auditExternal.root(),{fid:'d'.repeat(32),file_name:'bad.srt'})");p.wait_for_timeout(100);check(p.evaluate('auditExternal.root().selection')==selected,'old track remains during cloud fetch');p.wait_for_function('auditExternal.root().cloudRetry');check(p.evaluate('auditExternal.root().selection')==selected and p.evaluate('auditExternal.root().cloud.size')==0,'bad cloud preserves current track and is not cached')
 p.evaluate("window.badCloud=false;window.cloudDelay=10;void auditExternal.loadCloud(auditExternal.root(),{fid:'d'.repeat(32),file_name:'valid.srt'})");p.wait_for_function('auditExternal.root().selection?.startsWith("cloud:")');check(p.evaluate('auditExternal.root().cloud.size')==1,'successful cloud activates and caches')
 # Fill the remaining count budget with small source files; use the same
 # renderer label so the fixture does not artificially create 30 text tracks.
 check(p.evaluate('''async good=>{const r=auditExternal.root(),bytes=new TextEncoder().encode(good);for(let i=0;i<31;i++)await auditExternal.external(r,'same.srt',bytes,'local:fill'+i);return r.local.size===32&&r.cloud.size===0}''',good),'old unused cloud entry evicted at count limit');
 check(p.evaluate('''async good=>{const r=auditExternal.root(),before=r.selection;try{await auditExternal.external(r,'limit.srt',new TextEncoder().encode(good),'local:overflow');return false}catch{return r.selection===before&&r.local.size===32}}''',good),'local file limit rejects without clearing selected track')
 if not h.locator('.panel').is_visible():h.locator('.trigger').click()
 h.get_by_role('button',name='字幕设置 ›',exact=True).click();h.get_by_role('button',name='存储与自动化 ›',exact=True).click();h.get_by_role('button',name=re.compile('清理未使用外挂字幕')).click();check(p.evaluate('auditExternal.root().local.size')==1,'storage cleanup preserves selected local source');check(not h.get_by_role('button',name=re.compile('清理未使用外挂字幕')).is_visible(),'cleanup hidden when only selected file remains');check(not errors,'no browser exceptions');b.close()
