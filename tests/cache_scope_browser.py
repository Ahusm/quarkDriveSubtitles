"""Shared transactional storage adapter in Chromium; no actual IndexedDB or Quark network."""
from browser_fixtures import *
source=source.replace('    startBrowser();','    window.audit={diskFence,diskScopes,diskDeleteScope,diskGet,diskPut,diskClear,windowKey,diskCoverage};')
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
 assert js(a,'return await x.diskDeleteScope(A,1)',True);assert js(other,'return (await x.diskGet(k(A,1)))===null && (await x.diskGet(k(A,2)))!==null && (await x.diskGet(k(B,1)))!==null');print('PASS track deletion preserves unrelated tracks and assets')
 assert js(other,'return !(await x.diskPut(k(A,1),[["1:2","stale"]],300,undefined,oldFence))');print('PASS stale cross-tab writes rejected transactionally')
 assert js(other,'return await x.diskPut(k(B,1),[["1:2",""]],500,undefined,oldFence)');print('PASS unrelated outstanding write survives scoped deletion')
 assert js(other,'return await x.diskPut(k(A,1),[["1:2","fresh"]],300,undefined,await x.diskFence())');print('PASS new generation may intentionally refill')
 assert js(a,'return await x.diskDeleteScope(A)',True);assert js(other,'const s=await x.diskScopes();return s.length===1&&s[0].asset===B&&s[0].bytes>0&&s[0].tracks[0].windows===1');print('PASS media deletion and scope accounting')
 other.add_script_tag(content=source.replace('    window.audit=',adapter+'    window.audit='));assert js(other,'return await x.diskFence()===2&&(await x.diskGet(k(B,1)))[0][1]===""');print('PASS new instance preserves generation and empty sample')
 assert js(a,'return await x.diskClear()',True);assert js(other,'return (await x.diskScopes()).length===0&&await x.diskFence()===3');print('PASS full clear keeps fence but removes catalog data')
 assert js(a,'const fence=await x.diskFence();for(let i=0;i<257;i++)await x.diskDeleteScope(A,1);return sharedDB.data.get("!deletion-generation").changes.length===256 && !(await x.diskPut(k(B,1),[["1:2","old"]],300,undefined,fence));');print('PASS bounded deletion journal conservatively rejects excessively old writer')
 b.close()
