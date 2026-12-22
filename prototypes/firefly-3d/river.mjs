/* global window */
export function river(canvas){
 const gl=canvas.getContext('webgl',{alpha:false});if(!gl)return null;
 function shader(type,source){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('WebGL shader');return s;}
 const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,'attribute vec4 cp;attribute vec3 color;varying vec3 hue;void main(){gl_Position=cp;hue=color;}'));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 hue;void main(){gl_FragColor=vec4(hue,1.);}'));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('WebGL program');gl.useProgram(p);
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());for(const [k,n,d] of [['cp',4,0],['color',3,16]]){const loc=gl.getAttribLocation(p,k);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,28,d);}
 gl.enable(gl.DEPTH_TEST);gl.clearColor(.04,.09,.15,1);
 let aspect=1,camera=2.2;
 const sides=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
 function clip(x,y,z){const v=y-2.7,d=5.2-z,w=d*.9-v*.435;return [(x-camera)*1.4/aspect,(v*.9+d*.435)*1.4,w*1.02-.20,w];}
 function screen(o){const [x,y,,w]=clip(o.x,o.y??0,o.z);return {x:(x/w+1)*canvas.clientWidth/2,y:(1-y/w)*canvas.clientHeight/2};}
 function draw(f){
  const ratio=Math.min(window.devicePixelRatio||1,2),width=Math.max(1,Math.round(canvas.clientWidth*ratio)),height=Math.max(1,Math.round(canvas.clientHeight*ratio));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  aspect=width/height;camera=2.2+(f.player.x-2.2)*.3;gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const data=[];
  function box(x,y,z,w,h,d,color){const pts=Array.from({length:8},(_,i)=>clip(x+((i&1)?w:0),y+((i&2)?h:0),z+((i&4)?d:0)));sides.forEach((face,i)=>{const shade=[.72,.88,.5,1,.62,.8][i];for(const j of [0,1,2,0,2,3])data.push(...pts[face[j]],...color.map(c=>c*shade));});}
  box(-2,-.1,-2,9,.1,5.6,[.12,.33,.27]);box(-2,-.04,-2,9,.04,2.3,[.12,.35,.52]);
  for(let i=0;i<9;i++)box(i*.7-.6,.012,.08+(i%3)*.08,.37,.012,.026,[.43,.62,.73]);
  for(let i=0;i<13;i++)box(i*.39-.2,0,.35+(i%3)*.12,.04,.13+(i%5)*.045,.06,[.29,.46,.28]);
  const [sx,sz]=[f.stone.x,f.stone.z];box(sx-.20,.02,sz-.16,.4,.19,.33,[.52,.56,.67]);box(sx-.10,.2,sz-.09,.2,.055,.15,[.86,.88,.67]);
  if(f.hold!==null||f.stripe){box(sx-.11,.23,sz-.11,.22,.22,.22,[1,.77,.36]);box(sx-.13,.44,sz-.13,.26,.058,.26,[.51,.27,.20]);}
  if(f.hold>=2200||f.stripe){for(let i=0;i<4;i++)box(sx-.26+i*.15,.55,sz-.10,.065,.047,.16,[.95,.87,.51]);}
  f.bugs.forEach(({x,y,z},id)=>{if(f.caught.includes(id))return;box(x-.046,y,z-.033,.092,.078,.066,[1,.96,.56]);box(x-.065,y+.035,z-.020,.13,.013,.04,[.81,.91,.65]);});
  box(f.player.x-.12,.08,f.player.z-.087,.24,.32,.17,[.31,.66,.76]);box(f.player.x-.08,.40,f.player.z-.065,.16,.15,.13,[.96,.79,.58]);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/7);if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('WebGL draw');
 }
 return {draw,screen};
}
