/* global window */
export const grade=z=>.38-.085*z;
export function yard(canvas){
 const gl=canvas.getContext('webgl',{alpha:false});if(!gl)return null;
 function shader(type,source){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('WebGL shader');return s;}
 const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,'attribute vec4 cp;attribute vec3 color;varying vec3 hue;void main(){gl_Position=cp;hue=color;}'));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 hue;void main(){gl_FragColor=vec4(hue,1.);}'));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('WebGL program');gl.useProgram(p);
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());for(const [k,n,d] of [['cp',4,0],['color',3,16]]){const loc=gl.getAttribLocation(p,k);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,28,d);}
 gl.enable(gl.DEPTH_TEST);gl.clearColor(.04,.09,.15,1);
 let aspect=1;
 const sides=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
 function clip(x,y,z){const v=y-3.2,d=7.7-z,w=d*.86-v*.51;return [x*1.43/aspect,(v*.86+d*.51)*1.43,w*1.02-.22,w];}
 function screen(o){const [x,y,,w]=clip(o.x,o.y??0,o.z);return {x:(x/w+1)*canvas.clientWidth/2,y:(1-y/w)*canvas.clientHeight/2};}
 function draw(f){
  const ratio=Math.min(window.devicePixelRatio||1,2),width=Math.max(1,Math.round(canvas.clientWidth*ratio)),height=Math.max(1,Math.round(canvas.clientHeight*ratio));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  aspect=width/height;gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const data=[];
  function box(x,y,z,w,h,d,color){const pts=Array.from({length:8},(_,i)=>clip(x+((i&1)?w:0),y+((i&2)?h:0),z+((i&4)?d:0)));sides.forEach((face,i)=>{const shade=[.72,.88,.5,1,.62,.8][i];for(const j of [0,1,2,0,2,3])data.push(...pts[face[j]],...color.map(c=>c*shade));});}

  for(let i=0;i<22;i++){
   const z=i*.2,y=grade(z);
   box(-1.6,y-.12,z,3.2,.10,.2,[.40,.37,.28]);
   for(const x of [-.43,.39])box(x,y,z,.04,.04,.2,[.68,.64,.52]);
   box(-.6,y-.01,z,.12,.022,.08,[.55,.36,.22]);
  }
  for(const z of [2.6,3.02])box(-.63,grade(z)+.02,z,.96,.02,.05,[.91,.82,.48]);
  box(-.63,grade(4.28),4.28,1.26,.18,.15,[.63,.37,.22]);
  box(-1.6,.15,4.85,3.2,1.55,.15,[.28,.42,.47]);
  box(-1.1,.45,4.65,.8,.75,.2,[.78,.56,.27]);
  const z=f.z,y=grade(z);
  box(-.33,y+.18,z-.3,.66,.34,.6,[.56,.39,.26]);
  box(-.29,y+.51,z-.25,.58,.05,.50,[.78,.61,.40]);
  for(const x of [-.41,.33])for(const dz of [-.19,.19]){
   box(x,y+.015,z+dz-.14,.11,.28,.28,[.17,.21,.23]);
   box(x-.015,y+.13+.10*Math.cos(f.angle),z+dz+.10*Math.sin(f.angle),.14,.035,.035,[.94,.72,.36]);
  }
  box(-.10,y+.48,z-.06,.18,.14,.055,[.21,.24,.28]);
  box(-.07,y+.59,z-.06,.12,.07,.07,[.93,.81,.48]);
  if(f.phase==='latched')box(-.19,y+.23,z-.35,.38,.06,.08,[.92,.73,.34]);
  if(f.reward){box(-.15,y+.65,z-.07,.30,.28,.25,[.88,.77,.52]);box(-.11,y+.91,z-.04,.22,.15,.2,[.98,.87,.65]);}
  const px=f.player.x,pz=f.player.z,py=grade(pz);
  box(px-.13,py+.02,pz-.12,.26,.42,.24,[.36,.60,.78]);
  box(px-.10,py+.44,pz-.10,.20,.20,.20,[.95,.77,.59]);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/7);if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('WebGL draw');
 }
 return {draw,screen};
}
