"""Build a standalone breakout cassette from the two existing offline builds."""
import argparse, base64, hashlib, json, re
from pathlib import Path

parser=argparse.ArgumentParser(description=__doc__)
for name in ('practice','stages','out'):
    parser.add_argument(name,type=Path)
args=parser.parse_args()
if args.out.exists():
    parser.error("output must not exist")
documents=[p.read_text() for p in (args.practice,args.stages)]
script="""const docs=__DOCS__;
const menu=document.querySelector('#menu'), back=document.querySelector('#back'), stage=document.querySelector('#stage');
let active=null, trigger=null, url=null;
function close(focus) {
  active?.remove(); active=null;
  if (url) URL.revokeObjectURL(url);
  url=null;
  back.hidden=true; menu.hidden=false;
  if (focus) trigger?.focus();
}
for (const button of menu.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    if (active) return;
    trigger=button;
    const frame=document.createElement('iframe');
    frame.title=button.textContent;
    frame.setAttribute('sandbox','allow-scripts');
    frame.referrerPolicy='no-referrer';
    url=URL.createObjectURL(new Blob([docs[Number(button.dataset.mode)]],{type:'text/html;charset=UTF-8'}));
    frame.src=url;
    active=frame; stage.append(frame);
    menu.hidden=true; back.hidden=false; back.focus();
  });
}
back.addEventListener('click', () => close(true));
addEventListener('pagehide', () => close(false));
"""
script=script.replace('__DOCS__',json.dumps(documents,ensure_ascii=True).replace('<',r'\u003c').replace('>',r'\u003e'))
style="""body{margin:0;font:1rem system-ui;color:#effbff;background:#10213b}
main{max-width:50rem;margin:auto;padding:1rem}
button{min-height:44px;padding:.65rem 1rem;margin:.25rem;background:#aee6f4;color:#0a1e33;border:1px solid #233a5b;border-radius:.55rem;font:inherit}
button:focus-visible{outline:3px solid #ffd877}
iframe{display:block;width:100%;height:calc(100dvh - 6rem);border:0}
"""
def hashes(texts):
    return ' '.join("'sha256-"+base64.b64encode(hashlib.sha256(t.encode()).digest()).decode()+"'" for t in texts)
offscripts=[]; offstyles=[]
for document in documents:
    assert "connect-src 'none'" in document and not re.search(r'<(?:script|link|iframe)\b[^>]+(?:src|href)\s*=',document,re.I)
    offscripts+=re.findall(r'<script\b[^>]*>(.*?)</script>',document,re.S|re.I)
    offstyles+=re.findall(r'<style\b[^>]*>(.*?)</style>',document,re.S|re.I)
csp=f"default-src 'none'; frame-src blob:; img-src data:; media-src data: blob:; connect-src 'none'; script-src {hashes([script,*offscripts])}; style-src {hashes([style,*offstyles])}; base-uri 'none'; form-action 'none'"
args.out.write_text(f'''<!doctype html><html lang="ja"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="{csp}"><title>ブロック崩し</title><style>{style}</style><main><section id="menu"><h1>ブロック崩し</h1><p>遊び方を選ぼう。</p><button type="button" data-mode="0">練習で遊ぶ</button><button type="button" data-mode="1">ステージ攻略</button></section><button type="button" id="back" hidden>← タイトルに戻る</button><div id="stage"></div></main><script>{script}</script></html>''')
