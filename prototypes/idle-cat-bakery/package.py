from pathlib import Path
import re,hashlib,base64
text=Path('index.html').read_text()
script=re.search(r'<script type="module">([\s\S]*?)</script>',text)[1]
packed=re.sub(r'^export ','',Path('rules.mjs').read_text(),flags=re.M)+re.sub(r'^import .*?;\n','',script,flags=re.M)
style=re.search(r'<style>([\s\S]*?)</style>',text)[1]
def h(x): return 'sha256-'+base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()
csp=f"default-src 'none'; script-src '{h(packed)}'; style-src '{h(style)}'; connect-src 'none'; base-uri 'none'; form-action 'none'"
Path('single.html').write_text(text.replace(script,packed).replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="'+csp+'">',1))
