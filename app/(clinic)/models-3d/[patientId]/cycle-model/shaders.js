// GLSL shared by every organ. All positions are millimetres in the organ's own local space.
export const COMMON = /* glsl */`
precision highp float; precision highp sampler3D;
uniform vec3 uEye, uKey, uFill;           // camera position and light directions, organ-local
uniform vec4 uPl[3]; uniform vec3 uOn;    // cutting planes: dot(n,p) > d is removed
uniform float uDay;
uniform sampler3D tX;                     // baked tiling noise: value, fbm, cell distance, cell id
float h13(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float vn(vec3 p){return textureLod(tX,p/24.,0.).r;}
float fbm(vec3 p){return textureLod(tX,p/12.,0.).g;}
vec2 wor(vec3 p){vec4 t=textureLod(tX,p/12.,0.);return vec2(t.b*1.2,t.a);}
float vein(vec3 p,float w){float a=abs(vn(p)-.5)*2.,b=abs(vn(p*2.3+9.)-.5)*2.;return max(1.-smoothstep(0.,w,a),.6*(1.-smoothstep(0.,w*1.3,b)));}
vec3 C(int h){vec3 c=vec3((h>>16)&255,(h>>8)&255,h&255)/255.;return pow(c,vec3(2.2));}
bool cut(vec3 p,int skip){for(int i=0;i<3;i++)if(i!=skip&&uOn[i]>.5&&dot(uPl[i].xyz,p)>uPl[i].w)return true;return false;}
vec3 lit(vec3 a,vec3 n,vec3 v,float gloss,float wet){
 if(dot(n,v)<0.)n=-n;
 float k=clamp(dot(n,uKey)*.72+.28,0.,1.),f=clamp(dot(n,uFill)*.5+.5,0.,1.),nv=clamp(dot(n,v),0.,1.);
 vec3 scatter=mix(a,a*vec3(1.25,.55,.5),1.-k);
 vec3 c=scatter*(k*k*vec3(1.8,1.7,1.6)+f*vec3(.3,.34,.42)+.16);
 vec3 h=normalize(uKey+v),h2=normalize(uFill+v);float fr=.035+.6*pow(1.-nv,5.);
 c+=wet*(pow(max(dot(n,h),0.),gloss)*vec3(1.,.96,.92)*1.1+pow(max(dot(n,h2),0.),gloss*.45)*vec3(.3,.36,.42)+fr*vec3(.34,.4,.5));
 return c;}
vec3 bump(vec3 n,vec3 p,float s,float f){float e=.35/f;float a=fbm(p*f);
 vec3 g=vec3(fbm((p+vec3(e,0,0))*f)-a,fbm((p+vec3(0,e,0))*f)-a,fbm((p+vec3(0,0,e))*f)-a)/e;g-=n*dot(g,n);return normalize(n-g*s);}
`;
const OUT = `\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n`;

