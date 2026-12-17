from pathlib import Path
from hashlib import sha256
from base64 import b64encode
import re
from html.parser import HTMLParser

root=Path('dist')
markup=(root/'index.html').read_text()
def inline(pattern, opening, closing):
    global markup
    matches=list(re.finditer(pattern,markup))
    assert len(matches)==1
    match,=matches
    val=(root/match[1]).read_text()
    assert closing.lower() not in val.lower()
    markup=markup[:match.start()]+opening+val+closing+markup[match.end():]
    return "sha256-"+b64encode(sha256(val.encode()).digest()).decode()
js=inline(r'<script type="module" crossorigin src="(\./assets/[^"]+)"></script>','<script type="module">','</script>')
css=inline(r'<link rel="stylesheet" crossorigin href="(\./assets/[^"]+)">','<style>','</style>')
assert "script-src 'self'; style-src 'self'; connect-src 'none'" in markup
markup=markup.replace("script-src 'self'; style-src 'self'","script-src '"+js+"'; style-src '"+css+"'")
class Checker(HTMLParser):
    def handle_starttag(self, tag, attrs):
        assert not {k for k,v in attrs}&{'src','href'}
p=Path('breakout-practice-single.html')
p.write_text(markup)
Checker().feed(p.read_text())
print('PASS inline JS/CSS, matching CSP SHA256, no external HTML references, connect-src none')
print(sha256(p.read_bytes()).hexdigest(), p.resolve(), p.stat().st_size)
