@group(1) @binding(0) var<storage,read> bones:array<vec4f>;
@group(1) @binding(1) var<storage,read> bands:array<vec4f>; // ribbons, 16 points of place and width
struct Band{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) st:vec3f,@location(2) @interpolate(flat) id:u32,@location(3) n:vec3f}
fn bp(r:u32,i:i32)->vec4f{
 if(i<0){return 2.*bands[r*16u]-bands[r*16u+1u];}
 if(i>15){return 2.*bands[r*16u+15u]-bands[r*16u+14u];}
 return bands[r*16u+u32(i)];
}
fn band(vi:u32,r:u32,vp:mat4x4f,eye:vec3f,flat_:bool)->Band{
 let k=select(select(min(vi/2u,75u),((vi-200u)/2u)*5u,vi>=200u),((vi-300u)/2u)*15u,vi>=300u);let side=f32(vi&1u)*2.-1.;let seg=min(i32(k/5u),14);let t=f32(k)/5.-f32(seg);
 let a=bp(r,seg-1);let b=bp(r,seg);let c=bp(r,seg+1);let d=bp(r,seg+2);
 let p=.5*(2.*b+(c-a)*t+(2.*a-5.*b+4.*c-d)*t*t+(3.*b-a-3.*c+d)*t*t*t);
 let g=.5*((c-a)+2.*(2.*a-5.*b+4.*c-d)*t+3.*(3.*b-a-3.*c+d)*t*t);
 let T=normalize(g.xyz+vec3f(1e-6,0.,0.));let V=normalize(eye-p.xyz);
 var S=cross(T,V);let l=length(S);S/=max(l,.05);
 // the band has a face of its own which turns slowly along it: seen on edge it is thin
 let u=(f32(seg)+t)/15.;let turn=u*3.6+f32(r%8u)*1.7;
 var X=normalize(cross(T,vec3f(.31,.9,.29)));let Y=cross(T,X);let face=X*cos(turn)+Y*sin(turn);
 let lean=abs(dot(face,S));
 let brush=1.+.16*sin(u*19.+f32(r%8u)*5.);
 let w=p.w*.5*mix(.50,1.20,smoothstep(.05,.7,lean))*brush;
 let q=p.xyz+S*side*w;
 return Band(vp*vec4f(q,1.),q,vec3f(u,side,p.w),(r%8u)|(u32(bones[TONES+2u+(r/8u)*ROW].w)<<8u),normalize(cross(S,T)));
}
@group(1) @binding(2) var art:texture_2d<f32>;
@group(1) @binding(3) var artSampler:sampler;
struct Seen{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,@location(2) uv:vec2f,@location(3) @interpolate(flat) k:vec4u,@location(4) @interpolate(flat) fade:f32}
// a phone keeps every corner of the picture until the last is known: three colours in twelve bytes, by their roots, so the darks stay fine
fn tight(c:vec3f)->u32{let q=vec3u(sqrt(clamp(c,vec3f(0.),vec3f(1.)))*vec3f(2047.,2047.,1023.)+.5);return q.x|(q.y<<11u)|(q.z<<22u);}
fn loose(u:u32)->vec3f{let q=vec3f(f32(u&2047u),f32((u>>11u)&2047u),f32(u>>22u))/vec3f(2047.,2047.,1023.);return q*q;}
@vertex fn body(@builtin(vertex_index) vertex:u32,@location(0) p:vec3f,@location(1) n:vec4f,@location(3) uv:vec2f,@location(4) k:u32)->Seen{
 // Crowds share a draw, not a dye. The first pose records the number of vertices per mesh; single bodies leave it zero.
 let rowSize=u32(bones[TONES+3u].w);
 let row=TONES+ROW*(vertex/select(0xffffffffu,rowSize,rowSize>0u));
 let cloth=k&255u;let q=row+min(cloth,LAST)*3u;
 var lit=bones[q].rgb;var mid=bones[q+1u].rgb;var dark=bones[q+2u].rgb;
 if(cloth==19u){ // the light: where on it, seen from the cage, and how strong
  let a=bones[row-TONES+6u];let b=bones[row-TONES+7u];let c=bones[row-TONES+8u];
  let at=vec4f(0.,1.5,.03,1.);let d=p-vec3f(dot(a,at),dot(b,at),dot(c,at));
  let g=a.xyz*d.x+b.xyz*d.y+c.xyz*d.z;
  return Seen(frame.viewProj*vec4f(p,1.),p,n.xyz,vec2f(g.x*1.3/max(.1,length(g.xz)),g.y),vec4u(k,bitcast<u32>(bones[row+4u].w),0u,0u),bones[row+1u].w);
 }
 let ally=bones[row].w>0. && (cloth==2u||cloth==3u||cloth==9u);
 if(ally){
  // The waist runs from row 320 to 719 in the original 1024-row sheet.
  let trim=uv.y>=.3125 && uv.y<.703125;
  let dye=unpack4x8unorm(u32(select(bones[row].w,bones[row+2u].w,trim))).zyx;
  let side=select(1.,.58,cloth==3u);
  lit=dye*side;mid=(dye*vec3f(.72,.74,.79))*side;dark=(dye*.34+vec3f(.016,.017,.05))*side;
 }
 return Seen(frame.viewProj*vec4f(p,1.),p,n.xyz,uv,vec4u(k|select(0u,0x80000000u,ally),tight(lit),tight(mid),tight(dark)),bones[row+1u].w);
}
const inkBlack=vec3f(.055,.042,.075);
struct Tone{lit:vec3f,mid:vec3f,dark:vec3f}
// the table lies in a buffer and is read once a corner: built inside the pixel's program it cost ten times the rest of the figure
fn pen(p:vec2f,gap:f32,press:f32)->f32{
 let r=p/gap;let n=floor(r.x);let h=noise4(vec2f(n*7.3,floor(r.y*.05+n*.37)*3.1));
 let f=abs(fract(r.x)-.5+(noise4(vec2f(r.y*.07,n)).r-.5)*.3);let w=press*(.35+.9*h.r)*.5;let aa=fwidth(r.x)*.7;
 return (1.-smoothstep(w-aa,w+aa,f))*(1.-smoothstep(.3,.6,aa));
}
// The light itself: three flat blues with ragged borders that climb, bright where one looks into the middle.
fn caged(i:Seen,v:vec3f)->vec3f{
 let t=frame.eye.w;let up=vec2f(i.uv.x,i.uv.y*2.4);
 let a=noise4(vec2f(up.x*5.,(up.y-t*.55)*5.)+7.).r;let b=noise4(vec2f(up.x*13.,(up.y-t*.8)*11.)).g;
 // Far off, bars and ink cover most of it: more of it is bright.
 let k=abs(dot(normalize(i.n),v))*.95+(a-.5)*.95+(b-.5)*.35-.10*i.uv.y+.30*smoothstep(6.,14.,distance(frame.eye.xyz,i.w));
 var c=mix(vec3f(.045,.20,.42),vec3f(.12,.52,.82),smoothstep(.24,.29,k));c=mix(c,vec3f(.42,.86,.98),smoothstep(.56,.61,k));c=mix(c,vec3f(.90,1.,.98),smoothstep(.86,.92,k));
 return mix(vec3f(.030,.050,.085),c,saturate(bitcast<f32>(i.k.y)*1.1)); // out: dark glass
}
fn painted(i:Seen)->vec4f{
 let m=i.k.x&255u;let edge=(i.k.x>>8u)&255u;let seed=f32((i.k.x>>16u)&255u);
 let a=textureSample(art,artSampler,i.uv);let ts=vec2f(textureDimensions(art));let high=2.*ts.y/ts.x;
 let v=normalize(frame.eye.xyz-i.w);
 if(m==19u){return vec4f(caged(i,v),1.);}
 if(m==22u){return vec4f(solidAir(mix(vec3f(.060,.048,.080),vec3f(.80,.78,.74),step(.5,frame.mode.z)),i.w),1.);} // a pencil line
 let soft=m==2u||m==3u||m==9u||m==11u||m==12u||m==13u||m==17u||m==18u||m==24u||m==25u||m==27u||m==30u||m==31u;
 var n=normalize(i.n);
 let f=cross(dpdx(i.w),dpdy(i.w));let fl=length(f);
 if((!soft||m==27u)&&fl>1e-12){n=f/fl;n*=select(-1.,1.,dot(n,v)>0.);}
 let sun=frame.sun.xyz;let nl=dot(n,sun);
 let grit=noise4(i.uv*vec2f(1900.,950.*high)+seed).rg-.5;
 let tone=(a.g-.5)*select(1.,.5,m==27u);
 let open=sunlight(i.w,n);
 let sharp=smoothstep(-.035,.035,nl-.10+tone*select(.30,.40,soft)+grit.r*.08)*smoothstep(.30,.62,open+tone*select(.15,.35,soft));
 let sky=.55*n.y+.32*dot(n,normalize(vec3f(-sun.z,.25,sun.x)))+.30*nl;
 let half_=smoothstep(-.06,.06,sky+select(.20,.12,soft)+tone*select(.35,.50,soft));
 let t=Tone(loose(i.k.y),loose(i.k.z),loose(i.k.w));
 var lit=t.lit;var mid=t.mid;var dark=t.dark;
 let creamy=select(0.,smoothstep(.44,.56,a.a),(m==2u||m==9u)&&edge!=1u);
 lit=mix(lit,vec3f(.880,.765,.575),creamy);mid=mix(mid,vec3f(.700,.570,.425),creamy);dark=mix(dark,vec3f(.375,.265,.240),creamy);
 // brush: the tone wanders inside each plane
 var c=mix(mix(dark,mid,half_),lit,sharp);
 c*=1.+tone*select(.62,.44,soft)+grit.g*.07;
 c=mix(c,c*vec3f(1.05,.96,.86),a.g);
 // stains: old red on the stone and cream, dark blots on the cloth
 let red=mix(vec3f(.42,.10,.08),vec3f(.86,.30,.15),mix(.35*half_,1.,sharp));
 if(m==0u||m==1u||m==6u||m==7u||m==8u||creamy>.5){c=mix(c,red,a.b*select(select(.72,.5,m==7u),.22,m==1u));}
 else if(m==13u||m==14u){c=mix(c,vec3f(.93,.27,.10),a.b);}
 else if(m==24u){c=mix(c,red*vec3f(1.05,.95,.9),a.b);}
 else{c*=1.-.24*a.b;}
 if(m==27u){ // paper: what is painted on it, and its back
  if(edge==2u){c=mix(vec3f(.25,.185,.26),vec3f(.40,.235,.215),smoothstep(.45,.62,i.uv.y*4.-1.+(a.g-.5)*.2));}
  c=mix(c,vec3f(1.,.945,.83)*mix(.84+.08*half_,1.04,sharp),smoothstep(.30,.62,a.a)*select(1.,.75,edge==2u));
 }
 // worn edges and chamfers catch the light
 if(!soft){
  let w=max(a.a,select(0.,.85,edge==1u));
  c=mix(c,select(mix(t.mid*1.12,t.lit*1.13+.03,mix(.35*half_,1.,sharp)),mix(vec3f(.36,.30,.31),vec3f(.80,.71,.62),mix(.35*half_,1.,sharp)),m==21u),w*select(.62,.35,m==5u||m==4u));
 }else if(edge==1u){c=mix(lit,vec3f(1.,.62,.34),.32)*(.60+.42*open)*(1.+tone*.4);if(m==12u||m==10u||m==18u){c=mid;}}
 // hatching in the shade, along the form
 let shade=(1.-sharp)*(1.-half_*.55);
 let g=i.uv*vec2f(2048.,1024.*high);
 let hatch=pen(vec2f(g.x*.86+g.y*.5,-g.x*.5+g.y*.86),7.5,.30*shade+.10*max(0.,-tone));
 if(m!=1u&&m!=3u&&m!=10u&&m!=12u&&m!=18u){c=mix(c,inkBlack,hatch*select(.17,.15,soft));}
 if(m==3u||m==12u||m==18u){ // looking into an empty garment
  let deep=smoothstep(.35,-.6,n.y+tone*1.4);c=mix(c,vec3f(.095,.036,.052),deep*.55);
 }
 var ink=smoothstep(.5-fwidth(a.r)*.8-.01,.5+fwidth(a.r)*.8+.01,a.r)*select(1.,0.,edge==1u);
 if(m==3u||m==12u||m==18u){ink*=.55;}
 return vec4f(look(c,t,m,(i.k.x&0x80000000u)!=0u,creamy,sharp,half_,max(ink,0.),a,n,v,i.w,i.clip,g),1.);
}
fn grey(c:vec3f)->f32{return dot(c,vec3f(.3,.59,.11));}
fn look(c0:vec3f,t:Tone,m:u32,ally:bool,creamy:f32,sharp:f32,half_:f32,ink:f32,a:vec4f,n:vec3f,v:vec3f,w:vec3f,clip:vec4f,g:vec2f)->vec3f{
 let night=frame.mode.z;let rain=frame.mode.y;let wet=max(night,rain);
 let dusk=4.*night*(1.-night);
 var c=c0;
 c*=mix(vec3f(1.),vec3f(.80,.83,.92),rain*(1.-night));
 c=mix(c,c*vec3f(1.05,.80,.72),dusk);
 c=mix(c,c*vec3f(.50,.54,.80)+vec3f(.012,.014,.040),night);
 c+=coreLamp(w,n,t.mid)*.85*max(night,rain*.4);
 c+=cageLight(w,n)*(t.mid*.85+.03);
 // rim light of the lamps and the moon keeps the shape off a dark street
 let rim=smoothstep(.62,.80,1.-abs(dot(n,v)))*smoothstep(-.1,.4,dot(n,normalize(vec3f(.72,.45,-.55))));
 c+=rim*night*mix(vec3f(.30,.36,.62),vec3f(.85,.42,.18),smoothstep(-.3,.5,n.x))*.55*select(1.,0.,m==3u||m==12u);
 c=mix(c,inkBlack,ink*.94);
 // The ink sees the brush before the hour: no colour from the light.
 let own=mix(c0,inkBlack,ink*.94);let y=grey(own);
 var print=mix(vec3f(.05,.045,.065),vec3f(.97,.95,.90),smoothstep(.10,.60,y));print=mix(print,vec3f(1.,.20,.07)*(.45+.75*y),smoothstep(.12,.32,own.r-max(own.g,own.b)*1.3)*select(1.,0.,strike[0].w==1.&&m>=10u));
 if(ally){
  c=mix(c,own,.45*max(night,dusk));
  print=mix(own,t.lit*(.52+.58*y),.4*(1.-ink)*(1.-creamy));
 }
 return solidAir(stitch(c,print,w),w);
}
fn leaves(clip:vec4f,fade:f32)->bool{return fade>0.&&fract(52.982*fract(dot(floor(clip.xy),vec2f(.06711056,.00583715))))<fade;}
// the sheet is a hole onto a painted place: three layers, one behind the other, in the lower half of his art. uv: 0..1 over the whole window
// the fire: three tones, drawn anew ten times a second (T goes in steps). p: metres in the window, x from its middle, y up; T 0: it stands still
fn flames(p:vec2f,T:f32,to:vec3f)->vec3f{
 let x=(p.x-.05)/.56;let y=(p.y-.80)/1.08;if(y<-.1||y>1.25||abs(x)>1.25){return to;}
 let a=noise4(vec2f(p.x*7.,p.y*3.1-T*5.2)).r;let b=noise4(vec2f(p.x*17.+40.,p.y*7.-T*9.)).g;let tall=.46+.62*noise4(vec2f(p.x*5.5+9.,T*1.7)).b;
 let v=1.-y/tall-x*x*(.75+.6*y)+(a-.5)*1.25+(b-.5)*.55;let w=.02;
 var c=mix(to,vec3f(.18,.04,.05),smoothstep(-.10,-.07,v)*.85);c=mix(c,vec3f(.93,.27,.07),smoothstep(-w,w,v));
 c=mix(c,vec3f(1.,.55,.12),smoothstep(.40-w,.40+w,v));return mix(c,vec3f(1.,.88,.50),smoothstep(.86-w,.86+w,v));
}
// embers rise and sway; one at most in every square of the net. k: how large, d: how close they stand
fn embers(p:vec2f,T:f32,k:f32,seed:f32,to:vec3f)->vec3f{
 let g=.21*k;let q=vec2f(p.x/g+seed,(p.y-T*.34*k)/g);let cell=floor(q);let h=noise4(cell*vec2f(7.,13.)+.5+seed);if(h.a<.40){return to;}
 let at=vec2f(.5+(h.r-.5)*.5+.16*sin(T*(1.4+h.g*2.)+h.b*6.3),.5+(h.g-.5)*.5);let o=(q-cell-at)*g;let tilt=.9*(h.b-.5)+.4*sin(T*2.+h.r*6.);
 let e=vec2f(o.x-o.y*tilt,o.y*.42);let r=(.0052+.0050*h.b)*k;let on=1.-smoothstep(r*.8,r*1.15,length(e));let hot=.5+.5*sin(T*(5.+h.r*6.)+h.g*6.3);
 return mix(to,mix(vec3f(.93,.30,.08),vec3f(1.,.86,.46),smoothstep(.35,.6,hot)),on*smoothstep(-.35,.1,p.y)*(1.-smoothstep(1.5,2.0,p.y+h.r*.3)));
}
fn glows(c:vec3f,beat:f32)->vec3f{return c*mix(1.,beat,smoothstep(.22,.60,c.r));}
fn through(uv:vec2f,v:vec3f,n:vec3f,X:vec3f,time:f32)->vec3f{
 let a=dpdx(uv);let b=dpdy(uv);
 // where the ray goes behind the sheet, in the sheet's own metres (it is 2.14 x 2.40 m); the way is bent back so that nobody sees past the painted edge
 let r=v/max(abs(dot(v,n)),.72*length(v));let up=normalize(cross(n,X));let t=vec2f(dot(r,X)/2.14,-dot(r,up)/2.40);
 let lo=vec2f(.004,.003);let hi=vec2f(.996,.997);let m=vec2f(1./3.,.5);let da=a*m;let db=b*m;let q=abs(t);
 let near=textureSampleGrad(art,artSampler,clamp(uv+t*.14/(1.+q*.5),lo,hi)*m+vec2f(2./3.,.5),da,db);
 let mid=textureSampleGrad(art,artSampler,clamp(uv+t*.52/(1.+q*1.7),lo,hi)*m+vec2f(1./3.,.5),da,db);
 let U=clamp(uv+t*1.05/(1.+q*3.4),lo,hi);let far=textureSampleGrad(art,artSampler,U*m+vec2f(0.,.5),da,db);
 let T=floor(time*10.)*.1;let P=vec2f(2.14,-2.40);let O=vec2f(-1.07,2.09);let beat=1.+.30*(noise4(vec2f(T*9.,3.5)).r-.5)+.16*(noise4(vec2f(T*31.,9.5)).g-.5);
 let w=1.4*max(length(da),length(db))+.04;
 // what the fire lights beats with it, what lies in the shade stays
 let back=glows(far.rgb,beat);var c=mix(flames(U*P+O,T,back),back,far.a);c=mix(c,glows(mid.rgb,beat),smoothstep(.5-w,.5+w,mid.a));c=embers((uv+t*.60/(1.+q*1.9))*P+O,time,1.,3.,c);
 c=mix(c,glows(near.rgb,beat),smoothstep(.5-w,.5+w,near.a));return embers((uv+t*.10)*P+O,time,1.9,11.,c);
}
struct Pane{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) uv:vec2f,@location(2) e:vec3f,@location(3) @interpolate(flat) front:vec3f,@location(4) @interpolate(flat) side:vec3f,@location(5) @interpolate(flat) time:f32,@location(6) @interpolate(flat) fade:f32}
@vertex fn pane(@location(0) p:vec3f,@location(3) uv:vec2f)->Pane{
 return Pane(frame.viewProj*vec4f(p,1.),p,uv*vec2f(2.,4.),p-frame.eye.xyz,normalize(vec3f(bones[0].z+bones[6].z,bones[1].z+bones[7].z,bones[2].z+bones[8].z)),normalize(vec3f(bones[0].x+bones[6].x,bones[1].x+bones[7].x,bones[2].x+bones[8].x)),bones[66].z,bones[TONES+1u].w);
}
@fragment fn paneFire(i:Pane)->@location(0) vec4f{
 if(leaves(i.clip,i.fade)){discard;}
 return vec4f(solidAir(through(i.uv,i.e,i.front,i.side,i.time),i.w),1.);}
