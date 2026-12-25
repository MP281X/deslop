// How a surface is drawn: painted sheet, worn edges, light, puddles; and the pen along its edges.
import {Schema} from 'effect'

import {WORDS} from './words.ts'
import {WORLD_GLSL} from './world.ts'

// What the surface pass is handed.
const SURFACE_IN = `
in vec3 vW,vN,vT;
in vec2 vU;
in float vE,vS;
uniform vec3 uLoud;
uniform vec2 uSheet;
uniform sampler2D t_paint,t_height,t_mirror;
out vec4 o;
`

// Light from the side and from below, so that a person stands out.
const RIM = `
  vec3 cold=normalize(vec3(-.62,.55,-.35)),warm=normalize(vec3(.75,.35,.55));
  float dim=.42*max(uNight,uRain*.45)*(field(vW)<.2?.3:1.);
  c+=dim*(al*vec3(.30,.27,.44)+smoothstep(.30,.36,dot(n,cold)+wob)*(al*.35+.07)*vec3(.55,.62,1.25)+smoothstep(.52,.58,dot(n,warm)+wob)*uNight*(al*.55+.05)*vec3(1.5,.62,.26));
`

// What burns by itself.
const GLOWS = `c=al*(.75+.45*max(uNight,uRain)); c=mix(c,vec3(1.),.35*step(.9,N4(vU*30.).r));`
const LIT = `c=lit(vW,n,al,D.g*.9,wob);`

const FADE = 'float fd=smoothstep(25.,420.,vD);'

// Carried by a bone, or hanging from a point and moved by the wind.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
const CARRY = `
#ifdef BONED
uniform mat4 uBone[32];
void carry(inout vec3 p,inout vec3 n,vec4 h){
  mat4 m=uBone[int(-h.w-.5)];
  p=(m*vec4(p,1.)).xyz;
  n=mat3(m)*n;
}
#else
mat3 turn(vec3 r){
  vec3 c=cos(r),s=sin(r);
  mat3 X=mat3(1.,0.,0.,0.,c.x,s.x,0.,-s.x,c.x),Y=mat3(c.y,0.,-s.y,0.,1.,0.,s.y,0.,c.y),Z=mat3(c.z,s.z,0.,-s.z,c.z,0.,0.,0.,1.);
  return X*Y*Z;
}
void carry(inout vec3 p,inout vec3 n,vec4 h){
  if(h.w<=.5) return;
  // Whatever would hang in front of the eye draws itself in; a rope only gets thinner.
  if(h.w>3.5){ p-=n*.018*smoothstep(8.,4.5,distance(uEye,p)); return; }
  bool flag=h.w<2.;
  float i=fract(h.w)*32.,g=sin(uT*1.4+h.x*.8)*.6+.4;
  mat3 m=flag?turn(vec3(.12+g*.42+sin(uT*5.+i*2.)*.05,.2,sin(uT*2.2+i)*.07)):turn(vec3(sin(uT*1.7+i)*.08,0.,sin(uT*1.3+h.x)*.13));
  p=h.xyz+m*(p-h.xyz)*smoothstep(4.5,8.,distance(uEye,h.xyz));
  n=m*n;
}
#endif
`

const MESH_IN = `
layout(location=0) in vec3 position;
layout(location=1) in vec4 normal;
layout(location=2) in vec4 tint;
layout(location=3) in vec2 uv;
layout(location=4) in vec4 hang;
`

// Every solid thing says the same few words about itself: where, which way, which paint.
export const SURFACE_OUT = `
out vec3 vW,vN,vT;
out vec2 vU;
out float vE,vS;
`

export type Carried = typeof Carried.Type
const Carried = Schema.Literals(['boned', 'still'])

// The same place, to the last bit, in the pass that draws depth and in the one that draws colour.
const SAME = 'invariant gl_Position;\n'

