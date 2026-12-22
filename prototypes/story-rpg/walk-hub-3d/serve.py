"""Fixed loopback-only trial server. Distinct ephemeral origins; no public assets/routes."""
from contextlib import ExitStack,contextmanager
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import json
from pathlib import Path
import sys
from threading import Thread,Event
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[2]/'quality'/'browser-smoke'))
from chromedriver_fixture import fixture_paths
HOST_FILES=('index.html','model.mjs','scene.mjs','play.mjs','receipt.mjs')
CHILDREN={
 'clock':('clock-3d',('index.html','clock.mjs','play.mjs','room.mjs')),
 'warehouse':('warehouse-3d',('index.html','model.mjs','scene.mjs')),
 'tilt':('tilt-3d',('index.html','model.mjs','scene.mjs')),
 'ferry':('ferry-arrival-3d',('index.html','model.mjs','scene.mjs','play.mjs')),
}

@contextmanager
def servers(fail=None,probe=False):
    if fail is not None and fail not in CHILDREN:
        raise ValueError('Invalid fixture failure selector')
    with ExitStack() as stack:
        live={}
        def bind(key):
            class Handler(BaseHTTPRequestHandler):
                def log_message(self,*_): pass
                def do_GET(self):
                    origin,files,policy=live[key]
                    if self.headers.get('Host')!=origin.removeprefix('http://'):
                        self.send_error(421);return
                    if self.path not in files:
                        self.send_error(404);return
                    data,content_type=files[self.path]
                    self.send_response(200)
                    self.send_header('Content-Type',content_type)
                    self.send_header('X-Content-Type-Options','nosniff')
                    self.send_header('Content-Security-Policy',policy)
                    self.send_header('Content-Length',str(len(data)))
                    self.send_header('Cache-Control','no-store')
                    self.end_headers();self.wfile.write(data)
            s=stack.enter_context(ThreadingHTTPServer(('127.0.0.1',0),Handler))
            return s,f'http://127.0.0.1:{s.server_port}'
        def inventory(root,files,prefix):
            root,_=fixture_paths(root,files)
            values={prefix+f:((root/f).read_bytes(),'text/html; charset=utf-8' if f.endswith('.html') else 'text/javascript; charset=utf-8') for f in files}
            values[prefix]=values[prefix+'index.html'];return values
        host,h=bind('hub');all_servers=[host];urls={}
        common="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'"
        for key,(folder,files) in CHILDREN.items():
            server,origin=bind(key);all_servers.append(server);prefix=f'/{key}/';urls[key]=origin+prefix
            values=inventory((ROOT.parents[1] if key=='tilt' else ROOT.parent)/folder,files,prefix)
            if key in {'clock','warehouse','ferry'}:
                bridge={'clock':'clock-bridge.mjs','warehouse':'warehouse-bridge.mjs','ferry':'ferry-bridge.mjs'}[key]
                checked,_=fixture_paths(ROOT,('index.html',bridge,'receipt.mjs'))
                page,typ=values[prefix]
                if key=='ferry':
                    assert page.count(b'<main>')==1
                    page=page.replace(b'<main>',b'<main data-hub-gated>')
                assert page.count(b'</html>')==1
                changed=page.replace(b'</html>',b'<script type="module" src="./hub-bridge.mjs"></script></html>')
                values[prefix]=values[prefix+'index.html']=(changed,typ)
                js='text/javascript; charset=utf-8'
                values[prefix+'hub-bridge.mjs']=((checked/bridge).read_bytes(),js)
                values[prefix+'receipt.mjs']=((checked/'receipt.mjs').read_bytes(),js)
                parent='export default '+json.dumps(h)+';'
                if probe:
                    parent+='window.addEventListener("message",e=>{if(e.origin==='+json.dumps(h)+'&&e.source===window.parent&&["clock-init","dispatch-init","ferry-init"].includes(e.data?.kind))window.__clockInit=e.data;});'
                values[prefix+'hub-parent.mjs']=(parent.encode(),js)
            if fail==key: values.pop(prefix)
            live[key]=(origin,values,f"{common}; frame-ancestors {h}")
        allow=' '.join(f'{u.scheme}://{u.netloc}' for u in map(urlsplit,urls.values()))
        values=inventory(ROOT,HOST_FILES,'/')
        values['/fixture-config.mjs']=(('export default '+json.dumps(urls,sort_keys=True)+';').encode(),'text/javascript; charset=utf-8')
        live['hub']=(h,values,f"{common}; frame-src {allow}; frame-ancestors 'none'")
        for server in all_servers:
            thread=Thread(target=server.serve_forever,daemon=True);thread.start()
            stack.callback(thread.join,3);stack.callback(server.shutdown)
        yield h+'/',urls

if __name__=='__main__':
    with servers() as (entry, _):
        print(entry,flush=True)
        try: Event().wait()
        except KeyboardInterrupt: pass
