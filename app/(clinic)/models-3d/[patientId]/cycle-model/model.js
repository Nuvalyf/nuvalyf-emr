/* eslint-disable */
// The menstrual cycle model, exactly as the approved chart page draws it: the
// lining, follicles and cut surfaces are drawn by its shaders, which the shared
// viewer (../anatomy-engine.ts) cannot do. Only the model is here;
// ../cycle-engine.ts sets the day of the cycle and gives it the EMR's
// tools, layers, sections and findings.
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import * as S from './shaders.js';
const V3=(x,y,z)=>new THREE.Vector3(x,y,z);
const calm=matchMedia('(prefers-reduced-motion:reduce)').matches;

/* ---------- cycle model: [day, value] keyframes ---------- */
const at=(k,d)=>{if(d<=k[0][0])return k[0][1];for(let i=1;i<k.length;i++)if(d<=k[i][0]){const[a,b]=k[i-1],[c,e]=k[i],t=(d-a)/(c-a);return b+(e-b)*t*t*(3-2*t);}return k.at(-1)[1];};
const K={
 thick:[[1,4.4],[2,3],[4,1.1],[5,1.2],[8,2.7],[13,4.8],[14,5.1],[18,5.8],[22,6.3],[26,6],[28,5.1],[29,4.6]],   // one wall of the endometrium, mm
 slit:[[1,-.6],[4,-.55],[6,-.8],[29,-.8]],bleed:[[1,1],[3,.8],[4.6,.3],[6,0],[27.8,0],[28.9,.55]],
 sec:[[14,0],[17,.45],[21,1],[29,1]],prol:[[1,0],[5,.1],[13,1],[29,1]],cx:[[1,.75],[4,.5],[9,.5],[13,1.05],[14.5,1],[17,.45],[29,.45]],clear:[[1,0],[8,.1],[12.5,1],[14.6,1],[16.5,0]],
 dom:[[1,1.6],[5,2.3],[7,3.8],[10,6.2],[12,8],[13.9,9.6]],
 cl:[[14,8.4],[14.6,6.4],[17,7],[20,8.6],[23,8.6],[26,7],[29,5.4]],clWall:[[14,.12],[16,.34],[20,.52],[26,.5],[29,.45]],clY:[[14,.05],[17,.55],[20,1],[26,.8],[29,.45]],
 oldCl:[[1,5.2],[6,3.6],[12,2.4],[29,1.6]],
};
/* ---------- mounted on the chart's canvas ---------- */
export function mountCycle(canvas,stage,opts){
let gone=false,ready=false;

/* ---------- state: as the chart page opens ---------- */
const st={day:12.6,side:'L',open:1,linked:true,cutT:false,tubeA:1,cutB:false,boneA:1,
 cuts:[{on:false,o:0,f:1,r:28,n:'Sagittal'},{on:false,o:0,f:1,r:34,n:'Axial'},{on:true,o:0,f:1,r:14,n:'Coronal'}],vis:{uterus:true,tubes:true,ovL:true,ovR:true,vagina:true,ligs:true,pelvis:true}};
let dirty=true;const redraw=()=>{dirty=true};

/* ---------- load ---------- */
async function load(){const r=await fetch(opts.url);if(r.status===404)throw Error('missing');if(!r.ok)throw Error('model file '+r.status);const rd=r.body.getReader(),ch=[];let n=0;
 for(;;){const{done,value}=await rd.read();if(done)break;ch.push(value);n+=value.length;const p=Math.min(99,n/3985648*100);opts.onProgress(p/100*.8);}
 return JSON.parse(await new Blob(ch).text());}
async function un(b,T){const u=Uint8Array.from(atob(b),c=>c.charCodeAt(0));return new T(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());}

/* ---------- scene ---------- */
const ren=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,stencil:true});
ren.toneMapping=THREE.ACESFilmicToneMapping;ren.toneMappingExposure=.88;
const scene=new THREE.Scene(),cam=new THREE.PerspectiveCamera(30,1,20,2600),ctl=new OrbitControls(cam,canvas);
ctl.enableDamping=!calm;ctl.minDistance=45;ctl.maxDistance=1100;ctl.addEventListener('change',redraw);
const root=new THREE.Group();root.matrixAutoUpdate=false;scene.add(root);   // uterus frame; tips forward into the body position
const plane=new THREE.PlaneGeometry(130,130),U={},cpu={},grp={},caps=[],mats=[];
// one tiling noise volume shared by every tissue
function noiseTex(){const n=96,d=new Uint8Array(n**3*4),rnd=(m,s)=>{let a=s;return Float32Array.from({length:m**3*3},()=>{a=a*1664525+1013904223>>>0;return a/2**32;});};
 const g=m=>{const r=rnd(m,m*77+5);return(x,y,z)=>{const X=x*m,Y=y*m,Z=z*m,i=X|0,j=Y|0,k=Z|0,q=t=>t*t*(3-2*t),a=q(X-i),b=q(Y-j),c=q(Z-k),v=(p,o,e)=>r[(p%m)+m*((o%m)+m*(e%m))],l=(p,o,t)=>p+(o-p)*t;
  return l(l(l(v(i,j,k),v(i+1,j,k),a),l(v(i,j+1,k),v(i+1,j+1,k),a),b),l(l(v(i,j,k+1),v(i+1,j,k+1),a),l(v(i,j+1,k+1),v(i+1,j+1,k+1),a),b),c);};};
 const g24=g(24),g12=g(12),g24b=g(25-1),g48=g(48),m=12,c=rnd(m,991);let o=0;
 for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){const X=x/n,Y=y/n,Z=z/n;d[o++]=g24(X,Y,Z)*255;d[o++]=(g12(X,Y,Z)*.55+g24b(X,Y,Z)*.3+g48(X,Y,Z)*.15)*255;
  const i=X*m|0,j=Y*m|0,k=Z*m|0;let b=9,id=0;for(let u=-1;u<2;u++)for(let v=-1;v<2;v++)for(let w=-1;w<2;w++){const e=((i+u+m)%m+m*((j+v+m)%m+m*((k+w+m)%m)))*3,q=(i+u+c[e]*.8+.1-X*m)**2+(j+v+c[e+1]*.8+.1-Y*m)**2+(k+w+c[e+2]*.8+.1-Z*m)**2;if(q<b){b=q;id=c[e]*7.3%1;}}
  d[o++]=Math.min(1,Math.sqrt(b)/1.2)*255;d[o++]=id*255;}
 const t=new THREE.Data3DTexture(d,n,n,n);t.format=THREE.RGBAFormat;t.wrapS=t.wrapT=t.wrapR=THREE.RepeatWrapping;t.minFilter=t.magFilter=THREE.LinearFilter;t.needsUpdate=true;return t;}
