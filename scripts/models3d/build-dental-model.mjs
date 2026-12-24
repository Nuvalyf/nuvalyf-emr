// Builds public/3d-models/organs/dentistry/model.glb, the dental reference
// model, from the procedural teeth of the approved dental chart prototype.
// Only needed to change the model; the app itself just loads the file.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf
//   node scripts/models3d/build-dental-model.mjs
//
// Every node is <dentition>_<FDI number>_<layer>, e.g. adult_16_crown, with
// glTF extras { dentition, tooth, layer }, read by the dentistry profile in
// features/models3d/organ-profiles.ts.
// Axes: +X patient left, +Y superior, +Z anterior. Units: metres.
import path from "path";
import { fileURLToPath } from "url";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression, KHRMaterialsClearcoat } from "@gltf-transform/extensions";
import { draco, prune } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";

/** One prototype unit is 11 mm (the prototype's own measuring scale). */
const UNIT = 0.011;
/** Half the gap between the biting edges of the two arches, in units. */
const GAP = 0.2;

/* eslint-disable @typescript-eslint/no-unused-vars -- kept as in the prototype, with blunter canines */
/* ------------------------------------------------ teeth (from the prototype) */

const SZ=[[.46,.8,.3],[.4,.72,.28],[.5,.84,.42],[.55,.62,.5],[.55,.6,.5],[.85,.55,.8],[.8,.52,.75],[.72,.5,.7]],RT=[[1,1.15],[1,1.05],[1,1.35],[1,1.05],[1,1.05],[2,.95],[2,.9],[1,.8]];
const r=(a,b,c)=>{const o=[];for(let i=a;i>=b;i--)o.push(i);return o},n=(a,b)=>{const o=[];for(let i=a;i<=b;i++)o.push(i);return o};
const D={adult:{u:[...r(18,11),...n(21,28)],l:[...r(48,41),...n(31,38)]},mixed:{u:[16,55,54,53,12,11,21,22,63,64,65,26],l:[46,85,84,83,42,41,31,32,73,74,75,36]},primary:{u:[...r(55,51),...n(61,65)],l:[...r(85,81),...n(71,75)]}};
const PI=[0,1,2,5,6];
const tinfo=f=>{const p=Math.floor(f/10)>=5;return{i:p?PI[f%10-1]:f%10-1,k:p?.75:1}};
const sstep=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)},mixc=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const hash=(a,b,c)=>{const s=Math.sin(a*127.1+b*311.7+c*74.7)*43758.5453;return s-Math.floor(s)};
const vnz=(x,y,z)=>{const xi=Math.floor(x),yi=Math.floor(y),zi=Math.floor(z),fx=x-xi,fy=y-yi,fz=z-zi,u=fx*fx*(3-2*fx),v=fy*fy*(3-2*fy),w=fz*fz*(3-2*fz),L=(a,b,t)=>a+(b-a)*t,h=(i,j,k)=>hash(xi+i,yi+j,zi+k);
 return L(L(L(h(0,0,0),h(1,0,0),u),L(h(0,1,0),h(1,1,0),u),v),L(L(h(0,0,1),h(1,0,1),u),L(h(0,1,1),h(1,1,1),u),v),w)};
/* rings: array of flat [x,y,z,...] bottom->top, cols likewise; optional pole vertices. Returns raw buffers. */
function lathe(rings,cols,pB,cB,pT,cT){
 const n=rings[0].length/3,P=[],C=[],I=[],base=pB?1:0;
 if(pB){P.push(...pB);C.push(...cB)}
 rings.forEach((r,j)=>{for(let q=0;q<r.length;q++){P.push(r[q]);C.push(cols[j][q])}});
 const ix=(j,i)=>base+j*n+(i%n);
 for(let j=0;j<rings.length-1;j++)for(let i=0;i<n;i++){const A=ix(j,i),B=ix(j,i+1),Cc=ix(j+1,i),Dd=ix(j+1,i+1);I.push(A,Cc,B,B,Cc,Dd)}
 if(pB)for(let i=0;i<n;i++)I.push(0,ix(0,i),ix(0,i+1));
 if(pT){const t=P.length/3;P.push(...pT);C.push(...cT);const j=rings.length-1;for(let i=0;i<n;i++)I.push(t,ix(j,i+1),ix(j,i))}
 return{P,C,I}}
