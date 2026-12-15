from ass_fixture import *
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64, json
mock_ass=mock_ass.replace('new Uint8Array([1,2,3,4])',"new TextEncoder().encode('/* mock script */')").replace('setCurrentTime(t){assCalls.push([\'time\',t]);}',"setCurrentTime(t){this.time=t;assCalls.push(['time',t]);}setIsPaused(p,t){this.paused=p;assCalls.push(['pause',p,t]);}setRate(r){this.rate=r;assCalls.push(['rate',r]);}")
url='https://pan.quark.cn/qds-local-test'
with sync_playwright() as pw:
 b=launch(pw, args=['--no-sandbox','--disable-dev-shm-usage']);ctx=b.new_context(viewport={'width':1280,'height':720});p=ctx.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 ctx.route(url,lambda r:r.fulfill(status=200,content_type='text/html',body=html.replace('src="https://media.quark.cn/test.mp4"','')))
 def check(x,label):assert x,label;print('PASS',label,flush=True)
 def setup():
  p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''))
  p.evaluate("""()=>{const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false,assEffects:true})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';const v=document.querySelector('video');Object.defineProperty(v,'currentSrc',{get:()=>window.mediaURL});}""")
  p.add_script_tag(content=mock);p.evaluate(mock_ass);p.evaluate("""data=>{document.querySelector('video').src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}));}""",base64.b64encode(video).decode());p.add_script_tag(content=source);p.locator('#quark-subtitles-menu').wait_for()
 def upload():
  h=p.locator('#quark-subtitles-menu');h.locator('.trigger').click();h.locator('.parent[data-kind=external]').hover()
  with p.expect_file_chooser() as fc:h.get_by_role('button',name='从本地导入…',exact=True).click()
  fc.value.set_files({'name':'effect.ass','mimeType':'text/plain','buffer':ass.encode()});p.wait_for_function("()=>document.querySelector('.qds-ass-overlay')?.style.visibility==='visible'",timeout=8000)
 def records():return p.evaluate("""()=>new Promise((resolve,reject)=>{const q=indexedDB.open('qds-ass-assets-v1',1);q.onerror=()=>reject(q.error);q.onsuccess=()=>{const db=q.result,r=db.transaction('assets').objectStore('assets').getAll();r.onsuccess=()=>{resolve(r.result.map(x=>({url:x.url,size:x.blob.size,hash:x.hash})));db.close()};r.onerror=()=>reject(r.error)}})""")
 setup()
 upload();check(p.evaluate('assAssets.length')==8,'cold cache fetches four resources with fallback')
 p.evaluate("document.querySelector('video').currentTime=3");p.wait_for_timeout(100);check(abs(p.evaluate('lastAss.time')-3)<.05,'seek synchronizes renderer immediately')
 check(p.evaluate('lastAss.paused===true'),'paused media freezes renderer')
 p.evaluate("document.querySelector('video').playbackRate=2");p.wait_for_timeout(80);check(p.evaluate('lastAss.rate')==2,'2x rate passed to renderer')
 p.evaluate("document.querySelector('video').play()");p.wait_for_timeout(250);check(p.evaluate('lastAss.paused===false'),'play resumes renderer');check(p.evaluate('Math.abs(lastAss.time-document.querySelector(\'video\').currentTime)<0.2'),'renderer follows actual media clock at 2x')
 p.evaluate("document.querySelector('video').dispatchEvent(new Event('waiting'))");p.wait_for_timeout(80);check(p.evaluate('lastAss.paused===true'),'buffering freezes animation clock')
 p.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");p.wait_for_timeout(80);check(p.evaluate('lastAss.paused===false'),'playing event resumes animation clock')
 p.evaluate("document.querySelector('video').pause()");p.wait_for_timeout(100);check(p.evaluate('lastAss.paused===true'),'pause state synchronized')
 # Real fullscreen transition using a trusted click; full-screen wrapper contains video and overlay.
 p.evaluate("""()=>{const outer=document.createElement('div');outer.id='outer';outer.style.cssText='width:100vw;height:100vh;position:relative';const player=document.querySelector('.video-js');player.before(outer);outer.append(player);const btn=document.createElement('button');btn.id='fs';btn.textContent='fullscreen';btn.style.cssText='position:fixed;top:0;left:0;z-index:99999';btn.onclick=()=>outer.requestFullscreen();outer.append(btn)}""")
 p.locator('#fs').click();p.wait_for_function("document.fullscreenElement?.id==='outer'");p.wait_for_timeout(200);check(p.locator('.qds-ass-overlay').evaluate('e=>e.parentElement.id')=='outer','fullscreen moves overlay into fullscreen ancestor')
 check(p.locator('.qds-ass-overlay').evaluate('e=>e.getBoundingClientRect().width')>0,'fullscreen canvas remains visible')
 p.evaluate('document.exitFullscreen()');p.wait_for_function('!document.fullscreenElement');p.wait_for_timeout(200);check(p.locator('.qds-ass-overlay').evaluate("e=>e.parentElement.classList.contains('video-js')"),'exit fullscreen restores overlay parent')
 # Browser refuses a second native fullscreen request in this headless setup;
 # exercise the video-only fullscreen and PiP branch with a simulated event.
 p.evaluate("""()=>{const v=document.querySelector('video');Object.defineProperty(document,'fullscreenElement',{configurable:true,get:()=>v});document.dispatchEvent(new Event('fullscreenchange'))}""");p.wait_for_timeout(250);check(p.locator('.qds-ass-overlay').count()==0 and p.evaluate("[...document.querySelector('video').textTracks].some(t=>t.mode==='showing')"),'direct video fullscreen event falls back to native track')
 p.evaluate("delete document.fullscreenElement;document.dispatchEvent(new Event('fullscreenchange'))");p.wait_for_function("()=>document.querySelector('.qds-ass-overlay')?.style.visibility==='visible'",timeout=8000);check(True,'exit video-only fullscreen event resumes effects')
 p.evaluate("""()=>{const v=document.querySelector('video');Object.defineProperty(document,'pictureInPictureElement',{configurable:true,get:()=>v});v.dispatchEvent(new Event('enterpictureinpicture'))}""");p.wait_for_timeout(250);check(p.locator('.qds-ass-overlay').count()==0,'PiP event falls back to native track')
 p.evaluate("delete document.pictureInPictureElement;document.querySelector('video').dispatchEvent(new Event('leavepictureinpicture'))");p.wait_for_function("()=>document.querySelector('.qds-ass-overlay')?.style.visibility==='visible'",timeout=8000);check(True,'exit PiP event resumes effects')
 check(not errors,'no unhandled browser errors');b.close()