const NX={value:null};
const base=()=>({tX:NX,uEye:{value:V3()},uKey:{value:V3()},uFill:{value:V3()},uPl:{value:[0,1,2].map(()=>new THREE.Vector4())},uOn:{value:V3()},uDay:{value:1}});
function volTex(o,A){const[x,y,z]=o.n,k=x*y*z,c=A.length>1?4:1,d=new Uint16Array(k*c);A.forEach((a,j)=>{for(let i=0;i<k;i++)d[i*c+j]=THREE.DataUtils.toHalfFloat(a[i]*.02);});
 const t=new THREE.Data3DTexture(d,x,y,z);t.format=c>1?THREE.RGBAFormat:THREE.RedFormat;t.type=THREE.HalfFloatType;t.minFilter=t.magFilter=THREE.LinearFilter;t.unpackAlignment=1;t.needsUpdate=true;return t;}
const samp=(c,j,p)=>{const[nx,ny,nz]=c.n,f=[0,1,2].map(i=>(p.getComponent(i)-c.lo[i])/c.h),i=f.map(Math.floor);if(i.some((v,a)=>v<0||v>=c.n[a]-1))return 9;const w=f.map((v,a)=>v-i[a]),a=c.A[j];let s=0;
 for(let q=0;q<8;q++){const b=[q&1,q>>1&1,q>>2&1];s+=a[i[0]+b[0]+nx*(i[1]+b[1]+ny*(i[2]+b[2]))]*(b[0]?w[0]:1-w[0])*(b[1]?w[1]:1-w[1])*(b[2]?w[2]:1-w[2]);}return s*.02;};
function mat(fs,u,o={},vs=S.VERT){const m=new THREE.ShaderMaterial({vertexShader:vs,fragmentShader:fs,uniforms:u,side:THREE.DoubleSide,...o});mats.push(m);return m;}
const nice={uterus:'Uterus',vagina:'Vagina',tubeL:'Left uterine tube',tubeR:'Right uterine tube',ovL:'Left ovary',ovR:'Right ovary'};
let D,UC=V3(1.4,6,1.45);
const TILT=Math.PI/3,ligs=[],sawn=[];let bone,boneHi,UB;
async function build(){D=await load().catch(()=>new Promise(r=>setTimeout(r,800)).then(load));opts.onProgress(.85);NX.value=noiseTex();
 for(const[k,o]of Object.entries(D)){if(o.bone)continue;const g=grp[k]=new THREE.Group();g.matrixAutoUpdate=false;root.add(g);const u=U[k]=base();
  if(o.vol){cpu[k]={n:o.n,lo:o.lo,h:o.h,A:await Promise.all(o.vol.map(v=>un(v,Int16Array)))};Object.assign(u,{tV:{value:volTex(o,cpu[k].A)},uLo:{value:V3(...o.lo)},uN:{value:V3(...o.n)},uH:{value:o.h}});}
  u.uHi={value:0};
  if(k[0]==='o'){const s=V3(...o.n).multiplyScalar(o.h),b=new THREE.BoxGeometry(s.x,s.y,s.z);b.translate(o.lo[0]+s.x/2,o.lo[1]+s.y/2,o.lo[2]+s.z/2);
   Object.assign(u,{uApex:{value:V3()},uRup:{value:0},uStig:{value:0},uF:{value:Array.from({length:10},()=>new THREE.Vector4())},uK:{value:Array.from({length:10},()=>new THREE.Vector4())}});
   g.add(new THREE.Mesh(b,mat(S.OVARY,u,{side:THREE.BackSide})));cpu[k].c=V3(...o.c);continue;}
  const v=await un(o.v,Int16Array),geo=new THREE.BufferGeometry(),P=new Float32Array(v.length);for(let i=0;i<v.length;i++)P[i]=v[i]*o.vs;
  geo.setAttribute('position',new THREE.BufferAttribute(P,3));geo.setIndex(new THREE.BufferAttribute(await un(o.f,Uint16Array),1));geo.computeVertexNormals();
  Object.assign(u,{uKind:{value:k==='uterus'?0:k==='vagina'?2:1},uAlpha:{value:1},uFim:{value:o.path?V3(...o.path[0]):V3()},uEos:{value:V3(...D.uterus.eos)}});
  const m=new THREE.Mesh(geo,mat(S.SURF,u));m.userData.k=k;g.add(m);g.userData.mesh=m;}
 const uu=U.uterus;Object.assign(uu,{uIos:{value:V3(...D.uterus.ios)},uT:{value:1},uSl:{value:-1},uCx:{value:.5},uBleed:{value:0},uSec:{value:0},uProl:{value:0},uClear:{value:0},uShow:{value:new THREE.Vector2(1,1)}});
 for(const k of['uterus','tubeL','tubeR'])for(let i=0;i<3;i++){const u={...U[k],uSelf:{value:i},uInv:{value:new THREE.Matrix4()}},m=new THREE.Mesh(plane,mat(k==='uterus'?S.CAPU:S.CAPT,u,{},S.CAPV));m.frustumCulled=false;m.userData={k,i,u};caps.push(m);root.add(m);}
 await bones();for(const s of['L','R'])for(const k of['olig','ofim','meso','collar']){const u={...base(),uKind:{value:k==='meso'?4:k==='olig'?3:1},uAlpha:{value:k==='meso'?.72:1},uHi:{value:0},uFim:{value:V3(999,0,0)},uEos:{value:V3(999,0,0)}},m=new THREE.Mesh(new THREE.BufferGeometry(),mat(S.SURF,u,k==='meso'?{transparent:true,depthWrite:false}:{}));m.userData={s,k,t:k==='olig'?side(s)+' ligament of ovary':k==='ofim'?side(s)+' ovarian fimbria':k==='meso'?side(s)+' mesosalpinx':side(s)+' fallopian tube, isthmus'};if(k==='collar')m.userData.k='isthmus';m.userData.g=k;m.frustumCulled=false;ligs.push(m);root.add(m);}
 egg=new THREE.Mesh(new THREE.SphereGeometry(1,40,30),mat(S.EGG,{...base(),uFade:{value:1}},{transparent:true,side:THREE.FrontSide,depthTest:false}));egg.renderOrder=9;root.add(egg);}

