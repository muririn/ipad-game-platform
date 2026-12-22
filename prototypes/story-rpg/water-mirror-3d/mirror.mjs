/* global window */
import {eye,target,decoy,emblem,reflection} from './model.mjs';
export function mirror(canvas){
 const gl=canvas.getContext('webgl',{alpha:false});if(!gl)return null;
 function shader(type,source){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('WebGL shader');return s;}
 const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,'attribute vec4 cp;attribute vec3 color;varying vec3 hue;void main(){gl_Position=cp;hue=color;}'));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 hue;void main(){gl_FragColor=vec4(hue,1.);}'));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('WebGL program');gl.useProgram(p);
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());for(const [k,n,d] of [['cp',4,0],['color',3,16]]){const loc=gl.getAttribLocation(p,k);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,28,d);}
 gl.enable(gl.DEPTH_TEST);gl.clearColor(.04,.09,.15,1);
 let aspect=1,current;
 const sides=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
 function clip(x,y,z){const [ex,ey,ez]=eye(current),sgn=current.away?-1:1,v=y-ey,d=(ez-z)*sgn,w=d*.9-v*.435;return [(x-ex)*sgn*1.4/aspect,(v*.9+d*.435)*1.4,w*1.02-.20,w];}
 function screen(o){const [x,y,,w]=clip(o.x,o.y??0,o.z);return {x:(x/w+1)*canvas.clientWidth/2,y:(1-y/w)*canvas.clientHeight/2};}
 function draw(f){
  const ratio=Math.min(window.devicePixelRatio||1,2),width=Math.max(1,Math.round(canvas.clientWidth*ratio)),height=Math.max(1,Math.round(canvas.clientHeight*ratio));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  aspect=width/height;current=f;gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const data=[];
  function box(x,y,z,w,h,d,color){const pts=Array.from({length:8},(_,i)=>clip(x+((i&1)?w:0),y+((i&2)?h:0),z+((i&4)?d:0)));sides.forEach((face,i)=>{const shade=[.72,.88,.5,1,.62,.8][i];for(const j of [0,1,2,0,2,3])data.push(...pts[face[j]],...color.map(c=>c*shade));});}

  box(-4,-.12,-5,8,.12,12,[.31,.35,.39]);
  box(-2,-.04,-3.8,4,.04,.8,[.38,.41,.44]);
  box(-2,0,-3.35,.10,2.58,.10,[.34,.30,.26]);box(1.9,0,-3.35,.1,2.58,.1,[.34,.30,.26]);
  box(-2,2.45,-3.5,4,.14,.65,[.30,.38,.42]);
  for(const [l,r,b,t] of [target,decoy])box(l,.008,b,r-l,.008,t-b,[.19,.46,.61]);
  for(const [x1,x2,y1,y2] of emblem)box(x1,y1,-3,x2-x1,y2-y1,.035,[.88,.77,.50]);
  for(const poly of reflection(f)){
   const pts=poly.map(([x,z])=>clip(x,.024,z));
   for(let i=1;i<pts.length-1;i++)for(const j of [0,i,i+1])data.push(...pts[j],.93,.79,.43);
  }
  if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
   for(const [l,r,b] of [target,decoy])box(l+.04,.018,b+.035,r-l-.08,.005,.012,[.47,.64,.72]);
  }
  for(const x of [-2.9,2.9])box(x,.35,1.8,.08,.7,.08,[.52,.41,.28]);
  box(-3.0,.98,1.8,.5,.1,.10,[.68,.51,.34]);box(2.5,.98,1.8,.5,.1,.1,[.68,.51,.34]);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/7);if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('WebGL draw');
 }
 return {draw,screen};
}
