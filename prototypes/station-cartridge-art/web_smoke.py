"""Responsive local art fixture, no live game controls."""
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[1]/'quality'/'browser-smoke'))
from chromedriver_fixture import eventually, run_fixture

def trial(browser, endpoint, width, height):
    browser.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=True)
    browser.api('/url',{'url':endpoint})
    eventually(lambda:browser.js('return [...document.querySelectorAll("figure img")].length===2 && [...document.querySelectorAll("figure img")].every(e=>e.complete&&e.naturalWidth>0);'))
    def verify():
        proof=browser.js('''return {
            titles:[...document.querySelectorAll('figure h3')].map(e=>e.textContent),
            controls:document.querySelectorAll('a,button,iframe,form,script').length,
            width:document.documentElement.scrollWidth,
            clientWidth:document.documentElement.clientWidth,
            styled:getComputedStyle(document.querySelector('figure img')).position==='absolute',
            visible:[...document.querySelectorAll('figure h3')].every(e=>{
                const r=e.getBoundingClientRect(),p=e.closest('figure').getBoundingClientRect();
                return r.left>=p.left&&r.right<=p.right&&r.top>=p.top&&r.bottom<=p.bottom&&r.width>0&&r.height>0&&getComputedStyle(e).color!=='rgba(0, 0, 0, 0)';
            }),
            sources:[...document.querySelectorAll('figure img')].map(e=>e.getAttribute('src'))
        };''')
        assert proof['titles']==['空席の券','空席の券'] and proof['controls']==0 and proof['visible'] and proof['width']==width and proof['clientWidth']==width and proof['styled'],proof
        assert len(set(proof['sources']))==1,proof
    verify()
    focal=browser.js("""return [...document.querySelectorAll('figure')].every(fig=>{
      const image=fig.querySelector('img'),r=image.getBoundingClientRect(),caption=fig.querySelector('figcaption').getBoundingClientRect();
      const style=getComputedStyle(image),parts=style.objectPosition.split(/ +/);
      const pos=parts.map(v=>parseFloat(v)/100);
      if(style.objectFit!=='cover'||!parts.every(v=>v.endsWith('%')))return false;
      const k=Math.max(r.width/image.naturalWidth,r.height/image.naturalHeight);
      const w=image.naturalWidth*k,h=image.naturalHeight*k;
      const left=r.left+(r.width-w)*pos[0],top=r.top+(r.height-h)*pos[1];
      return [[.46,.245],[.68,.39]].every(([u,v])=>{
        const x=left+w*u,y=top+h*v;
        return x>r.left&&x<r.right&&y>r.top&&y<caption.top;
      });
    });""")
    assert focal, 'boy and lantern focal centers must stay visible above caption'
    browser.js('for(const e of document.querySelectorAll("figure img"))e.src="./missing.webp";')
    eventually(lambda:browser.js('return [...document.querySelectorAll("figure img")].every(e=>e.complete&&e.naturalWidth===0);'))
    verify()
    print(f'{width}x{height}: both DOM titles fit, same cover, no play action, missing-image layout passed',flush=True)

if __name__=='__main__':
    run_fixture(ROOT,('index.html','station-cover.webp'),b'<figure',((320,700),(390,844),(820,1180),(820,390)),trial)
