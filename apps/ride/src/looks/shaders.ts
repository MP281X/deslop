// Shared WebGL2 GLSL 300 es shaders and procedural LUT textures for the ink-and-paint world.
import {Array, MutableRef, Number, Option, Predicate, Tuple} from 'effect'

import {mat4} from './stage.ts'
import type {Mat4, Program, Stage} from './stage.ts'

const STONE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
layout(location=3) in vec4 a;
layout(location=4) in float top;
uniform mat4 uViewProj,uNearM;
uniform vec3 uSun;
out vec3 vW,vS,vH;
out vec4 vU;
flat out vec4 fK,fL;
flat out vec3 fX,fY;
float h1(float n){ return fract(sin(n*127.1+11.7)*43758.5453); }
void main(){
  vec3 P=position,n=normal;
  float id=floor(top/1000.),kind=floor(a.x+.5),seed=a.z;
  vW=P;
  gl_Position=uViewProj*vec4(P,1.);
  float nl=dot(n,uSun),hz=a.w;
  bool flr=kind>8.5&&kind<9.5,roof=abs(n.y)>.5;
  mat3 M=mat3(uNearM);
  vH=vec3(clamp(a.y,0.,1.),hz,top-id*1000.);
  float W=flr?.50:mix(.95,4.5,smoothstep(0.,.6,hz))*(.8+.5*h1(seed));
  vec2 q=uv/W;
  if(flr) q=vec2(q.x+q.y*.18,q.y-q.x*.18);
  vU=vec4(uv,q*vec2(.0625,.047619)+vec2(h1(seed+3.),h1(seed+5.)));
  vec3 tx=abs(n.x)>.5?vec3(0.,0.,1.):vec3(1.,0.,0.),ty=roof?vec3(0.,0.,1.):vec3(0.,1.,0.);
  float m=min(W,.9);
  fX=M*tx*.55*m;
  fY=M*ty*.8*m;
  fK=vec4(kind,seed,nl,-nl*.25/79.5);
  vS=(uNearM*vec4(P+n*(.02+.16*(1.-nl)*(1.-nl)),1.)).xyz;
  if(kind>10.5){ vS=(uNearM*vec4(P+vec3(0.,.06,0.),1.)).xyz; fX=M*vec3(.7,0.,0.); fK.w=-.34*uSun.y/79.5; }
  fL=vec4(1.,1.,1.,0.);
  if(seed<0.){
    float k=h1(floor(seed*.19));
    vec3 t=k<.26?vec3(1.,.80,.68):k<.48?vec3(1.,.90,.66):k<.66?vec3(.80,.93,.88):k<.80?vec3(1.,.70,.62):vec3(1.);
    fL.rgb=t;
    if(roof) fL=vec4(k<.40?vec3(.90,.45,.33):k<.62?vec3(.42,.62,.36):k<.8?vec3(.93,.78,.56):vec3(.55,.66,.82),1.);
  }
}`

// Instanced grass fragment shader.
const GRASS_FS = `#version 300 es
precision highp float;
in vec3 vC0,vC1,vC2;
in float vH,vS;
out vec4 o;
void main(){
  vec3 c=vH<.30?vC0:(vH+vS*.10<.66?vC1:vC2);
  o=vec4(c,1.);
}`

// Fullscreen sky ray vertex shader.
const SKY_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 position;
uniform mat4 uInv;
uniform vec3 uCamPos;
out vec3 vD;
void main(){
  vec4 p=uInv*vec4(position,1.,1.);
  vD=p.xyz/p.w-uCamPos;
  gl_Position=vec4(position,.99999,1.);
}`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL shader source
const STROKE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 d;
layout(location=2) in vec4 s;
layout(location=3) in vec2 e;
uniform mat4 uViewProj,uProj;
uniform vec2 uRes;
uniform float uDpr;
out float vK,vT,vH;
out vec3 vW;
void main(){
  vec3 P=position,D=d;
  float id=floor((e.y+.001)/10.);
  vW=P;
  vec4 p=uViewProj*vec4(P,1.);
  vec4 q=uViewProj*vec4(P+D*.05,1.);
  vec2 a=p.xy/p.w,b=q.xy/q.w;
  vec2 t=(b-a)*uRes;
  t=length(t)<1e-6?vec2(1.,0.):normalize(t);
  if(q.w<.01) t=vec2(1.,0.);
  float w=s.x*uProj[1][1]*uRes.y*.5/max(p.w,.01);
  float mn=s.y*uDpr,mx=s.z*uDpr;
  w=clamp(w,mn,mx);
  if(s.x<=0.) w=0.;
  vK=min(1.,w/1.1);
  w=max(w,1.1)*step(.0001,s.x);
  p.xy+=vec2(-t.y,t.x)*e.x*w/uRes*p.w;
  p.z-=.0006*p.w;
  vT=s.w;
  vH=e.y-id*10.;
  gl_Position=p;
}`

const DEPTH_FS = `#version 300 es
precision highp float;
void main(){}`

// Flat coloured triangle vertex shader.
const FLAT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 col;
uniform mat4 uViewProj;
out vec3 vC;
void main(){
  vC=col;
  gl_Position=uViewProj*vec4(position,1.);
}`

// Flat coloured triangle fragment shader.
const FLAT_FS = `#version 300 es
precision highp float;
in vec3 vC;
out vec4 o;
void main(){ o=vec4(vC,1.); }`