async function geoOf(o){const v=await un(o.v,Int16Array),P=new Float32Array(v.length);for(let i=0;i<v.length;i++)P[i]=v[i]*o.vs;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(P,3));g.setIndex(new THREE.BufferAttribute(await un(o.f,Uint16Array),1));g.computeVertexNormals();return g;}
// Pelvis stands upright in the body frame. Sawn faces use the stencil buffer: count back minus front faces, then fill the plane.
async function bones(){UB={...base(),uAlpha:{value:1},uHi:{value:0},uPart:{value:new THREE.Vector2()},uCap:{value:0},uSpongy:{value:0},uSelf:{value:0}};
 const pel=new THREE.Group();pel.matrixAutoUpdate=false;pel.matrix.makeTranslation(UC.x,UC.y,UC.z).multiply(new THREE.Matrix4().makeRotationX(TILT)).multiply(new THREE.Matrix4().makeTranslation(-UC.x,-UC.y,-UC.z));scene.add(pel);
 const gc=await geoOf(D.bone),gs=await geoOf(D.marrow),pre=new THREE.Mesh(gc,mat(S.BONE,UB,{side:THREE.FrontSide,colorWrite:false}));
 bone=new THREE.Mesh(gc,mat(S.BONE,UB,{side:THREE.FrontSide,depthFunc:THREE.LessEqualDepth}));pre.renderOrder=20;bone.renderOrder=21;pel.add(pre,bone);bone.userData={pel,pre};
 const hg=new THREE.BufferGeometry();hg.setAttribute('position',gc.attributes.position);hg.setAttribute('normal',gc.attributes.normal);hg.setIndex(gc.index);
 boneHi=new THREE.Mesh(hg,mat(S.BONE,{...UB,uHi:{value:1}},{side:THREE.FrontSide,depthFunc:THREE.LessEqualDepth,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));boneHi.visible=false;boneHi.renderOrder=22;pel.add(boneHi);
 const big=new THREE.PlaneGeometry(700,700);let ro=30;
 for(let i=0;i<3;i++)[gc,gs].forEach((g,j)=>{const only={...UB,uOn:{value:V3()},uSelf:{value:i}},st0={colorWrite:false,depthWrite:false,depthTest:false,stencilWrite:true,stencilFunc:THREE.AlwaysStencilFunc};
  const back=new THREE.Mesh(g,mat(S.BONE,only,{...st0,side:THREE.BackSide,stencilZPass:THREE.IncrementWrapStencilOp})),front=new THREE.Mesh(g,mat(S.BONE,only,{...st0,side:THREE.FrontSide,stencilZPass:THREE.DecrementWrapStencilOp}));
  const u={...UB,uCap:{value:1},uSpongy:{value:j},uSelf:{value:i},uInv:{value:new THREE.Matrix4()}},face=new THREE.Mesh(big,mat(S.BONE,u,{stencilWrite:true,stencilRef:0,stencilFunc:THREE.NotEqualStencilFunc,polygonOffset:true,polygonOffsetFactor:-j,polygonOffsetUnits:-j*2},S.CAPV.replace('varying vec3 vP;','varying vec3 vP,vN;').replace('{vec4 w','{vN=normal;vec4 w')));
  face.frustumCulled=false;face.onAfterRender=q=>q.clearStencil();back.renderOrder=ro++;front.renderOrder=ro++;face.renderOrder=ro++;pel.add(back,front);scene.add(face);sawn.push({i,only,u,back,front,face});});}

/* ---------- connections between ovary, tube and uterus (rebuilt as they move) ---------- */
function cord(pts,rad,seg=44,ring=14){const c=new THREE.CatmullRomCurve3(pts,false,'centripetal'),fr=c.computeFrenetFrames(seg),P=[],I=[];
 for(let i=0;i<=seg;i++){const t=i/seg,p=c.getPointAt(t);for(let j=0;j<ring;j++){const a=j/ring*Math.PI*2,R=rad(t)*(1+.07*Math.sin(a*2+t*9));const v=p.clone().addScaledVector(fr.normals[i],Math.cos(a)*R).addScaledVector(fr.binormals[i],Math.sin(a)*R);P.push(v.x,v.y,v.z);if(i<seg){const a0=i*ring+j,b0=i*ring+(j+1)%ring;I.push(a0,a0+ring,b0,b0,a0+ring,b0+ring);}}}
 return{P,I,c};}
function setGeo(m,P,I){const g=m.geometry;if(g.attributes.position?.array.length===P.length){g.attributes.position.array.set(P);g.attributes.position.needsUpdate=true;}else{g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(P),3));g.setIndex(I);}g.computeVertexNormals();g.computeBoundingSphere();}
function connect(){for(const s of['L','R']){const q=s==='L'?1:-1,ov='ov'+s,M=grp[ov].matrix,Mi=M.clone().invert(),c=cpu[ov].c,F=U[ov].uF.value,T=D['tube'+s].path.map(p=>V3(...p).applyMatrix4(grp['tube'+s].matrix)),get=g=>ligs.find(l=>l.userData.s===s&&l.userData.g===g);
  // walk from a point towards the inside of the ovary and stop at its surface
  const hit=(from,z,y=1.6)=>{const a=from.clone().applyMatrix4(Mi),b=V3(c.x,c.y+y,c.z+z),p=V3();for(let i=0;i<=120;i++){p.lerpVectors(a,b,i/120);if(samp(cpu[ov],0,p)<-.25||F.some((f,j)=>j<1&&f.w>1&&p.distanceTo(f)<f.w+.35))break;}return p.clone().applyMatrix4(M);};
  const pole=V3(c.x-3*q,c.y+3,c.z+24).applyMatrix4(M),o1=hit(pole,9,4),aim=V3(9*q+1,8,-2.5),u1=V3();{const a=V3(34*q+1,12,-4);for(let i=0;i<=150;i++){u1.lerpVectors(a,aim,i/150);if(samp(cpu.uterus,0,u1)<-.7)break;}}
  const mid=o1.clone().lerp(u1,.5);mid.y-=1.4;mid.z-=.8;const L=cord([o1.clone().lerp(V3(c.x,c.y+4,c.z+8).applyMatrix4(M),.1),o1,mid,u1,u1.clone().lerp(aim,.12)],t=>1.15+1.1*Math.pow(Math.abs(t*2-1),5));setGeo(get('olig'),L.P,L.I);
  const f0=T[1].clone(),o2=hit(f0,-9),m2=f0.clone().lerp(o2,.5);m2.y-=1;const B=cord([T[2],f0,m2,o2,o2.clone().lerp(V3(c.x,c.y+1.6,c.z-8).applyMatrix4(M),.12)],t=>.95+1.1*Math.pow(Math.abs(t*2-1),4)+.18*Math.sin(t*38));setGeo(get('ofim'),B.P,B.I);get('ofim').material.uniforms.uFim.value.copy(o2);
  const e=T.length-1,co=cord([V3(22.6*q,s==='L'?16.8:15.9,s==='L'?-.9:.1),V3(24.4*q,s==='L'?17.3:16.2,s==='L'?-.95:0),T[e],T[e-2],T[e-4]],t=>3.1-1.55*Math.min(1,t*1.5)**.8);setGeo(get('collar'),co.P,co.I);
  const N0=46,R0=9,P=[],I=[];for(let i=0;i<=N0;i++){const t=i/N0,a=T[Math.round((.06+.92*t)*e)],x=(.06+.92*t)*e,i0=Math.floor(x),top=T[i0].clone().lerp(T[Math.min(e,i0+1)],x-i0);let low;const k=.68;if(t<k)low=hit(top,-9+18*t/k,2.4);else low=hit(top,9,2.4).lerp(L.c.getPointAt(Math.min(1,.18+(t-k)/(1-k)*.8)),Math.min(1,(t-k)/.12));
   for(let j=0;j<=R0;j++){const v=j/R0,p=top.clone().lerp(low,v);p.z-=1.1*Math.sin(v*Math.PI)+.5*Math.sin(t*23+v*3)*Math.sin(v*Math.PI);P.push(p.x,p.y,p.z);if(i<N0&&j<R0){const w=i*(R0+1)+j;I.push(w,w+R0+1,w+1,w+1,w+R0+1,w+R0+2);}}}setGeo(get('meso'),P,I);}}
