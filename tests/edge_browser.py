from browser_fixtures import *
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64
# Only test hooks and storage adapter substituted; actual playback/cache generation,
# parsing, UI and rendering functions remain unchanged.
hooks='''
    const testData=new Map(),testCatalog=new Map();
    const store=(map,cat=false)=>({get:k=>map.get(k),getAll:()=>Array.from(map.values()),put:(v,k)=>map.set(cat?v.key:k,v),delete:k=>map.delete(k),clear:()=>map.clear()});
    idbReq=r=>Promise.resolve(r);
    diskRun=async(mode,fn)=>fn(store(testData),store(testCatalog,true));
    assetKey=async()=> 'a'.repeat(64);
    window.audit={data:testData,catalog:testCatalog,root:()=>runtimeState.session,epoch:()=>diskEpoch,clear:diskClear,put:diskPut,status:msg=>status(runtimeState.session,msg),load:()=>loadWindow(runtimeState.session,true),activate:()=>embedded(runtimeState.session,runtimeState.session.meta.tracks[0].id)};
'''
assert source.count('    startBrowser();')==1
source=source.replace('    startBrowser();',hooks+'\n    startBrowser();')
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox','--disable-dev-shm-usage']);p=b.new_page(viewport={'width':1280,'height':720});errs=[];p.on('pageerror',lambda e:errs.append(str(e)))
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
 p.evaluate('''()=>{const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';Object.defineProperty(document.querySelector('video'),'currentSrc',{get:()=>window.mediaURL});}''')
 p.add_script_tag(content=mock);p.evaluate('''data=>document.querySelector('video').src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}))''',base64.b64encode(video).decode());p.add_script_tag(content=source)
 h=p.locator('#quark-subtitles-menu');h.wait_for();h.locator('.trigger').click()
 def check(v,msg):assert v,msg;print('PASS',msg,flush=True)
 def button(label):return h.get_by_role('button',name=label,exact=True)
 p.wait_for_function('audit.root().meta?.tracks.length===2')
 h.locator('.parent[data-kind=embedded]').hover();h.locator('[data-track-id]').first.click()
 p.wait_for_function('audit.root().ready.has(0)&&audit.root().ready.has(1)');p.wait_for_function('[...audit.data.keys()].some(k=>k.endsWith(":window:0"))');check(True,'playback initially populates fake persistent cache')
 button('字幕工具 ›').click();button('按视频及轨道管理缓存 ›').click();p.on('dialog',lambda d:d.accept());button('清空字幕缓存').click();p.wait_for_function('audit.catalog.size===0');check(p.evaluate('audit.root().diskAsset')=='a'*64,'clearing does not discard immutable media cache identity')
 check(p.evaluate('document.querySelector("video").textTracks[0].cues.length>0'),'clear leaves visible cues intact')
 check(p.evaluate('''async()=>!(await audit.put('old',new ArrayBuffer(1),1,audit.epoch()-1))'''),'old epoch cannot write after clear')
 button('‹ 缓存管理').click();button('‹ 字幕工具').click();button('字幕设置 ›').click();button('高级样式 ›').click();h.get_by_label('描边粗细',exact=True).evaluate('e=>{window.oldSlider=e}');p.evaluate('audit.status("后台字幕加载完成")');check(p.evaluate('oldSlider.isConnected'),'background status does not replace active editor')
 # Selecting same track from memory creates new windows. It must persist cache entries
 # even though all raw samples were previously downloaded before clearing.
 p.evaluate('async()=>{await audit.activate()}');p.wait_for_function('[...audit.data.keys()].some(k=>k.endsWith(":window:0"))');check(True,'cached RAM samples are written to new disk generation on next playback load')
 check(p.evaluate('oldSlider.isConnected'),'async subtitle activation preserves advanced editor controls')
 # Verify new management UI, scoped deletion, and preserved active cues.
 button('‹ 高级样式').click();button('‹ 字幕设置').click();button('字幕工具 ›').click()
 p.evaluate('async()=>await audit.put("b".repeat(64)+":track:42:window:0",[["1:2",""]],300)')
 button('按视频及轨道管理缓存 ›').click()
 selected=h.locator('[data-cache-delete-track][data-cache-asset="'+'a'*64+'"]');selected.first.wait_for()
 check(h.locator('[data-cache-track]').count()>=1,'management page shows current track coverage')
 selected.first.click();selected.first.wait_for(state='detached')
 check(p.evaluate('audit.catalog.has("b".repeat(64)+":track:42:window:0")'),'scoped UI deletion preserves other video');p.wait_for_function('()=>document.querySelector("#quark-subtitles-menu").shadowRoot.querySelector(".cache-size").textContent!=="读取中…"');check(h.locator('.cache-size').first.is_visible(),'cache total remains visible after scoped deletion')
 check(p.evaluate('document.querySelector("video").textTracks[0].cues.length>0'),'scoped UI deletion preserves loaded subtitles')
 check(not errs,'no browser exceptions');b.close()