function meshVs(boned: Carried) {
	return `${WORLD_GLSL}${boned === 'boned' ? '#define BONED\n' : ''}${CARRY}${MESH_IN}${SURFACE_OUT}${SAME}
void main(){
  vec3 p=position,n=normal.xyz;
  carry(p,n,hang);
  vW=p; vN=normalize(n); vU=uv; vT=tint.xyz*4.; vE=tint.w*4.; vS=normal.w;
  gl_Position=uView*vec4(p,1.);
}`
}

export const STILL_VS = meshVs('still')
export const BONED_VS = meshVs('boned')

// From the sun: only where it is.
function shadowVs(boned: Carried) {
	return `${WORLD_GLSL}${boned === 'boned' ? '#define BONED\n' : ''}${CARRY}${MESH_IN}
uniform mat4 uFrom;
void main(){
  vec3 p=position,n=normal.xyz;
  carry(p,n,hang);
  gl_Position=uFrom*vec4(p,1.);
}`
}

export const STILL_SHADOW_VS = shadowVs('still')
export const BONED_SHADOW_VS = shadowVs('boned')

export const NOTHING_FS = `#version 300 es
precision highp float;
void main(){}`

// Which way everything looks, for the dark in the corners.
export const SHAPE_FS = `${WORLD_GLSL}
in vec3 vW,vN,vT;
in vec2 vU;
in float vE,vS;
uniform mat4 uTurn;
out vec4 o;
void main(){ o=vec4(normalize(mat3(uTurn)*vN)*.5+.5,vE>.5?0.:vS*.8+.2); }`

// Water stands in the hollows of the paving, and carries rings of rain and of his feet.
const PUDDLES = `
  if(abs(vW.y)<.05){
    vec2 pw=vW.xz+(N4(vW.xz*3.).rg-.5)*.10;
    float pz=N4(pw*1.5+31.).r*.92+N4(pw*5.+7.).g*.08+smoothstep(3.0,.2,length(vW.xz-vec2(-1.7,2.6)))*.20+uRain*.055;
    float pf=max(fwidth(pz),.003),pd=smoothstep(.645-pf,.645+pf,pz),wet=max(smoothstep(.54,.645,pz),uRain*.75);
    vec2 rp=vec2(N4(vW.xz*7.+uT*2.).r-.5,N4(vW.xz*7.-uT*1.7+40.).g-.5)*.010;
    if(uRain>0.) for(int k=0;k<2;k++){
      vec2 a=vW.xz*2.6+float(k)*.5,id=floor(a);
      float z=fract(uT*1.1+h1(id.x*3.1+id.y*7.7+float(k)));
      vec2 q2=fract(a)-.5-(vec2(h1(id.x+id.y*5.),h1(id.y+id.x*9.))-.5)*.4;
      float l=length(q2),rg=sin((l-z*.45)*70.)*smoothstep(.07,.0,abs(l-z*.45))*(1.-z);
      rp+=q2/max(l,.01)*rg*.03;
    }
    vec2 of=vW.xz-uMe.xz;
    float od=length(of);
    rp+=of/max(od,.05)*sin(od*34.-uT*15.)*smoothstep(1.3,.2,od)*uGo*.022;
    vec4 mp=uMirrorM*vec4(vW,1.);
    vec2 mu=mp.xy/mp.w*.5+.5;
    vec3 mr=textureLod(t_mirror,mu+rp,0.).rgb,ms=vec3(0.),vv=normalize(uEye-vW);
    if(wet>.01) for(int k=0;k<6;k++) ms+=textureLod(t_mirror,mu+rp+vec2((N4(vW.xz*60.+float(k)*9.).r-.5)*.012,(float(k)-2.5)*.013),0.).rgb/6.;
    float fr=.30+.70*pow(1.-max(vv.y,0.),2.5);
    c*=1.-wet*.38;
    c=mix(c,ms,wet*(.10+uRain*.28+.55*pow(1.-max(vv.y,0.),3.)));
    vec3 wc=mix(al*uDeep*1.3,mr*1.04,fr);
    float gl=pow(max(dot(normalize(vec3(rp.x*30.,1.,rp.y*30.)),normalize(uSun+vv)),0.),220.);
    wc+=uSunC*smoothstep(.35,.6,gl)*(1.-uRain);
    c=mix(c,wc,pd);
    c=mix(c,uDeep*.8,smoothstep(.628-pf,.634+pf,pz)*(1.-smoothstep(.645-pf,.645+pf,pz))*.65);
    c=mix(c,uSunC,smoothstep(.645,.647+pf,pz)*(1.-smoothstep(.651,.653+pf,pz))*.45);
  }
`