// A single dye over the obstruction. The same coverage mask on every
// triangle keeps the fade even where the arm lies across the chest.
struct Print{@builtin(position) clip:vec4f,@location(0) @interpolate(flat) dye:vec3f}
@vertex fn hiddenBody(@location(0) p:vec3f)->Print{
 return Print(frame.viewProj*vec4f(p,1.),unpack4x8unorm(u32(bones[241u].w)).zyx);
}
struct Imprint{@location(0) dye:vec4f,@builtin(sample_mask) mask:u32}
@fragment fn hiddenInk(i:Print)->Imprint{
 let tooth=fract(52.982*fract(dot(floor(i.clip.xy),vec2f(.06711056,.00583715))));
 let count=u32(frame.me.w*3.48+tooth);
 return Imprint(vec4f(i.dye*.86+vec3f(.055,.032,.018),1.),(1u<<count)-1u);
}
@fragment fn figure(i:Seen)->@location(0) vec4f{
 // Dry flecks remain on the paper when the ally's line is gone.
 let colour=painted(i);
 if(leaves(i.clip,i.fade)){discard;}
 return colour;
}
@fragment fn echo(i:Seen)->@location(0) vec4f{return vec4f(painted(i).rgb,1.);}
// ---- the outline: pushed out along the seams' shared normals, swelling and starving like a nib
struct Rim{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) j:f32,@location(2) lit:f32}
fn inInk(w:vec3f)->bool{return frame.zone.z>0.&&distance(w.xz,frame.zone.xy)<frame.zone.z;}
@vertex fn contour(@location(0) p:vec3f,@location(1) n:vec4f,@location(2) h:vec4f)->Rim{
 // What is only drawn has paper behind its lines, wider from afar and never before them.
 if(n.w<-.9){let d=distance(frame.eye.xyz,p);return Rim(frame.viewProj*vec4f(p+h.xyz*.017*clamp(d/5.,1.,2.4)+(p-frame.eye.xyz)/d*.06,1.),p,-1.,1.);}
 let P=frame.viewProj*vec4f(p,1.);let Q=frame.viewProj*vec4f(p+h.xyz*.02,1.);
 let s=(Q.xy*P.w-P.xy*Q.w)*frame.screen.xy;let d=distance(frame.eye.xyz,p);
 let j=n.w;
 let width=select(1.15,2.05,frame.edition.y>1.)*frame.screen.z*h.w*clamp(3.9/d,.34,1.35)*(.42+1.25*j);
 let out=s/max(length(s),1e-5);var wide=width;var lit=0.;
 if(inInk(p)){ // where the sun stands on the picture, or straight up when it is behind the lens or before it
  let S=frame.viewProj*vec4f(p+frame.sun.xyz*.05,1.);var to=(S.xy*P.w-P.xy*S.w)*frame.screen.xy;to=to/max(length(to),1e-5)+vec2f(0.,.55);
  lit=smoothstep(.05,.5,dot(out,normalize(to)));wide=mix(width,max(width*1.25,1.6*frame.screen.z),lit);
 }
 return Rim(P+vec4f(out*wide*2./frame.screen.xy*P.w,.00025*P.w,0.),p,j,lit);
}
@fragment fn contourInk(i:Rim)->@location(0) vec4f{
 if(i.j<-.5){return vec4f(solidAir(mix(vec3f(.95,.90,.79),vec3f(.105,.10,.17),step(.5,frame.mode.z)),i.w),1.);}
 if(frame.edition.y>1.&&i.j<.11){discard;}
 return vec4f(solidAir(mix(inkBlack,vec3f(.97,.95,.90),smoothstep(.35,.6,i.lit)),i.w),1.);
}
// ---- drawn edges of the solids, with overshoot
struct Pen{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) a:vec3f}
fn turn(b:u32,p:vec4f)->vec3f{return vec3f(dot(bones[b*3u],p),dot(bones[b*3u+1u],p),dot(bones[b*3u+2u],p));}
@vertex fn crease(@location(0) s:vec3f,@location(1) e:vec3f,@location(2) n1:vec3f,@location(3) n2:vec3f,@location(4) q:vec2f,@location(5) bb:u32,@builtin(vertex_index) ix:u32)->Pen{
 let b=bb&63u;if(bb>63u&&bones[60].y<.9){return Pen(vec4f(2.,2.,2.,1.),vec3f(0.),vec3f(0.));} // the paper arm's
 let A=turn(b,vec4f(s,1.));let B=turn(b,vec4f(e,1.));let L=frame.eye.xyz-(A+B)*.5;
 let f1=dot(turn(b,vec4f(n1,0.)),L)>0.;let f2=dot(turn(b,vec4f(n2,0.)),L)>0.;
 if(!f1&&!f2){return Pen(vec4f(2.,2.,2.,1.),A,vec3f(0.));}
 let len=length(B-A);let dir=(B-A)/len;let gap=noise4(vec2f(q.x*3.1,q.x*7.7)).r;
 let over=min(.012,len*.14)*(gap*2.-.55);
 let tall=len/length(L)*length(vec3f(frame.viewProj[0].y,frame.viewProj[1].y,frame.viewProj[2].y))*.5;let kept=mix(1.,smoothstep(.0059,.0095,tall),smoothstep(4.2,5.2,length(L)));
 if(kept<=0.){return Pen(vec4f(2.,2.,2.,1.),A,vec3f(0.));}
 let x=mix(-over,len+over,select(f32(ix/2u)/6.,f32(ix/2u-50u)/2.,ix>=100u));let p=A+dir*x;let D=length(frame.eye.xyz-p);
 let z=p+(frame.eye.xyz-p)/D*(.0035+.0012*D);
 var P=frame.viewProj*vec4f(z,1.);let Q=frame.viewProj*vec4f(z+dir*.02*D,1.);
 let sc=(Q.xy/Q.w-P.xy/P.w)*frame.screen.xy;let pr=vec2f(-sc.y,sc.x)/max(1e-4,length(sc));
 let r=noise4(vec2f(x*19.+q.x*17.,q.x*5.3)).r;let end=min(x+over,len+over-x)/max(.02,len*.4);
 let w=select(.85,1.45,frame.edition.y>1.)*frame.screen.z*q.y*select(.85,1.1,f1!=f2)*clamp(3.9/D,.30,1.3)*(.35+1.2*r)*mix(.2,1.,smoothstep(0.,1.,end));
 let off=(noise4(vec2f(x*11.+q.x*17.,q.x*3.3+40.)).r-.5)*1.4*frame.screen.z*clamp(3.9/D,.3,1.2);
 let side=(f32(ix%2u)*2.-1.)*(w*kept*.5+.75);
 P=vec4f(P.xy+pr*(off+side)*2./frame.screen.xy*P.w,P.zw);
 return Pen(P,p,vec3f(side,w*kept*.5,r));
}
@fragment fn creaseInk(i:Pen)->@location(0) vec4f{
 return vec4f(solidAir(inkBlack,i.w),clamp(i.a.y-abs(i.a.x)+.5,0.,1.)*.92);
}
// ---- the ribbons that hold it all together
@vertex fn ribbon(@builtin(vertex_index) v:u32,@builtin(instance_index) r:u32)->Band{return band(v,r,frame.viewProj,frame.eye.xyz,false);}
@fragment fn ribbonInk(i:Band)->@location(0) vec4f{
 let u=i.st.x;let s=i.st.y;let seed=f32(i.id%8u)*13.7;
 let dry=noise4(vec2f(u*5.+seed,s*13.+seed)).r;let nick=noise4(vec2f(u*38.+seed,sign(s)*9.+seed)).g;
 if(abs(s)>1.-.20*smoothstep(.74,.86,nick)){discard;}
 let loose=select(0.,1.,i.id%8u>5u);
 let away=smoothstep(mix(.955,.86,loose),1.,u);if(dry<away*1.1-.16){discard;}
 let near=1.-smoothstep(0.,.035,u);if(dry<near*.9-.2){discard;}
 let night=frame.mode.z;let nn=i.n*sign(dot(i.n,frame.eye.xyz-i.w));let facing=dot(nn,frame.sun.xyz);
 // one flat ink, one broad cooler plane where the band turns to the light, a dry lip
 let plane=smoothstep(.02,.06,facing*.5+.32*sin(u*17.+seed)-.30+.16*(dry-.5));
 var c=mix(vec3f(.066,.056,.088),vec3f(.140,.126,.176),plane);
 if(i.id>=8u){c=unpack4x8unorm(i.id>>8u).zyx*mix(.44,1.,plane);}
 let drag=smoothstep(.66,.72,noise4(vec2f(u*3.5+seed,s*8.+seed*2.)).b)*smoothstep(.25,.7,abs(s));
 c=mix(c,vec3f(.215,.198,.258),drag*.55*plane);
 c=mix(c,vec3f(.50,.55,.80),smoothstep(.86,.94,abs(s))*step(.45,dry)*night*.55);
 return vec4f(solidAir(stitch(c,mix(c,vec3f(.03),.5),i.w),i.w),1.);
}
