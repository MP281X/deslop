// The passes after the picture: corners and mist in small, what shines, and the last stroke of the pen.
import {SUNLIGHT} from './words.ts'
import {WORLD_GLSL} from './world.ts'

export const FLAT_VS = `#version 300 es
layout(location=0) in vec2 position;
out vec2 v;
void main(){ v=position*.5+.5; gl_Position=vec4(position,0.,1.); }`

const PASS = `${WORLD_GLSL}
in vec2 v;
out vec4 o;
uniform sampler2D t_noise;
vec4 N4(vec2 p){ return texture(t_noise,p/256.); }
float far(float d){ d=d*2.-1.; return 2.*uLens.x*uLens.y/(uLens.y+uLens.x-d*(uLens.y-uLens.x)); }
`

// Red: small corners. Green: wide ones. Blue: how much sun hangs in the air. Alpha: how the mist lies.
export const SHADE_FS = `${PASS}${SUNLIGHT}
uniform sampler2D t_paint,t_height;
uniform mat4 uBack;
vec3 pos(vec2 u){ float d=far(texture(t_height,u).r); return vec3((u*2.-1.)*uLens.zw*d,-d); }
float one(vec3 w){
  vec3 q=(uStillM*vec4(w,1.)).xyz*.5+.5;
  vec2 k=abs(q.xy-.5);
  return max(k.x,k.y)>.499||q.z>=1.?1.:texture(t_still,vec3(q.xy,q.z-.0008));
}
void main(){
  vec3 p=pos(v),dir=mat3(uBack)*p;
  float z=-p.z,r0=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))),a=0.,b=0.,len=length(dir);
  dir/=len;
  float D=min(len,38.),L=0.,W=0.,M=0.;
  for(int i=0;i<9;i++){
    vec3 w=uEye+dir*D*(float(i)+r0)/9.;
    float k=exp(-abs(w.y)*.16)+.15;
    L+=one(w)*k;
    M+=N4(w.xz*1.4+vec2(uT*.9,uT*.25)+w.y*1.1).r*k;
    W+=k;
  }
  L/=W; M/=W;
  if(len>38.){ vec3 w=uEye+dir*55.; M=mix(M,N4(w.xz*.9+vec2(uT*.7,0.)+w.y*.8).r,.6); }
  if(z<60.){
    vec3 n=texture(t_paint,v).xyz*2.-1.;
    vec2 size=vec2(textureSize(t_height,0));
    r0*=6.283;
    for(int i=0;i<7;i++){
      float t=float(i)*2.4+r0;
      vec2 w=vec2(cos(t)*size.y/size.x,sin(t))*sqrt((float(i)+.5)/7.);
      vec3 q=pos(v+w*clamp(.38/z,.004,.12))-p;
      float l=length(q);
      a+=max(0.,dot(q,n)/(l+.001)-.08)*smoothstep(.9,.1,l);
      q=pos(v+w*clamp(2.2/z,.01,.30))-p;
      l=length(q);
      b+=max(0.,dot(q,n)/(l+.001)-.08)*smoothstep(4.5,.6,l);
    }
  }
  o=vec4(1.-clamp(a*.43,0.,1.),1.-clamp(b*.37,0.,1.),L,M);
}`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: its figures are shader code, not interface text.
export const BLUR_FS = `${PASS}
uniform sampler2D t_paint,t_height;
uniform vec2 uWay;
void main(){
  float z=far(texture(t_height,v).r),w=0.;
  vec4 s=vec4(0.);
  for(int i=-3;i<=3;i++){
    vec2 u=v+uWay*float(i);
    float k=exp(-abs(far(texture(t_height,u).r)-z)*6./max(1.,z*.15));
    s+=texture(t_paint,u)*k;
    w+=k;
  }
  o=s/w;
}`

export const SHINE_FS = `${PASS}
uniform sampler2D t_paint;
void main(){
  vec3 c=vec3(0.);
  for(int i=0;i<4;i++) c+=texture(t_paint,v+(vec2(float(i%2),float(i/2))-.5)*4./uRes).rgb*.25;
  float m=max(c.r,max(c.g,c.b));
  o=vec4(c*smoothstep(.80,1.05,m+max(0.,m-min(c.r,min(c.g,c.b)))*.18),1.);
}`

export const SOFT_FS = `${PASS}
uniform sampler2D t_paint;
uniform vec2 uWay;
void main(){
  vec3 c=vec3(0.);
  float w=0.;
  for(int i=-5;i<=5;i++){ float k=exp(-float(i*i)*.09); c+=texture(t_paint,v+uWay*float(i)).rgb*k; w+=k; }
  o=vec4(c/w,1.);
}`

export const LAST_FS = `${PASS}
uniform sampler2D t_paint,t_height,t_mirror,t_air;
float inv(vec2 u){ float d=texture(t_height,u).r; return (1.-d*(1.-uLens.x/uLens.y))/uLens.x; }
void main(){
  vec4 P=texture(t_paint,v);
  vec3 c=P.rgb;
  float i0=inv(v),z=1./i0;
  vec2 e=uDpr*.75*(.75+.6*texture(t_noise,v*uRes/uDpr/46./256.*8.).r)/uRes;
  float i1=inv(v+vec2(e.x,0.)),i2=inv(v-vec2(e.x,0.)),i3=inv(v+vec2(0.,e.y)),i4=inv(v-vec2(0.,e.y));
  float lap=max(abs(i1+i2-2.*i0),abs(i3+i4-2.*i0))*z;
  float ed=smoothstep(.05,.13,lap)*smoothstep(.2,.45,P.a)*smoothstep(800.,400.,z)*mix(.55,1.,step(.75,P.a));
  c=mix(c,mix(uInkC,uFog*.55,smoothstep(60.,900.,z)),ed*.9);
  vec2 ao=mix(vec2(1.),texture(t_air,v).rg,P.a*(.35+.65*uStyle));
  c+=texture(t_mirror,v).rgb*vec3(1.,.93,.84)*mix(.16,.85,max(uNight,uRain*.6))*uStyle;
  c=mix(c*uDeep*1.5,c,mix(1.,ao.x,.80));
  c=max(mix(c*mix(uDeep,vec3(.55),.45)*1.3,c,mix(1.,ao.y,.75)),0.);
  float pk=max(c.r,max(c.g,c.b));
  c*=pk>.8?(.8+.2*(1.-exp(-(pk-.8)*3.)))/pk:1.;
  c=mix(c,vec3(pk>.8?1.:0.),clamp((pk-1.05)*.35,0.,.45));
  float g=dot(c,vec3(.3,.59,.11));
  c=clamp(mix(vec3(g),c,1.10),0.,1.);
  c=mix(c,c*c*(3.-2.*c),.35);
  c+=(texture(t_noise,gl_FragCoord.xy/uDpr/256.).g-.5)*.035;
  vec2 q=v-.5;
  o=vec4(c*(1.-dot(q,q)*.35),1.);
}`