export type SurfaceKind = typeof SurfaceKind.Type
export const SurfaceKind = Schema.Literals(['glow', 'ground', 'person', 'solid'])

const MIDDLE: Readonly<Record<SurfaceKind, string>> = {
	glow: GLOWS,
	ground: LIT + PUDDLES,
	person: LIT + RIM,
	solid: LIT
}

export function surfaceFs(kind: SurfaceKind) {
	return `${WORDS}${SURFACE_IN}
void main(){
  vec2 u=vU*uSheet;
  vec4 q=texture(t_paint,u),D=texture(t_height,u);
  vec3 n=normalize(vN),X=dFdx(vW),Y=dFdy(vW);
  vec2 ux=dFdx(vU),uy=dFdy(vU);
  float det=ux.x*uy.y-ux.y*uy.x,dist=length(vW-uEye),st=.006;
  float ha=texture(t_height,u+vec2(st*uSheet.x,0.)).r-D.r,hb=texture(t_height,u+vec2(0.,st*uSheet.y)).r-D.r;
  if(abs(det)>1e-12){
    vec3 T=(X*uy.y-Y*ux.y)/det,B=(Y*ux.x-X*uy.x)/det;
    n=normalize(n-clamp((T*ha+B*hb)*.026/st,-.8,.8)*smoothstep(26.,5.,dist));
  }
  bool loud=vT.r<0.||vE>1.5;
  vec3 al=q.rgb*(vT.r<0.?uLoud*(-vT.r):vT);
  float far=dot(texture(t_paint,u*.13+.37).rgb,vec3(.333))/.76;
  al*=mix(1.,clamp(far,.35,1.25),smoothstep(14.,60.,dist)*.85);
  float wob=(N4(vU*21.).r-.5)*.20+(N4(vU*70.).g-.5)*.08;
  float wear=min(vE,1.)*step(vE,1.5)*smoothstep(.30,.55,N4(vU*17.+vS*9.).b+.10);
  al=mix(al,al*1.25+.13,wear*.85);
  vec3 c;
  ${
		MIDDLE[kind]
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
	}
  float g0=dot(c,vec3(.3,.59,.11));
  vec2 h=vU*mat2(.8,.6,-.6,.8),dh=fwidth(h);
  float w=clamp((.46-g0)*1.9,0.,.62)*smoothstep(30.,9.,dist),a=0.,b=0.;
  if(w>.05){
    a=penAt(h,dh,7.,w,2.);
    if(g0<.27) b=penAt(h.yx,dh.yx,7.,clamp((.27-g0)*2.2,0.,.6)*smoothstep(30.,9.,dist),5.);
  }
  c=mix(c,uDeep*.55,max(a,b)*.85);
  vec3 z=style(c,vW);
  if(loud&&field(vW)<.2){
    float k=dot(c,vec3(.3,.59,.11))/max(dot(al,vec3(.3,.59,.11)),.05);
    z=al*(k>.62?1.05:k>.34?.72:.42);
  }
  o=vec4(air(z,vW),1.);
}`
}

export type StrokeKind = typeof StrokeKind.Type
export const StrokeKind = Schema.Literals(['person', 'solid'])

