from browser_fixtures import *
ass=r'''[Script Info]
Title: Render test
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,24,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,2,10,10,10,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:10.00,Default,,0,0,0,,{\move(10,10,100,100)\fad(100,200)\k20}繁體測試\NSecond line
'''
mock_ass=r'''()=>{
 window.assCalls=[];window.assBehavior='gmfallback';window.assAssets=[]; const oldFetch=window.fetch.bind(window); const data=u=>String(u).endsWith('.wasm')?new Uint8Array([0,97,115,109,1,0,0,0]):String(u).endsWith('.otf')?new Uint8Array([79,84,84,79]):new Uint8Array([1,2,3,4]); const oldGM=window.GM_xmlhttpRequest;window.GM_xmlhttpRequest=o=>{if(String(o.url).includes('libass-wasm')||String(o.url).includes('notofonts/noto-cjk')){if(window.assBehavior==='fetchfail'){queueMicrotask(()=>o.onerror());return{abort(){}};}assAssets.push({url:o.url,credentials:o.anonymous?'omit':'include'});queueMicrotask(()=>o.onload({status:200,response:data(o.url).buffer,finalUrl:o.url}));return{abort(){}};}return oldGM(o);};
 window.fetch=(u,o)=>{if(String(u).includes('libass-wasm')||String(u).includes('notofonts/noto-cjk')){assAssets.push({url:String(u),credentials:o.credentials});if(['fetchfail','gmfallback'].includes(window.assBehavior))return Promise.reject(new Error('mock blocked CDN'));return Promise.resolve(new Response(data(u)));}return oldFetch(u,o);};
 const oldAppend=document.head.append.bind(document.head);
 document.head.append=(...args)=>{if(args[0]?.tagName==='SCRIPT'&&args[0].src.includes('libass-wasm')){assAssets.push({url:args[0].src,crossOrigin:args[0].crossOrigin});queueMicrotask(()=>args[0].onload());return;}return oldAppend(...args);};
 window.SubtitlesOctopus=class {constructor(o){this.o=o;assCalls.push(['init',o.subContent,o.workerUrl,o.fallbackFont]);window.lastAss=this;setTimeout(()=>{if(window.assBehavior==='enginefail')o.onError(Error('mock worker fail'));else o.onReady();},window.assDelay||20)} resize(w,h,t,l){assCalls.push(['resize',w,h,t,l]);}setCurrentTime(t){assCalls.push(['time',t]);}dispose(){assCalls.push(['dispose']);}};
}'''