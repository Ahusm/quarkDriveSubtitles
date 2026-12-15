from browser_fixtures import *
# Actual Chromium XML parser, TextTrack and import UI; Quark network fixture.
text='''<?xml version="1.0"?><tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:frameRate="25"><body begin="1s" end="10s"><div begin="2s" dur="5s"><p begin="500ms" dur="2s"> Hello <span>world &amp; friends</span><br/>second line </p><p begin="00:00:03:00" end="9s">Later</p></div></body></tt>'''
source=source.replace('    startBrowser();','    window.auditTtml={parse:parseTtml,root:()=>runtimeState.session};\n    startBrowser();')
with sync_playwright() as pw:
 b=launch(pw,['--no-sandbox','--disable-dev-shm-usage']);p=b.new_page(viewport={'width':1280,'height':720});errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.set_content(html.replace('src="https://media.quark.cn/test.mp4"',''));p.evaluate('''()=>{const db=new Map([['qds-subtitle-style',JSON.stringify({autoMatch:false})]]);Object.defineProperty(window,'localStorage',{value:{getItem:k=>db.get(k)||null,setItem:(k,v)=>db.set(k,v)}});location.hash='/video/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';window.mediaURL='https://media.quark.cn/test.mp4';Object.defineProperty(document.querySelector('video'),'currentSrc',{get:()=>window.mediaURL});}''');p.add_script_tag(content=mock);p.evaluate('''data=>document.querySelector('video').src=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'}))''',base64.b64encode(video).decode());p.add_script_tag(content=source)
 h=p.locator('#quark-subtitles-menu');h.wait_for()
 def check(v,label):assert v,label;print('PASS',label,flush=True)
 expected=[{'start':3.5,'end':5.5,'text':'Hello world & friends\nsecond line'},{'start':6,'end':8,'text':'Later'}]
 check(p.evaluate('s=>auditTtml.parse(s)',text)==expected,'actual XML parser nested parallel times, clipping, entities and line breaks')
 for bad in [text.replace('<span>','<span begin="1s">'),text.replace('<div begin','<div timeContainer="seq" begin'),text.replace('ttp:frameRate="25"','ttp:timeBase="smpte"'),text.replace('</p>','</x>',1),'<!DOCTYPE tt [<!ENTITY x SYSTEM "https://example.invalid/a">]>'+text,text.replace('<span>','<image>').replace('</span>','</image>'),text.replace('<div begin','<div backgroundImage="image.png" begin')]:
  check(p.evaluate('s=>{try{auditTtml.parse(s);return false}catch{return true}}',bad),'reject unsupported or unsafe TTML variant')
 check(p.evaluate('s=>auditTtml.parse(s)[0].text',text.replace(' Hello <span>world &amp; friends</span>',' Hello&nbsp; <span> world   &amp; friends </span>'.replace('&nbsp;','&#160;')))=='Hello\u00a0 world & friends\nsecond line','TTML whitespace collapses only XML whitespace and retains nonbreaking space')
 h.locator('.trigger').click();h.locator('.parent[data-kind=external]').hover()
 with p.expect_file_chooser() as fc:h.get_by_role('button',name='从本地导入…',exact=True).click()
 fc.value.set_files({'name':'sample.ttml','mimeType':'application/xml','buffer':text.encode()});p.wait_for_function('auditTtml.root().selection?.startsWith("local:")')
 check(p.evaluate('Array.from(auditTtml.root().track.cues).map(c=>({start:c.startTime,end:c.endTime,text:c.text}))')==[dict(expected[0],text='Hello world &amp; friends\nsecond line'),expected[1]],'TTML local import reaches actual native cues')
 check(not errors,'no browser exceptions');b.close()
