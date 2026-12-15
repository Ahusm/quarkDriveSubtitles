from browser_fixtures import *
from export_fixture import mock
# Real UI and media parsing; in-memory transactional adapter substitutes for IDB
# on about:blank. Persistent reads are exercised across separate media sessions.
hooks='''
    const testData=new Map(),testCatalog=new Map();
    const store=(map,cat=false)=>({get:k=>map.get(k),getAll:()=>Array.from(map.values()),put:(v,k)=>map.set(cat?v.key:k,v),delete:k=>map.delete(k),clear:()=>map.clear()});
    idbReq=r=>Promise.resolve(r);
    diskRun=async(mode,fn)=>fn(store(testData),store(testCatalog,true));
    assetKey=async(fid,url)=>'fixture-'+fid;
    window.audit={data:testData,catalog:testCatalog,root:()=>runtimeState.session};
'''
source=source.replace('    startBrowser();',hooks+'\n    startBrowser();')
with sync_playwright() as pw:
 b=launch(pw,['--no-sandbox','--disable-dev-shm-usage']);p=b.new_page(viewport={'width':1280,'height':720});errs=[];downloads=[];p.on('pageerror',lambda e:errs.append(str(e)));p.on('download',lambda d:downloads.append(d.suggested_filename))
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
 p.evaluate('''()=>{const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';Object.defineProperty(document.querySelector('video'),'currentSrc',{get:()=>window.mediaURL});}''')
 p.add_script_tag(content=mock);p.evaluate('''data=>document.querySelector('video').src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}))''',base64.b64encode(video).decode());p.add_script_tag(content=source)
 h=p.locator('#quark-subtitles-menu');h.wait_for();h.locator('.trigger').click()
 def btn(s):return h.get_by_role('button',name=s,exact=True)
 def check(v,m):assert v,m;print('PASS',m,flush=True)
 def ranges():return p.evaluate('calls.filter(x=>x.range).length')
 def wait_result(prefix):p.wait_for_function('x=>document.querySelector("#quark-subtitles-menu").shadowRoot.querySelector("[data-cache-status]")?.textContent.startsWith(x)',arg=prefix,timeout=10000)
 btn('字幕工具 ›').click();btn('预缓存字幕 ›').click();rows=h.locator('[data-cache-action]');rows.first.wait_for();check(rows.count()==2,'metadata renders both prefetch choices without selecting a track')
 before=ranges();rows.first.click();wait_result('预缓存完成');check(ranges()>before,'cold prefetch requests raw samples');check(not downloads,'prefetch does not create a download');check(p.evaluate('!audit.root().selection&&!audit.root().secondary.selection'),'prefetch does not change either selected track')
 p.wait_for_function('()=>document.querySelector("#quark-subtitles-menu").shadowRoot.querySelector("[data-cache-track]")?.textContent==="已缓存"',timeout=12000);check(True,'persistent coverage reaches complete')
 before=ranges();rows.first.click();wait_result('预缓存完成');check(ranges()==before,'repeat prefetch reuses samples')
 p.evaluate('window.requestDelay=1200');rows.nth(1).click();p.wait_for_timeout(100);btn('取消缓存').click();wait_result('缓存已取消');check(rows.nth(1).is_enabled(),'cancel releases shared job and enables retry');check(not downloads,'cancel never downloads a file')
 p.evaluate('window.requestDelay=5');btn('‹ 预缓存字幕').click();btn('导出字幕 ›').click();before=ranges();h.locator('[data-export-track-id]').first.click();p.wait_for_function('()=>document.querySelector("#quark-subtitles-menu").shadowRoot.querySelector("[data-export-status]")?.textContent.startsWith("已导出")');check(ranges()==before and len(downloads)==1,'prefetched track exports without media requests')
 btn('‹ 导出字幕').click();btn('‹ 字幕工具').click();before=ranges();h.locator('.parent[data-kind=embedded]').hover();h.locator('[data-track-id]').first.click();p.wait_for_function('document.querySelector("video").textTracks[0]?.cues.length>0');check(ranges()==before,'prefetched track plays without media requests')
 check(not errs,'no browser exceptions');b.close()