function crownData(i,f,up,w,h,d){
 const hw=w/2,hd=d/2,cls=i<2?0:i==2?1:i<5?2:3,AS=56,NW=14,NC=14,sd=f*7.31;
 const ex=1+(hash(f,1,2)-.5)*.06,ez=1+(hash(f,3,4)-.5)*.06,ne=[2.1,2.1,2.2,2.4][cls],tone=1+(hash(f,8,9)-.5)*.03,sq=x=>x*x;
 const SXf=t=>cls==0?.62+.38*sstep(0,.78,t):cls==1?(.62+.38*sstep(0,.45,t))*(1-.2*sstep(.5,1,t)):cls==2?(.68+.32*sstep(0,.5,t))*(1-.14*sstep(.55,1,t)):(.7+.3*sstep(0,.55,t))*(1-.06*sstep(.6,1,t));
 const s0=[.78,.78,.82,.8][cls],SZf=t=>{const b=s0+(1-s0)*Math.sin(Math.min(1,t/(cls<2?.22:.3))*Math.PI/2);return cls==0?b*(1-.7*sstep(.2,1,t)):cls==1?b*(1-.4*sstep(.3,.8,t)):cls==2?b*(1-.2*sstep(.4,1,t)):b*(1-.1*sstep(.5,1,t))};
 let cusps=[],grooves=[];
 if(cls==2){cusps=[[0,.52,.6,.46,i==3?.28:.24],[0,-.5,.55,.44,i==3?.2:.26]];grooves=[{ax:'v',c:0,w:.12,d:.08,a0:0,a1:.8}]}
 if(cls==3){
  if(!up&&i==5){cusps=[[-.62,.55,.3,.34,.3],[0,.55,.3,.34,.26],[.62,.55,.3,.34,.24],[-.38,-.52,.34,.34,.3],[.38,-.52,.34,.34,.3]];
   grooves=[{ax:'v',c:.02,w:.09,d:.1,a0:0,a1:.85},{ax:'u',c:-.31,w:.09,d:.085,a0:.05,a1:1.1,sg:1},{ax:'u',c:.31,w:.09,d:.085,a0:.05,a1:1.1,sg:1},{ax:'u',c:0,w:.09,d:.085,a0:.05,a1:1.1,sg:-1}]}
  else{const A=i==7?.2:.25;cusps=[[-.5,.52,.4,.38,A],[.5,.52,.38,.36,A*.8],[-.5,-.52,.42,.4,A*1.05],[.5,-.52,.36,.34,A*.68]];
   grooves=[{ax:'v',c:0,w:.11,d:.09,a0:0,a1:.9},{ax:'u',c:0,w:.1,d:.085,a0:.2,a1:1.1,sg:1},{ax:'u',c:0,w:.1,d:.085,a0:.2,a1:1.1,sg:-1}]}}
 let gdep=0;
 const H=(u,v)=>{let y;gdep=0;
  if(cls==0){y=h*(.955-.07*sstep(.55,1,Math.abs(u)))+h*.02*(Math.exp(-sq((u+.62)/.17))+Math.exp(-sq(u/.17))+Math.exp(-sq((u-.62)/.17)))}
  else if(cls==1){const q=Math.min(1,Math.hypot(u,v)/1.03);y=h*(.76+.24*(1-Math.pow(q,1.35)))}
  else{y=h*(cls==2?.7:.66);cusps.forEach(c=>{y+=h*c[4]*Math.exp(-.5*(sq((u-c[0])/c[2])+sq((v-c[1])/c[3])))});
   y+=h*.035*sstep(.5,1,Math.abs(u));
   grooves.forEach(g=>{let ac=g.ax=='v'?v-g.c:u-g.c,al=g.ax=='v'?u:v;al=g.sg?al*g.sg:Math.abs(al);gdep+=g.d*Math.exp(-sq(ac/g.w))*(g.a0<=0?1:sstep(g.a0-.1,g.a0+.1,al))*(1-sstep(g.a1-.12,g.a1+.08,al))});
   y-=h*gdep;gdep*=h}
  y+=h*.005*(vnz(u*3+5,v*3,sd)-.5)*2;return Math.min(y,h*1.02)};
 const CERV=[.84,.83,.78],BODY=[.9,.9,.88],INC=[.82,.86,.89],STAIN=[.6,.55,.47];
 const col=(t,y,g,u,v)=>{let c=mixc(CERV,BODY,sstep(.02,.34,t));c=mixc(c,INC,sstep(.72,1,t)*[.95,.5,.16,.08][cls]);
  c=mixc(c,STAIN,Math.min(1,g/(h*.1))*.3);
  const ao=1,nz=(1+(vnz(u*2.2+3,v*2.2,y*3+sd)-.5)*.03)*ao*tone;return[c[0]*nz,c[1]*nz,c[2]*nz]};
 const U=[],V=[],HR=[];
 for(let a=0;a<AS;a++){const an=a/AS*Math.PI*2,cc=Math.cos(an),ss=Math.sin(an),rr=Math.pow(Math.pow(Math.abs(cc),ne)+Math.pow(Math.abs(ss),ne),-1/ne);U.push(cc*rr);V.push(ss*rr);HR.push(H(cc*rr,ss*rr))}
 const rings=[],cols=[],rimX=[],rimZ=[];
 for(let l=0;l<=NW;l++){const L=l/NW,rg=[],cr=[];
  for(let a=0;a<AS;a++){const y=L*HR[a],t=y/h;let zf=1;if(cls<2&&V[a]<0)zf=1-.2*(-V[a])*Math.sin(Math.PI*Math.min(1,Math.max(0,(t-.3)/.62)));
   const x=U[a]*SXf(t)*hw*ex,z=V[a]*SZf(t)*hd*ez*zf;rg.push(x,y,z);
   const g=L>.995?(H(U[a],V[a]),gdep):0;cr.push(...col(t,y,g,U[a],V[a]));
   if(l==NW){rimX.push(x);rimZ.push(z)}}
  rings.push(rg);cols.push(cr)}
 for(let m=1;m<NC;m++){const rho=1-m/NC,rg=[],cr=[];
  for(let a=0;a<AS;a++){const u=U[a]*rho,v=V[a]*rho,y=H(u,v);rg.push(rimX[a]*rho,y,rimZ[a]*rho);cr.push(...col(y/h,y,gdep,u,v))}
  rings.push(rg);cols.push(cr)}
 const yc=H(0,0);
 return{...lathe(rings,cols,[0,0,0],CERV.map(x=>x*.8),[0,yc,0],col(yc/h,yc,gdep,0,0)),nx0:SXf(0)*hw*ex,nz0:SZf(0)*hd*ez}}