const SKY_BAKE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 position;
out vec2 v;
void main(){
  v=position*.5+.5;
  gl_Position=vec4(position,0.,1.);
}`

export const TILE = 128
export const SLICES = 40
export const COLS = 8
export const ROWS = 5

export const PEN_GLSL = `
uniform sampler2D uHatch;
float pen2(vec2 p,float fw,float ly,float want,float amt,float seed){
  float l=log2(fw*want*uDpr),k=floor(l),fr=l-k,sp=exp2(-k),ys=exp2(-floor(log2(max(ly,fw*.6)*uDpr*150.)));
  mediump vec2 t=texture(uHatch,vec2(p.x*sp*.015625+seed*.171875,p.y*ys*.03125+seed*.137)).rg*1.3;
  mediump float a=min(fw*sp*1.2,.5);
  t.y+=fr*fr*1.2;
  t=clamp((vec2(amt)-t)/(2.*a)+.5,0.,1.);
  return max(t.x,t.y);
}
float pen(vec2 p,float want,float amt,float seed){
  vec2 f=max(fwidth(p),vec2(1e-5));
  return pen2(p,f.x,f.y,want,amt,seed);
}
`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL shader source
export const FIELD_GLSL = `
uniform highp sampler2D uWho;
uniform vec4 uPool;
uniform float uColour;
vec4 N4(vec2 p){ return texture(uNoise,p/256.); }
float raw(vec3 p){
  vec2 h=.5+.5*p.xz/(abs(p.xz)+24.);
  float y=max(p.y+6.,0.);
  float s=y/(y+10.)*39.,i=min(floor(s),38.);
  vec2 t=clamp(h*128.,.5,127.5);
  vec2 at=(vec2(mod(i,8.),floor(i/8.))*128.+t)/vec2(1024.,640.);
  vec2 v=texture(uWho,at).rg;
  return mix(v.x,v.y,s-i);
}
float ours(vec3 p){
  float g=raw(p);
  if(abs(g)>.9) return g;
  vec3 q=p-vec3(0.,1.5,0.);
  q*=min(1.,11./max(length(q),1e-4));
  vec4 a=N4(vec2((q.x+q.z*.6)*3.1,q.y*.34+q.z*.4)+7.);
  g+=(a.r-.5)*.72;
#ifdef WHOLE
  return g;
#endif
  vec4 b=N4(q.xy*6.+q.z*vec2(4.1,2.9)+90.);
  g+=(b.g-.5)*.22;
  float k=b.b;
  float s1=smoothstep(.80,.90,k),s2=smoothstep(.17,.08,k);
  g=mix(g,-.12,s1*step(0.,g)*step(g,.75));
  return mix(g,.12,s2*step(g,0.)*step(-.55,g));
}
float pool(vec3 p,float g){
  vec2 o=p.xz-uPool.xy;
  float r=dot(o,o)+1e-6;
  if(g<0.||r>uPool.z*uPool.z*6.8) return g;
  r=sqrt(r);
  vec2 e=o/r;
  return min(g,r-uPool.z*(.62+1.1*N4(e*2.3+3.).r*N4(e*7.+11.).g*1.7)+max(abs(p.y-uPool.w)-.6,0.)*2.);
}
`

export const LIGHT_GLSL = `
precision highp sampler2DShadow;
uniform vec3 uSun;
uniform sampler2DShadow uFar,uNear,uFig;
uniform mat4 uFarM,uNearM,uFigM;
bool in1(vec3 q){ return all(lessThan(abs(q-.5),vec3(.5))); }
float sunAt(vec3 ws,vec3 wf,float bias){
  vec3 q=(uNearM*vec4(ws,1.)).xyz*.5+.5;
  if(in1(q)){
    float s=texture(uNear,vec3(q.xy,q.z-bias));
    if(s>0.){
      q=(uFigM*vec4(ws,1.)).xyz*.5+.5;
      if(in1(q)) s*=texture(uFig,vec3(q.xy,q.z-.0012));
    }
    return s;
  }
  q=(uFarM*vec4(wf,1.)).xyz*.5+.5;
  return in1(q)?texture(uFar,vec3(q.xy,q.z-.0016)):1.;
}
float sun1(vec3 ws,vec3 wf,float bias){ return step(.5,sunAt(ws,wf,bias)); }
`

export const PLACE_PART_GLSL = `
vec3 P,N;vec2 T;vec4 A;float O;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 how;
layout(location=3) in vec4 iO;
layout(location=4) in vec4 iX;
layout(location=5) in vec4 iY;
layout(location=6) in vec4 iZ;
void place(){
  float tp=mix(1.,iX.w,position.y);
  vec3 q=vec3(position.x*tp,position.y,position.z*tp);
  P=iO.xyz+iX.xyz*q.x+iY.xyz*q.y+iZ.xyz*q.z;
  vec3 l=vec3(length(iX.xyz),length(iY.xyz),length(iZ.xyz))+1e-5;
  N=normalize(iX.xyz/(l.x*l.x)*normal.x+iY.xyz/(l.y*l.y)*normal.y+iZ.xyz/(l.z*l.z)*normal.z);
  T=vec2(
    how.x*dot(l,abs(step(vec3(-.5,.5,1.5),vec3(how.z))-step(vec3(.5,1.5,2.5),vec3(how.z)))),
    how.y*dot(l,abs(step(vec3(-.5,.5,1.5),vec3(how.w))-step(vec3(.5,1.5,2.5),vec3(how.w))))
  );
  float k=mod(iO.w,100.);
  A=vec4(k,0.,iY.w,iO.w>99.?1.:0.);
  O=iZ.w;
}
`

export const PLACE_SOLID_GLSL = `
vec3 P,N;vec2 T;vec4 A;float O;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
layout(location=3) in vec4 a;
layout(location=4) in float top;
void place(){ P=position; N=normal; T=uv; A=a; O=top; }
`

const BODY_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform sampler2D uNoise;
uniform float uDpr;
uniform vec3 uSun,uCamPos;
uniform sampler2DShadow uNear,uFig;
in vec3 vW,vN,vS;
in vec4 vU;
flat in vec4 fA,fB,fC,fI;
out vec4 o;
vec4 N4(vec2 p){ return texture(uNoise,p/256.); }
${PEN_GLSL}
void main(){
  vec3 n=normalize(vN),e=normalize(uCamPos-vW);
  float ne=dot(n,e);
  if(ne<0.){ n=-n; ne=-ne; }
  float nl=dot(n,uSun),kind=fA.w,seed=fB.w,g=vU.w,aa=max(fwidth(nl)*.7,.004);
  mediump float occ=vU.z;
  if(abs(g)<.9){
    vec3 q=vW-vec3(0.,1.5,0.);
    q*=min(1.,11./max(length(q),1e-4));
    g+=(N4(vec2((q.x+q.z*.6)*3.1,q.y*.34+q.z*.4)+7.).r-.5)*.72;
  }
  float ga=clamp(fwidth(g),.0005,.02),sh=1.;
  mediump vec3 c;
  if(nl>-.1){
    sh=texture(uNear,vec3(vS.xy*.5+.5,vS.z*.5+.4978));
    if(sh>0.) sh*=texture(uFig,vec3(vS.xy*(14.5/21.)+.5,vS.z*.5+.4988));
  }
  if(g>0.){
    mediump float br=N4(vU.xy*vec2(38.,9.)+seed).r-.5,b2=N4(vU.xy*vec2(11.,4.)+seed*3.).g-.5;
    mediump float v=(nl*.62+.34)*mix(.52,1.,sh)-occ*.25+br*.13+b2*.14,w=.02+aa*.4,x=v+fI.z;
    bool steel=kind>3.5&&kind<4.5;
    if(steel) x+=b2*.3;
    c=mix(mix(fC.rgb,fB.rgb,smoothstep(.30-w,.30+w,x)),fA.rgb,smoothstep(.62-w,.62+w,x));
    if(steel){
      float bev=step(.085+br*.012,vU.x)*step(.2,vU.y);
      c=mix(mix(c,vec3(.50,.65,.95),.55*step(vU.x,.085)),vec3(1.,.98,.93),bev);
      c=mix(c,vec3(1.),step(abs(fract(vU.y*.62+vU.x*1.1+.3)-.5),.045+.03*br));
    }
    if(fC.w>.5) c=mix(c,mix(vec3(.35,.60,.98),c,.25),smoothstep(.74,.80,1.-ne+br*.2)*step(.1,n.y+.35)*(1.-smoothstep(.3,.5,v))*.8);
    c=mix(vec3(.99,.95,.86),c,smoothstep(.018,.018+ga*1.5,g));
  } else {
    float lit=smoothstep(.18-aa,.18+aa,nl)*sh,am=0.,want=6.;
    vec2 u=vU.xy;
    mediump float pc=.035;
    c=vec3(mix(fI.x,fI.y,lit));
    if(kind>7.5&&kind<8.5) c=vec3(.80,.035,.02);
    if(kind>.5&&kind<1.5){ am=smoothstep(.45,.95,nl)*(1.-occ)*mix(.35,1.,sh)*.62; want=5.5; pc=.60; }
    else if(kind>5.5&&kind<7.5){ am=smoothstep(.62,.97,nl)*(1.-occ)*.5; pc=.52; }
    else if(fI.w>0.){
      float l=occ*.5;
      if(kind>2.5&&kind<3.5){ u=u.yx; want=5.5; l=smoothstep(.5,.2,nl)*.25+occ*.6; }
      else if(kind>3.5&&kind<4.5){ float b=N4(u*vec2(1.2,.35)+seed).a; c+=.07*step(.62,b); want=7.; l=.10+occ*.6+.25*step(.7,b); }
      else if(kind>9.) l=.08;
      am=mix(fI.w+occ*.65,l,lit);
    }
    if(am>.05) c=mix(c,vec3(pc),pen(u,want,am,seed));
    if(g>-.6){
      vec3 rq=vW-vec3(0.,1.5,0.);
      rq*=min(1.,11./max(length(rq),1e-4));
      float rz=N4(rq.xz*1.7+rq.y*vec2(1.1,1.9)+31.).b,rim=.05+.42*rz*rz;
      c=mix(vec3(.022),c,smoothstep(rim,rim+ga*1.5,-g)*.999);
    }
  }
  o=vec4(c,1.);
}`

