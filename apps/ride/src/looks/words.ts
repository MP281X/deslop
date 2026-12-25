// The words every shader speaks: grain, pen, light, ink and air. One light and one pen for walls, floor, cloth and people.
import {LAMPS, WORLD_GLSL, ZONES} from './world.ts'

export const GRAIN = `${WORLD_GLSL}
uniform sampler2D t_noise;
vec4 N4(vec2 p){ return texture(t_noise,p/256.); }
float n1(float x){ return texture(t_noise,vec2(x,floor(x/256.)*7.+.5)/256.).a; }
float h1(float n){ return fract(sin(n*127.1+11.7)*43758.5453); }
`

// How far a point is from the edge of the ink: below 0 is ink, above is colour. Every shader asks `field` once, first of all; `ink_` and `red_` keep the answer.
const FIELD = `
float ink_=9.,red_=0.;
float tide(vec3 p){
  if(uStyle<=0.) return -9.;
  if(uStyle>=1.) return 9.;
  vec3 q=(p-uTear.xyz)/uTear.w;
  float a=N4(vec2(q.x+q.z*.7,q.y*.8)*7.+3.).r-.5,b=N4(vec2(q.x-q.z*.6,q.y)*23.+9.).g-.5;
  return (uStyle*1.7-.35-(q.y+a*.34+b*.10))*uTear.w;
}
void field(vec3 p){
  float a=tide(p),m=1e5,R=0.;
  vec2 D=vec2(0.);
  red_=0.;
  for(int i=0;i<${
		ZONES
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
	};i++){
    vec4 z=uZones[i];
    if(z.w<.02) continue;
    vec2 d=p.xz-z.xz;
    float l=length(vec3(d,(p.y-z.y)*.55))-z.w;
    if(l<m){ m=l; R=z.w; D=d; red_=uZoneRed[i].x; }
  }
  float k=clamp(R*.16,.35,6.);
  if(m>k*2.5){ red_=0.; ink_=a; return; }
  float g=atan(D.y,D.x);
  float n=N4(vec2(g*6.+R,p.y/k*.7+3.)).r*.62+N4(vec2(g*21.+R,p.y/k*2.)).g*.38-.5+(N4(p.xz*3./k+p.y/k).b-.5)*.34;
  ink_=min(a,(m/k+n*2.1)*.55);
}
`

// The still town throws one shadow, drawn once; whoever moves throws another in every picture.
export const SUNLIGHT = `
uniform sampler2DShadow t_still,t_moving;
float soft4(sampler2DShadow s,vec3 q){
  vec2 e=.5/vec2(textureSize(s,0));
  float a=texture(s,vec3(q.xy+vec2(-e.x,-e.y),q.z))+texture(s,vec3(q.xy+vec2(e.x,-e.y),q.z));
  a+=texture(s,vec3(q.xy+vec2(-e.x,e.y),q.z))+texture(s,vec3(q.xy+e,q.z));
  return smoothstep(.2,.8,a*.25);
}
float under(sampler2DShadow s,mat4 M,vec3 w,float bias){
  vec3 q=(M*vec4(w,1.)).xyz*.5+.5;
  vec2 k=abs(q.xy-.5);
  float ed=max(k.x,k.y);
  if(ed>.495||q.z>=1.) return 1.;
  return mix(soft4(s,vec3(q.xy,q.z-bias)),1.,smoothstep(.42,.49,ed));
}
float sunAt(vec3 w){ return min(under(t_still,uStillM,w,.0007),under(t_moving,uMovingM,w,.0011)); }
`