function rootData(f,q,rx0,rz0,len,cx,sp,bend,bz){
 const NR=14,NA=18,rings=[],cols=[];
 for(let j=NR-1;j>=0;j--){const s=j/NR,r=(1-.9*s)*Math.sqrt(1-Math.pow(s,10)),cxs=cx+sp*s+bend*s*s,czs=bz*s*s,y=.05-(len+.05)*s,rg=[],cr=[];
  const c0=mixc([.86,.84,.77],[.8,.77,.7],s),ao=1;
  for(let a=0;a<NA;a++){const an=a/NA*Math.PI*2,cc=Math.cos(an),ss=Math.sin(an),rr=r*(1+.03*(vnz(cc*1.6+f,s*3,q*5+ss*1.6)-.5));
   rg.push(cxs+rx0*rr*cc,y,czs+rz0*rr*(1-.25*s)*ss);const nz=ao*(1+(vnz(cc*3,s*5,f+q)-.5)*.03);cr.push(c0[0]*nz,c0[1]*nz,c0[2]*nz)}
  rings.push(rg);cols.push(cr)}
 const cA=mixc([.86,.84,.77],[.8,.77,.7],1);
 return lathe(rings,cols,[cx+sp+bend,-len,bz],cA)}

function pulpData(f,q,R0,ytop,ybot,cx,sp){
 const NR=14,NA=12,rings=[],cols=[],len=ytop-ybot;
 for(let j=NR-1;j>=1;j--){const s=j/NR,r=R0*Math.sqrt(sstep(0,.2,s))*(1-.82*sstep(.22,1,s))+R0*.06*s,y=ytop-len*s,x=cx*sstep(.12,.55,s)+sp*s,rg=[],cr=[],c0=mixc([.95,.42,.48],[.82,.22,.3],s);
  for(let a=0;a<NA;a++){const an=a/NA*Math.PI*2;rg.push(x+r*Math.cos(an),y,r*.85*Math.sin(an));cr.push(c0[0],c0[1],c0[2])}
  rings.push(rg);cols.push(cr)}
 const t=mixc([.95,.42,.48],[.82,.22,.3],0);
 return lathe(rings,cols,[cx+sp,ybot,0],[.8,.2,.28],[0,ytop,0],[.95,.45,.5])}

