from pathlib import Path
from hashlib import sha256
from base64 import b64encode
import argparse
parser=argparse.ArgumentParser(description='Build from pinned local game assets; no downloads.')
parser.add_argument('asset_dir',type=Path)
parser.add_argument('output',type=Path)
args=parser.parse_args()
root=Path(__file__).resolve().parent
entries=dict(line.split()[::-1] for line in (root/'assets.sha256').read_text().splitlines())
names={'ready.webp','joy.webp','regret.webp','bgm.mp3','hit.mp3','point.mp3','finish.mp3'}
if entries.keys()!=names: raise ValueError('Invalid asset manifest')
assets={name:(args.asset_dir/name).read_bytes() for name in sorted(names)}
if any(sha256(data).hexdigest()!=entries[name] for name,data in assets.items()):
    raise ValueError('Asset hash mismatch')
src=(root/'source.html').read_text(encoding='utf-8')
def digest(tag):
    data=src.split('<'+tag+'>',1)[1].split('</'+tag+'>',1)[0]
    return 'sha256-'+b64encode(sha256(data.encode()).digest()).decode()
csp=f"default-src 'none'; connect-src 'none'; media-src data:; img-src data:; script-src '{digest('script')}'; style-src '{digest('style')}'; base-uri 'none'; form-action 'none'"
html=src.replace('%%CSP%%',csp)
for mood in ('ready','joy','regret'):
    data=assets[f'{mood}.webp']
    assert data[:4]==b'RIFF' and data[8:12]==b'WEBP' and len(data)<=512_000
    token=f'<img data-asset="kasemaru-{mood}"'
    assert html.count(token)==1
    uri='data:image/webp;base64,'+b64encode(data).decode('ascii')
    html=html.replace(token,token+f' src="{uri}"')
for name in ('bgm','hit','point','finish'):
    audio=assets[f'{name}.mp3']
    if not 0<len(audio)<=2_000_000: raise ValueError('Invalid sound length')
    id='bgm-track' if name=='bgm' else 'se-'+name
    html=html.replace(f'<audio id="{id}"',f'<audio id="{id}" src="data:audio/mpeg;base64,'+b64encode(audio).decode('ascii')+'"')
data=html.encode('utf-8')
if sha256(data).hexdigest()!='c0af7d4de57c83322b3b0f86524a99a97d95485dfff79aa55f112e0493e5e37d':
    raise ValueError('Output differs from reviewed game')
with args.output.open('xb') as out:
    out.write(data)
