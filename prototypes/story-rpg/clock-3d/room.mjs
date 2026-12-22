export function room(canvas){
 const gl=canvas.getContext('webgl',{alpha:false}); if(!gl)return null;
 const make=(type,code)=>{const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('3D shader creation failed');return s;};
 const p=gl.createProgram();gl.attachShader(p,make(gl.VERTEX_SHADER,'attribute vec4 clip;attribute vec3 rgb;varying vec3 paint;void main(){gl_Position=clip;paint=rgb;}'));gl.attachShader(p,make(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 paint;void main(){gl_FragColor=vec4(paint,1.);}'));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('3D program creation failed');gl.useProgram(p);
 const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
 for(const [key,n,offset] of [['clip',4,0],['rgb',3,16]]){const loc=gl.getAttribLocation(p,key);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,28,offset);}
 gl.enable(gl.DEPTH_TEST);gl.clearColor(.16,.15,.19,1);
 const faces=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
 let camera=2,aspect=1;
 const project=(x,y,z)=>{const vertical=y-3.1, depth=6.7-z;const w=depth*.86-vertical*.51;return [(x-camera)*1.48/aspect,(vertical*.86+depth*.51)*1.48,w*1.02-.20,w];};
 function draw(player,{paper,solved,tick}){
  const width=Math.max(1,Math.round(canvas.clientWidth*Math.min(globalThis.devicePixelRatio||1,2))), height=Math.max(1,Math.round(canvas.clientHeight*Math.min(globalThis.devicePixelRatio||1,2)));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  aspect=width/height;camera=2+(player.x-2)*.40;gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const vertices=[];
  function box(x,y,z,w,h,d,paint){const pts=Array.from({length:8},(_,i)=>project(x+((i&1)?w:0),y+((i&2)?h:0),z+((i&4)?d:0)));faces.forEach((f,i)=>{const lit=[.76,.95,.65,1,.80,.87][i];for(const j of [0,1,2,0,2,3])vertices.push(...pts[f[j]],...paint.map(c=>c*lit));});}
  box(-.4,-.12,-.35,4.8,.12,3.7,[.56,.39,.29]);box(-.4,0,-.38,4.8,2.5,.16,[.46,.39,.49]);box(-.4,0,-.24,.13,2.5,3.5,[.39,.32,.44]);box(4.27,0,-.24,.13,2.5,3.5,[.41,.33,.45]);
  box(.30,1.18,-.17,1.12,.86,.05,[1,.75,.36]);box(.83,1.18,-.10,.035,.86,.05,[.32,.23,.28]);box(.30,1.58,-.10,1.12,.035,.05,[.32,.23,.28]);
  box(.22,.39,1.37,1.10,.10,.55,[.61,.37,.23]);box(.28,0,1.40,.10,.40,.10,[.46,.26,.20]);box(1.16,0,1.72,.10,.40,.10,[.46,.26,.20]);
  if(!paper)box(.60,.05,1.57,.23,.035,.16,[1,.93,.73]);
  box(3.10,1.48,-.16,.60,.60,.13,[.31,.21,.25]);box(3.16,1.54,-.025,.48,.48,.01,[.98,.87,.63]);
  box(.40+tick*.17,.012,.46,1.0,.006,.62,[.74,.50,.31]);
  box(player.x-.11,.12,player.z-.085,.22,.35,.17,[.32,.64,.67]);box(player.x-.085,.47,player.z-.07,.17,.15,.14,[.96,.77,.57]);
  if(solved){box(2.66,.10,.43,.25,.44,.15,[.71,.64,.83]);box(2.70,.54,.45,.17,.16,.12,[.91,.82,.82]);}
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,vertices.length/7);
  if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('3D draw failed');
 }
 const screen=({x,y,z})=>{const [cx,cy,,w]=project(x,y,z);return {x:(cx/w+1)*canvas.clientWidth/2,y:(1-cy/w)*canvas.clientHeight/2};};
 return {draw,screen};
}
