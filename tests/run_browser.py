"""Run the browser regression suites in separate processes (mock Quark + mock libass WASM)."""
from pathlib import Path
import concurrent.futures
import subprocess
import sys
import os

ROOT=Path(__file__).resolve().parent
TESTS=['regression','export_browser','navigation','dual_ass','clock','cloud_restore','scale_browser','edge_browser','prefetch_browser','cache_clear_browser','font_browser','wvtt_browser','ttml_browser','external_cache_browser','range_browser']

def run(name):
    try:
        p=subprocess.run([sys.executable,str(ROOT/(name+'.py'))],cwd=ROOT,capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=180)
        return name,p.returncode,p.stdout+p.stderr
    except subprocess.TimeoutExpired as e:
        return name,124,str(e)

if __name__=='__main__':
    workers=max(1,int(os.environ.get('QDS_BROWSER_WORKERS','2')))
    failures=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for name,code,log in pool.map(run,TESTS):
            print(f'\n--- {name} (exit {code}) ---\n{log}',flush=True)
            if code:failures.append(name)
    print(f'{len(TESTS)-len(failures)}/{len(TESTS)} browser suites passed.',flush=True)
    if failures:sys.exit(1)