export const PEN = `
float penAt(vec2 p,vec2 dp,float want,float amt,float seed){
  float fw=max(dp.x,1e-5),l=log2(fw*want*uDpr),k=floor(l),fr=l-k,sp=exp2(k);
  float ly=max(dp.y,1e-5)*uDpr,ys=exp2(floor(log2(max(ly,fw*uDpr*.6)*150.)));
  p.x+=(n1(p.y/ys*.9+seed)-.5)*sp*.35;
  float i=floor(p.x/sp),f=fract(p.x/sp)-.5,id=i*sp*7.31+seed*3.7,odd=mod(i,2.),h=h1(id),h3=h1(id+4.3);
  f+=(h-.5)*.40*(1.-fr)+(n1(p.y/ys*1.7+h*53.)-.5)*.34;
  float on=n1(p.y/ys*(1.+h3)+h*91.),w=amt*1.08-on*.55-h3*.20;
  w*=mix(1.,1.-fr,odd);
  w*=.75+.5*n1(p.y/ys*7.+h*37.);
  w=clamp(w,0.,1.05);
  float px=fw/sp;
  return smoothstep(w*.5+px*.6,w*.5-px*.6,abs(f))*smoothstep(.09,.17,w);
}
`

// Three flat tones from the sun, lamps in steps, and a dark patch under whoever stands there.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
const LIGHT = `
float lamp(int i,vec3 w,vec3 n,out vec3 d){
  d=uLamp[i].xyz-w;
  float l=length(d);
  d/=l;
  float e=max(dot(n,d)*.8+.2,0.)/(1.+l*l*.42),b=e*5.;
  return mix(e,(floor(b)+smoothstep(.35,.65,fract(b)))/5.,.6);
}
vec3 lit(vec3 w,vec3 n,vec3 al,float shine,float wob){
  float nl=dot(n,uSun),s=sunAt(w+n*.03),k=nl+wob;
  float a=smoothstep(.30,.34,k)*s*(1.-uRain),b=smoothstep(-.04,.02,k)*mix(s,s*.55+.25,uRain);
  float up=n.y*.5+.5,low=exp(-abs(w.y)*.42);
  vec3 sky=mix(uShade*.80,uShade*1.22+.03,up);
  vec3 bounce=uHalf*vec3(1.05,.86,.68)*low*(1.-abs(n.y)*.7)*.30*(1.-uRain*.7)*(1.-uNight*.8);
  vec3 t=mix(mix(sky+bounce,uHalf,b),uSunC*1.10,a);
  vec3 c=al*t,v=normalize(uEye-w),h=normalize(uSun+v);
  c+=uSunC*smoothstep(.72,.94,pow(max(dot(n,h),0.),24.)+wob*.2)*shine*s*.6*(1.-uRain);
  c+=al*uHalf*.26*max(0.,-n.y);
  if(shine>.25){
    vec3 q=reflect(-v,n);
    float fr=.10+.75*pow(1.-max(dot(n,v),0.),3.);
    vec3 env=mix(uFog,uShade*1.3,smoothstep(-.1,.55,q.y));
    env=mix(env,uSunC,smoothstep(.10,.13,q.y)*smoothstep(.22,.19,q.y)*.7);
    c=mix(c,env,fr*shine*.8);
  }
  for(int i=0;i<${
		LAMPS
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
	};i++){
    if(uNight+uRain<=0.&&i>1) break;
    vec3 d;
    float e=lamp(i,w,n,d);
    if(e<=.001) continue;
    c+=(al*.9+.06)*uLampC[i].rgb*e*(.10+1.7*uNight+.4*uRain);
    c+=uLampC[i].rgb*pow(max(dot(normalize(d+v),n),0.),40.)*shine*(uNight+.4*uRain)*e*2.;
  }
  float m=length((w-uMe)*vec3(1.,.8,1.));
  return mix(c,c*uDeep*1.6,smoothstep(1.05,.15,m)*max(n.y,0.)*.75);
}
`