let egg;

/* ---------- placing organs ---------- */
function place(){root.matrix.makeTranslation(UC.x,UC.y,UC.z).multiply(new THREE.Matrix4().makeRotationX(TILT*(1-st.open))).multiply(new THREE.Matrix4().makeTranslation(-UC.x,-UC.y,-UC.z));root.updateMatrixWorld(true);
 for(const[k,g]of Object.entries(grp)){const m=g.matrix.identity();if(k==='uterus'||k==='vagina')continue;const s=k.endsWith('L')?1:-1,p=D['tube'+(s>0?'L':'R')].path.at(-1),e=st.open;
  const shift=k[0]==='o'?V3(-12.5*s*e,3*e,2*e):V3(),r=new THREE.Matrix4().makeRotationX(-1.42*e);
  m.makeTranslation(p[0]+shift.x,p[1]+shift.y,p[2]+shift.z).multiply(r).multiply(new THREE.Matrix4().makeTranslation(-p[0],-p[1],-p[2]));}
 for(const g of Object.values(grp))g.updateMatrixWorld(true);}
const cen=k=>{if(k==='vagina'||k==='uterus'||!st.linked)return UC;const s=k.at(-1);if(k[0]==='o')return cpu[k].c.clone().applyMatrix4(grp[k].matrix);
 const P=D[k].path,p=V3(...P[Math.floor(P.length*.68)]).applyMatrix4(grp[k].matrix);return p;};

