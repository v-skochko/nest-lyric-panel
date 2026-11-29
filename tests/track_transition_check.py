"""An older lookup must never overwrite the current track."""
import json
import os
import re
import subprocess
from pathlib import Path

url = (Path(__file__).parent / 'track_transition.html').resolve().as_uri()
out = subprocess.run([os.environ['CHROME'], '--headless', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files', '--virtual-time-budget=1000', '--dump-dom', url], check=True, capture_output=True, text=True).stdout
match = re.search(r'<pre id="result">(.*?)</pre>', out)
assert match and match.group(1) != 'waiting', out
result = json.loads(match.group(1))
assert result['searching'] and result['albumDidNotRestart'] and result['text'] and not result['stale'], result
print('Track transition rejects stale lyric responses')
