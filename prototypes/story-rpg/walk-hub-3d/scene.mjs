export function hall(canvas){
 const gl=canvas.getContext('webgl',{alpha:false}); if(!gl)return null;
 const make=(type,code)=>{const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('3D shader creation failed');return s;};
 const p=gl.createProgram();gl.attachShader(p,make(gl.VERTEX_SHADER,'attribute vec4 clip;attribute vec3 rgb;varying vec3 paint;void main(){gl_Position=clip;paint=rgb;}'));gl.attachShader(p,make(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 paint;void main(){gl_FragColor=vec4(paint,1.);}'));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('3D program creation failed');gl.useProgram(p);
 const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
 for(const [key,n,offset] of [['clip',4,0],['rgb',3,16]]){const loc=gl.getAttribLocation(p,key);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,28,offset);}
 gl.enable(gl.DEPTH_TEST);gl.clearColor(.16,.15,.19,1);
 const faces=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
 let camera=0,aspect=1;
 const project=(x,y,z)=>{const vertical=y-2.70, depth=6.50-z;const w=depth*.86-vertical*.51;return [(x-camera)*1.48/aspect,(vertical*.86+depth*.51)*1.48,w*1.02-.20,w];};
 function draw(player,dispatch=false){
  const width=Math.max(1,Math.round(canvas.clientWidth*Math.min(globalThis.devicePixelRatio||1,2))), height=Math.max(1,Math.round(canvas.clientHeight*Math.min(globalThis.devicePixelRatio||1,2)));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  aspect=width/height;camera=player.x*.24;gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const vertices=[];
  function box(x,y,z,w,h,d,paint){const pts=Array.from({length:8},(_,i)=>project(x+((i&1)?w:0),y+((i&2)?h:0),z+((i&4)?d:0)));faces.forEach((f,i)=>{const lit=[.76,.95,.65,1,.80,.87][i];for(const j of [0,1,2,0,2,3])vertices.push(...pts[f[j]],...paint.map(c=>c*lit));});}
  box(-2.15,-.12,.22,4.30,.12,3.14,[.55,.40,.31]);
  box(-2.15,0,.06,4.30,2.45,.17,[.32,.26,.38]);
  box(-2.15,0,.23,.15,2.45,3.13,[.33,.25,.36]);
  box(2.00,0,.23,.15,2.45,3.13,[.35,.27,.41]);
  for(let i=-3;i<=3;i++)box(i*.56,.006,.24,.015,.01,3.10,[.67,.51,.42]);
  for(const x of [-1.35,1.35]){
   box(x-.37,0,.82,.74,1.70,.08,[.73,.53,.31]);
   box(x-.29,.055,.91,.58,1.56,.08,x<0?[.20,.31,.47]:[.36,.47,.29]);
   box(x-.28,.015,1.01,.56,.045,.15,[.93,.75,.44]);
   box(x-.07,1.77,.98,.14,.12,.10,[1,.81,.49]);
  }
  // A stone-framed center gate leaves the existing east/west doors intact.
  box(-.37,0,.82,.74,1.70,.08,[.53,.61,.59]);
  box(-.29,.055,.91,.58,1.56,.08,[.16,.34,.31]);
  box(-.28,.015,1.01,.56,.045,.15,[.86,.71,.48]);
  box(-.18,1.77,.98,.36,.12,.10,[.61,.72,.61]);
  box(.97,0,2.60,.75,1.72,.09,[.62,.48,.31]);
  box(1.04,.06,2.70,.61,1.54,.08,[.29,.40,.42]);
  box(1.22,1.75,2.72,.24,.11,.10,[.96,.76,.42]);
  const stationX=dispatch?-.10:-.87, stationZ=dispatch?.94:.58;
  box(stationX-.10,.09,stationZ-.08,.20,.39,.17,[.33,.31,.63]);
  box(stationX-.075,.49,stationZ-.075,.15,.18,.15,[.89,.72,.53]);
  if(dispatch)box(stationX+.11,.43,stationZ+.08,.19,.15,.04,[.96,.88,.58]);
  box(player.x-.11,.12,player.z-.085,.22,.35,.17,[.32,.64,.67]);
  box(player.x-.085,.47,player.z-.07,.17,.15,.14,[.96,.77,.57]);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,vertices.length/7);
  if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('3D draw failed');
 }
 const screen=({x,y,z})=>{const [cx,cy,,w]=project(x,y,z);return {x:(cx/w+1)*canvas.clientWidth/2,y:(1-cy/w)*canvas.clientHeight/2};};
 return {draw,screen};
}