// Every edge is one stroke of the pen, swelling and thinning, a little past the corner. The outer line is thicker.
export function strokeVs(boned: Carried, kind: StrokeKind) {
	const person = kind === 'person'
	return `${WORLD_GLSL}${boned === 'boned' ? '#define BONED\n' : ''}${CARRY}
layout(location=0) in vec2 along;
layout(location=1) in vec3 A;
layout(location=2) in vec3 B;
layout(location=3) in vec3 n1;
layout(location=4) in vec3 n2;
layout(location=5) in vec2 c;
layout(location=6) in vec4 hang;
uniform sampler2D t_noise;
out float vS,vD,vH;
float ns(float x){ return textureLod(t_noise,vec2(x*3.+c.x*17.,c.x*5.3)/256.,0.).r; }
void main(){
  vec3 a=A,b=B,na=n1,nb=n2;
  carry(a,na,hang);
  carry(b,nb,hang);
  vec3 m=(a+b)*.5;
  bool f1=dot(na,uEye-m)>0.,f2=dot(nb,uEye-m)>0.,outer=f1!=f2;
  if((!f1&&!f2)||(c.y<0.&&!outer)||dot(b-a,b-a)<1e-9){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float L=max(length(b-a),1e-4),over=${
		person ? 'min(.012,L*.10)' : 'min(.035,L*.06)'
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
	},x=mix(-over,L+over,along.x);
  vec3 d=(b-a)/L,p=a+d*x;
  float D=length(uEye-p);
  vec3 q=p+(uEye-p)/D*(.012+.0035*D);
  vec4 P=uView*vec4(q,1.),Q=uView*vec4(q+d*.02*D,1.);
  vec2 s=(Q.xy/Q.w-P.xy/P.w)*uRes;
  float l=length(s);
  s=l>1e-4?s/l:vec2(1.,0.);
  float end=min(x+over,L+over-x)/max(over*3.,.02*D);
  float w=uPen*uDpr*abs(c.y)*${person ? '(outer?1.55:.66)' : '(outer?1.25:.62)'}*clamp(6.5/D,.42,1.7);
  w*=(.62+.8*ns(x*1.7))*mix(${person ? '.6' : '.25'},1.,smoothstep(0.,1.,end));
  float off=(ns(x*.9+31.)-.5)*1.6*uDpr*clamp(6./D,.3,1.3),hw=w*.5+.75;
  P.xy+=vec2(-s.y,s.x)*(off+along.y*hw)*2./uRes*P.w;
  vS=along.y*hw; vH=w*.5; vD=D;
  gl_Position=P;
}`
}

export const STROKE_FS = `${WORLD_GLSL}
in float vS,vD,vH;
out vec4 o;
void main(){ ${FADE} o=vec4(mix(uInkC,uFog*.60,fd),clamp(vH-abs(vS)+.5,0.,1.)); }`

export function hullVs(boned: Carried) {
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
	return `${WORLD_GLSL}${boned === 'boned' ? '#define BONED\n' : ''}${CARRY}${MESH_IN}
uniform sampler2D t_noise;
out float vD;
void main(){
  vec3 p=position,n=normal.xyz;
  carry(p,n,hang);
  float D=length(uEye-p);
  vec4 P=uView*vec4(p,1.),Q=uView*vec4(p+normalize(n)*.02,1.);
  vec2 s=(Q.xy/Q.w-P.xy/P.w)*uRes;
  s/=max(length(s),1e-4);
  P.xy+=s*uPen*uDpr*1.1*clamp(6.5/D,.4,1.5)*(.6+.8*textureLod(t_noise,(position.xy+position.z)*.04,0.).r)*2./uRes*P.w;
  P.z+=.0006*P.w;
  vD=D;
  gl_Position=P;
}`
}

export const HULL_FS = `${WORLD_GLSL}
in float vD;
out vec4 o;
void main(){ ${FADE} o=vec4(mix(uInkC,uFog*.60,fd),1.); }`