/* ---------- ovary contents (relative to ovary centre, z = long axis) ---------- */
const COH=[[3.1,.1,5.6,1],[-3.6,.2,1.6,.85],[-1.2,-.1,10.6,.9],[3.6,0,.4,.7],[-.6,-3.6,6,.75],[.4,3.6,8,.7]];
function ovary(k){const u=U[k],d=st.day,s=k==='ovL'?1:-1,act=k==='ov'+st.side,c=cpu[k].c,F=u.uF.value,Q=u.uK.value;F.forEach(f=>f.set(0,0,0,0));const put=(i,x,y,z,r,t,a=0,b=0,g=0)=>{F[i].set(c.x+x*s,c.y+y,c.z+z,r);Q[i].set(t,a,b,g);};
 const ap=V3(.52*s,.1,-.85).normalize(),dp=[1.2,.1,-6.2];let R=0;
 if(act){if(d<14){R=at(K.dom,d);put(0,...dp,R,1,0,0,s);}else{R=at(K.cl,d);put(0,...dp,R,2,at(K.clWall,d),at(K.clY,d),2);}}
 else put(0,.8,0,-5.5,at(K.oldCl,d),d<9?2:3,.5,Math.max(0,.6-d*.07),7);
 COH.forEach((q,i)=>{const r=act?at([[1,1.1],[5,2.4],[7,2.3],[11,1.2],[14,.7],[22,.7],[28.9,1.1]],d):at([[1,1],[6,2],[10,1.3],[18,.9],[28.9,1]],d);put(i+3,q[0],q[1],q[2],r*q[3],0,0,0,s);});
 put(9,-2.8*s*s,0,-10.2,act?1.3:0,3);
 u.uApex.value.set(c.x+dp[0]*s,c.y+dp[1],c.z+dp[2]).addScaledVector(ap,R+.4);
 u.uStig.value=act?at([[12.5,0],[13.8,1],[14,1],[14.2,0]],d):0;u.uRup.value=act&&d>=14?at([[14,1],[15,.9],[18,0]],d):0;}

/* ---------- egg route ---------- */
function eggAt(d){if(d<14||d>16)return null;const T='tube'+st.side,O='ov'+st.side,a=U[O].uApex.value.clone().applyMatrix4(grp[O].matrix),P=D[T].path.map(p=>V3(...p).applyMatrix4(grp[T].matrix));
 if(d<14.25)return{p:a.lerp(P[0],(d-14)/.25),f:1};const x=at([[14.25,0],[15.3,.52],[16,.58]],d)*(P.length-1),i=Math.floor(x);return{p:P[i].clone().lerp(P[Math.min(i+1,P.length-1)],x-i),f:1-at([[15.2,0],[16,1]],d)};}

/* ---------- apply state ---------- */
const N=[V3(1,0,0),V3(0,1,0),V3(0,0,1)];
function apply(){place();const d=st.day,u=U.uterus,s=(k,v)=>u[k].value=v;
 s('uT',at(K.thick,d));s('uSl',at(K.slit,d));s('uCx',at(K.cx,d));s('uBleed',at(K.bleed,d));s('uSec',at(K.sec,d));s('uProl',at(K.prol,d));s('uClear',at(K.clear,d));u.uShow.value.set(+st.vis.uterus,+st.vis.vagina);
 ovary('ovL');ovary('ovR');const e=st.vis.tubes||st.vis['ov'+st.side]?eggAt(d):null;egg.visible=!!e;if(e){egg.position.copy(e.p);egg.scale.setScalar(1.9);egg.material.uniforms.uFade.value=e.f;}
 for(const k in grp){const v=k.startsWith('tube')?st.vis.tubes:st.vis[k];grp[k].visible=v;const inv=grp[k].matrix.clone().invert(),c=cen(k);U[k].uDay.value=d;
  st.cuts.forEach((q,i)=>{const n=N[i].clone().multiplyScalar(q.f),pt=c.clone().addScaledVector(N[i],q.o),nl=n.clone().transformDirection(inv);U[k].uPl.value[i].set(nl.x,nl.y,nl.z,nl.dot(pt.clone().applyMatrix4(inv)));U[k].uOn.value.setComponent(i,+(q.on&&(k[0]!=='t'||st.cutT)));});
  if(k.startsWith('tube')){let a=st.tubeA;if(e&&k==='tube'+st.side)a=Math.min(a,.42);U[k].uAlpha.value=a;const m=grp[k].userData.mesh.material;m.transparent=a<1;m.depthWrite=a>=1;}}
 for(const m of caps){const{k,i,u}=m.userData,q=st.cuts[i];m.visible=q.on&&(k==='uterus'?st.vis.uterus||st.vis.vagina:st.vis.tubes&&st.cutT);if(!m.visible)continue;const c=cen(k);m.position.copy(c).addScaledVector(N[i],q.o);if(k!=='uterus'){const g=D[k].path[18];const w=V3(...g).applyMatrix4(grp[k].matrix);w.setComponent(i,m.position.getComponent(i));m.position.copy(w);}
  m.rotation.set(i===1?-Math.PI/2:0,i===0?Math.PI/2:0,0);u.uInv.value.copy(root.matrix).multiply(grp[k].matrix).invert();}
 connect();for(const l of ligs){const s=l.userData.s,g=l.userData.g,o=st.vis['ov'+s];l.visible=st.vis.ligs&&(g==='collar'?st.vis.tubes&&st.vis.uterus:g==='olig'?o&&st.vis.uterus:o&&st.vis.tubes);}
 cutBones();
 redraw();}