// Instanced grass vertex shader.
const GRASS_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 root;
layout(location=2) in vec4 how;
uniform mat4 uViewProj,uProj;
uniform vec3 uCamPos;
uniform sampler2D uNoise,uGround;
uniform float uTime,uWind,uHaze,uDpr;
uniform vec2 uRes;
uniform vec4 uEye,uTile;
${FIELD_GLSL}
${LIGHT_GLSL}
out vec3 vC0,vC1,vC2;
out float vH,vS;
void main(){
  float k=position.y,h=how.x,w=how.y,r1=how.z,r2=how.w;
  vec3 rt=root;
  vec2 mid=uEye.xy+uEye.zw*uTile.y;
  rt.xz=rt.xz+uTile.x*floor((mid-rt.xz)/uTile.x+.5);
  vec2 od=abs(rt.xz-mid)/uTile.x;
  float size=smoothstep(.5,.40,max(od.x,od.y));
  vec2 gr=texture(uGround,rt.xz/40.+.5).rg;
  rt.y=gr.r-.03;
  size*=step(gr.g,.35+.3*r1);
  float away=length(rt.xz-uEye.xy);
  size*=smoothstep(uTile.w,uTile.w*1.5+.01,away);
  h*=size*(1.+uTile.z*min(away,40.)*.05);
  w*=1.+uTile.z*min(away,40.)*.06;
  if(size<.05){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec4 c0=uViewProj*vec4(rt,1.);
  if(c0.w<-.8||abs(c0.x)>c0.w*1.1+1.5||c0.y<-c0.w*1.1-1.5){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float g=pool(rt,ours(rt));
  float on=step(0.,g);
  float sh=sun1(rt+vec3((r1-.5)*.4,.10,(r2-.5)*.4),rt+vec3(0.,.4,0.),.0012);
  vec2 fo=rt.xz-vec2(.2,-5.6);
  float al=length(fo)+.01;
  vec2 wd=fo/al;
  wd=normalize(wd*.35+vec2(-wd.y,wd.x));
  vec4 wn=N4(vec2(al*.42-uTime*2.8,3.)+rt.xz*.10);
  float wv=wn.r;
  float live=smoothstep(0.,1.6,g)*uWind;
  vec2 lean=mix(vec2(cos(r2*40.),sin(r2*40.))*.42,wd*(.70+.75*smoothstep(.30,.75,wv))+vec2(r1-.5,r2-.5)*.35,live);
  h*=mix(1.,.92,live);
  vec3 p=rt+vec3(lean.x*h*k*k,h*k*(1.-.22*k*dot(lean,lean)),lean.y*h*k*k);
  vec3 ax=normalize(vec3(lean.x*k*2.,1.,lean.y*k*2.)),vd=normalize(uCamPos-p);
  vec3 sd=normalize(cross(ax,vd));
  float px=length(uCamPos-p)/(uProj[1][1]*uRes.y*.5)*uDpr;
  float ww=max(w,px*.55)*(1.-pow(k,1.6))*(k<.01?.55:1.);
  if(on<.5){ ww*=.72; if(r1>.74) ww=0.; }
  p+=sd*position.x*ww;
  float near=smoothstep(.7,1.9,length(uCamPos-rt));
  p.y-=(1.-near)*h;
  vec4 m=N4(rt.xz*.16+3.),m2=N4(rt.xz*.55+9.);
  float v=m.r*.55+m2.g*.25+r1*.20+(wv-.5)*.55*live;
  float ce=length(rt.xz);
  if(on>.5){
    vec3 lo=v<.44?vec3(.055,.20,.13):vec3(.10,.32,.12);
    vec3 mi=v<.40?vec3(.13,.36,.13):v<.54?vec3(.25,.51,.13):vec3(.43,.65,.16);
    vec3 hi=v<.44?vec3(.28,.53,.14):v<.60?vec3(.60,.75,.19):vec3(.86,.84,.30);
    if(m2.b*.6+m.g*.4+(r2-.5)*.30>.645) hi=vec3(.98,.53,.20);
    else if(r2>.94) hi=vec3(1.,.72,.36);
    vC0=mix(vec3(.03,.10,.12),lo,sh);
    vC1=mix(vec3(.05,.17,.17),mi,sh);
    vC2=mix(vec3(.09,.27,.22),hi,sh);
    vec3 H=vec3(.60,.76,.93);
    float z=smoothstep(40.,260.,ce);
    vC0=mix(vC0,H,z*.8); vC1=mix(vC1,H,z*.8); vC2=mix(vC2,H,z*.7);
    if(g<.03) vC2=vec3(.99,.93,.80);
  } else {
    float pt=m.r*.7+m2.g*.3;
    float pale=step(.44,pt)*step(.38,r2)*sh;
    vec3 c=vec3(mix(r2>.72?.20:.04,r1>.45?.58:.44,pale));
    if(-g<.16) c=vec3(.02);
    float z=smoothstep(30.,260.,ce);
    c=mix(c,vec3(uHaze),z*.85);
    vC0=mix(c,vec3(.03),.5*(1.-z)); vC1=c; vC2=c;
  }
  vH=k; vS=position.x;
  gl_Position=uViewProj*vec4(p,1.);
}`

// Fullscreen swirled sky fragment shader.
const SKY_FS = Array.join(
	[
		`#version 300 es
precision highp float;
uniform sampler2D uNoise,uSkyA,uSkyB;
uniform vec3 uC;
uniform float uTime,uHaze,uDpr;
in vec3 vD;
out vec4 o;`,
		PEN_GLSL,
		FIELD_GLSL,
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL shader source
		`void main(){
  vec3 d=normalize(vD);
  vec3 X=normalize(cross(vec3(0.,1.,0.),uC)),Y=cross(uC,X);
  vec2 q=vec2(dot(d,X),dot(d,Y)*1.12)/(1.+dot(d,uC));
  float ro=length(q);
  { float t=uTime*(.010+.004*uColour),c=cos(t),s=sin(t); q=mat2(c,s,-s,c)*q; }
  vec2 sp1=.5+.5*q/(1.+ro);
  vec4 A=texture(uSkyA,sp1);
  vec4 e=vec4(A.a,A.b,0.,0.),f=vec4(A.g,A.g,1.-A.g,0.);
  float D=A.r*.8+.1+.045*(.5-uColour);
  D+=.13*smoothstep(.14,.42,ro)-.12*smoothstep(.26,.06,ro)+.07*smoothstep(.24,.04,d.y);
  float aa=max(fwidth(D)*.8,.002);
  float t1=smoothstep(.515-aa,.515+aa,D),t2=smoothstep(.555-aa,.555+aa,D),t3=smoothstep(.625-aa,.625+aa,D+(f.g-.5)*.05),t4=smoothstep(.70-aa,.70+aa,D+(f.b-.5)*.05);
  float arc=step(.80,A.b)*(1.-t1)*smoothstep(.06,.12,ro);
  vec3 p=d*(60.+150.*max(d.y,0.));
  float g=ours(p);
  float ga=clamp(fwidth(g),.0005,.012);
  vec3 c;
  if(g>0.){
    float y=d.y+(e.r-.5)*.10+(f.g-.5)*.03;
    vec3 bl=y>.62?vec3(.07,.24,.66):y>.42?vec3(.10,.33,.78):y>.24?vec3(.16,.44,.88):y>.12?vec3(.33,.61,.95):vec3(.55,.76,.96);
    bl*=.97+.06*f.r;
    vec3 ed=vec3(1.,.97,.90),bo=mix(vec3(.98,.86,.76),vec3(.96,.91,.90),step(.5,e.r)),sh=vec3(.66,.67,.88),dk=vec3(.42,.47,.78);
    bo=mix(bo,vec3(.98,.72,.55),step(.70,e.g)*.8);
    c=mix(bl,ed,max(t1,arc)); c=mix(c,bo,t2); c=mix(c,sh,t3); c=mix(c,dk,t4);
    c=mix(c,vec3(.72,.85,.96),smoothstep(.10,.0,d.y)*.55);
    c=mix(vec3(.99,.95,.86),c,smoothstep(.018,.018+ga*1.5,g+(f.r-.5)*.05));
  } else {
    float ab=texture(uSkyB,sp1).a,lr=log(ro+.03),u=atan(q.y,q.x)*.15915494;
    float L=mix(.40,.44,step(.5,ab)); L=mix(L,.80,t1); L=mix(L,.70,t2); L=mix(L,.56,t3); L=mix(L,.42,t4);
    float want=mix(mix(.10+.62*smoothstep(.42,.515,D),.0,t1),.18+.50*smoothstep(.64,.80,D),t3);
    want*=smoothstep(.02,.16,d.y);
    float K=lr*44.+(ab-.5)*5.;
    float ink=pen2(vec2(K,u*24.),max(fwidth(K),1e-4),0.,5.,want*1.1,0.);
    c=mix(vec3(L),vec3(.05),ink*.94);
    c=mix(c,vec3(uHaze),smoothstep(.13,.0,d.y)*.8);
    float rim=.06+.40*ab*ab;
    c=mix(vec3(.022),c,smoothstep(rim,rim+ga*1.5,-g));
  }
  o=vec4(c,1.);
}`
	],
	'\n'
)

const HULL_FS = `#version 300 es
precision highp float;
#define WHOLE 1
in float vP,vB;
in vec3 vW;
uniform sampler2D uNoise;
${FIELD_GLSL}
out vec4 o;
void main(){
  if(vB<.5&&ours(vW)>-.01) discard;
  o=vec4(vec3(vP>.5?.66:.02),1.);
}`

function md(a: number, n: number) {
	return ((a % n) + n) % n
}

function pickBrushCell(i: number, m: number) {
	return (((i * m + 11) % 80) + 0.5) / 80
}

function ch(x: number, y: number, s: number) {
	const ha = Math.imul(Number.increment(x), 0x27_d4_eb_2d)
	const hb = Math.imul(y + 7, 0x16_56_67_b1)
	const hc = Math.imul(s + 3, 0x9e_37_79_b1)
	// oxlint-disable-next-line eslint/no-bitwise -- 32-bit procedural hash mixing
	const h0 = ha ^ hb ^ hc
	// oxlint-disable-next-line eslint/no-bitwise -- 32-bit procedural hash mixing
	const h1 = Math.imul(h0 ^ (h0 >>> 15), 0x85_eb_ca_6b)
	// oxlint-disable-next-line eslint/no-bitwise -- 32-bit procedural hash mixing
	const h2 = Math.imul(h1 ^ (h1 >>> 13), 0xc2_b2_ae_35)
	// oxlint-disable-next-line eslint/no-bitwise -- 32-bit procedural hash mixing
	return ((h2 ^ (h2 >>> 16)) >>> 0) / 4_294_967_296
}

function val(x: number, y: number, nx: number, ny: number, s: number) {
	const sx = x * nx
	const sy = y * ny
	const i = Math.floor(sx)
	const j = Math.floor(sy)
	const f = sx - i
	const g = sy - j
	const a = ch(md(i, nx), md(j, ny), s)
	const b = ch(md(Number.increment(i), nx), md(j, ny), s)
	const c = ch(md(i, nx), md(Number.increment(j), ny), s)
	const d = ch(md(Number.increment(i), nx), md(Number.increment(j), ny), s)
	return (a + (b - a) * f) * (1 - g) + (c + (d - c) * f) * g
}

function makeNoiseData(w: number, h: number, seed: number) {
	const bytes = new Uint8Array(w * h * 4)
	const state = MutableRef.make(seed)
	for (const i of Array.range(0, Number.decrement(bytes.length))) {
		const next = Math.imul(MutableRef.get(state) + 0x6d_2b_79_f5, 1)
		MutableRef.set(state, next)
		// oxlint-disable-next-line eslint/no-bitwise -- 32-bit Mulberry32 PRNG step
		const t0 = Math.imul(next ^ (next >>> 15), 1 | next)
		// oxlint-disable-next-line eslint/no-bitwise -- 32-bit Mulberry32 PRNG step
		const t1 = (t0 + Math.imul(t0 ^ (t0 >>> 7), 61 | t0)) ^ t0
		// oxlint-disable-next-line eslint/no-bitwise -- 32-bit Mulberry32 PRNG step
		bytes[i] = ((t1 ^ (t1 >>> 14)) >>> 0) % 256
	}
	return bytes
}

function makeBrushData() {
	const S = 512
	const pixels = new Uint8Array(S * S * 4)
	const sway = new Float32Array(S)
	for (const y of Array.range(0, Number.decrement(S))) sway[y] = (val(0.5, y / S, 1, 7, 3) - 0.5) * 0.9
	const off = new Float32Array(16)
	for (const i of Array.range(0, 15)) off[i] = Math.floor(ch(i, 1, 4) * 5) + ch(i, 2, 4)
	for (const y of Array.range(0, Number.decrement(S))) {
		const sw = sway[y] ?? 0
		const Y = y / S
		for (const x of Array.range(0, Number.decrement(S))) {
			const X = x / S
			const br = val(X, Y, 176, 15, 1)
			const u = X * 16 + sw
			const ix = Math.floor(u)
			const v = Y * 5 + (off[md(ix, 16)] ?? 0) + (br - 0.5) * 0.42
			const iy = Math.floor(v)
			const k = (y * S + x) * 4
			const cell = md(ix, 16) * 5 + md(iy, 5)
			pixels[k] = Number.round(pickBrushCell(cell, 37) * 255, 0)
			pixels[Number.increment(k)] = Number.round(pickBrushCell(cell, 23) * 255, 0)
			pixels[k + 2] = Number.round(br * 255, 0)
			pixels[k + 3] = Number.round(val(X, Y, 48, 48, 9) * 255, 0)
		}
	}
	return {pixels, size: S}
}

function makeHatchData() {
	const W = 1024
	const H = 256
	const N = 64
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Uint8Array.prototype.fill initializes typed texture buffer
	const pixels = new Uint8Array(W * H * 2).fill(255)
	for (const y of Array.range(0, Number.decrement(H))) {
		const Y = y / H
		const sway = (val(0.5, Y, 1, 29, 2) - 0.5) * 0.35
		for (const x of Array.range(0, Number.decrement(W))) {
			const u = ((x + 0.5) / W) * N + sway
			const i = Math.floor(u)
			const n = md(i, N)
			const h = ch(n, 3, 8)
			const h3 = ch(n, 4, 8)
			const a = val(0.5, md(Y + h3, 1), 1, 54, 100 + n)
			const lift = val(0.5, md(Y + h3, 1), 1, 48, 300 + n)
			const press = val(0.5, md(Y + h3, 1), 1, 224, 500 + n)
			const f = Math.abs(u - i - 0.5 + (h - 0.5) * 0.2 + (a - 0.5) * 0.34)
			pixels[(y * W + x) * 2 + (n % 2)] = Number.min(
				255,
				Number.round(((Number.max(2 * f, 0.13) / (0.75 + 0.5 * press) + lift * 0.55 + h3 * 0.2) / 1.08 / 1.3) * 255, 0)
			)
		}
	}
	return {height: H, pixels, width: W}
}

function litBaseRgb(id: number) {
	if (id < 0.25) return Tuple.make(0.98, 0.9, 0.75)
	if (id < 0.8) return Tuple.make(0.94, 0.84, 0.68)
	return id < 0.96 ? Tuple.make(0.87, 0.74, 0.6) : Tuple.make(0.97, 0.7, 0.47)
}

function shadowBaseRgb(id: number) {
	if (id < 0.26) return Tuple.make(0.34, 0.38, 0.67)
	if (id < 0.86) return Tuple.make(0.29, 0.32, 0.6)
	return id < 0.96 ? Tuple.make(0.36, 0.34, 0.62) : Tuple.make(0.45, 0.44, 0.72)
}

function paletteRgb(id: number, q: number, options: {readonly lit: boolean}) {
	if (options.lit) {
		const base = litBaseRgb(id)
		return q > 0.62
			? Tuple.make(base[0] + (0.8 - base[0]) * 0.8, base[1] + (0.63 - base[1]) * 0.8, base[2] + (0.62 - base[2]) * 0.8)
			: base
	}
	if (q > 0.9) return Tuple.make(0.13, 0.11, 0.3)
	return q > 0.58 ? Tuple.make(0.21, 0.2, 0.46) : shadowBaseRgb(id)
}

function makePaletteData() {
	const n = 64
	const pixels = new Uint8Array(n * n * 4)
	for (const j of Array.range(0, Number.decrement(n))) {
		const lit = j >= 32
		const q = ((j % 32) + 0.5) / 32
		for (const i of Array.range(0, Number.decrement(n))) {
			const rgb = paletteRgb((i + 0.5) / n, q, {lit})
			const o = (j * n + i) * 4
			pixels[o] = Number.round(rgb[0] * 255, 0)
			pixels[Number.increment(o)] = Number.round(rgb[1] * 255, 0)
			pixels[o + 2] = Number.round(rgb[2] * 255, 0)
			pixels[o + 3] = 255
		}
	}
	return {pixels, size: n}
}

function stoneFS(options: {readonly torn: boolean}) {
	return `#version 300 es
precision highp float;
precision highp sampler2DShadow;
precision mediump sampler2D;
uniform highp sampler2D uNoise;
uniform float uDpr,uHaze;
uniform vec3 uCamPos;
uniform vec4 uHole;
uniform sampler2D uBrush,uPal;
uniform sampler2DShadow uFar,uNear,uFig;
uniform mat4 uNearM;
in vec3 vW,vS,vH;
in vec4 vU;
flat in vec4 fK,fL;
flat in vec3 fX,fY;
out vec4 o;
${FIELD_GLSL}
${PEN_GLSL}
float h1(float n){ return fract(sin(n*127.1+11.7)*43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
const vec3 FAR=vec3(29./230.,29./230.,159./599.);
float sun(vec3 q){
  if(abs(q.x)<1.&&abs(q.y)<1.&&abs(q.z)<1.){
    float s=texture(uNear,vec3(q.xy*.5+.5,q.z*.5+.4988));
    if(s>0.){
      vec2 f=q.xy*(29./21.);
      if(max(abs(f.x),abs(f.y))<1.) s*=texture(uFig,vec3(f*.5+.5,q.z*.5+.4988));
    }
    return s;
  }
  q.z+=fK.w;
  q*=FAR;
  return max(abs(q.x),abs(q.y))<1.?texture(uFar,vec3(q.xy*.5+.5,q.z*.5+.4984)):1.;
}
void main(){
${
	options.torn
		? `  if(uHole.w>.02){
    vec3 a=uCamPos,d=uHole.xyz+vec3(0.,.75,0.)-a;
    float l=length(d); d/=max(l,1e-4);
    float t=dot(vW-a,d);
    if(t<l-.3&&vW.y>uHole.y+.1){
      vec3 q=vW-a-d*t;
      float e=length(q)*l/max(t,.1)+(N4(vW.xz*9.+vW.y*7.).r-.5)*.55-uHole.w;
      if(e<0.) discard;
      if(e<.07){ o=vec4(.02,.02,.02,1.); return; }
    }
  }`
		: ''
}
  float kind=fK.x,g=pool(vW,ours(vW)),dg=fwidth(g);
  vec2 fw=max(fwidth(vU.xy),vec2(1e-5));
  float ga=clamp(dg,.0005,(fw.x+fw.y)*1.6+.0005);
  mediump vec3 c;
  mediump float occ=vH.x,hz=vH.y;
  if(g>0.){
    if(kind>10.5){
      vec4 m=N4(vW.xz*.16+3.),k=N4(vec2(vW.x*2.6+vW.z*.5,vW.z*.7));
      float s=step(.5,sun(vS+fX*(k.g-.5))),v=m.r*.6+k.r*.4;
      c=v<.36?vec3(.13,.33,.12):v<.60?vec3(.19,.42,.13):vec3(.34,.56,.15);
      c=mix(vec3(.045,.13,.15)+.03*step(.5,k.r),c,s);
      if(hz>.02) c=mix(c,v<.5?vec3(.24,.50,.16):vec3(.50,.66,.20),s*.6);
    } else if(kind>.5&&kind<1.5){
      c=vec3(.075,.035,.095);
    } else {
      mediump vec4 b=texture(uBrush,vU.zw,-1.);
      mediump vec3 e=b.xyz-.5;
      float lit=0.;
      if(fK.z>.12) lit=step(.5,sun(vS+fX*(e.x+e.z*.33)+fY*e.y));
      mediump float d=clamp(occ*1.2+e.x*.35+e.z*.25,0.,.98);
      c=texture(uPal,vec2(lit>.5?b.x:b.y,(d+lit)*.5)).rgb;
      mediump vec4 t=lit>.5?fL:vec4(fL.rgb*.5+.5,0.);
      c=mix(c*t.rgb,t.rgb,t.w)*(.955+.09*b.z);
      if(kind<.5&&hz<.4){
        vec2 sg=vec2(1.7,2.6),sq=abs(fract(vU.xy/sg)-.5)*sg;
        if(sq.x>.79||sq.y>1.24){
          float sw=.022+.03*b.z;
          float sm=step(1.3-sw,sq.y)*step(.46,N4(vec2(vU.x*1.3,floor(vU.y/2.6)*7.)).b)+step(.85-sw*.7,sq.x)*step(.55,N4(vec2(vU.y*.9,floor(vU.x/1.7)*5.)).r);
          c=mix(c,c*vec3(.66,.60,.72),min(sm,1.)*(1.-smoothstep(.1,.4,hz)));
        }
        if(fK.y>0.&&abs(vW.y+5.+b.z*.9-.5*b.x)<.62) c=mix(c,mix(vec3(.10,.22,.20),vec3(.42,.52,.20),lit),.85);
      }
      hz*=.80;
    }
    c=mix(c,vec3(.60,.76,.93),hz);
    if(g<.1) c=mix(vec3(.99,.95,.86),c,smoothstep(.018,.018+ga*1.5,g));
  } else {
    vec4 wn=N4(vW.xz*1.1+vW.y*.9);
    vec3 wo=(uNearM[0].xyz+uNearM[2].xyz)*((wn.a-.5)*.20);
    mediump float ink=0.;
    if(kind>10.5){
      float sh=sun(vS+wo),v=N4(vW.xz*.16+3.).r;
      c=vec3(mix(.17,mix(.30,.46,step(.52,v)),sh));
      vec2 f2=vec2(fw.x+fw.y*.25,fw.y*.5);
      ink=pen2(vec2(vW.x+vW.z*.25,vW.z*.5),f2.x,f2.y,6.,mix(.95,.52-v*.4,sh),3.);
    } else if(kind>.5&&kind<1.5){
      c=vec3(.030);
    } else {
      bool flr=kind>8.5;
      vec2 u=vU.xy;
      mediump float lit=0.;
      if(fK.z>.12) lit=sun(vS+wo);
      mediump float d=clamp(occ*1.15+.10+.12*step(fK.z,-.2)+(flr?.22:.34*smoothstep(1.,10.,vH.z)*step(vH.z,50.)*(1.-hz)),0.,1.);
      mediump float big=N4(u*(flr?vec2(.9,.22):vec2(.11,.05))+fK.y*9.).a;
      mediump float L=.70+.04*step(.6,big);
      if(!flr) L=mix(.70,.765,step(.62,h2(floor(u/vec2(3.,1.5))+fK.y))*.4+step(.55,big)*.6);
      mediump float S=L;
      if(lit<1.){
        float dj=d+(N4(u*vec2(2.9,.18)+fK.y).a-.5)*.40,da=max(fw.x*2.,.012);
        S=mix(.42,.31,smoothstep(.42-da,.42+da,dj));
        S=mix(S,.20,smoothstep(.74-da,.74+da,dj));
      }
      c=vec3(mix(S,L,lit));
      mediump float am=mix(mix(.26,1.15,smoothstep(.18,.98,d+(big-.5)*(flr?.75:.34))),smoothstep(.75,1.,occ)*.45,lit);
      if(!flr&&vH.z<10.){
        float ce=u.x/.8,r=h1(floor(ce)+fK.y*31.),ln=(r-.62)*26.;
        if(r>.62) am=max(am,smoothstep(ln,ln*.15,vH.z)*smoothstep(0.,.25,abs(fract(ce)-.5)+.12)*.75*mix(.75,.42,lit));
      }
      if(am>.06) ink=pen2(u,fw.x,fw.y,5.,am,fK.y);
      float a2=smoothstep(.70,1.1,d+(big-.5)*.5)*.70*(1.-lit);
      if(a2>.05) ink=max(ink,pen2(vec2(u.y+u.x*.75,u.x-u.y*.75),fw.y+fw.x*.75,fw.x+fw.y*.75,6.5,a2,fK.y+5.));
      ink*=.94;
    }
    c=mix(c,vec3(.035),ink);
    c=mix(c,vec3(uHaze),hz);
    if(g>-.55){
      float rim=.05+.42*wn.b*wn.b;
      c=mix(vec3(.022),c,smoothstep(rim,rim+ga*1.5,-g)*.999);
    }
  }
  o=vec4(c,1.);
}`
}

function bodyVS(options: {readonly part: boolean}) {
	return `#version 300 es
precision highp float;
uniform sampler2D uNoise;
uniform mat4 uViewProj,uNearM;
uniform vec3 uSun;
out vec3 vW,vN,vS;
out vec4 vU;
flat out vec4 fA,fB,fC,fI;
${FIELD_GLSL}
${options.part ? PLACE_PART_GLSL : PLACE_SOLID_GLSL}
void main(){
  place();
  vW=P; vN=N;
  vS=(uNearM*vec4(P+N*.05,1.)).xyz;
  vU=vec4(T,clamp(A.y,0.,1.),A.w>.5?-9.:raw(P));
  gl_Position=uViewProj*vec4(P,1.);
  float k=floor(A.x+.5);
  fA.w=k; fB.w=A.z; fC.w=k<3.5||k>7.5?1.:0.;
  if(k<.5){ fA.rgb=vec3(.94,.84,.68); fB.rgb=vec3(.62,.55,.66); fC.rgb=vec3(.29,.32,.60); fI=vec4(.42,.72,.05,.30); }
  else if(k<1.5){ fA.rgb=vec3(.95,.30,.12); fB.rgb=vec3(.66,.11,.12); fC.rgb=vec3(.075,.035,.095); fI=vec4(.03,.03,-.13,0.); }
  else if(k<2.5){ fA.rgb=vec3(.99,.94,.84); fB.rgb=vec3(.66,.64,.88); fC.rgb=vec3(.22,.22,.50); fI=vec4(.40,.80,.05,.42); }
  else if(k<3.5){ fA.rgb=vec3(.99,.70,.47); fB.rgb=vec3(.83,.36,.22); fC.rgb=vec3(.26,.08,.12); fI=vec4(.50,.86,.05,.38); }
  else if(k<4.5){ fA.rgb=vec3(.96,.97,1.); fB.rgb=vec3(.55,.68,.93); fC.rgb=vec3(.27,.38,.72); fI=vec4(.33,.70,.30,.36); }
  else if(k<7.5){ fA.rgb=vec3(.30,.36,.66); fB.rgb=vec3(.10,.09,.20); fC.rgb=vec3(.035,.025,.06); fI=k<5.5?vec4(.80,.80,-.02,-1.):vec4(.018,.018,-.02,0.); }
  else if(k<8.5){ fA.rgb=vec3(1.,.25,.12); fB.rgb=vec3(.80,.06,.06); fC.rgb=vec3(.36,.02,.08); fI=vec4(.80,.80,.10,-1.); }
  else { fA.rgb=vec3(1.,.78,.16); fB.rgb=vec3(.93,.45,.10); fC.rgb=vec3(.45,.12,.12); fI=k<10.5?vec4(.44,.78,.10,.45):vec4(.02,.02,.10,-1.); }
}`
}

function strokeFS(options: {readonly torn: boolean}) {
	return `#version 300 es
precision highp float;
in vec3 vW;
in float vK,vT,vH;
uniform float uHaze;
uniform vec3 uCamPos;
uniform vec4 uHole;
uniform sampler2D uNoise;
${FIELD_GLSL}
out vec4 o;
void main(){
${
	options.torn
		? `  if(uHole.w>.02){
    vec3 a=uCamPos,d=uHole.xyz+vec3(0.,.75,0.)-a;
    float l=length(d); d/=max(l,1e-4);
    float t=dot(vW-a,d);
    if(t<l-.3&&vW.y>uHole.y+.1){
      vec3 q=vW-a-d*t;
      float e=length(q)*l/max(t,.1)+(N4(vW.xz*9.+vW.y*7.).r-.5)*.55-uHole.w;
      if(e<0.) discard;
      if(e<.07){ o=vec4(.02,.02,.02,1.); return; }
    }
  }`
		: ''
}
  if(pool(vW,ours(vW))>-.01) discard;
  o=vec4(mix(vec3(vT),vec3(uHaze),vH),vK*(1.-vH*.5));
}`
}

function hullVS(options: {readonly part: boolean}) {
	return `#version 300 es
precision highp float;
uniform mat4 uViewProj,uProj;
uniform vec2 uRes;
uniform float uDpr;
out float vP,vB;
out vec3 vW;
${options.part ? PLACE_PART_GLSL : PLACE_SOLID_GLSL}
void main(){
  place();
  vW=P; vB=A.w;
  vec4 p=uViewProj*vec4(P,1.);
  vec4 q=uViewProj*vec4(P+N*.02,1.);
  vec2 t=(q.xy/q.w-p.xy/p.w)*uRes;
  float l=length(t);
  t=l>1e-5?t/l:vec2(0.);
  vP=(A.x>.5&&A.x<1.5)||(A.x>6.5&&A.x<7.5)?1.:0.;
  float w=vP>.5?1.3:clamp(.016*uProj[1][1]*uRes.y*.5/uDpr/p.w,.7,3.2);
  w*=min(O,1.);
  p.xy+=t*w*uDpr*2./uRes*p.w*.8;
  p.z+=.0004*p.w;
  gl_Position=p;
}`
}

function depthVS(options: {readonly part: boolean}) {
	return `#version 300 es
precision highp float;
uniform mat4 uViewProj;
${options.part ? PLACE_PART_GLSL : PLACE_SOLID_GLSL}
void main(){
  place();
  gl_Position=uViewProj*vec4(P,1.);
}`
}

function skyBakeFS(options: {readonly second: boolean}) {
	return `#version 300 es
precision highp float;
in vec2 v;
uniform sampler2D r;
out vec4 o;
vec4 R4(vec2 p){ return texture(r,p/vec2(16.,64.)); }
void main(){
  vec2 q=v*2.-1.;
  float l=min(length(q),.985);
  q=q/max(length(q),1e-5)*l/(1.-l);
  float u=atan(q.y,q.x)/6.2831853,lr=log(length(q)+.03),s=lr*2.;
  vec4 a=R4(vec2(u*16.+s*1.5,lr*4.2)),b=R4(vec2(u*16.+s*2.,lr*11.+5.)),e=R4(vec2(u*32.+s*3.,lr*34.)),f=R4(vec2(u*48.+s*4.,lr*110.+a.g*3.));
  o=${options.second ? 'vec4(f.r,f.b,e.g,mix(a.b,b.b,.5))' : 'vec4((a.r*.56+b.g*.27+e.b*.12+f.r*.05-.1)*1.25,f.g,e.g*.7+b.r*.3+(f.r-.5)*.2,e.r)'};
}`
}

function f32At(arr: Float32Array, index: number, fallback = 0) {
	return arr[index] ?? fallback
}

function bindOptionalTex(prog: Program, name: string, unit: number, tex: Option.Option<WebGLTexture>) {
	const raw = Option.getOrUndefined(tex)
	if (Predicate.isNotUndefined(raw)) prog.uTex(name, unit, raw)
}

export class LookAssets {
	readonly sun: readonly [number, number, number]
	readonly noise: WebGLTexture
	readonly brush: WebGLTexture
	readonly hatch: WebGLTexture
	readonly palette: WebGLTexture
	readonly skyA: WebGLTexture
	readonly skyB: WebGLTexture
	readonly stone: Program
	readonly stoneTorn: Program
	readonly bodyPart: Program
	readonly bodySolid: Program
	readonly grass: Program
	readonly sky: Program
	readonly stroke: Program
	readonly strokeTorn: Program
	readonly hullPart: Program
	readonly hullSolid: Program
	readonly depthPart: Program
	readonly depthSolid: Program
	readonly flat: Program

	// Live shared parameters updated each frame without allocations.
	readonly farM: Mat4 = mat4()
	readonly nearM: Mat4 = mat4()
	readonly figM: Mat4 = mat4()
	readonly viewProj: Mat4 = mat4()
	readonly proj: Mat4 = mat4()
	readonly invViewProj: Mat4 = mat4()
	readonly camPos = new Float32Array(3)
	readonly eye = new Float32Array(4)
	readonly pool = new Float32Array([0, 0, 2.2, 1])
	readonly hole = new Float32Array(4)
	colour = 0
	haze = 0.6
	time = 0
	wind = 0.8

	// External textures populated by Tears, Tiles, and shadow passes.
	whoTex: Option.Option<WebGLTexture> = Option.none()
	groundTex: Option.Option<WebGLTexture> = Option.none()
	farTex: Option.Option<WebGLTexture> = Option.none()
	nearTex: Option.Option<WebGLTexture> = Option.none()
	figTex: Option.Option<WebGLTexture> = Option.none()

	constructor(stage: Stage) {
		const sl = Math.hypot(0.7, 0.54, 0.07)
		this.sun = [0.7 / sl, 0.54 / sl, 0.07 / sl]

		this.noise = stage.createDataTexture(256, 256, makeNoiseData(256, 256, 7), {
			format: stage.gl.RGBA,
			internalFormat: stage.gl.RGBA8,
			type: stage.gl.UNSIGNED_BYTE
		})
		const ring = stage.createDataTexture(16, 64, makeNoiseData(16, 64, 21), {
			format: stage.gl.RGBA,
			internalFormat: stage.gl.RGBA8,
			type: stage.gl.UNSIGNED_BYTE
		})
		const br = makeBrushData()
		this.brush = stage.createDataTexture(br.size, br.size, br.pixels, {
			aniso: 2,
			format: stage.gl.RGBA,
			internalFormat: stage.gl.RGBA8,
			mipmap: true,
			type: stage.gl.UNSIGNED_BYTE
		})
		const ht = makeHatchData()
		this.hatch = stage.createDataTexture(ht.width, ht.height, ht.pixels, {
			format: stage.gl.RG,
			internalFormat: stage.gl.RG8,
			type: stage.gl.UNSIGNED_BYTE
		})
		const pal = makePaletteData()
		this.palette = stage.createDataTexture(pal.size, pal.size, pal.pixels, {
			clamp: true,
			format: stage.gl.RGBA,
			internalFormat: stage.gl.RGBA8,
			linear: false,
			type: stage.gl.UNSIGNED_BYTE
		})

		// Bake procedural swirled sky textures once on the GPU.
		const skySize = 1024
		const rtA = stage.createColorTarget(skySize, skySize, {linear: true})
		const rtB = stage.createColorTarget(skySize, skySize, {linear: true})
		const bakeA = stage.program(SKY_BAKE_VS, skyBakeFS({second: false}), 'skyBakeA')
		const bakeB = stage.program(SKY_BAKE_VS, skyBakeFS({second: true}), 'skyBakeB')
		stage.gl.disable(stage.gl.DEPTH_TEST)
		stage.gl.disable(stage.gl.BLEND)
		stage.gl.disable(stage.gl.CULL_FACE)
		stage.bindTarget(rtA)
		bakeA.use()
		bakeA.uTex('r', 0, ring)
		stage.drawQuad()
		stage.bindTarget(rtB)
		bakeB.use()
		bakeB.uTex('r', 0, ring)
		stage.drawQuad()
		stage.bindScreen()
		bakeA.dispose()
		bakeB.dispose()
		stage.gl.deleteTexture(ring)
		stage.gl.deleteFramebuffer(rtA.fbo)
		stage.gl.deleteFramebuffer(rtB.fbo)
		this.skyA = rtA.texture
		this.skyB = rtB.texture

		this.stone = stage.program(STONE_VS, stoneFS({torn: false}), 'stone')
		this.stoneTorn = stage.program(STONE_VS, stoneFS({torn: true}), 'stoneTorn')
		this.bodyPart = stage.program(bodyVS({part: true}), BODY_FS, 'bodyPart')
		this.bodySolid = stage.program(bodyVS({part: false}), BODY_FS, 'bodySolid')
		this.grass = stage.program(GRASS_VS, GRASS_FS, 'grass')
		this.sky = stage.program(SKY_VS, SKY_FS, 'sky')
		this.stroke = stage.program(STROKE_VS, strokeFS({torn: false}), 'stroke')
		this.strokeTorn = stage.program(STROKE_VS, strokeFS({torn: true}), 'strokeTorn')
		this.hullPart = stage.program(hullVS({part: true}), HULL_FS, 'hullPart')
		this.hullSolid = stage.program(hullVS({part: false}), HULL_FS, 'hullSolid')
		this.depthPart = stage.program(depthVS({part: true}), DEPTH_FS, 'depthPart')
		this.depthSolid = stage.program(depthVS({part: false}), DEPTH_FS, 'depthSolid')
		this.flat = stage.program(FLAT_VS, FLAT_FS, 'flat')
	}

	bindCommon(prog: Program, stage: Stage) {
		prog.uMat4('uViewProj', this.viewProj)
		prog.uMat4('uProj', this.proj)
		prog.u3f('uCamPos', f32At(this.camPos, 0), f32At(this.camPos, 1), f32At(this.camPos, 2))
		prog.u3f('uSun', this.sun[0], this.sun[1], this.sun[2])
		prog.u2f('uRes', stage.width, stage.height)
		prog.u1f('uDpr', stage.dpr)
		prog.u1f('uHaze', this.haze)
		prog.u1f('uColour', this.colour)
		prog.u1f('uTime', this.time)
		prog.u1f('uWind', this.wind)
		prog.u4f('uPool', f32At(this.pool, 0), f32At(this.pool, 1), f32At(this.pool, 2, 2.2), f32At(this.pool, 3, 1))
		prog.u4f('uHole', f32At(this.hole, 0), f32At(this.hole, 1), f32At(this.hole, 2), f32At(this.hole, 3))
		prog.u4f('uEye', f32At(this.eye, 0), f32At(this.eye, 1), f32At(this.eye, 2), f32At(this.eye, 3))
		prog.uMat4('uFarM', this.farM)
		prog.uMat4('uNearM', this.nearM)
		prog.uMat4('uFigM', this.figM)
		prog.uTex('uNoise', 0, this.noise)
		prog.uTex('uHatch', 1, this.hatch)
		bindOptionalTex(prog, 'uWho', 2, this.whoTex)
		bindOptionalTex(prog, 'uFar', 3, this.farTex)
		bindOptionalTex(prog, 'uNear', 4, this.nearTex)
		bindOptionalTex(prog, 'uFig', 5, this.figTex)
	}
}
