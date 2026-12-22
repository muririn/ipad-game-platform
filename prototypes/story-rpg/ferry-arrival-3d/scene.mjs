import {grade,rue} from './model.mjs';
export function landing(canvas){
 const gl=canvas.getContext('webgl',{alpha:false}); if(!gl)return null;
 const make=(type,code)=>{const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('3D shader creation failed');return s;};
 const p=gl.createProgram();gl.attachShader(p,make(gl.VERTEX_SHADER,'attribute vec4 clip;attribute vec3 rgb;varying vec3 paint;void main(){gl_Position=clip;paint=rgb;}'));gl.attachShader(p,make(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 paint;void main(){gl_FragColor=vec4(paint,1.);}'));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error('3D program creation failed');gl.useProgram(p);
 const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
 for(const [key,n,offset] of [['clip',4,0],['rgb',3,16]]){const loc=gl.getAttribLocation(p,key);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,n,gl.FLOAT,false,28,offset);}
 gl.enable(gl.DEPTH_TEST);gl.clearColor(.15,.23,.35,1);
 const faces=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]];
 let camera=0,front=0,eye=0,aspect=1;
 const project=(x,y,z)=>{const vertical=y-eye, depth=z-front;const w=depth*.86-vertical*.51;return [(x-camera)*1.48/aspect,(vertical*.86+depth*.51)*1.48,w*1.02-.20,w];};
 function draw(player){
  const width=Math.max(1,Math.round(canvas.clientWidth*Math.min(globalThis.devicePixelRatio||1,2))), height=Math.max(1,Math.round(canvas.clientHeight*Math.min(globalThis.devicePixelRatio||1,2)));
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  aspect=width/height;camera=player.x*.58;front=player.z-3.45;eye=grade(player.z)+2.40;gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const vertices=[];
  function box(x,y,z,w,h,d,paint){const pts=Array.from({length:8},(_,i)=>project(x+((i&1)?w:0),y+((i&2)?h:0),z+((i&4)?d:0)));faces.forEach((f,i)=>{const lit=[.76,.95,.65,1,.80,.87][i];for(const j of [0,1,2,0,2,3])vertices.push(...pts[f[j]],...paint.map(c=>c*lit));});}
  for(let k=0;k<24;k++){const z=k*.38;const y=grade(z);
   box(-2.24,y-.12,z,4.46,.12,.385,k%2?[.38,.43,.46]:[.45,.47,.49]);
   box(-2.21,y+.025,z,.09,.06,.36,[.72,.70,.56]);
   if(k%3===0)box(1.40,y+.02,z,.035,.20,.05,[.37,.52,.35]);
  }
  box(-3.9,-.41,5.6,1.65,.07,5.7,[.28,.50,.63]);box(1.86,-.40,5.61,4.36,.07,5.67,[.27,.48,.58]);
  for(let j=0;j<7;j++){box(2.1+j*.32,-.324,7.19+(j%3)*.46,.25,.008,.045,[.57,.70,.77]);}
  box(-2.2,.7,.10,.15,1.65,.16,[.46,.30,.25]);box(2.05,.70,.10,.15,1.65,.16,[.46,.30,.25]);
  box(-2.35,2.25,.10,4.7,.19,.85,[.37,.30,.40]);box(-2.32,2.12,.13,4.64,.09,.82,[.64,.49,.37]);
  for(let i=0;i<5;i++){const z=2.30+i*.36;box(-.44,grade(z),z,2.56,.38,.36,[.35,.36,.40]);box(-.48,grade(z)+.34,z,2.62,.10,.35,[.55,.54,.49]);}
  box(-1.89,-.05,7.13,.13,1.84,.13,[.46,.30,.22]);box(.22,-.05,7.13,.13,1.84,.13,[.46,.30,.22]);
  box(-2.06,1.79,6.93,2.58,.17,1.42,[.47,.31,.29]);
  box(-1.52,.98,7.10,.19,.28,.20,[1.00,.73,.33]);box(-1.55,1.27,7.08,.25,.07,.24,[.39,.26,.22]);
  // Across the landing is a visible closed bridge, not an enabled crossing.
  box(-1.63,-.29,8.78,3.26,.17,2.10,[.48,.36,.31]);
  for(const x of [-1.55,1.44]){
    box(x,.15,8.79,.10,.10,1.96,[.65,.47,.32]);
    for(let i=0;i<4;i++)box(x,-.24,8.85+i*.55,.12,.51,.10,[.57,.39,.25]);
  }
  box(-1.41,.17,8.81,2.88,.10,.11,[.84,.68,.39]);
  const {x,z}=rue,y=grade(z);const h=player.delivered?.63:.52;
  box(x-.15,y+.13,z-.10,.30,h,.23,[.54,.39,.63]);
  box(x-.18,y+h-.03,z-.13,.36,.13,.27,[.96,.68,.36]);
  box(x-.105,y+h+.10,z-.10,.21,.20,.19,[.88,.69,.47]);
  box(x-.14,y+h+.28,z-.125,.28,.09,.25,[.34,.27,.24]);
  box(x+.26,y-.02,z-.13,.045,1.04,.07,[.48,.33,.23]);
  box(x-.06,y+h+.199,z-.111,.022,.025,.025,[.24,.17,.17]);
  box(x+.038,y+h+.199,z-.111,.022,.025,.025,[.24,.17,.17]);
  if(player.delivered){box(x+.12,y+.47,z+.11,.24,.15,.026,[.95,.87,.58]);box(x-.04,y+h+.143,z-.114,.077,.021,.024,[.45,.20,.24]);}
  else box(x-.028,y+h+.144,z-.114,.05,.014,.024,[.39,.23,.20]);
  const py=grade(player.z);
  box(player.x-.11,py+.12,player.z-.085,.22,.35,.17,[.29,.63,.68]);
  box(player.x-.085,py+.47,player.z-.07,.17,.15,.14,[.96,.77,.57]);
  if(!player.delivered)box(player.x+.10,py+.33,player.z+.03,.12,.13,.028,[.96,.87,.56]);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,vertices.length/7);
  if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('3D draw failed');
 }
 const screen=({x,y,z})=>{const [cx,cy,,w]=project(x,y,z);return {x:(cx/w+1)*canvas.clientWidth/2,y:(1-cy/w)*canvas.clientHeight/2};};
 return {draw,screen};
}