function cutBones(){const on=st.vis.pelvis,pel=bone.userData.pel,wi=pel.matrix.clone().invert();pel.updateMatrixWorld(true);bone.visible=on;bone.userData.pre.visible=on&&st.boneA<1;if(!on)boneHi.visible=false;UB.uAlpha.value=st.boneA;for(const m of[bone.material,boneHi.material])m.transparent=st.boneA<1;
 st.cuts.forEach((q,i)=>{const n=N[i].clone().multiplyScalar(q.f).transformDirection(root.matrix),p=UC.clone().addScaledVector(N[i],q.o).applyMatrix4(root.matrix),nl=n.clone().transformDirection(wi),pl=p.clone().applyMatrix4(wi);UB.uPl.value[i].set(nl.x,nl.y,nl.z,nl.dot(pl));UB.uOn.value.setComponent(i,+(q.on&&st.cutB));
  for(const w of sawn)if(w.i===i){const v=on&&q.on&&st.cutB;w.back.visible=w.front.visible=w.face.visible=v;w.only.uOn.value.set(0,0,0).setComponent(i,1);if(v){w.face.position.copy(p);w.face.quaternion.setFromUnitVectors(V3(0,0,1),n);w.u.uInv.value.copy(wi);}}});}
function light(){const b=new THREE.Matrix4().copy(cam.matrixWorld),r=V3(),up=V3(),f=V3();b.extractBasis(r,up,f);
 const key=f.clone().multiplyScalar(.75).addScaledVector(up,.62).addScaledVector(r,-.5).normalize(),fi=f.clone().multiplyScalar(.5).addScaledVector(up,-.35).addScaledVector(r,.85).normalize();
 const set=(u,inv)=>{u.uEye.value.copy(cam.position).applyMatrix4(inv);u.uKey.value.copy(key).transformDirection(inv);u.uFill.value.copy(fi).transformDirection(inv);};
 for(const k in grp)set(U[k],grp[k].matrixWorld.clone().invert());for(const l of ligs)set(l.material.uniforms,root.matrixWorld.clone().invert());set(UB,bone.userData.pel.matrixWorld.clone().invert());egg.updateMatrixWorld();set(egg.material.uniforms,egg.matrixWorld.clone().invert());}

