"""Shared transactional storage adapter in Chromium; no actual IndexedDB or Quark network."""
from browser_fixtures import *
source=source.replace('    startBrowser();','    window.audit={diskFence,diskStats,diskGet,diskPut,diskClear,windowKey,diskCoverage};')
with sync_playwright() as pw:
 b=launch(pw,['--no-sandbox','--disable-dev-shm-usage']);c=b.new_context()
 a=c.new_page();a.set_content('<html></html>')
 # Two independent script instances, sharing a single transaction adapter.
 adapter="""const db=window.sharedDB??= {data:new Map(),cat:new Map(),tail:Promise.resolve()};
 const store=(map,cat=false)=>({get:k=>map.get(k),getAll:()=>[...map.values()],put:(v,k)=>map.set(cat?v.key:k,v),delete:k=>map.delete(k),clear:()=>map.clear()});
 idbReq=r=>Promise.resolve(r);diskRun=(mode,fn)=>{const op=db.tail.then(()=>fn(store(db.data),store(db.cat,true)));db.tail=op.catch(()=>{});return op;};
 """
 # Distinct closures in one page simulate tab-local epochs. The adapter is shared.
 a.add_script_tag(content=source.replace('    window.audit=',adapter+'    window.audit='));a.evaluate('window.firstAudit=audit');a.add_script_tag(content=source.replace('    window.audit=',adapter+'    window.audit='));other=a
 def js(p,body,first=False):return p.evaluate('async()=>{const x='+('firstAudit' if first else 'audit')+',A="a".repeat(64),B="b".repeat(64),k=(a,t)=>x.windowKey(a,t,0);'+body+'}')
 assert js(a,'return await x.diskPut(k(A,1),[["1:2","hello"]],300) && await x.diskPut(k(A,2),[["3:4","world"]],400) && await x.diskPut(k(B,1),[["1:2",""]],500)');print('PASS writes legacy keys into simulated transactional storage')
 assert js(other,'window.oldFence=await x.diskFence();return oldFence===0');print('PASS shared generation visible in second tab')
 assert js(a,'return await x.diskClear()',True);assert js(other,'return (await x.diskStats()).count===0&&await x.diskFence()===1');print('PASS global clear removes all cache entries and advances shared generation')
 assert js(other,'return !(await x.diskPut(k(A,1),[["1:2","stale"]],300,undefined,oldFence))&&!(await x.diskPut(k(B,1),[["1:2","stale"]],300,undefined,oldFence))');print('PASS stale cross-tab writes rejected for every asset')
 assert js(other,'return await x.diskPut(k(A,1),[["1:2","fresh"]],300,undefined,await x.diskFence())');print('PASS new generation may intentionally refill')
 assert js(other,'sharedDB.data.set("!deletion-generation",{seq:42,floor:40,changes:[{seq:42,asset:B,track:1}]});return await x.diskFence()===42&&(await x.diskGet(k(A,1)))[0][1]==="fresh"');print('PASS old scoped journal and cached samples remain readable')
 assert js(other,'return !(await x.diskPut(k(A,1),[["1:2","stale"]],300,undefined,41))');print('PASS old in-flight generation conservatively rejected')
 assert js(a,'return await x.diskClear()',True);assert js(other,'return (await x.diskStats()).count===0&&await x.diskFence()===43&&sharedDB.data.get("!deletion-generation")===43');print('PASS global clear compacts old journal to single generation')
 b.close()
