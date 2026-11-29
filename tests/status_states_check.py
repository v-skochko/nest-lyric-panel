"""Check accessible loading, not-found and problem-only diagnostics."""
import json, os, re, subprocess
from pathlib import Path
url=(Path(__file__).parent/'status_states.html').resolve().as_uri()
out=subprocess.run([os.environ['CHROME'],'--headless','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=1000','--dump-dom',url],check=True,capture_output=True,text=True).stdout
m=re.search(r'<pre id="result">(.*?)</pre>',out);assert m and m.group(1)!='waiting';r=json.loads(m.group(1))
assert r['searching'] and r['notFound'] and r['noDebug'] and '4.0' in r['problem'],r
print('Loading, missing lyrics and problem-only debug verified')