// Paper, grey and black by hand, and red that stays red.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
const INK = `
vec3 inkOf(vec3 c,float g,float aa,vec2 h,vec2 dh){
  float red=smoothstep(.16,.30,(c.r-max(c.g*1.05,c.b))*(1.+uNight)-.04);
  float d1=penAt(h,dh,5.,clamp((.60-g)*1.5,0.,.50),3.),d2=penAt(h.yx,dh.yx,5.,clamp((.34-g)*2.4,0.,.75),8.);
  vec3 k=vec3(mix(.66,.955,smoothstep(.60-aa,.60+aa,g)));
  k=mix(k,vec3(.43),smoothstep(.36+aa,.36-aa,g));
  k=mix(k,vec3(.035),max(d1,d2));
  k=mix(vec3(.035),k,smoothstep(.20-aa,.20+aa,g));
  vec3 q=mix(vec3(.24,.03,.03),vec3(.78,.13,.05),smoothstep(.17-aa,.17+aa,g));
  q=mix(q,vec3(1.,.29,.10),smoothstep(.33-aa,.33+aa,g));
  q=mix(q,vec3(1.,.62,.38),smoothstep(.60-aa,.60+aa,g));
  return mix(k,q,red);
}
vec3 style(vec3 c,vec3 w){
  float g=ink_,rage=red_;
  float f=max(fwidth(g),.004);
  float grey=dot(c,vec3(.32,.56,.12))*(1.+1.3*uNight+.35*uRain),aa=max(fwidth(grey),.012);
  vec2 h=vec2(w.x+w.z*.83,w.y+w.z*.71)*mat2(.8,.6,-.6,.8),dh=fwidth(h);
  // How things change from pixel to pixel is asked above; most of the picture needs no more than that.
  if(g>.35) return c;
  vec3 inked=inkOf(c,grey,aa,h,dh);
  vec3 k=mix(g<.2?inked:c,c,smoothstep(-f,f,g));
  if(uStyle<=0.) return k;
  vec3 nt=uStyle>=1.?mix(vec3(1.),vec3(.50,.50,.62),uNight):vec3(1.);
  if(g<0.) k*=nt;
  k=mix(k,vec3(1.,.97,.90)*nt,smoothstep(.30,.26,abs(g)));
  return mix(k,mix(uInkC,vec3(1.,.16,.05),rage),smoothstep(.05+.05*rage+f,.05+.05*rage,abs(g-.28)));
}
`

// Mist lies low and drifts in banks; the sun shines into it.
const AIR = `
uniform sampler2D t_air;
vec3 fogAt(vec3 V){
  float tow=pow(max(dot(V,uSun)*.5+.5,0.),5.);
  return uFog*1.07+uSunC*(.05+.30*tow)*(1.-uRain*.6)*(1.-uNight*.7);
}
vec3 air(vec3 c,vec3 w){
  vec4 A=uAir>.5?texture(t_air,gl_FragCoord.xy/uRes):vec4(1.,1.,.6,.5);
  float d=length(w-uEye),x=max(d-11.5,0.),h=abs(w.y),bank=.35+1.5*A.a;
  vec3 V=(w-uEye)/d;
  float E=bank*(min(x,45.)*.040*exp(-h*.42)+min(x,60.)*.0045*exp(-h*.05));
  float fb=N4(w.xz*.05+uT*.25).r*.6+N4(w.xz*.17-uT*.3).g*.4;
  E+=clamp((d-70.)*.00062,0.,.50)+smoothstep(0.,-44.,w.y)*smoothstep(90.,420.,d)*(.03+.60*smoothstep(.49,.55,fb));
  float T=exp(-uFogK*E);
  vec3 lo=mix(uFog*uShade*1.35,uFog,.45),hi=fogAt(V);
  vec3 f=mix(mix(lo,hi,A.b*(1.-uRain*.6)),hi,smoothstep(50.,140.,d));
  bool inked=ink_<=.28;
  if(inked) f=vec3(.90)-.10*uRain-.55*uNight;
  c=c*T+f*(1.-T);
  return c+uSunC*A.b*min(d,14.)*.0042*(1.-uRain)*(1.-uNight*.5)*(inked?0.:1.);
}
`

export const WORDS = GRAIN + FIELD + SUNLIGHT + PEN + LIGHT + INK + AIR
