"""Exercise balanced wrapping on real browser layout."""
import json, os, re, subprocess
from pathlib import Path
url=(Path(__file__).parent/'balanced_wrap_test.html').resolve().as_uri()
out=subprocess.run([os.environ['CHROME'],'--headless','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=1000','--dump-dom',url],check=True,capture_output=True,text=True).stdout
m=re.search(r'<pre id="result">(.*?)</pre>',out); assert m and m.group(1)!='waiting'
r=json.loads(m.group(1)); assert ' '.join(r['rows'])=='alpha bravo charlie delta echo',r
assert len(r['rows'])==2 and abs(len(r['rows'][0])-len(r['rows'][1]))<=8,r
assert r['long'][0]=='supercalifragilisticexpialidocious',r
assert len(r['wide'])>=2 and all(len(line)<=40 for line in r['wide']),r
print('Balanced wrapping, long words and wide layout verified')