/* ------------------------------------------------ mesh helpers */

/** Joins several { P, C, I } buffers into one mesh. */
function join(list) {
  const out = { P: [], C: [], I: [] };
  for (const d of list) {
    const base = out.P.length / 3;
    for (const v of d.P) out.P.push(v);
    for (const v of d.C) out.C.push(v);
    for (const i of d.I) out.I.push(i + base);
  }
  return out;
}

/** Smooth vertex normals from the triangles. */
function normals(P, I) {
  const N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      N[i] += nx;
      N[i + 1] += ny;
      N[i + 2] += nz;
    }
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l;
    N[i + 1] /= l;
    N[i + 2] /= l;
  }
  return N;
}

/** The prototype's colours are display (sRGB) values; glTF stores linear ones. */
const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** An implant fixture with a simple thread, in the tooth's own axes. */
function implantData() {
  const n = 20, rings = [], cols = [], metal = [0.6, 0.63, 0.68];
  const steps = 26;
  for (let j = 0; j <= steps; j++) {
    const s = j / steps, y = -1.05 + 1.1 * s;
    const rad = (0.11 + 0.07 * sstep(0, 0.5, s)) * (s < 0.9 && j % 2 ? 1.16 : 1);
    const ring = [], col = [];
    for (let a = 0; a < n; a++) {
      const an = (a / n) * Math.PI * 2;
      ring.push(rad * Math.cos(an), y, rad * Math.sin(an));
      col.push(...metal);
    }
    rings.push(ring);
    cols.push(col);
  }
  return lathe(rings, cols, [0, -1.08, 0], metal, [0, 0.06, 0], metal);
}

/* ------------------------------------------------ arches */