/* ---------- picking ---------- */
const ray=new THREE.Raycaster(),side=s=>s==='L'?'Left':'Right';
// returns {t: name shown, k: INFO key, u: highlighted uniforms}
function pick(e){const b=canvas.getBoundingClientRect();ray.setFromCamera(new THREE.Vector2((e.clientX-b.left)/b.width*2-1,1-(e.clientY-b.top)/b.height*2),cam);
 const Gi=root.matrix.clone().invert(),o=ray.ray.origin.clone().applyMatrix4(Gi),r=ray.ray.direction.clone().transformDirection(Gi);let best=1e9,n=null;
 const hidden=(k,p,sk=-1)=>{if(k[0]==='t'&&!st.cutT||k==='lig'||k==='bone'&&!st.cutB)return false;const c=k==='bone'?UC:cen(k);return st.cuts.some((q,i)=>i!==sk&&q.on&&(p.getComponent(i)-c.getComponent(i)-q.o)*q.f>1e-4);};
 const first=(m,k,f)=>{for(const h of ray.intersectObject(m,false)){if(h.distance>=best)break;const g=h.point.clone().applyMatrix4(Gi);if(hidden(k,g))continue;const v=f(g,h);if(!v)continue;best=h.distance;n=v;n.g??=k==='bone'?'pelvis':k;break;}};
 if(egg.visible){const p=egg.position.clone().sub(o),t=p.dot(r);if(p.length()**2-t*t<5)return{t:'Released egg (enlarged)',k:'Released egg',g:'tube'+st.side,p:o.clone().addScaledVector(r,t)};}
 for(const k in grp)if(grp[k].visible&&grp[k].userData.mesh)first(grp[k].userData.mesh,k,(g)=>{const p=g.applyMatrix4(grp[k].matrix.clone().invert()),u=U[k];
   if(k==='uterus'){const t=p.y<-12?'Cervix':p.y>19?'Fundus of uterus':'Body of uterus';return{t,k:t,u};}if(k==='vagina')return{t:'Vagina',k:'Vagina',u};
   const P=D[k].path;let i=0,m=1e9;P.forEach((q,j)=>{const x=p.distanceToSquared(V3(...q));if(x<m){m=x;i=j;}});i/=P.length;const w=i<.14?'fimbriae':i<.72?'ampulla':'isthmus';return{t:`${side(k.at(-1))} fallopian tube, ${w}`,k:w,u};});
 for(const l of ligs)if(l.visible)first(l,'lig',()=>({g:'ov'+l.userData.s,t:l.userData.t,k:l.userData.k,u:l.material.uniforms}));
 if(st.vis.pelvis)first(bone,'bone',(g,h)=>{const q=D.bone.parts.find(q=>h.faceIndex<q[1]+q[2]),[w,s]=q[0].split('_');return{t:(s?side(s)+' ':'')+(s?w:w[0].toUpperCase()+w.slice(1)),k:w,part:q};});
 st.cuts.forEach((q,i)=>{if(!q.on||!grp.uterus.visible)return;const t=(UC.getComponent(i)+q.o-o.getComponent(i))/r.getComponent(i);if(t<=0||t>best)return;const p=o.clone().addScaledVector(r,t);if(hidden('uterus',p,i))return;const R=samp(cpu.uterus,0,p),G=samp(cpu.uterus,1,p),up=p.y>-13,u=U.uterus,sl=up?u.uSl.value:u.uCx.value;let w;
  if(G<sl&&(R<.35||G<0))w=up?'Uterine cavity':'Cervical canal';else if(R<0||G<0)w=up?(G<sl+u.uT.value?'Endometrium':'Myometrium'):'Cervix';if(w){best=t;n={g:'uterus',cut:true,t:w==='Endometrium'?`Endometrium, ${Math.round(2*u.uT.value)} mm`:w,k:w};}});
 for(const k of['ovL','ovR']){if(!grp[k].visible)continue;const inv=grp[k].matrix.clone().invert(),F=U[k].uF.value,Q=U[k].uK.value,c=cen(k),sd=side(k.at(-1)),mid=c.clone().sub(o).dot(r),d=st.day;
  for(let t=Math.max(0,mid-34),e=mid+34;t<e&&t<best;t+=.35){const w=o.clone().addScaledVector(r,t);if(hidden(k,w))continue;const cutHit=st.cuts.some((q,i)=>q.on&&Math.abs(w.getComponent(i)-c.getComponent(i)-q.o)<.6),p=w.applyMatrix4(inv);let hit=samp(cpu[k],0,p)<0?'s':null;for(let i=0;i<10;i++)if(F[i].w>.4&&p.distanceTo(F[i])<F[i].w+(i?0:.6)){hit=i;break;}
   if(hit===null)continue;best=t;
   if(hit==='s')n=cutHit?{t:sd+' ovary, tissue',k:'Ovarian tissue'}:{t:sd+' ovary',k:'ovary',u:U[k]};
   else{const x=Q[hit].x,mm=Math.round(F[hit].w*2)+' mm';let key=x<.5?'Antral follicle':x<1.5?(d<6?'Growing follicle':'Dominant follicle'):x<2.5?(d>=14&&d<16&&k==='ov'+st.side?'Ruptured follicle':'Corpus luteum'):'Corpus albicans';
    if(x>.5&&x<1.5&&cutHit){const s=k==='ovL'?1:-1,q=V3(-.5*s,.62,.6).normalize().multiplyScalar(F[hit].w*.8).add(F[hit]),lr=r.clone().transformDirection(inv),z=q.sub(p),h=z.dot(lr);if(z.lengthSq()-h*h<(.7+.12*F[hit].w)**2)key='Egg in cumulus';}
    n={t:key==='Egg in cumulus'?key:`${key}, ${mm}`,k:key};}
   n.g=k;n.cut=cutHit;break;}}
 if(n)n.p=o.addScaledVector(r,best);return n;}
let lit=null;
function mark(n){const id=n?n.t:null;if(id===lit)return;lit=id;for(const k in U)if(U[k].uHi)U[k].uHi.value=0;ligs.forEach(l=>l.material.uniforms.uHi.value=0);boneHi.visible=false;
 if(n?.u?.uHi)n.u.uHi.value=1;if(n?.part){boneHi.geometry.setDrawRange(n.part[1]*3,n.part[2]*3);boneHi.visible=true;}redraw();}

