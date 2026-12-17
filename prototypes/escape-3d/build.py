from pathlib import Path
import hashlib,base64,re
s=Path('ui.html').read_text().replace('/* MODEL */',Path('model.mjs').read_text().replace('export ',''))
dig=lambda x:base64.b64encode(hashlib.sha256(x.encode()).digest()).decode()
js=re.search(r'<script type="module">(.*?)</script>',s,re.S).group(1)
style=re.search(r'<style>(.*?)</style>',s,re.S).group(1)
meta=f'''<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; script-src 'sha256-{dig(js)}'; style-src 'sha256-{dig(style)}'; base-uri 'none'; form-action 'none'">'''
s=s.replace('<html lang="ja">','<html lang="ja">'+meta)
Path('index.html').write_text(s)