export const VERT = /* glsl */`varying vec3 vP,vN;void main(){vP=position;vN=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
// Outer surface of uterus / tube / vagina
export const SURF = COMMON + /* glsl */`
varying vec3 vP,vN;uniform int uKind;uniform float uAlpha,uHi;uniform vec3 uFim,uEos;
void main(){vec3 p=vP;if(cut(p,-1))discard;
 vec3 v=normalize(uEye-p),n=normalize(vN);if(dot(n,v)<0.)n=-n;vec3 a;float wet=.6,gl=48.;
 float m=fbm(p*.22),fi=fbm(p*1.7);
 if(uKind==0){                                      // uterus: serosa over muscle, paler cervix
  a=mix(C(0xc4746c),C(0xdf9d90),m*1.2-.1);a=mix(a,C(0xa94f4c),.35*smoothstep(.5,.8,fbm(p*.5+4.)));
  float c=1.-smoothstep(-19.,-9.,p.y);a=mix(a,mix(C(0xdc9b93),C(0xebb9ae),fi),c);
  a=mix(a,C(0x9e2f35),.5*vein(p*.16+vec3(0,2.,0),.055)*(1.-c*.7));a=mix(a,C(0x6c4a72),.22*vein(p*.21+30.,.05)*(1.-c));
  float os=length(p-uEos);a=mix(a,C(0xc2484a),1.-smoothstep(2.,5.5,os));
  n=bump(n,p,.16,.55);n=bump(n,p,.05,2.2);
 }else if(uKind==1){                                // tube: pink wall, deep red fimbriae
  a=mix(C(0xcf7470),C(0xe5a398),m);float f=1.-smoothstep(5.,17.,length(p-uFim));a=mix(a,mix(C(0xb53b40),C(0xd9635f),fi),f*.9);
  a=mix(a,C(0x98262e),.45*vein(p*.42,.09));n=bump(n,p,.12+.18*f,.9+f*.8);wet=.7;
 }else if(uKind==3){                                // ligaments: pale fibrous cords
  a=mix(C(0xd49a88),C(0xf0d3c2),vn(p*vec3(1.2,4.,4.)));a=mix(a,C(0xb4544f),.4*vein(p*.5,.08));n=bump(n,p*vec3(.4,1.6,1.6),.2,1.);
 }else if(uKind==4){                                // mesosalpinx: thin sheet carrying small vessels
  a=mix(C(0xd98d82),C(0xeab9a8),fi);a=mix(a,C(0x9c2830),.75*vein(p*.3+5.,.07));n=bump(n,p,.1,.6);wet=.5;
 }else{                                             // vaginal cuff with rugae
  a=mix(C(0xc9706e),C(0xe3a099),fi);n=bump(n,p*vec3(.5,1.,1.6),.3,.9);wet=.7;}
 vec3 c=lit(a,n,v,gl,wet);c+=uHi*vec3(.02,.09,.2);
 gl_FragColor=vec4(c,uAlpha+(1.-uAlpha)*.55*pow(1.-abs(dot(n,v)),2.)*step(uAlpha,.99));${OUT}}`;

// Pelvic bone: outer surface, and the sawn face (uCap) of compact or spongy bone
export const BONE = COMMON + /* glsl */`
varying vec3 vP,vN;uniform float uAlpha,uHi;uniform vec2 uPart;uniform int uCap,uSpongy,uSelf;
void main(){vec3 p=vP;if(cut(p,uCap==1?uSelf:-1))discard;vec3 v=normalize(uEye-p),n;vec3 a;
 if(uCap==1){n=uPl[uSelf].xyz;
  if(uSpongy==1){vec2 w=wor(p*.62);float h=vn(p*1.9),tr=smoothstep(.3,.62,.5*w.x+.55*h);a=mix(C(0xb87a58),C(0xecd6b2),tr);n=normalize(n+(vec3(h,w.x,w.y)-.5)*.3);}
  else a=mix(C(0xe9dcc0),C(0xf7efdc),vn(p*1.5));
 }else{n=normalize(vN);float m=fbm(p*.07),d=fbm(p*.6);
  a=mix(C(0xd6bf97),C(0xf0e4c9),m*.7+d*.45);a=mix(a,C(0xa98660),.4*smoothstep(.56,.8,fbm(p*.16+3.)));n=bump(n,p,.22,.32);n=bump(n,p,.08,1.3);}
 vec3 c=lit(a,n,v,26.,.16);c+=uHi*vec3(.02,.09,.2);gl_FragColor=vec4(c,uAlpha);${OUT}}`;

// Cut face of uterus + vagina: reads tissue distances from the volume, then looks on into the open cavity
export const CAPV = /* glsl */`uniform mat4 uInv;varying vec3 vP;void main(){vec4 w=modelMatrix*vec4(position,1.);vP=(uInv*w).xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
export const CAPU = COMMON + /* glsl */`
varying vec3 vP;uniform sampler3D tV;uniform vec3 uLo,uN,uIos;uniform float uH;uniform int uSelf;uniform vec2 uShow;
uniform float uT,uSl,uCx,uBleed,uSec,uProl,uClear;
vec3 V(vec3 p){vec3 q=((p-uLo)/uH+.5)/uN;if(any(lessThan(q,vec3(0)))||any(greaterThan(q,vec3(1))))return vec3(9);return textureLod(tV,q,0.).rgb;}
float upz(vec3 p){return smoothstep(uIos.y-3.,uIos.y+6.,p.y);}
float sl(vec3 p){float t=smoothstep(17.,22.,abs(p.x-1.));return mix(mix(uCx,uSl,upz(p)),.25,t);}
int cls(vec3 p,vec3 v){float s=sl(p);
 if(uShow.x>.5){if(v.y<s&&(v.x<.35||v.y<0.))return 2;if(v.x<0.||v.y<0.)return 1;}
 if(uShow.y>.5&&v.z<0.)return 3;return 0;}
vec3 gradG(vec3 p){float e=1.3;return normalize(vec3(V(p+vec3(e,0,0)).y-V(p-vec3(e,0,0)).y,V(p+vec3(0,e,0)).y-V(p-vec3(0,e,0)).y,V(p+vec3(0,0,e)).y-V(p-vec3(0,0,e)).y)+1e-5);}
// colour in rgb, relief in a
vec4 tissue(vec3 p,vec3 v){
 float u=upz(p),s0=sl(p),s=v.y-s0,tube=smoothstep(17.,22.,abs(p.x-1.)),T=mix(1.1,uT,u)*(1.-.6*tube);
 T*=1.+.14*(vn(p*.6)-.5);
 vec3 N=gradG(p),f=p-N*v.y;                         // f: foot point on the lining, constant along a gland
 // myometrium: interlacing muscle bundles and arcuate vessels
 float w1=vn(p*vec3(.35,.35,.35)+2.*vn(p*.12)),b=vn(vec3(p.x*.9+6.*w1,p.y*.9-5.*w1,p.z*.9)*1.1),b2=vn(vec3(p.x*2.6+9.*w1,p.y*2.6-9.*w1,p.z*2.6));
 vec3 my=mix(C(0xa8544c),C(0xd48b7a),b*.65+b2*.35);my=mix(my,C(0xe2aa96),.35*smoothstep(.62,.9,b2));
 float e=b2*.35+b*.4,dOut=-v.x,mid=smoothstep(2.,4.5,dOut)*smoothstep(uT+.8,uT+3.5,s);
 vec2 k=wor(p*.4);float r=.2+.1*k.y;if(k.y>.35){float q=k.x-r*mid;my=mix(my,C(0xe9b9aa),(1.-smoothstep(.02,.1,q))*mid);my=mix(my,C(0x6d1119),(1.-smoothstep(-.07,-.02,q))*mid);e-=(1.-smoothstep(-.1,0.,q))*mid*.5;}
 my=mix(my,C(0x9c4644),.55*(1.-smoothstep(0.,2.6,s-T))*step(T,s));  // junctional zone
 vec3 cx=mix(C(0xdba198),C(0xefcbbd),b2*.6+b*.3);   // cervix: fibrous stroma
 vec3 col=mix(cx,my,u);
 // lining
 if(s<T){float q=clamp(s/T,0.,1.);vec3 en;
  if(u>.5){
   float wob=uSec*.42*sin(q*T*2.6+h13(floor(f*1.2))*6.);vec3 g=f+vec3(wob,wob*.7,-wob)*.8;
   vec2 c=wor(g*1.25);float rad=mix(.16,.33,uSec)*(1.-.35*smoothstep(.7,1.,q)),d=c.x-rad;
   en=mix(C(0xc65a5c),C(0xeaa08f),vn(p*2.2)*.6+.3*uSec);en=mix(en,C(0xa73c44),.6*smoothstep(.68,.76,q));
   float gl=smoothstep(1.,.93,q);
   en=mix(en,C(0xf6cfb4),(1.-smoothstep(.03,.11,abs(d)))*gl*.85);en=mix(en,mix(C(0x8e3238),C(0xecc7a4),uSec),(1.-smoothstep(-.06,0.,d))*gl);
   vec3 gs=f+vec3(sin(q*T*5.),cos(q*T*5.),sin(q*T*5.+2.))*.16*(.3+uSec);vec2 a=wor(gs*.62+40.);
   en=mix(en,C(0x8a0d18),(1.-smoothstep(.09,.14,a.x))*step(.12,q)*(.35+.65*max(uProl,uSec)));
   en=mix(en,C(0xf0b7a2),(1.-smoothstep(.0,.3,s))*.6);
   float cl=smoothstep(.52-.2*uBleed,.62,fbm(p*.9+uDay*.05))*uBleed*smoothstep(1.,.55,q);en=mix(en,C(0x5e0610),cl);
   e=.5*vn(p*3.)-(1.-smoothstep(-.06,0.,d))*.5*gl-cl*.3;
  }else{en=mix(C(0xc4524f),C(0xe79a8a),vn(f*vec3(2.2,.9,2.2)+q*2.));e=vn(f*3.)*.6;}
  col=mix(col,en,1.-smoothstep(.9,1.,q)*.5);}
 float per=smoothstep(-.55,-.1,v.x)*step(2.,v.y);col=mix(col,C(0xe9bfb0),per*.7);
 return vec4(col,e);}
vec4 vag(vec3 p,vec3 v){float b=vn(p*2.),q=smoothstep(-.8,-.1,v.z);vec3 c=mix(mix(C(0xb9605c),C(0xd98e82),b),C(0xefc0b2),q*.7);return vec4(c,b*.5);}
void main(){vec3 p=vP;if(cut(p,uSelf))discard;vec3 v=V(p);int c=cls(p,v);if(c==0)discard;
 vec3 rd=normalize(p-uEye),n=uPl[uSelf].xyz,col;
 if(dot(n,-rd)<0.)n=-n;
 if(c!=2){vec4 t=c==1?tissue(p,v):vag(p,v);float lin=c==1?step(v.y-sl(p),uT)*upz(p):0.;
  col=lit(t.rgb*(.86+.28*t.a),bump(n,p,.1*(1.-.6*lin),1.3),-rd,60.,.38);
 }else{                                             // open cavity: march on until the far wall
  vec3 q=p;float t=0.;int k=2;for(int i=0;i<44;i++){t+=.42;q=p+rd*t;v=V(q);k=cls(q,v);if(k!=2)break;}
  vec3 nn=-gradG(q);float u=upz(q);
  vec3 a=tissue(q,vec3(v.x,sl(q)+.02,v.z)).rgb;a=mix(a,C(0xd76a66),.45);
  vec2 pit=wor((q-gradG(q)*v.y)*1.25);a=mix(a,C(0x8e2a31),(1.-smoothstep(.1,.2,pit.x))*.6*u);
  a=mix(a,C(0x6b0812),uBleed*u*smoothstep(.35,.6,fbm(q*.5))*.9);
  col=lit(a,bump(nn,q,.3,1.1),-rd,40.,.5)*(1.-.45*smoothstep(0.,14.,t));
  float bl=uBleed*(1.-exp(-t*.5));col=mix(col,lit(C(0x6f0711),n,-rd,90.,1.),bl*.85);
  float mu=(1.-u)*(1.-exp(-t*mix(1.6,.45,uClear)));col=mix(col,lit(mix(C(0xe6d3a8),C(0xdfe9ea),uClear),n,-rd,120.,1.2),mu*(1.-uBleed)*mix(.75,.42,uClear));
 }
 gl_FragColor=vec4(col,1.);${OUT}}`;

export const CAPT = COMMON + /* glsl */`
varying vec3 vP;uniform sampler3D tV;uniform vec3 uLo,uN;uniform float uH;uniform int uSelf;
void main(){vec3 p=vP;if(cut(p,uSelf))discard;vec3 q=((p-uLo)/uH+.5)/uN;if(any(lessThan(q,vec3(0)))||any(greaterThan(q,vec3(1))))discard;
 float r=textureLod(tV,q,0.).r;if(r>0.)discard;vec3 rd=normalize(p-uEye);float b=vn(p*5.);
 vec3 a=mix(C(0xb0504e),C(0xe0988a),b);a=mix(a,C(0xf2c4b4),smoothstep(-.3,-.05,r)*.8);
 gl_FragColor=vec4(lit(a,uPl[uSelf].xyz,-rd,60.,.4),1.);${OUT}}`;

// Ovary: HuBMAP shape ray-marched from its volume; follicles / corpus luteum are analytic bodies placed inside
export const OVARY = COMMON + /* glsl */`
varying vec3 vP;uniform sampler3D tV;uniform vec3 uLo,uN,uApex;uniform float uH,uRup,uStig,uHi;uniform vec4 uF[10],uK[10];uniform mat4 projectionMatrix,modelMatrix;
float sm(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float base(vec3 p){vec3 q=((p-uLo)/uH+.5)/uN;return textureLod(tV,clamp(q,0.,1.),0.).r;}
float map(vec3 p){float d=base(p);for(int i=0;i<3;i++)if(uF[i].w>.4)d=sm(d,length(p-uF[i].xyz)-uF[i].w-.7,3.2);
 if(d>1.6)return d-.35;
 d+=.9*uRup*(1.-smoothstep(0.,2.6,length(p-uApex)));return d+(vn(p*.55)-.5)*.5+(vn(p*1.6)-.5)*.12;}
vec3 nor(vec3 p){vec2 e=vec2(.18,0);return normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));}
float sph(vec3 o,vec3 d,vec3 c,float r,bool far){vec3 q=o-c;float b=dot(q,d),h=b*b-dot(q,q)+r*r;if(h<0.)return -1.;h=sqrt(h);return far?-b+h:-b-h;}
vec3 follicle(vec3 p,vec3 rd,vec3 n,vec4 F,vec4 K){vec3 q=p-F.xyz;float L=length(q),r=F.w;vec3 dir=q/max(L,1e-3);
 if(K.x<1.5){                                       // antral or dominant follicle
  float w=.32+.085*r,ri=r-w,x=(r-L)/w;
  if(L>ri){float g=vn(p*7.);vec3 th=mix(C(0xb23c42),C(0xd97a70),g);th=mix(th,C(0x7a0f1a),step(.72,vn(p*3.4))*.7);
   vec3 gr=mix(C(0xe8c08d),C(0xf6dcb0),g);vec3 a=mix(th,gr,smoothstep(.42,.5,x));a=mix(a,C(0x9d4a3c),(1.-smoothstep(.0,.05,abs(x-.46)))*.6);
   return lit(a,normalize(n+(g-.5)*.25),-rd,60.,.45);}
  vec3 od=normalize(K.w*vec3(-.5,0,0)+vec3(0,.62,.6));float cr=min(.5+.13*r,ri*.62);vec3 oc=F.xyz+od*(ri-cr*.55);
  float tf=sph(p,rd,F.xyz,ri,true);vec3 e=p+rd*tf,en=normalize(F.xyz-e);
  vec3 a=mix(C(0xdca47e),C(0xf0cda0),vn(e*4.));a=mix(a,C(0xb5413f),.35*vein(e*.7,.12));vec3 c=lit(a,bump(en,e,.25,1.6),-rd,50.,.5);
  float th=sph(p,rd,oc,cr,false);float dep=tf;
  if(th>0.||length(p-oc)<cr){float t=max(th,0.);vec3 hq=p+rd*t;vec3 m=cross(rd,oc-p);float miss=length(m)/cr;
   vec3 k=mix(C(0xe3a55f),C(0xf7d79c),vn(hq*9.));vec3 cc=lit(k,bump(normalize(hq-oc),hq,.5,3.),-rd,40.,.6);
   if(miss<.5){float z=smoothstep(.36,.42,miss);vec3 oo=lit(mix(C(0xf3a04a),C(0xfff3cf),z),normalize(hq-oc),-rd,60.,.9);if(miss<.14)oo*=vec3(.62,.4,.35);cc=mix(oo,cc,smoothstep(.46,.5,miss)*.9);}
   c=cc;dep=t;}
  vec3 fl=C(0xe9cf96);c=mix(c,c*fl*1.25,1.-exp(-dep*.16));
  vec3 hv=normalize(uKey-rd);c+=pow(max(dot(n,hv),0.),160.)*.35;return c;}
 if(K.x<2.5){                                       // corpus luteum: folded yellow wall around a clot
  float f=abs(vn(dir*3.6+K.w)-.5)*2.,f2=abs(vn(dir*7.+3.)-.5)*2.;float ri=r*(1.-K.y*(1.05-.5*f-.2*f2)),g=vn(p*5.);
  if(L>ri){float x=(L-ri)/max(r-ri,.01);vec3 y=mix(C(0xd98a26),C(0xf6c552),g*.7+.3*f);y=mix(C(0xd8956f),y,K.z);
   y=mix(y,C(0x9b3a22),(1.-smoothstep(.0,.13,f))*smoothstep(.15,.6,x)*.75);y=mix(y,C(0xb4552c),smoothstep(.86,.95,x)*.8);y=mix(y,C(0xf9e2a8),(1.-smoothstep(0.,.09,x))*.7);
   y=mix(y,C(0x8a1018),step(.8,vn(p*2.7+8.))*.5);return lit(y,normalize(n+(vec3(g,f,f2)-.5)*.5),-rd,50.,.5);}
  vec3 clot=mix(C(0x3a070a),C(0x7d2023),smoothstep(.3,.7,fbm(p*.9))),fib=mix(C(0xcfae98),C(0xe9d5c4),vn(p*3.));float o=smoothstep(17.5,23.,uDay+(vn(p)-.5)*4.);if(K.w>5.)o=1.;
  return lit(mix(clot,fib,o),normalize(n+(vn(p*3.)-.5)*.4),-rd,70.,.8);}
 vec3 s=mix(C(0xe6d6cb),C(0xfaf3ea),vn(vec3(p.x*2.,p.y*2.,p.z*6.)));return lit(s,n,-rd,50.,.35);} // corpus albicans
vec3 inside(vec3 p,vec3 rd,vec3 n){
 int hit=-1;float hr=0.,wv=.75+.5*vn(p*.9);
 for(int i=9;i>=0;i--){float r=uF[i].w*(uK[i].x>2.5?wv:1.);if(r>.15&&length(p-uF[i].xyz)<r){hit=i;hr=r;}}
 if(hit>=0)return follicle(p,rd,n,vec4(uF[hit].xyz,hr),uK[hit]);
 float d=map(p),w=vn(p*.5),b=vn(p*vec3(2.,2.,2.)+5.*w);
 vec3 co=mix(C(0xc27c70),C(0xe3ab98),b),me=mix(C(0xa84a4a),C(0xd1857a),vn(p*1.6+3.*w));vec3 a=mix(me,co,smoothstep(-3.8,-2.2,d));
 vec2 v=wor(p*.62);float md=1.-smoothstep(-3.8,-2.6,d);if(v.y>.3){float q=v.x-.27*md;a=mix(a,C(0xecc0b2),(1.-smoothstep(.02,.09,q))*md);a=mix(a,mix(C(0x7a0f1a),C(0x4f1a33),step(.65,v.y)),(1.-smoothstep(-.06,-.02,q))*md);}
 vec2 pf=wor(p*1.15+11.);float cz=smoothstep(-2.5,-2.,d)*(1.-smoothstep(-.75,-.55,d));if(pf.y>.45){a=mix(a,C(0xf9e0c0),(1.-smoothstep(.17,.21,pf.x))*cz);a=mix(a,C(0x9b3f3a),(1.-smoothstep(.05,.08,pf.x))*cz);}
 for(int i=0;i<3;i++){float L=length(p-uF[i].xyz)-uF[i].w;if(uF[i].w>2.)a=mix(a,C(0xb4464a),(1.-smoothstep(0.,.9,L))*.5);}
 a=mix(a,C(0xf5e2d6),smoothstep(-.62,-.3,d));return lit(a,normalize(n+(b-.5)*.22),-rd,55.,.4);}
vec3 outside(vec3 p,vec3 rd){vec3 n=nor(p);float m=fbm(p*.4);vec3 a=mix(C(0xd9aca0),C(0xf1ddd0),m*1.3-.1);a=mix(a,C(0xb96a68),.35*smoothstep(.55,.75,fbm(p*.8+4.)));
 a=mix(a,C(0xa8383e),.4*vein(p*.36,.06));
 for(int i=0;i<10;i++){float r=uF[i].w;if(r<.4)continue;float L=length(p-uF[i].xyz)-r;float k=(1.-smoothstep(.4,2.3,L))*smoothstep(.4,2.,r);
  vec3 t=uK[i].x<1.5?mix(C(0xc99aa0),C(0xdcc3c6),m):uK[i].x<2.5?mix(C(0xc9702f),C(0xe9a945),uK[i].z*m*1.5):C(0xefe6dc);
  a=mix(a,t,k*.8);if(uK[i].x<2.5)a=mix(a,C(0xa3202c),k*.6*vein(p*.5+2.,.09));}
 float A=length(p-uApex);a=mix(a,C(0xf4e3dc),uStig*(1.-smoothstep(1.2,2.8,A)));a=mix(a,C(0x6a0812),uRup*(1.-smoothstep(.9,2.4,A+vn(p*2.)*.8)));
 return lit(a,bump(n,p,.1,1.4),-rd,70.,.8)+uHi*vec3(.02,.09,.2);}
void main(){vec3 rd=normalize(vP-uEye),lo=uLo+uH,hi=uLo+uH*(uN-2.),a=(lo-uEye)/rd,b=(hi-uEye)/rd,mn=min(a,b),mx=max(a,b);
 float t0=max(max(max(mn.x,mn.y),mn.z),0.),t1=min(min(mx.x,mx.y),mx.z);int face=-1;
 for(int i=0;i<3;i++)if(uOn[i]>.5){float d=dot(uPl[i].xyz,rd),t=(uPl[i].w-dot(uPl[i].xyz,uEye))/d;if(d<0.){if(t>t0){t0=t;face=i;}}else t1=min(t1,t);}
 if(t0>=t1)discard;vec3 p=uEye+rd*t0,c;
 if(face>=0&&map(p)<0.)c=inside(p,rd,uPl[face].xyz);
 else{float t=t0;bool hit=false;for(int i=0;i<56;i++){p=uEye+rd*t;float d=map(p);if(d<.03){hit=true;break;}t+=max(d*.85,.04);if(t>t1)break;}if(!hit)discard;c=outside(p,rd);}
 gl_FragColor=vec4(c,1.);vec4 q=projectionMatrix*viewMatrix*modelMatrix*vec4(p,1.);gl_FragDepth=q.z/q.w*.5+.5;${OUT}}`;

// Released egg inside its cumulus, drawn far larger than life
export const EGG = COMMON + /* glsl */`varying vec3 vP,vN;uniform float uFade;
void main(){vec3 v=normalize(uEye-vP),n=normalize(vN);float x=sqrt(max(0.,1.-pow(dot(n,v),2.)));float g=vn(vP*4.);
 vec3 a=x<.42?mix(C(0xf39a3c),C(0xffd58a),g):x<.52?C(0xfff6dc):mix(C(0xf0b25e),C(0xffe2a6),g);if(x<.13)a=C(0xa8502c);
 gl_FragColor=vec4(lit(a,n,v,50.,.8)*1.15,uFade*(x<.52?1.:mix(.85,.25,smoothstep(.52,1.,x))));${OUT}}`;