/* ---------- views, drawing ---------- */
const VW={Anterior:[0,0,1],Posterior:[0,0,-1],Left:[1,0,.02],Right:[-1,0,.02],Superior:[0,1,.02]};
let fly=null;
const wide=()=>{bone.geometry.computeBoundingBox();const c=bone.geometry.boundingBox.getCenter(V3()).applyMatrix4(bone.userData.pel.matrix);c.y-=4;return[c,Math.max(500,672/(W/Ht))];},mid=()=>[V3(2,-2,-2).applyMatrix4(root.matrix),Math.max(215,Math.min(620,335/(W/Ht)))];
function view(dir,tgt,dist=0){mark(null);if(!tgt)[tgt,dist]=st.vis.pelvis?wide():mid();const f=dist;const to=tgt.clone().addScaledVector(V3(...dir).normalize(),f);fly={p0:cam.position.clone(),t0:ctl.target.clone(),p1:to,t1:tgt,s:performance.now(),d:calm?1:600};redraw();}
let W=1,Ht=1,res=0,still=0;const setRes=r=>{if(r===res)return;res=r;ren.setPixelRatio(r);ren.setSize(W,Ht,false);};
function size(){if(gone||!stage.clientWidth)return;res=0;W=stage.clientWidth;Ht=stage.clientHeight;setRes(1);cam.aspect=W/Ht;cam.updateProjectionMatrix();redraw();}
let cost=30,timed=0;const px=new Uint8Array(4);   // cost: ms for one frame at scale 1, measured on this GPU
function draw(){light();const t=performance.now(),probe=res===1&&timed<4;ren.render(scene,cam);opts.onFrame();if(probe){const g=ren.getContext();g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,px);const c=performance.now()-t;if(timed++)cost=timed===2?c:Math.min(cost,c);}}
const restored=()=>{timed=0;res=0;setTimeout(()=>{setRes(1);redraw();},50);};canvas.addEventListener('webglcontextrestored',restored);
function tick(){if(gone)return;requestAnimationFrame(tick);
 if(fly){const k=Math.min(1,(performance.now()-fly.s)/fly.d),e=k*k*(3-2*k);cam.position.lerpVectors(fly.p0,fly.p1,e);ctl.target.lerpVectors(fly.t0,fly.t1,e);cam.up.set(0,1,0);if(k>=1)fly=null;dirty=true;}
 if(ctl.update())dirty=true;if(dirty){dirty=false;still=performance.now();setRes(1);draw();}else if(still&&performance.now()-still>160){still=0;const r=Math.min(2,Math.sqrt(3.2e6/(W*Ht)),Math.sqrt(140/cost));if(r>1.1){setRes(r);draw();}}}

canvas.addEventListener('pointerdown',()=>{fly=null;});
const watch=new ResizeObserver(size);watch.observe(stage);
build().then(async()=>{if(gone)return;apply();size();caps.forEach(m=>m.visible=true);sawn.forEach(w=>w.back.visible=w.front.visible=w.face.visible=true);egg.visible=true;light();await ren.compileAsync(scene,cam);if(gone)return;
 ready=true;apply();view(VW.Anterior);fly.d=1;requestAnimationFrame(tick);opts.onReady();}).catch(e=>{if(!gone)opts.onError(e.message);});

/* ---------- for the EMR ----------
   A place is kept in millimetres in the frame of its own organ (as scanned). */
const frame=g=>g==='pelvis'?bone.userData.pel.matrixWorld:(grp[g]??grp.uterus).matrixWorld,shown=g=>g==='pelvis'?st.vis.pelvis:(grp[g]??grp.uterus).visible;
return{
 pick(e){if(!ready)return null;const n=pick(e);mark(n);if(!n)return null;const M=frame(n.g).clone().invert(),w=n.p.clone().applyMatrix4(root.matrix),p=w.clone().applyMatrix4(M),d=cam.position.clone().sub(w).normalize().transformDirection(M);
  return{key:n.k,name:n.t,organ:n.g,side:/^Left /.test(n.t)?'L':/^Right /.test(n.t)?'R':/^(ov|tube)/.test(n.g)?n.g.at(-1):'M',cut:!!n.cut,mm:{x:p.x,y:p.y,z:p.z},normal:{x:d.x,y:d.y,z:d.z}};},
 unmark(){mark(null);},
 view(name){view(VW[name]);},
 /** Turns to a place, seen from where it was marked. */
 goTo(g,mm,normal){const M=frame(g);view(normal?V3(normal.x,normal.y,normal.z).transformDirection(M).toArray():VW.Anterior,V3(mm.x,mm.y,mm.z).applyMatrix4(M),g==='pelvis'?320:g.startsWith('ov')?100:150);},
 /** Where a place is on the stage, in pixels; null when it is out of sight. */
 project(g,mm,normal){if(!ready||!shown(g))return null;const M=frame(g),p=V3(mm.x,mm.y,mm.z).applyMatrix4(M);if(normal&&V3(normal.x,normal.y,normal.z).transformDirection(M).dot(cam.position.clone().sub(p))<0)return null;p.project(cam);return p.z<1?{x:(p.x*.5+.5)*W,y:(.5-p.y*.5)*Ht}:null;},
 set(change){const{vis,cuts,...rest}=change;Object.assign(st,rest);Object.assign(st.vis,vis);cuts?.forEach((c,i)=>Object.assign(st.cuts[i],c));if(ready)apply();},
 ranges:()=>st.cuts.map(c=>c.r),
 pan(on){ctl.mouseButtons.LEFT=on?THREE.MOUSE.PAN:THREE.MOUSE.ROTATE;ctl.touches.ONE=on?THREE.TOUCH.PAN:THREE.TOUCH.ROTATE;},
 rotate(on){ctl.autoRotate=on;ctl.autoRotateSpeed=1.2;},
 redraw,draw,
 dispose(){gone=true;watch.disconnect();canvas.removeEventListener('webglcontextrestored',restored);ctl.dispose();for(const m of mats){for(const u of Object.values(m.uniforms))u.value?.isTexture&&u.value.dispose();m.dispose();}NX.value?.dispose();scene.traverse(o=>o.geometry?.dispose());ren.dispose();}};
}