// The crowns follow half an ellipse by arc length, so neighbours touch.
const ARCH_A = 2.3, ARCH_B = 3.1, ARCH_TH = 1.42, ARCH_N = 800;
const ARC = [0];
for (let i = 1; i <= ARCH_N; i++) {
  const p = (k) => {
    const t = -ARCH_TH + (2 * ARCH_TH * k) / ARCH_N;
    return [ARCH_A * Math.sin(t), ARCH_B * Math.cos(t)];
  };
  const [a, b] = [p(i - 1), p(i)];
  ARC.push(ARC[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
}

/** Position and outward direction at arc length s (units) of an arch scaled by k. Runs past the ends in a straight line. */
function onArch(s, k) {
  const total = ARC[ARCH_N] * k;
  const cs = Math.min(total, Math.max(0, s));
  let lo = 0, hi = ARCH_N;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (ARC[m] * k < cs) lo = m;
    else hi = m;
  }
  const u = (cs - ARC[lo] * k) / Math.max(1e-9, (ARC[hi] - ARC[lo]) * k);
  const t = -ARCH_TH + (2 * ARCH_TH * (lo + u)) / ARCH_N;
  const angle = Math.atan2(Math.sin(t) / ARCH_A, Math.cos(t) / ARCH_B);
  const over = s - cs;
  // The arch is centred front to back on the origin.
  return { x: k * ARCH_A * Math.sin(t) + over * Math.cos(angle), z: k * (ARCH_B * Math.cos(t) - ARCH_B / 2) - over * Math.sin(angle), angle };
}

function buildArch(dentition, up, add) {
  const list = D[dentition][up ? "u" : "l"];
  const teeth = list.map((f) => {
    const { i, k } = tinfo(f);
    const [w, h, d] = SZ[i].map((v) => v * k);
    const [roots, l0] = RT[i];
    return { f, i, w, h, d, roots, rootLen: l0 * k * 1.3 };
  });
  const total = teeth.reduce((a, t) => a + t.w, 0);
  const K = ((total * 1.02) / ARC[ARCH_N]) * (up ? 1.03 : 1);
  const span = ARC[ARCH_N] * K;
  let c = 0;
  for (const t of teeth) {
    t.s0 = (c / total) * span;
    c += t.w;
    t.s1 = (c / total) * span;
    t.s = (t.s0 + t.s1) / 2;
    // Biting edges sit on one plane; the necks follow from the crown heights.
    const tip = GAP + (t.i === 1 ? 0.04 : t.i === 2 ? -0.05 : 0);
    t.neck = tip + t.h * 0.96;
    t.at = onArch(t.s, K);
  }
  // Depth of the jaw under each tooth, smoothed along the arch so the base runs evenly.
  let floor = teeth.map((t) => t.neck + t.rootLen + 0.2);
  for (let pass = 0; pass < 4; pass++) floor = floor.map((v, j) => Math.max(teeth[j].neck + teeth[j].rootLen + 0.12, ((floor[j - 1] ?? v) + v * 2 + (floor[j + 1] ?? v)) / 4));
  teeth.forEach((t, j) => (t.floor = floor[j]));

  /** Tooth axes (crown up from the neck) to model units; the upper arch hangs from its necks. */
  const place = (t, data) => {
    const cos = Math.cos(t.at.angle), sin = Math.sin(t.at.angle);
    const P = new Array(data.P.length);
    for (let q = 0; q < data.P.length; q += 3) {
      const x = up ? -data.P[q] : data.P[q];
      const y = up ? -data.P[q + 1] : data.P[q + 1];
      const z = data.P[q + 2];
      P[q] = t.at.x + x * cos + z * sin;
      P[q + 1] = (up ? t.neck : -t.neck) + y;
      P[q + 2] = t.at.z - x * sin + z * cos;
    }
    return { ...data, P };
  };

  for (const t of teeth) {
    const { f, i, w, h, d, roots, rootLen: RL } = t;
    const crown = crownData(i, f, up, w, h, d);
    t.halfDepth = crown.nz0;
    const lean = hash(f, 5, 6) > 0.5 ? 1 : -1;
    const rootParts = [], pulpParts = [];
    for (let q = 0; q < roots; q++) {
      const side = roots === 1 ? 0 : q ? 1 : -1;
      rootParts.push(
        roots === 1
          ? rootData(f, q, crown.nx0 * 0.95, crown.nz0 * 0.95, RL, 0, 0, lean * RL * 0.06, RL * 0.02)
          : rootData(f, q, crown.nx0 * 0.52, crown.nz0 * 0.88, RL, side * crown.nx0 * 0.42, side * crown.nx0 * 0.5, side * RL * 0.03, RL * 0.02),
      );
      pulpParts.push(pulpData(f, q, Math.min(crown.nx0, crown.nz0) * (roots === 1 ? 0.6 : 0.45), h * 0.62, -RL * 0.88, side * crown.nx0 * 0.4, side * crown.nx0 * 0.4 + (roots === 1 ? lean * RL * 0.04 : 0)));
    }
    add(dentition, f, "crown", place(t, crown));
    add(dentition, f, "root", place(t, join(rootParts)));
    add(dentition, f, "pulp", place(t, join(pulpParts)));
    if (dentition === "adult") add(dentition, f, "implant", place(t, implantData()));
  }

  /* gum: one block per tooth, cut from a single smooth ridge so the joins do not show */
  const ease = (x) => x * x * (3 - 2 * x);
  const mix = (a, b, x) => a + (b - a) * ease(x);
  /** A per-tooth value read anywhere along the arch, blended between tooth centres. */
  const along = (s, get) => {
    if (s <= teeth[0].s) return get(teeth[0]);
    for (let j = 1; j < teeth.length; j++) {
      const a = teeth[j - 1], b = teeth[j];
      if (s <= b.s) return mix(get(a), get(b), (s - a.s) / (b.s - a.s));
    }
    return get(teeth[teeth.length - 1]);
  };
  const END = 0.42;
  const L0 = teeth[0].s0, L1 = teeth[teeth.length - 1].s1;
  const ridge = (s, phi) => {
    const past = Math.max(0, L0 - s, s - L1) / END;
    const taper = Math.sqrt(Math.max(0.0004, 1 - Math.min(1, past) ** 2));
    // Scalloped margin: lowest at the middle of each tooth, a papilla between teeth.
    let papilla = 1;
    for (const t of teeth) if (s >= t.s0 && s <= t.s1) papilla = Math.abs(s - t.s) / ((t.s1 - t.s0) / 2);
    if (past > 0) papilla = Math.max(0, 1 - past * 3);
    const neck = along(s, (t) => t.neck), bottom = along(s, (t) => t.floor), half = along(s, (t) => t.halfDepth);
    const top = neck + 0.05 - 0.17 * papilla ** 2.2;
    const cy = (top + bottom) / 2, ry = ((bottom - top) / 2) * (0.75 + 0.25 * taper);
    const cs = Math.cos(phi), sn = Math.sin(phi);
    const v = Math.sign(sn) * Math.abs(sn) ** 0.55; // -1 margin ... 1 base
    const depth = (v + 1) / 2;
    // Hugs the necks at the margin, fuller over the roots, with a slight bulge over each root.
    const thick = (half * 1.12 + 0.02 + 0.2 * sstep(0.02, 0.45, depth) - 0.06 * sstep(0.6, 1, depth) + 0.05 * (1 - papilla) * sstep(0.05, 0.3, depth) * (1 - sstep(0.55, 0.95, depth))) * taper;
    const q = Math.sign(cs) * Math.abs(cs) ** 0.5 * thick;
    const at = onArch(s, K);
    const y = cy + ry * v;
    return { p: [at.x + q * Math.sin(at.angle), up ? y : -y, at.z + q * Math.cos(at.angle)], depth };
  };
  const NP = 36;
  teeth.forEach((t, j) => {
    const from = j === 0 ? L0 - END : t.s0, to = j === teeth.length - 1 ? L1 + END : t.s1;
    const NU = Math.round(14 + (j === 0 || j === teeth.length - 1 ? 8 : 0));
    const P = [], N = [], C = [], I = [];
    for (let a = 0; a <= NU; a++) {
      const s = from + ((to - from) * a) / NU;
      for (let b = 0; b < NP; b++) {
        const phi = (b / NP) * Math.PI * 2 + 0.03;
        const { p, depth } = ridge(s, phi);
        P.push(...p);
        const e = 0.004;
        const [s1, s2] = [ridge(s + e, phi).p, ridge(s - e, phi).p];
        const [f1, f2] = [ridge(s, phi + e).p, ridge(s, phi - e).p];
        const u = s1.map((x, k) => x - s2[k]), v = f1.map((x, k) => x - f2[k]);
        let nn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        // Outward: away from the core of the ridge.
        const at = onArch(s, K);
        const mid = along(s, (x) => (x.neck + x.floor) / 2);
        const out = [p[0] - at.x, p[1] - (up ? mid : -mid), p[2] - at.z];
        const l = (Math.hypot(...nn) || 1) * (nn[0] * out[0] + nn[1] * out[1] + nn[2] * out[2] < 0 ? -1 : 1);
        nn = nn.map((x) => x / l);
        N.push(...nn);
        // Paler attached gum at the margin, redder mucosa towards the base.
        const tone = 1 + (vnz(p[0] * 3, p[1] * 3, p[2] * 3) - 0.5) * 0.05;
        C.push(...mixc([0.93, 0.62, 0.62], [0.82, 0.43, 0.44], sstep(0.12, 0.6, depth)).map((x) => x * tone));
      }
    }
    for (let a = 0; a < NU; a++)
      for (let b = 0; b < NP; b++) {
        const [A, B, E, F] = [a * NP + b, a * NP + ((b + 1) % NP), (a + 1) * NP + b, (a + 1) * NP + ((b + 1) % NP)];
        for (const tri of [[A, E, B], [B, E, F]]) {
          // Wind every triangle to agree with its normals.
          const [i0, i1, i2] = tri.map((x) => x * 3);
          const ux = [0, 1, 2].map((k) => P[i1 + k] - P[i0 + k]), vx = [0, 1, 2].map((k) => P[i2 + k] - P[i0 + k]);
          const fn = [ux[1] * vx[2] - ux[2] * vx[1], ux[2] * vx[0] - ux[0] * vx[2], ux[0] * vx[1] - ux[1] * vx[0]];
          const dot = [0, 1, 2].reduce((sum, k) => sum + fn[k] * (N[i0 + k] + N[i1 + k] + N[i2 + k]), 0);
          I.push(...(dot >= 0 ? tri : [tri[0], tri[2], tri[1]]));
        }
      }
    add(dentition, t.f, "gum", { P, C, I, N });
  });
}

/* ------------------------------------------------ file */

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene("dentistry");
const clearcoat = doc.createExtension(KHRMaterialsClearcoat);
const material = (name, roughness, metalness, coat) => {
  const m = doc.createMaterial(name).setRoughnessFactor(roughness).setMetallicFactor(metalness);
  if (coat) m.setExtension("KHR_materials_clearcoat", clearcoat.createClearcoat().setClearcoatFactor(coat).setClearcoatRoughnessFactor(0.3));
  return m;
};
const MATERIAL = {
  crown: material("enamel", 0.32, 0, 0.35),
  root: material("cementum", 0.7, 0, 0),
  pulp: material("pulp", 0.45, 0, 0),
  gum: material("gingiva", 0.42, 0, 0.3),
  implant: material("titanium", 0.35, 0.85, 0),
};

let triangles = 0;
function add(dentition, tooth, layer, data) {
  const P = new Float32Array(data.P.map((v) => v * UNIT));
  const N = data.N ? new Float32Array(data.N) : normals(data.P, data.I);
  const C = new Uint8Array((data.C.length / 3) * 4);
  for (let i = 0; i < data.C.length / 3; i++) {
    for (let k = 0; k < 3; k++) C[i * 4 + k] = Math.round(linear(Math.min(1, Math.max(0, data.C[i * 3 + k]))) * 255);
    C[i * 4 + 3] = 255;
  }
  triangles += data.I.length / 3;
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setMaterial(MATERIAL[layer])
    .setIndices(accessor("SCALAR", new Uint32Array(data.I)))
    .setAttribute("POSITION", accessor("VEC3", P))
    .setAttribute("NORMAL", accessor("VEC3", N))
    .setAttribute("COLOR_0", accessor("VEC4", C).setNormalized(true));
  const name = `${dentition}_${tooth}_${layer}`;
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)).setExtras({ dentition, tooth, layer }));
}

for (const dentition of ["adult", "mixed", "primary"]) {
  buildArch(dentition, true, add);
  buildArch(dentition, false, add);
}

await doc.transform(prune(), draco({ quantizePosition: 14, quantizeNormal: 8, quantizeColor: 8, encodeSpeed: 2, decodeSpeed: 5 }));
const io = new NodeIO()
  .registerExtensions([KHRDracoMeshCompression, KHRMaterialsClearcoat])
  .registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule(), "draco3d.decoder": await draco3d.createDecoderModule() });
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const file = path.join(root, "public", "3d-models", "organs", "dentistry", "model.glb");
await io.write(file, doc);
console.log(`${file}: ${scene.listChildren().length} parts, ${triangles} triangles`);
