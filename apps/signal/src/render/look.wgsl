enable f16; diagnostic(off, derivative_uniformity);
override clearSky:bool=false;
override paintOnly:bool=false;
override inkOnly:bool=false;
override runs:i32=99;
override washCode:u32=0u;
struct Frame {
 viewProj:mat4x4f, lightVP:mat4x4f, invVP:mat4x4f,
 eye:vec4f,screen:vec4f,mode:vec4f,sun:vec4f,key:vec4f,shade:vec4f,deep:vec4f,fog:vec4f,me:vec4f,
 lamps:array<vec4f,8>,lampRGB:array<vec4f,8>,edition:vec4f,shift:vec4f,focal:vec4f,dye:array<vec4f,12>,open:array<vec4f,8>,foe:vec4f,soleL:vec4f,soleR:vec4f,farA:vec4f,farB:vec4f,zone:vec4f,ebb:vec4f
}
@group(0) @binding(0) var<uniform> frame:Frame;

struct Palette{
  s0:vec4f,s1:vec4f,s2:vec4f,c0:vec4f,c1:vec4f,line:vec4f,
}

@group(0) @binding(1) var coreNoise:texture_2d<f32>;
@group(0) @binding(2) var coreRepeat:sampler;
@group(0) @binding(3) var coreStatic:texture_depth_2d;

@group(0) @binding(5) var corePCF:sampler_comparison;

fn noise4(p:vec2f)->vec4f{return textureSampleLevel(coreNoise,coreRepeat,p/256.,0.);}

// The same plane in world space cuts the ink, the moving cast and the
// reflected figures. Keep the matrix still until the torn sheet is gone.
 // the cut on the glass; ink that lies on the ground: middle x z, radius, how far torn (metres); ink that draws back to a wound: x y z, radius
@group(0) @binding(8) var<uniform> strike:mat4x4f;
var<private> seen:bool=false;
var<private> kept:f32=9.;   // how far to the rim, under 0 ink, in the units of the cut (7 to a tangent), so its lips look the same from everywhere
var<private> wet:f32=1.;    // how much colour is back behind the rim, 0 to 1
var<private> dome:f32=-1.;  // the sky: how high
fn whole()->bool{return !inkOnly&&frame.mode.x>=1.&&frame.zone.z<=0.&&frame.ebb.w<=0.;}
fn unitAt(w:vec3f)->f32{return clamp(distance(frame.eye.xyz,w)/7.,.35,14.);}
fn lies(w:vec3f)->f32{
 if(inkOnly){wet=0.;return -9.;}
 if(seen){return kept;}
 seen=true;let unit=unitAt(w);
 let R=frame.zone.z;let dying=frame.zone.w<0.;var ground=9.; // he is dead: ink only where both still lie
 if(R>0.&&dome<0.){
  let v=w.xz-frame.zone.xy;let r=length(v);let play=abs(frame.zone.w);var g=r-R;
  if(g< -play*1.5-unit){ground=-9.;kept=-9.;if(!dying){wet=0.;return kept;}}
  else if(g<play*1.5+unit){let p=v/max(r,.01)*R*.50+w.y*vec2f(.31,.23)+17.3;g+=play*((noise4(p).r-.5)*1.35+(noise4(p*3.7).g-.5)*.9+(noise4(p*13.+r*.02).b-.5)*.45);kept=g/unit;ground=kept;}
 }
 if(dying){if(ground>.6){return kept;}kept=9.;}
 let E=frame.ebb.w;
 if(E>0.){
  var r=distance(w,frame.ebb.xyz);r=select(r,20.+14.*(1.-exp(-(r-20.)/24.)),r>20.);if(dome>=0.){r=27.+9.*dome;}
  let play=min(.05+.46*E,.55+.12*min(E,9.));let near=1.-smoothstep(1.,6.,E);let band=.35+.42*min(E,14.);var g=r-E;
  if(g< -play*1.5-unit){wet=0.;kept=select(-9.,ground,dying);return kept;}
  if(g<play*1.5+band*1.5){
   // the paper lies still and the rim walks over it: what is thirsty dries last
   let p=(w.xz+w.y*vec2f(.71,-.53))*select(.62,.15,dome>=0.);let a=noise4(p+9.);let b=noise4(p*3.9);
   g+=play*((a.r-.5)*mix(1.35,.7,near)+(b.g-.5)*mix(.7,1.25,near)+(noise4(p*13.).b-.5)*mix(.22,.6,near));
   if(g<kept*unit){wet=smoothstep(0.,1.,g/band+(b.r-.5)*.5+(a.b-.5)*.4);kept=g/unit;}
  }
 }
 if(dying&&ground>kept){kept=ground;if(ground>0.){wet=1.;}}
 return kept;
}
fn drying()->bool{return frame.ebb.w>0.&&wet<1.;}
fn sheet(w:vec3f)->f32{let g=lies(w);return select(select(frame.mode.x,min(frame.mode.x,wet),drying()),0.,g<0.);}
fn groundStitch(colour:vec3f,ink:vec3f,w:vec3f,g:f32)->vec3f{
 var back=colour;if(drying()){back=mix(ink,colour,wet);}
 let aa=clamp(fwidth(g)*.61,.002,.09);if(g>.018+aa*2.){return back;}
 let q=w.xz+w.y*vec2f(.7,.45);
 let lip=(.037+.22*pow(noise4(q*1.1+31.).b,2.));if(g< -lip-.22-aa){return ink;}
 let far=exp2(floor(log2(max(1.,unitAt(w)))));let grit=noise4(q*vec2f(11.,14.)/far+72.).g;
 let rim=lip+max(0.,grit-.69)*.86;
 let drawing=mix(ink,vec3f(.015,.011,.028),smoothstep(-rim-aa,-rim+aa,g));
 let paper=mix(vec3f(1.,.959,.86),back,smoothstep(.018-aa,.018+aa,g));
 return mix(drawing,paper,smoothstep(-aa,aa,g));
}
const bladeEnabled=true;
// Which side of the tear this pixel lies on: 1 paint, 0 ink. Decided once at
// the top of a program, so only one of the two is ever worked out.
var<private> here:f32=1.;
var<private> rent:f32=9.;
const FAR0=115.;const FAR1=150.;const FARTOP=.62;
@group(0) @binding(17) var distances:texture_2d_array<f32>;
// What the painted distance holds for this pixel, and how sure it is (a).
var<private> drawn:vec4f;
fn stepOf(d:f32)->f32{return sqrt(100./max(d,100.));}
fn farTap(w:vec3f,at:vec4f)->vec4f{
 if(at.w<0.){return vec4f(0.);}
 let sheetNo=floor(at.w*.5);let share=at.w-2.*sheetNo;
 let d=w-at.xyz;let a=abs(d);
 var face=0u;var r=vec2f(-d.x,d.z);
 if(a.x>a.z){if(d.x>0.){face=1u;r=vec2f(d.z,d.x);}else{face=3u;r=vec2f(-d.z,-d.x);}}
 else if(d.z<0.){face=2u;r=vec2f(d.x,-d.z);}
 let q=vec2f(r.x,-d.y/FARTOP)/r.y;
 if(abs(q.y)>.998){return vec4f(0.);}
 let c=textureSampleLevel(distances,edgeSampler,q*.5+.5,i32(sheetNo)*4+i32(face),0.);
 // The picture speaks only for the thing it saw there.
 return vec4f(c.rgb,share*(1.-smoothstep(.035,.07,abs(c.a-stepOf(length(d))))));
}
// True beyond the middle: the pixel is the picture, and distant() fills gaps.
fn takeFar(w:vec3f)->bool{
 let d=distance(w,frame.eye.xyz);drawn=vec4f(0.);
 if(d<FAR0||frame.farA.w<0.){return false;}
 let a=farTap(w,frame.farA);let b=farTap(w,frame.farB);let sum=a.a+b.a;
 if(sum>.001){drawn=vec4f((a.rgb*a.a+b.rgb*b.a)/sum,min(1.,sum));}
 return d>FAR1;
}
fn distant(albedo:vec3f,w:vec3f,n:vec3f,uv:vec2f)->vec4f{
 let d=distance(w,frame.eye.xyz);var c=drawn.rgb;
 if(drawn.a<1.){c=mix(farPaint(albedo,w,n,uv,d),c,drawn.a);}
 return vec4f(mix(farInk(c),c,here),1.);
}
// Into the picture. The last bit of blue tells land (0) from things (1).
// Only these three programs may discard: it costs the early depth test.
fn laid(albedo:vec3f,w:vec3f,n:vec3f,uv:vec2f,thing:f32)->vec4f{
 let d=distance(w,frame.eye.xyz);if(d<100.){discard;}
 let c=clamp(farPaint(albedo,w,n,uv,d),vec3f(0.),vec3f(1.));
 return vec4f(c.rg,(2.*floor(c.b*127.)+thing)/255.,stepOf(d));
}
// The distance in ink: the same masses in three greys of paper, line kept.
fn farInk(c:vec3f)->vec3f{
 let grey=vec3f(.30,.56,.14);
 let k=dot(c,grey)/max(.12,.5*dot(frame.key.rgb+frame.shade.rgb,grey));
 return mix(vec3f(.07,.065,.08),mix(vec3f(.60),vec3f(.93,.925,.905),smoothstep(.71,.95,k)),smoothstep(.44,.60,k));
}
// BEGIN far hand (the painter's build replaces this function)
fn farPaint(colour:vec3f,w:vec3f,n:vec3f,uv:vec2f,distance:f32)->vec3f{
 let size=max(1.,distance/170.);let flat0=smoothstep(.75,.97,n.y);
 let wash=noise4(vec2f(w.x+w.y*.6,w.z-w.y*.8)/size*vec2f(.21,.075)).rg-.5;
 let load=noise4(vec2f(w.x*.8+w.z*.6,w.y*1.7+w.z*.3)/size*vec2f(.09,.52)+31.).rg-.5;
 let s=dot(n,frame.sun.xyz)+(.30*wash.x+.16*load.x)*mix(1.,.45,flat0);
 let night=frame.mode.z;let dusk=1.-abs(night*2.-1.);
 let warm=mix(frame.key.rgb,vec3f(1.,.80,.62),.72*dusk);
 let violet=mix(frame.shade.rgb,vec3f(.47,.36,.58),.55*dusk);
 let half=mix(violet,warm,.50);
 let tone=mix(mix(violet,half,smoothstep(.04,.09,s)),warm,smoothstep(.24,.30,s));
 let c=colour*tone*(1.+.16*load.y+.11*wash.y);
 // Steps into the haze, each with a drawn rim.
 let far=log2(distance/150.)+.45*wash.x;
 let deep=.17+.15*smoothstep(.45,.6,far)+.15*smoothstep(1.4,1.55,far)+.15*smoothstep(2.4,2.55,far)+.14*smoothstep(3.4,3.6,far)+.1*smoothstep(4.5,4.8,far);
 return mix(c,frame.fog.rgb*.94+.06*frame.key.rgb,deep);
}
// END far hand
fn takeSide(w:vec3f){
 if(paintOnly||clearSky){here=1.;rent=9.;return;}
 if(inkOnly){here=0.;rent=-9.;return;}
 rent=tornBy(w);here=sheet(w);
}
fn cutMine(q0:vec2f)->f32{
 let s=1.-frame.mode.x;let q=mat2x2f(.825,.565,-.565,.825)*(q0+vec2f(.01,1.));let r=abs(q.y);let d=q.x;
 let run=smoothstep(.04,1.,(s*44.-r)/(.72+s*8.));
 let w=s*(2.44+4.18*s*s+32.*pow(s,18.))*mix(.91,1.09,smoothstep(-.075,.075,d))*run;
 let play=min(.64+.07*r,w*.60);var g=w-abs(d)-.018-(1.-run)*1.84;
 if(g>play+.82){return 3.;}if(g<-play-.32){return -3.;}
 let track=vec2f(q.y*.91,log(r+.6)*2.1)+select(9.7,0.,d>0.)+17.3;
 g+=play*(noise4(track).r-.5)*1.35;
 if(g>play*.5+.82){return 3.;}if(g<-play*.5-.32){return -3.;}
 let mid=noise4(track*3.7);g+=play*((mid.g-.5)*.9+(noise4(track*13.+d*.02).b-.5)*.45);
 if(g>.82){return 3.;}if(g<-.32){return -3.;}
 return g+((noise4(q*vec2f(3.1,.34)+7.).r-.5)*.49+(mid.b-.5)*.22)*smoothstep(0.,.087,s);
}
fn cutField(q0:vec2f)->f32{
 if(strike[3].w<0.){return cutMine(q0);}
 let style=select(frame.mode.x,1.-frame.mode.x,strike[3].w<0.);
 let q=mat2x2f(.825,.565,-.565,.825)*(q0+vec2f(.01,1.));
 let r=abs(q.y);
 let run=smoothstep(.04,1.,(style*44.-r)/(.72+style*8.));
 let d=q.x;
 let track=vec2f(q.y*.91,log(r+.6)*2.1)+select(9.7,0.,d>0.)+17.3;
 let big=noise4(track).r-.5;
 let mid=noise4(track*3.7).g-.5;
 let fine=noise4(track*13.+d*.02).b-.5;
 var width=style*(2.44+4.18*style*style+32.*pow(style,18.));
 width*=mix(.91,1.09,smoothstep(-.075,.075,d))*run;
 width+=min(.64+.07*r,width*.60)*(big*1.35+mid*.9+fine*.45);
 let g=width-abs(d)-.018-(1.-run)*1.84;
 let fleck=noise4(q*7.5+90.).b;
 let pinch=(noise4(q*vec2f(3.1,.34)+7.).r-.5)*.49+(noise4(q*3.+40.).g-.5)*.22;
 return g+(pinch+select(.37,0.,strike[3].w<0.)*(smoothstep(.76,.94,fleck)-1.+smoothstep(.06,.21,fleck)))*smoothstep(0.,.087,style);
}
fn cutCoords(world:vec3f)->vec2f{
 let ray=strike*vec4f(world,1.);
 return ray.xy*7./max(.7,-ray.z);
}
fn coreWipe(w:vec3f)->f32{
 if(!bladeEnabled||frame.mode.x==0.||frame.mode.x==1.){return sheet(w);}
 return smoothstep(-.08,.08,strike[3].w*cutField(cutCoords(w)));
}
fn tornBy(w:vec3f)->f32{
 let there=lies(w);if(there< -.6){return -9.;}
 if(frame.mode.x>=1.){return select(there,min(there,.0299),drying());}if(!bladeEnabled||frame.mode.x<=0.){return -9.;}
 return min(there,cutField(cutCoords(w))*strike[3].w);
}
fn stitch(colour:vec3f,ink:vec3f,world:vec3f)->vec3f{
 if(paintOnly||clearSky||whole()){return colour;}
 return stitchAt(colour,ink,world,tornBy(world));
}
fn stitchAt(colour:vec3f,ink:vec3f,world:vec3f,g:f32)->vec3f{
 if(paintOnly||clearSky||whole()){return colour;}
 let there=lies(world);if(there< -.6){return ink;}
 if(there<.6||drying()){return groundStitch(cutStitch(colour,ink,world),ink,world,there);}
 return cutStitch(colour,ink,world);
}
fn cutStitch(colour:vec3f,ink:vec3f,world:vec3f)->vec3f{
 if(frame.mode.x>=1.){return colour;}if(frame.mode.x<=0.){return ink;}
 let g=cutField(cutCoords(world))*strike[3].w;
 
 let q=cutCoords(world);
 let aa=clamp(fwidth(g)*.61,.002,.023);if(strike[3].w<0.&&g>aa){return colour;}if(abs(g)>.6){if(g<0.){return ink;}if(g>.6){return colour;}}
 let lip=(.037+.22*pow(noise4(q*1.93+31.).b,2.))*smoothstep(0.,.09,select(frame.mode.x,1.-frame.mode.x,strike[3].w<0.));
 if(g < -lip-.22){return ink;}
 let grit=noise4(q*vec2f(16.,21.)+72.).g;
 let rim=lip+max(0.,grit-.69)*.86;
 let drawing=mix(ink,vec3f(.015,.011,.028),smoothstep(-rim-aa,-rim+aa,g));
 let peel=smoothstep(.04,.16,g)*(1.-smoothstep(.19,.34,g));
 let lifted=mix(colour,vec3f(1.,.945,.84),peel*smoothstep(.77,.91,grit)*select(1.,0.,strike[3].w<0.));
 let paper=mix(vec3f(1.,.959,.86),lifted,smoothstep(.018-aa,.018+aa,g));
 return mix(drawing,paper,smoothstep(-aa,aa,g));
}
@group(0) @binding(4) var stock:texture_2d_array<f32>;
@group(0) @binding(6) var press:texture_2d<f32>;
@group(0) @binding(7) var clouds:texture_2d<f32>;
@group(0) @binding(9) var glass:texture_2d<f32>;
@group(0) @binding(10) var<uniform> pal:Palette;
struct Body { x:vec4f, y:vec4f, z:vec4f, o:vec4f, tint:vec4f }
struct Pose { x:vec4f, y:vec4f, z:vec4f }
struct Edge { a:vec4f,b:vec4f,u:vec4f,v:vec4f }
@group(1) @binding(0) var<storage,read> original:array<Body>;
@group(1) @binding(3) var<storage,read> order:array<u32>;
@group(1) @binding(4) var<storage,read> placement:array<vec4f>;
fn located(j:u32)->vec4f{if(j>=2097152u){return placement[order[j-2097152u]];}return placement[j];}
fn placed(j:u32)->Body{if(j>=2097152u){return original[order[j-2097152u]];}return original[j];}
// The one place where a thing opens. Faces, every kind of line, shadow and
// mirror all ask here, so none of them can stay behind. Houses, walls, roofs,
// stairs and ground never open.
fn instance(j:u32)->Body{return shown(placed(j));}
fn shown(body:Body)->Body{
 var h=body;
 if(h.x.w==41.){let s=clearing(h.o.xyz+land.origin.xyz);h.x=vec4f(h.x.xyz*s,h.x.w);h.y=vec4f(h.y.xyz*s,h.y.w);h.z=vec4f(h.z.xyz*s,h.z.w);}
 if(frame.screen.w>0.){
  let k=gone(h.o.xyz+land.origin.xyz);
  if(k>0.&&loose(h)){
   let d=vec3f(length(h.x.xyz),length(h.y.xyz),length(h.z.xyz));let top=max(d.x,max(d.y,d.z));
   let s=select(vec3f(1.-k),vec3f(select(1.-k,1.,d.x==top),select(1.-k,1.,d.y==top),select(1.-k,1.,d.z==top)),k<1.&&top>1.7)+1e-4;
   h.x=vec4f(h.x.xyz*s.x,h.x.w);h.y=vec4f(h.y.xyz*s.y,h.y.w);h.z=vec4f(h.z.xyz*s.z,h.z.w);
  }
 }
 return h;
}
// Post, rail, lantern, pot, awning: thin, or small all round.
fn loose(h:Body)->bool{
 let k=u32(h.x.w);let form=abs(h.o.w);
 if(form==1.||form==2.||form==4.||k==2u||k==7u||k==15u||(k>=20u&&k<=29u)||k==32u||k==35u||k==36u||k==38u||k==40u){return false;}
 let d=vec3f(length(h.x.xyz),length(h.y.xyz),length(h.z.xyz));
 let top=max(d.x,max(d.y,d.z));let low=min(d.x,min(d.y,d.z));let mid=d.x+d.y+d.z-top-low;
 return top<1.7||(mid<.45&&top<9.)||(k==6u&&top<6.);
}
@group(1) @binding(1) var<storage,read> poses:array<Pose>;
@group(2) @binding(0) var<storage,read> edges:array<Edge>;
fn animateBody(h:Body,p:vec3f)->vec3f{return localBody(h,p)+land.origin.xyz;}
fn localBody(h:Body,p:vec3f)->vec3f{
 let t=frame.eye.w;let k=h.y.w;let o=h.o.xyz;
 var w=o+h.x.xyz*p.x+h.y.xyz*p.y+h.z.xyz*p.z;
 if(k==0.){return w;}
 if(k>=10.){
   let a=poses[u32(k)];let q=vec4f(w,1.);
   return vec3f(dot(a.x,q),dot(a.y,q),dot(a.z,q));
 }
 if(k==1.){w+=h.z.xyz*(.24*sin(3.*t+o.x+4.*p.y)+.41)*(.5-p.y);}
 if(k==2.){w+=h.x.xyz*sin(t*2.7+o.x*2.+o.z*1.6)*(.25+.35*p.y);}
 if(k>=3.&&k<4.){
   let u=fract(t*.109+(k-3.)*1.19+o.x*.1);
   w=o+(w-o)*(.55+1.72*u)*(1.-smoothstep(.72,.99,u))+vec3f(14.*u*u+sin(u*12.),u*13.,sin(u*5.7));
 }
 if(k==5.){
   let a=t*.46+floor(o.z/13.);
   w+=vec3f(cos(a)*14.,sin(a*3.+o.z*.12)+sin(t*10.+floor(o.z))*abs(w.x-o.x)*.66,sin(a)*14.);
 }
 if(k==6.){
   let a=fract(t*.23+o.x*.88);
   w=o+(w-o)*sin(a*3.14159)+vec3f(1.7*sin(a*6.28),-a*4.3+.38*sin(a*12.),sin(t+o.z));
 }
 return w;
}
fn normal(h:Body,n:vec3f)->vec3f{
 let v=normalize(mat3x3f(cross(h.y.xyz,h.z.xyz),cross(h.z.xyz,h.x.xyz),cross(h.x.xyz,h.y.xyz))*n);
 if(h.y.w<10.){return v;}
 let a=poses[u32(h.y.w)];return vec3f(dot(a.x.xyz,v),dot(a.y.xyz,v),dot(a.z.xyz,v));
}
fn movesBody(h:Body)->bool{return h.y.w>0.&&(h.y.w<7.||h.y.w>=10.);}
@vertex fn swing(@location(0) p:vec3f,@builtin(instance_index) index:u32)->@builtin(position) vec4f{
 return frame.lightVP*vec4f(animateBody(instance(index),p),1.);
}
@vertex fn shade(@location(0) p:vec3f,@builtin(instance_index) id:u32)->@builtin(position) vec4f{
 if(movesBody(instance(id))){return vec4f(2,2,2,1);}
 return frame.lightVP*vec4f(animateBody(instance(id),p),1.);
}
struct Ray {
 @builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,
 @location(2) uv:vec2f,@location(3) @interpolate(flat) dye:vec4f,
 @location(4) lamps:vec3f,@location(5) form:vec3f,@location(6) tread:vec3f,@location(7) @interpolate(flat) wall:f32,@location(8) chart:vec2f
}
struct Surface{
 @builtin(position) pos:vec4f,
 @location(0) w:vec3f,@location(1) n:vec4f,@location(2) uv:vec2f,
 @location(3) @interpolate(flat) tint:vec4f,@location(4) @interpolate(flat) material:u32,
 @location(5) @interpolate(flat) ignite:f32
}

@group(0) @binding(11) var coreRoom:texture_3d<f32>;
@group(0) @binding(12) var occlusion:texture_depth_2d;
@group(0) @binding(13) var edgeSampler:sampler;
@group(0) @binding(15) var nearestDepth:sampler;
@group(0) @binding(14) var mineral:texture_2d_array<f32>;
@group(0) @binding(21) var cubeAtlas:texture_depth_2d;
fn settledHeight(w:vec3f)->f32{return w.y-frame.edition.z;}
fn foundation(w:vec3f)->f32{return dot(frame.focal,vec4f(w,1.))/max(.5,frame.focal.y);}
@vertex fn height(@location(0) p:vec3f,@builtin(instance_index) index:u32)->@builtin(position) vec4f{
 let h=instance(index);let w=animateBody(h,p);
 if(movesBody(h)||h.x.w==15.||h.x.w==41.){return vec4f(2,2,2,1);}
 let xz=(w.xz-frame.dye[11].xz)/16.;
 return vec4f(xz.x,-xz.y,.5-settledHeight(w)/8.,1.);
}
fn contact(w:vec3f,n:vec3f)->f32{if(frame.mode.w==1.){return 1.;}
 let p=w+n*.014;
 let xz=p.xz-frame.dye[11].xz;
 if(any(abs(xz)>vec2f(15.95))){return 1.;}
 let y=settledHeight(p);
 if(abs(y)>3.96){return 1.;}
 var ao=0.;
 for(var i=0;i<20;i++){
  let a=f32(i)*2.399963;
  let unit=vec2f(cos(a),sin(a));
  let r=(f32(i)+.5)*.05;
  let reach=.019+r*r*1.35;
  let uv=(xz+unit*reach)/32.+.5;
  let z=8.*(.5-textureGather(occlusion,nearestDepth,clamp(uv,vec2f(.001),vec2f(.999))));
  let f=fract(uv*1024.-.5);
  let dark=smoothstep(vec4f(0.),vec4f(reach*1.73),z-y);
  let blend=mix(mix(dark.w,dark.z,f.x),mix(dark.x,dark.y,f.x),f.y);
  let mask=select(.54*max(0.,dot(unit,n.xz)),1.,n.y>.65);
  ao+=blend*mask;
 }
 return 1.-min(.8,ao*.087)*(1.-smoothstep(13.,15.95,max(abs(xz.x),abs(xz.y))));
}
fn coreLightUV(p:vec3f)->vec3f{
 return (frame.lightVP*vec4f(p,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-.000066);
}
@group(0) @binding(16) var mobile:texture_depth_2d;
fn openSky(w:vec3f,n:vec3f)->f32{
 let p=coreLightUV(w+n*.019);
 if(any(abs(p.xy-.5)>vec2f(.5))){return 1.;}
 if(frame.mode.w==5.){return 1.;}
 let depth=p.z-.00004;
 let d=distance(frame.eye.xyz,w);
 var level=0.;
 if(d>5.){
  level=textureSampleCompareLevel(mobile,corePCF,p.xy,depth);
  if(d>=8.){return level;}
 }
 // 3x3 tent from four hardware PCF reads. Fractional weights in
 // shadow texels make the centre track the receiver continuously.
 let f=fract(p.xy*2048.-.5);
 let high=(1.+f)*.25;
 let a=p.xy-(f+(1.-f)/(3.-f))*.00048828125;
 let b=p.xy+(1.-f+f/(1.+f))*.00048828125;
 let s00=textureSampleCompareLevel(mobile,corePCF,a,depth);
 let s10=textureSampleCompareLevel(mobile,corePCF,vec2f(b.x,a.y),depth);
 let s01=textureSampleCompareLevel(mobile,corePCF,vec2f(a.x,b.y),depth);
 let s11=textureSampleCompareLevel(mobile,corePCF,b,depth);
 let shadow=mix(mix(s00,s10,high.x),mix(s01,s11,high.x),high.y);
 return mix(shadow,level,smoothstep(5.,8.,d));
}
fn sunlight(w:vec3f,n:vec3f)->f32{
 let shade=compareSun(w+n*mix(.013,.031,smoothstep(.48,.91,n.y)),frame.lightVP,coreStatic,corePCF,.000066,0.);
 if(shade==0.){return 0.;}
 return min(openSky(w,n),select(shade,1.,shade<0.));
}
fn filteredSun(w:vec3f,n:vec3f)->f32{if(frame.mode.w==2.){return 1.;}
 let p=coreLightUV(w+n*mix(.013,.031,smoothstep(.48,.91,n.y)));
 if(any(abs(p.xy-.5)>vec2f(.5))){return 1.;}
 var sun=0.;
 let projected=(frame.lightVP*vec4f(n,0.)).xyz;
 let slope=vec2f(-projected.x,projected.y)*.13182/max(.0001,abs(projected.z));
 let arc=frame.sun.w*.73;
 // The first four filter comparisons distinguish fully open or fully
 // blocked patches. Integrate the long penumbra only where needed.
 let radius=.125+arc*2.;
 var gap=0.;var blocks=0.;
 for(var j=0;j<8;j++){
  let h=poisson[j*2]*radius;
  let texel=vec2i((p.xy+h/58.)*2048.);
  let dz=(p.z-textureLoad(coreStatic,clamp(texel,vec2i(0),vec2i(2047)),0))*220.;
  if(dz>.005+max(0.,dot(h,slope))){blocks+=1.;gap+=dz;}
 }
 let penumbra=clamp(gap/max(1.,blocks)*arc,.021,.38);
 let centre=textureSampleCompareLevel(coreStatic,corePCF,p.xy,p.z);
 if(blocks==0.||penumbra<=.006){
   sun=centre;
 }else{
   var coverage=0.;
   for(var i=0;i<4;i++){
    let h=poisson[i*4+3]*penumbra;
    coverage+=textureSampleCompareLevel(coreStatic,corePCF,p.xy+h/58.,p.z-max(0.,dot(h,slope))/220.);
   }
   if(blocks==8.&&coverage+centre==0.){
    sun=0.;
   }else{
    var t=vec2f(1.,0.);coverage=0.;
    let turn=mat2x2f(-.737368879,.675490294,-.675490294,-.737368879);
    for(var i=0;i<72;i++){
     let h=t*(sqrt((f32(i)+.5)/72.)*penumbra);
     t=turn*t;
     coverage+=textureSampleCompareLevel(coreStatic,corePCF,p.xy+h/58.,p.z-max(0.,dot(h,slope))/220.);
    }
    sun=coverage/72.;
   }
 }
 // The map holds 58 m. Let go of it before its edge, measured from the lens,
 // so a cast shade never jumps when the map moves on.
 let reach=abs(p.xy-coreLightUV(frame.eye.xyz).xy);
 return mix(smoothstep(.08,.92,sun),1.,smoothstep(.27,.39,max(reach.x,reach.y)));
}
const poisson=array<vec2f,16>(
 vec2f(.177,.0),vec2f(-.226,.207),vec2f(.035,-.394),vec2f(.285,.371),
 vec2f(-.522,-.092),vec2f(.495,-.315),vec2f(-.165,.616),vec2f(-.316,-.608),
 vec2f(.685,.25),vec2f(-.712,.294),vec2f(.343,-.734),vec2f(.255,.807),
 vec2f(-.765,-.444),vec2f(.897,-.197),vec2f(-.548,.779),vec2f(-.127,-.976));

fn coreProbe(uv:vec3f,face:f32)->vec3f{
 return textureSampleLevel(coreRoom,coreRepeat,vec3f(uv.xy,(uv.z+face)/6.),0.).rgb*3.;
}
fn lampGain(w:vec3f)->f32{
 let rise=.20+.40*smoothstep(-5.3,3.8,w.x-frame.me.x)+.051*smoothstep(-5.,.3,w.z-frame.me.z);
 return smoothstep(rise,rise+.22,select(frame.mode.z,0.,clearSky))+.52*select(frame.mode.y,0.,clearSky);
}
fn coreLamp(w:vec3f,n:vec3f,al:vec3f)->vec3f{
 if(clearSky||frame.shift.x==0.||select(frame.mode.y,0.,clearSky)+select(frame.mode.z,0.,clearSky)<=0.){return vec3f(0.);}
 let p=(w-frame.dye[11].xyz+n*.13+vec3f(16.,8.,16.))/vec3f(32.,16.,32.);
 if(any(abs(p-.5)>vec3f(.5))){return vec3f(0.);}
 let uv=clamp(p,vec3f(.008,.011,.008),vec3f(.992,.989,.992));
 let k=n*n;
 var local=vec3f(0.);
 if(k.x>.016){local+=coreProbe(uv,select(0.,1.,n.x<0.))*k.x;}
 if(k.y>.016){local+=coreProbe(uv,select(2.,3.,n.y<0.))*k.y;}
 if(k.z>.016){local+=coreProbe(uv,select(4.,5.,n.z<0.))*k.z;}
 return local*(al*.95+.078)*(mix(1.,.84,select(frame.mode.z,0.,clearSky))*lampGain(w));
}
fn air(colour:vec3f,world:vec3f)->vec3f{
 if(frame.edition.x>0.){return colour;}
 if(distance(frame.eye.xyz,world)<=7.&&(here>=1.||frame.mode.y==0.)){return colour*1.076-.045;}
 let d=distance(frame.eye.xyz,world);
 let base=1.-smoothstep(.0,3.8,foundation(world));
 let rain=select(frame.mode.y,0.,clearSky);
 let night=select(frame.mode.z,0.,clearSky);
 let mist=smoothstep(8.,32.,d)*(.06+.16*base+.29*rain*base)+smoothstep(24.,93.,d)*.81+smoothstep(70.,360.,d)*.69;
 let tint=frame.fog.rgb*(.91+.14*base)+night*(.038+.13*base)*frame.key.rgb;
 let fog=mix(mix(vec3f(.91-.08*rain),vec3f(.30,.305,.335),night),tint,here);
 var result=mix(colour,fog,min(.92-.44*smoothstep(500.,3000.,d),mist*.32));
 let weight=smoothstep(7.,10.,d);
 let light=(.016+.020*base+.0425*mix(smoothstep(2.6,4.,world.x-frame.me.x),.5,smoothstep(16.,40.,d)))*weight*(1.-.86*rain)*(1.-.46*night);
 result+=mix(vec3f(.46),frame.key.rgb,here)*light*(1.-result*.74);
 let wash=(1.-here)*(1.-.65*night)*rain;
 result=mix(result*(1.-wash*.137),vec3f(.95),wash*weight*(.11+.28*base));
 result=result*1.076-.045;
 // The last of the middle turns into the picture without a border.
 if(drawn.a>0.){result=mix(result,mix(farInk(drawn.rgb),drawn.rgb,here),drawn.a*smoothstep(FAR0,FAR1,d));}
 return result;
}

@vertex fn projection(@location(0) p:vec3f,@builtin(instance_index) code:u32)->@builtin(position) vec4f{
 let h=instance(code&0x3fffffu);let index=code>>22u;
 if(h.x.w==5.||h.x.w==13.||h.x.w==15.){return vec4f(0.,0.,-1.,1.);}
 let ray=animateBody(h,p)-frame.lamps[index/6u].xyz;
 let face=index%6u;
 let s=select(1.,-1.,(face&1u)!=0u);
 var q=vec3f(-s*ray.z,ray.y,s*ray.x);
 if(face>=2u){q=vec3f(ray.x,-s*ray.z,s*ray.y);}
 if(face>=4u){q=vec3f(s*ray.x,ray.y,s*ray.z);}
 return vec4f(q.xy,(q.z-.075)*(14./13.925),q.z);
}
fn lampOpen(index:i32,ray:vec3f)->f32{
 let a=abs(ray);var uv:vec2f;var face:f32;
 let peak=max(a.x,max(a.y,a.z));
 if(peak==a.x){uv=vec2f(-sign(ray.x)*ray.z,-ray.y);face=select(0.,1.,ray.x<0.);}
 else if(peak==a.y){uv=vec2f(ray.x,sign(ray.y)*ray.z);face=select(2.,3.,ray.y<0.);}
 else{uv=vec2f(sign(ray.z)*ray.x,-ray.y);face=select(4.,5.,ray.z<0.);}
 let base=vec2f(face,f32(index));
 let coord=uv*(.5/max(.001,peak))+.5;
 let z=(1.-.075/max(.01,peak-.018))*(14./13.925);
 var visible=0.;
 for(var j=0;j<4;j++){
  let offset=vec2f(f32(j&1)-.5,f32(j>>1u)-.5)*.011;
  let st=(base+clamp(coord+offset,vec2f(.005),vec2f(.995)))/vec2f(6.,8.);
  visible+=textureSampleCompareLevel(cubeAtlas,corePCF,st,z);
 }
 return visible*.25;
}
fn lampEnergy(w:vec3f,n:vec3f)->vec3f{
 var power=vec3f(0.);
 for(var j=0;j<i32(frame.shift.x);j++){
  let ray=frame.lamps[j].xyz-w;
  let d=length(ray);let nl=dot(n,ray)/max(.001,d);
  if(d>=6.9||nl<=-.14){continue;}
  let e=(.14+.86*max(nl,0.))*smoothstep(-.14,.08,nl)/(1.+d*d*.46)*(1.-smoothstep(4.4,6.9,d))*lampOpen(j,-ray+n*(.005+.007*d));
  let hue=mix(frame.lampRGB[j].rgb,vec3f(1.,.84,.47),smoothstep(.03,.46,e)*.55);
  power+=hue*e*select(1.57,1.88,j<3);
 }
 return power;
}

// Light probes store the six signed tangents, including the point's occlusion.
// World, figures and their mirror share the same room-scale light transport.

@group(0) @binding(22) var probes:texture_storage_3d<rgba8unorm,write>;
@compute @workgroup_size(4,4,4)
fn lightRoom(@builtin(global_invocation_id) id:vec3u){
 let w=frame.dye[11].xyz+(vec3f(id)+.5)*(2./3.)-vec3f(16.,8.,16.);
 var flux:array<vec3f,6>;
 for(var j=0;j<i32(frame.shift.x);j++){
  let ray=frame.lamps[j].xyz-w;
  let d=length(ray);
  if(d>=6.9){continue;}
  let dir=ray/max(.001,d);
  let falloff=lampOpen(j,-ray)*(1.-smoothstep(4.4,6.9,d))/(1.+d*d*.46);
  let power=select(1.57,1.88,j<3);
  for(var face=0;face<6;face++){
   let k=dir[face/2]*select(1.,-1.,(face&1)!=0);
   let e=(.14+.86*max(k,0.))*smoothstep(-.14,.08,k)*falloff;
   let hue=mix(frame.lampRGB[j].rgb,vec3f(1.,.84,.47),smoothstep(.03,.46,e)*.55);
   flux[face]+=hue*e*power;
  }
 }
 for(var face=0;face<6;face++){
   textureStore(probes,vec3i(id)+vec3i(0,0,face*48),vec4f(flux[face]/3.,1.));
 }
}

@group(0) @binding(26) var bristle:texture_2d<f32>;
@group(0) @binding(17) var pressSheet:texture_storage_2d<rgba8unorm,write>;
fn nib(x:f32,y:f32,pressure:f32,seed:f32)->f32{
 let jitter=noise4(vec2f(y*.056+seed,15.)).a;
 let z=floor(x)+.5;
 let tip=noise4(vec2f(z,seed));
 let dry=noise4(vec2f(z,y*.124+seed));
 let f=fract(x)-.5+(tip.r-.5)*.32+(jitter-.5)*.24+(dry.r-.5)*.19+(tip.g-.5)*.1*sin(y*.27+tip.a*9.);
 let w=clamp((pressure*1.07-(dry.b*.58+tip.b*.42)*.63-tip.g*.24)*(.69+.5*dry.a),0.,.91);
 return (1.-smoothstep(w*.5-.041,w*.5+.041,abs(f)))*smoothstep(.035,.12,w);
}
@compute @workgroup_size(8,8) fn receipt(@builtin(global_invocation_id) id:vec3u){
 let uv=(vec2f(id.xy)+.5)/vec2f(textureDimensions(pressSheet));
 let u=uv.x;let v=uv.y;
 let a=textureSampleLevel(bristle,coreRepeat,2.*uv,0.)-.5;
 let b=textureSampleLevel(bristle,coreRepeat,vec2f(2.*u+v,-u+7.*v),0.)-.5;
 let c=textureSampleLevel(bristle,coreRepeat,uv.yx,0.)-.5;
 let grain=(a.r+.72*c.r+.36*b.r)*.22+(a.b+b.b*.49)*.56;
 let tooth=smoothstep(.06,.43,a.g+.66*c.g+.45*b.r);
 let r=81.*u+46.*v+a.r*.25;let t=-38.*u+67.*v+a.r*.25;
 let first=nib(r,t,.409+tooth*.212,11.5);
 let second=nib(t,r,.361+tooth*.182,7.5);
 let cell=fract(vec2f(37.*u+21.*v,-21.*u+37.*v))-.5;
 let ink=tooth*(1.-smoothstep(.15,.31,length(cell)));
 textureStore(pressSheet,id.xy,vec4f(.5+grain,first,second,ink));
}
@group(0) @binding(18) var sourceSheet:texture_2d<f32>;
@group(0) @binding(19) var smoothSampler:sampler;
@group(0) @binding(20) var nextSheet:texture_storage_2d<rgba8unorm,write>;
@compute @workgroup_size(8,8) fn reduce(@builtin(global_invocation_id) id:vec3u){
 if(any(id.xy>=textureDimensions(nextSheet))){return;}
 let uv=(vec2f(id.xy)+.5)/vec2f(textureDimensions(nextSheet));
 textureStore(nextSheet,id.xy,textureSampleLevel(sourceSheet,smoothSampler,uv,0.));
}
struct Water{ colour:vec3f, wash:vec3f }
// The mural and figures are stamped into the water with one field of incised arcs.
fn water(surf:Surface,c:vec3f,pz:f32,al:vec3f)->Water{
 let xz=surf.w.xz;
 let flow=frame.eye.w;
 let border=1.;
 let fw=clamp(fwidth(pz),.003,.045);
 let pond=smoothstep(.645-fw,.645+fw,pz)*border;
 let wet=max(smoothstep(.53,.645,pz)*border,select(frame.mode.y,0.,clearSky)*.83);
 if(wet<.001){return Water(c,vec3f(0.));}
 // One sheet of cut concentric arcs; shadows reappear between them.
 let chop=noise4(xz*vec2f(3.1,13.)+vec2f(.64,1.21)*flow).rg-.5;
 var rp=chop*vec2f(.0034,.009);
 var ring=0.h;var gleam=0.h;var trough=0.h;var rim=0.h;
 if(select(frame.mode.y,0.,clearSky)>0.){
   let grid=xz*2.35;
   let seed=textureLoad(coreNoise,vec2i(floor(grid))&vec2i(255),0);
   let t=fract(flow*(1.21+seed.y*.86)+seed.z);
   let delta=fract(grid)-.5-(seed.xy-.5)*.24;
   let r=length(delta);let d=r-.35*t;
   let aa=clamp(fwidth(r),.004,.045);
   let fade=select(frame.mode.y,0.,clearSky)*(1.-smoothstep(.25,1.,t))*smoothstep(.0,.09,t);
   let stroke=1.-smoothstep(.01-aa,.01+aa,abs(d));
   let echo=1.-smoothstep(.007-aa,.007+aa,abs(d+.072));
   let tip=smoothstep(-.091,.057,delta.x+delta.y*.38);
   rp+=delta*fade*.095*clamp(1.-abs(d)*21.,0.,1.);
   ring=f16(fade*(stroke+.62*echo)*(.97-.66*tip));
   gleam=f16(fade*tip*stroke);
   rim=gleam;trough=ring;
 }
 let mu=surf.pos.xy/frame.screen.xy+rp;
 let blot=textureSampleLevel(glass,edgeSampler,mu,0.);

 let proof=blot.rgb*vec3f(.88,.9,.98);
 let grey=mix(vec3f(.09),vec3f(.63),smoothstep(.07,.22,proof.g));
 let mr=vec3h(mix(mix(grey,vec3f(.8,.083,.012),smoothstep(.12,.43,proof.r-proof.g)),proof,here));
 let v=normalize(frame.eye.xyz-surf.w);
 let glance=f16(clamp(1.-v.y,.0,1.));
 let edge=f16(smoothstep(.628-fw,.634+fw,pz)*(1.-smoothstep(.645-fw,.645+fw,pz))*border);
 let shore=f16(smoothstep(.645,.647+fw,pz)*(1.-smoothstep(.651,.653+fw,pz))*border);
 let glossy=mix(vec3h(c)*(1.h-f16(wet)*.54h),mr,f16(wet)*(.09h+f16(select(frame.mode.y,0.,clearSky))*.19h+.48h*glance*glance*glance));
 var col=mix(glossy,mix(vec3h(al*frame.deep.rgb),mr,.59h+.34h*glance*glance),f16(pond));
 col=mix(col,vec3h(frame.deep.rgb)*.8h,edge*.65h);
 col=mix(col,vec3h(frame.key.rgb),shore*.45h);
 let wetInk=.37h+.63h*f16(pond);
 col=col*(1.h-trough*.23h)+mix(vec3h(frame.key.rgb),vec3h(1.),.38h)*rim*(.29h+.43h*f16(pond));
 return Water(vec3f(col),vec3f(.16*wet+.08*pond,f32(min(1.h,ring*1.7h*wetInk)),f32(min(1.h,gleam*1.45h*wetInk))));
}
fn paperInk(w:vec3f,c0:vec3f,al0:vec3f,s0:f32,local0:vec3f,mark0:vec4f,k:u32)->vec3f{
 let c=vec3h(c0);let al=vec3h(al0);
 let g=dot(c,vec3h(.30,.56,.14));
 let red=smoothstep(.14h,.44h,al.r-max(al.g,al.b));
 let light=f16(s0);
 let moon=f16(select(frame.mode.z,0.,clearSky));
 let v=dot(al,vec3h(.29,.57,.14));
 let glow=f16(dot(local0,vec3f(.43,.48,.09)));
 let solid=smoothstep(.13h,.34h,v+red);
 let night=(.03h+.66h*g+.40h*light*(.19h+.81h*v)+min(glow,.62h))*(.22h+.78h*solid);
 let x=mix(g*(1.h+.06h*f16(select(frame.mode.y,0.,clearSky))),night,moon)+f16(mark0.r-.5)*.11h;
 let tooth=f16(mark0.g)+f16(mark0.b)*.58h;
 let e=x-.07h*tooth;
 let grey=.04h+.33h*smoothstep(.16h,.23h,e)+.28h*smoothstep(.33h,.39h,e)+.31h*smoothstep(.57h,.63h,e);
 let vermilion=mix(vec3h(.48,.049,.036),vec3h(1.,.24,.08),smoothstep(.06h,.46h,e));
 let warm=smoothstep(.18h,.34h,c.r-max(c.g*1.08h,c.b));
 let greyInk=vec3h(grey)+vec3h(.0,.004,.024)*moon;
 let pen=mix(greyInk,vermilion,max(red,warm*(1.h-moon)));
 if(k==8u){return vec3f(mix(pen,vec3h(1.,.985,.94),f16(select(frame.mode.z,0.,clearSky))));}
 return vec3f(pen*(1.h-.57h*tooth*(1.h-smoothstep(.29h,.63h,e))));
}
// The same four pigment pages as the street. Tiled pages use gradients
// before wrapping, and stop inside the last texel of their own quadrant.
fn stockAt(i:Surface)->vec4f{
 let k=i.material;
 let uv=i.uv*.25;
 if(k==43u||k==2u||k==23u||k==38u||k==7u){return textureSample(stock,coreRepeat,uv,2);}
 if(k==9u){return textureSample(stock,coreRepeat,i.uv,1);}
 if(k==6u){
  let g=i.uv*.5;
  let page=(clamp(fract(g),vec2f(.002),vec2f(.998))+vec2f(0.,1.))*.5;
  let v=textureSampleGrad(stock,coreRepeat,page,3,dpdx(g)*.5,dpdy(g)*.5);
  return vec4f(vec3f(v.r),v.a);
 }
 if(k==11u||k==20u||k==24u||k==35u||k==10u||k==12u){
  let cloth=k==12u;let poster=k==10u;
  var g=select(i.uv*.5,i.uv,cloth||poster);
  let corner=select(vec2f(0.),select(vec2f(0.,1.),vec2f(1.),poster),cloth||poster);
  let page=(clamp(fract(g),vec2f(.002),vec2f(.998))+corner)*.5;
  let v=textureSampleGrad(stock,coreRepeat,page,3,dpdx(g)*.5,dpdy(g)*.5);
  if(k==20u){
   let p=fract(g*10.)-.5;
   let flower=length(abs(p)-.19);
   let ink=1.-smoothstep(.124,.143,flower);
   let blue=mix(vec3f(1.),vec3f(.29,.51,.73),ink*.72);
   return vec4f(v.rgb*blue,v.a);
  }
  return v;
 }
 if(k==44u||k==21u||k==27u||k==22u||k==32u||k==25u||k==29u||k==40u){
  let page=select(select(0,1,k==22u||k==32u),2,k==25u);
  return textureSample(mineral,coreRepeat,uv,page);
 }
 if(k==0u||k==1u||k==3u||k==26u||k==28u||k==36u){return textureSample(stock,coreRepeat,uv,0);}
 return vec4f(1.,1.,1.,.5);
}

@group(1) @binding(2) var<storage,read> signs:array<vec4f>;
// Wall metres, including the distance around a corner. Whitewash lifts in
// small shelves on top of a deeper mineral ground. Runoff starts at the
// actual soffit of the fitted windows and follows the fitted drainpipes.
fn aged(i:Surface,skin:vec4f)->vec4f{
 let key=u32(i.tint.w);let wall=signs[key];let stamp=signs[key+1u];
 if(dot(i.n.xz,stamp.zw)<.96){return skin;}
 let at=i.uv-vec2f(0.,land.origin.y);let q=at+vec2f(11.,33.)*stamp.x;
 let a=noise4(q*vec2f(1.3,1.08));
 let b=noise4(q*vec2f(4.4,6.7));
 let grain=noise4(q*vec2f(32.,46.));
 let feet=1.-smoothstep(.2,2.,at.y-wall.y+.5*wall.w);
 let crown=1.-smoothstep(.0,.92,wall.y+.5*wall.w-at.y);
 var stain=.13*crown+.07*feet;
 let drag=noise4(q*vec2f(48.,1.4));
 let pigment=.64*drag.r+.23*b.g+.13*grain.b;
 for(var j=0u;j<select(u32(stamp.y),u32(max(0,runs)),runs!=99);j++){
   let edge=signs[key+2u+j];let x=abs(at.x-edge.x);
   if(edge.w==0.){
    let h=edge.y-at.y;
    if(h>=0.&&h<2.1){
     let side=x-edge.z+.064*(grain.r-.5)+.19*(pigment-.46);
     let fans=1.-smoothstep(.015,.14,abs(side+.047));
     let length=(.18+.65*fans)*(.12+1.55*pigment+.35*b.g);
     let fall=1.-smoothstep(.12*length,length,h);
     stain=max(stain,fall*(.38+.36*fans)*(.5+pigment)*(1.-smoothstep(-.05,.14,side)));
    }
   }else{
    stain=max(stain,.56*(1.-smoothstep(.05,.13+.25*pigment,x))*(.33+.94*b.b));
   }
 }
 let tooth=.52*a.r+.26*b.r+.069*feet+.12*stain+.02*crown;
 let nib=textureSample(press,coreRepeat,q*.25);
 let flake=tooth+.13*grain.r+.09*nib.r;
 let scale=clamp(wall.z*.28,.62,1.82);
 let logo=(at-wall.xy-vec2f((stamp.x-.5)*wall.z*.48,scale-wall.w*.5+1.02))/scale;
 var body=skin.rgb;
 if(stamp.x>.57&&wall.z>3.7&&dot(logo,logo)<1.02){
   // Weathered red sun with three hand-cut swells in reserve.
   let p=logo+.017*(grain.rg-.5)+.026*(b.ga-.5);let r=length(p);
   let waves=abs(fract((p.y+.09*sin(p.x*6.))*6.)-.5);
   let water=smoothstep(.15,.23,waves);
   let line=max(1.-smoothstep(.71,.74,r),1.-smoothstep(.026,.039,abs(r-.836)));
   let stampInk=line*select(water,1.,p.y>.03+.07*sin(p.x*6.));
   let colour=select(vec3f(.15,.35,.40),vec3f(.79,.18,.066),p.y>0.);
   body=mix(body,colour,.79*stampInk*smoothstep(.21,.56,.54*flake+.31*nib.r+.15*grain.g));
 }
 body*=1.-stain*vec3f(.45,.53,.52);
 let soft=i.material==21u||i.material==27u;
 let tear=flake;
 let ink=smoothstep(.606,.655,tear);
 body=mix(body,body*vec3f(.78,.70,.64),ink*.61);
 if(!soft||tear<.658){return vec4f(body,skin.a);}
 let stone=textureSample(mineral,coreRepeat,i.uv*.25,select(1,2,stamp.x>.54));
 let clay=mix(vec3f(.58,.52,.45),vec3f(.81,.59,.46),b.g);
 let coat=smoothstep(.66,.677,tear);
 let scar=mix(clay*.77,stone.rgb*clay*1.17,smoothstep(.686,.716,tear));
 let lifted=1.-smoothstep(.0,.008,abs(tear-.676));
 return vec4f(mix(body,scar,coat)*(1.-.39*lifted),mix(skin.a,stone.a-.093,coat));
}
struct UnderLeaf {
 @builtin(position) clip:vec4f,
 @location(0) pos:vec2f,
 @location(1) @interpolate(flat) extent:vec2f
}
@vertex fn leafCast(@location(0) p:vec3f,@location(2) uv:vec2f,@builtin(instance_index) index:u32)->UnderLeaf{
 let h=instance(index);
 let size=vec2f(length(h.x.xyz),length(h.z.xyz));
 let w=animateBody(h,p);
 var clip=frame.viewProj*vec4f(w,1.);
 return UnderLeaf(clip,(uv-.5)*size,max(vec2f(.005),size*.5-.05));
}
@fragment fn leafContact(i:UnderLeaf)->@location(0) vec4f{
 let at=i.pos+vec2f(0.,.09)*i.extent;
 let inner=length(at/(i.extent*vec2f(.92,.9)));
 let fall=length(at/(i.extent+vec2f(.031)));
 let alpha=.37*(1.-smoothstep(.0,1.3,inner))+.36*(1.-smoothstep(.2,1.,fall));
 return vec4f(pal.line.rgb,alpha);
}
// BEGIN shared-surface
// All inputs are values. No uniforms, no implicit derivatives, no texture
// reads. The same impression is used for built stone and open ground.
// up=0 on a wall, 1 on paving; use a continuous weight on natural slopes.
// rise is signed height above the nearby ground, in metres (0 on terrain).
struct Impression {
 colour:vec3h, tone:vec3h, local:vec3h, strength:f16
}
fn layPigment(albedo:vec3f,n:vec3f,visibility:f32,contactWeight:f32,
               lip:f32,up:f32,rise:f32,lamps:vec3f,
               sun:vec3f,keyLight:vec3f,shade:vec3f,deep:vec3f,
               rainWeight:f32,nightWeight:f32)->Impression{
 let al=vec3h(albedo);let nl=f16(dot(sun,n));
 let s=f16(visibility);let ao=f16(contactWeight);
 let rain=f16(rainWeight);let night=f16(nightWeight);
 let key=vec3h(keyLight);let floorPart=f16(up);
 let dry=(1.h-rain)*(1.h-night);
 let violet=mix(vec3h(.026,-.036,.096),vec3h(-.077,-.108,-.009),floorPart);
 var sky=vec3h(shade)*mix(.62h,.79h,floorPart)+key*(1.h-.64h*night)*mix(.092h,.047h,floorPart)+violet*dry;
 if(up<1.){
   let reach=f16(1.-smoothstep(.1,4.6,rise));
   sky+=dry*(1.h-floorPart)*mix(vec3h(.006,.032,.006),vec3h(.089,.093,.041),reach);
 }
 let strength=s*smoothstep(-.04h,.04h,nl+f16(lip)*.62h*smoothstep(-.07h,.23h,nl));
 let tone=mix(mix(sky,key*1.031h,strength),mix(sky*.72h,key,mix(.16h,.25h,floorPart)+.47h*strength),rain);
 let local=vec3h(lamps)*(al*.95h+.078h)*mix(.88h,1.h,floorPart);
 var c=al*tone+local;
 if(up<1.){
  c+=al*(1.h-floorPart)*(.058h*s+night*local*.18h+vec3h(.16,.132,.124)*smoothstep(.2h,.49h,al.r)*rain*(1.h-night));
 }
 c*=mix(vec3h(deep)*1.58h,vec3h(1.),ao);
 return Impression(c,tone,local,strength);
}
// Between the two calls: wet paper, worn edges, gold leaf or reflection.
fn pressPigment(base:vec3f,tone:vec3f,mark:vec4f,reliefAlpha:f32,lip:f32,up:f32,line:vec3f)->vec3f{
 let c=vec3h(base);let tooth=f16(reliefAlpha-.5);
 let dim=1.h-smoothstep(.42h,.91h,dot(vec3h(tone),vec3h(.3,.59,.11)));
 var result=c*(1.h+(f16(mark.r)-.5h)*.91h+tooth*.34h+f16(lip)*.21h);
 result=mix(result,vec3h(line),.39h*max(f16(mark.g),f16(mark.b)*dim*.86h)*(.28h+dim));
 result*=1.h-.32h*f16(mark.a)*dim;
 return vec3f(mix(c,result,mix(.78h,.58h,f16(up))));
}
// END shared-surface

// BEGIN shared-sun
// Same normal-depth convention in the shadow maps even with reversed-Z
// camera depth. An out-of-range value (-1) means try the next cascade.
fn compareSun(w:vec3f,lightVP:mat4x4f,map:texture_depth_2d,
              pcf:sampler_comparison,bias:f32,margin:f32)->f32{
 let p=(lightVP*vec4f(w,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-bias);
 if(any(abs(p.xy-.5)>vec2f(.5-margin))||p.z<0.||p.z>1.){return -1.;}
 return textureSampleCompareLevel(map,pcf,p.xy,p.z);
}
// END shared-sun


// Only material families routed to the wall pipeline; do not lower the
// entire prop, cloth, paving and poster sampler into each offset nib.
fn wallAt(i:Surface)->vec4f{
 let k=i.material;
 if(k==20u){
  let g=i.uv*.5;
  let page=clamp(fract(g),vec2f(.002),vec2f(.998))*.5;
  let v=textureSampleGrad(stock,coreRepeat,page,3,dpdx(g)*.5,dpdy(g)*.5);
  let flower=length(abs(fract(g*10.)-.5)-.19);
  let ink=1.-smoothstep(.124,.143,flower);
  return vec4f(v.rgb*mix(vec3f(1.),vec3f(.29,.51,.73),ink*.72),v.a);
 }
 let page=select(select(0,1,k==22u||k==32u),2,k==25u);
 return textureSample(mineral,coreRepeat,i.uv*.25,page);
}
// No loop and no array of the frame read by number: that alone cost 1.6 ms.
fn soleOf(w:vec3f,s:vec3f)->f32{
 let a=w-s;return (1.-smoothstep(.0,.13,dot(a.xz,a.xz)))*(1.-smoothstep(.01,.17,abs(a.y)));
}
fn soleContact(w:vec3f)->f32{
 return 1.-.69*frame.soleL.w*max(soleOf(w,frame.soleL.xyz),soleOf(w,frame.soleR.xyz));
}
fn reliefAt(i:Surface,wall:bool)->vec4f{
 if(wall){return wallAt(i);}
 let k=i.material;
 if(k==29u||k==40u||k==44u){return textureSample(mineral,coreRepeat,i.uv*.25,0);}
 return textureSample(stock,coreRepeat,i.uv*.25,2);
}
fn panel(i:Surface,ground:bool,wall:bool,chart:vec2f)->vec4f{
 let w=i.w;let k=select(1,2,ground);
 let uv=i.uv*.25;
 let n=normalize(i.n.xyz);
 var field=settled(w,n);
 var relief=reliefAt(i,wall);
 if(wall&&i.tint.w>=2.){
  relief=aged(i,relief);
 }
 let al=vec3h(relief.rgb*i.tint.rgb);
 let g=i.uv;
 let mark=textureSample(press,coreRepeat,g*.25);
 let visibility=field.x;
 var lookupLamp=vec3f(0.);if(frame.mode.w!=4.){lookupLamp=coreLamp(w,n,vec3f(.97053));}
 let ao=f16(field.y);
 let rain=f16(select(frame.mode.y,0.,clearSky));let key=vec3h(frame.key.rgb);
 // A burin grazes the raised edges of the brickwork. The pigment itself
 // carries the relief: one offset strike, no separate normal sheet.
 var lip=0.h;
 if(!ground){
   
    var seat=i;seat.uv+=vec2f(.0019,-.0024)*4.;
    let shoulder=reliefAt(seat,wall).a;
    lip=clamp(f16(shoulder-relief.a)*7.h,-1.h,1.h);
 }
 let up=select(0.,1.,ground);
 let laid=layPigment(vec3f(al),n,visibility,f32(ao),f32(lip),up,foundation(w),lookupLamp,
   frame.sun.xyz,frame.key.rgb,frame.shade.rgb,frame.deep.rgb,select(frame.mode.y,0.,clearSky),select(frame.mode.z,0.,clearSky));
 let strength=laid.strength;let tone=laid.tone;let local=laid.local;
 var c=laid.colour;var wash=vec3h(0.);
 if(ground){
  let reach=1.-smoothstep(10.,23.,distance(w,frame.eye.xyz));
  if(reach>0.||rain>0.||i.material==7u){
  let base=w.xz+select(vec2f(0.),vec2f(.51,.68)*floor(w.y*7.),i.material==43u);
  let pw=base+(noise4(base*3.).rg-.5)*.10;
  let spread=noise4(pw*vec2f(.51,.89)+vec2f(31.,.71)).r;
  let texture=noise4(pw*vec2f(2.4,4.7)+7.).g;
  let pond=.78*spread+.15*texture+.07*noise4(pw*19.).b+(1.-f32(ao))*.088;
  let margin=min(i.n.w,i.ignite-.24);
  let basin=smoothstep(.055,.30,margin+.044*(mark.r-.5));
  let coverage=select((pond-.12)*reach*basin*smoothstep(.22,.58,f32(ao)),1.,i.material==7u);
  if(i.material==43u){
   let nib=clamp(.65+.45*mark.r+.33*noise4(w.xz*12.).g,.55,1.35);
   let cut=i.n.w+.018*(nib-1.);
   let nick=(1.-smoothstep(.015,.047*nib,cut))*(.37+.53*nib);
   let bevel=(1.-smoothstep(.015,.083,cut))*smoothstep(.0,.017,cut);
   let back=1.-smoothstep(.09,.36,i.ignite+.041*(nib-1.));
   c*=1.h-.53h*f16(back);
   c=mix(c,key*.95h,f16(nick)*(.20h+.41h*strength));
   c+=vec3h(.063,.044,.023)*f16(bevel);
  }
  let puddle=water(i,vec3f(c),coverage+.083*select(frame.mode.y,0.,clearSky),vec3f(al));
  c=vec3h(puddle.colour)*f16(soleContact(w));wash=vec3h(puddle.wash);
  }
 }
 if(i.material==44u){
  c=c*vec3h(.62,.60,.69)+vec3h(.069,.049,.097)*(.7h+.3h*ao);
  c=mix(c,key*.77h,.7h*f16(1.-smoothstep(.0,.015,i.n.w)));
 }
 var result=c;
 if(rent>-.03){
  result=vec3h(pressPigment(vec3f(c),vec3f(tone),mark,relief.a,f32(lip),up,pal.line.rgb));
 }
 var drawing=result;
 if(rent<.03){
  // Sunlit paving keeps its pink at dusk: settled.
  drawing=vec3h(paperInk(w,vec3f(c),vec3f(al),f32(strength)*(.55+.45*max(0.,dot(frame.sun.xyz,n))),vec3f(local),mark,u32(k)));
  if(ground&&rain>0.){
   drawing=mix(mix(mix(drawing,vec3h(.17),wash.x*rain),vec3h(pal.line.rgb),wash.y),vec3h(1.),wash.z);
  }
 }
 if(rent<9.){result=vec3h(stitchAt(vec3f(result),vec3f(drawing),w,rent));}
 return vec4f(air(vec3f(result),w),1.);
}
fn surfaceAt(i:Surface,k:u32)->vec4f{
 let w=i.w; let plane=normalize(i.n.xyz);var n=plane;
 let q=stockAt(i);
 let g=i.uv*select(1.,.61,i.material==6u);
 var mark=textureSample(press,coreRepeat,g*.25);
 let fade=1.-smoothstep(.23,.52,max(length(dpdx(g)),length(dpdy(g)))*24.);
 mark=vec4f(mark.r,mark.gba*fade);
 let wear=i.n.w*smoothstep(.20,.45,noise4(i.uv*17.+i.tint.a*9.).b);
 var al=q.rgb*i.tint.rgb;
 if(i.material==6u){
  let along=i.uv.x;let crosswise=i.uv.y;
  let tuck=sin(along*6.4+sin(crosswise*4.3)*.65+cos(crosswise*1.14)*1.8);
  let bearing=along*1.81+.037*tuck+.019*sin(crosswise*3.2);
  let bias=fract(bearing+.08*sin(crosswise*1.7));
  let roll=fract(bearing*3.+.04*sin(crosswise*4.));
  let pinch=(1.-smoothstep(.0,.09,min(bias,1.-bias)))*smoothstep(.15,.83,tuck*.5+.5);
  al*=.91+.13*smoothstep(.10,.64,bias)-.26*pinch+.06*smoothstep(.07,.82,roll);
  al+=.095*frame.key.rgb*(1.-smoothstep(.0,.018,abs(bias-.085)))*smoothstep(-.4,.75,tuck);
  mark=vec4f(.5+(mark.r-.5)*.49,mark.gba*.24);
 }
 al=mix(al,al*1.25+.13,wear*.85);

 var s=0.;var local=vec3f(0.);var c=vec3f(0.);
 if(k!=8u){
 s=sunlight(w,plane);
 let nl=dot(n,frame.sun.xyz);
 let strength=s*smoothstep(-.05,.05,nl+(mark.r-.5)*.30);
 let up=.5+.5*n.y;
 let sky=(frame.shade.rgb*(.50+.52*up)+.014*up)*mix(vec3f(.75,.72,.84),vec3f(1.02,1.01,1.10),smoothstep(0.,5.6,foundation(w)))+.073*frame.key.rgb*(1.-.64*select(frame.mode.z,0.,clearSky))+vec3f(-.024,-.038,.059)*(1.-select(frame.mode.y,0.,clearSky))*(1.-select(frame.mode.z,0.,clearSky));
 let key=mix(mix(frame.key.rgb*vec3f(.886,.84,.80),vec3f(.245,.259,.471),select(frame.mode.z,0.,clearSky)),frame.key.rgb*1.14,smoothstep(.26,.39,nl))*(.82+.21*max(nl,0.));
 let tone=mix(mix(sky,key,strength),mix(sky*.72,frame.key.rgb,.06+.19*up+.47*strength),select(frame.mode.y,0.,clearSky));
 local=coreLamp(w,n,al);
 c=al*tone+local;
 }else{
  let glow=i.ignite;
  let on=glow+select(frame.mode.y,0.,clearSky)*(1.-glow)*(1.-.85*sin(select(frame.mode.z,0.,clearSky)*3.14159265));
  c=al*(.79+.56*on);
  if(al.r>al.b&&foundation(w)>3.){c+=vec3f(.22,.39,.17)*pow(max(0.,dot(n,normalize(frame.eye.xyz-w))),1.5)*(.18+.82*on);}
 }
 var result=c;
 if(rent>-.03){
 let dim=1.-smoothstep(.42,.91,dot(c,vec3f(.3,.59,.11))/max(.092,dot(al,vec3f(.3,.59,.11))));
 let pressure=max(mark.g,mark.b*dim*.86);
 result=c*(1.+(mark.r-.5)*.78)+wear*frame.key.rgb*.07;
 result=mix(result,pal.line.rgb,.39*pressure*(.28+dim));
 result*=1.-.32*mark.a*dim;
 result=mix(c,result,.76);
 }
 var drawing=result;
 if(rent<.03){
  drawing=paperInk(w,c,al,s*smoothstep(-.04,.04,dot(n,frame.sun.xyz))*(.55+.45*max(0.,dot(n,frame.sun.xyz))),local,mark,k);
  if(k==8u&&select(frame.mode.z,0.,clearSky)>0.){
   drawing=mix(drawing,mix(vec3f(.81,.125,.043),vec3f(1.,.985,.94),smoothstep(.31,.38,dot(n,normalize(frame.eye.xyz-w)))),select(frame.mode.z,0.,clearSky));
  }
 }
 if(rent<9.){result=stitchAt(result,drawing,w,rent);}
 return vec4f(air(result,w),1.);
}
// ---
@vertex fn tri(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(f32((i<<1u)&2u)*2.-1.,f32(i&2u)*2.-1.,1.,1.);
}
// ---
// The mask is a print, not a blurred photograph. Resolve its two
// cut edges after filtering the ink channel, not the finished sky.
// Crossing south wraps the longitude by a full period, not the
// footprint of the sample. The backdrop's noise must close there too.
fn skyGrain(p:vec2f,az:f32,rate:f32)->f32{
 if(az>=-2.86){return noise4(p).r;}
 return mix(noise4(p).r,noise4(p+vec2f(6.283185307*rate,0.)).r,1.-smoothstep(-3.14,-2.86,az));
}
// Long banks of cloud. Sample the dome in world directions rather than
// stretching a strip between the poles. Upper and lower edges share a curl.
fn roll(d:vec3f,t:f32,fine:bool)->f32{
 let uv=d.xz*vec2f(11.,8.)-d.y*vec2f(5.,29.)+vec2f(t*.034,0.);
 let tuft=noise4(uv*.71+27.).rg-.5;
 let q=uv+tuft*vec2f(.81,1.08);
 let p=noise4(q).r*.52+noise4(q*2.37+.37*tuft).g*.28;
 if(!fine){return p+.10;}
 return p+noise4(q*5.91).b*.14+noise4(q*13.4).a*.06;
}
@fragment fn sky(@builtin(position) pix:vec4f)->@location(0) vec4f{
 let p=pix.xy/frame.screen.xy*vec2f(2.,-2.)+vec2f(-1.,1.);
 let r=frame.invVP*vec4f(p,.5,1.);
 let d=normalize(r.xyz-frame.eye.xyz*r.w);
 return skyAt(d,false);
}
@fragment fn mirrorSky(@builtin(position) pix:vec4f)->@location(0) vec4f{
 let p=pix.xy/ceil(frame.screen.xy*.32)*vec2f(2.,-2.)+vec2f(-1.,1.);
 let r=frame.invVP*vec4f(p,.5,1.);
 let v=normalize(r.xyz-frame.eye.xyz*r.w);
 return skyAt(reflect(v,frame.focal.xyz),true);
}
fn skyAt(d:vec3f,mirror:bool)->vec4f{
 let az=atan2(d.x,d.z);let night=frame.mode.z;
 let rain=frame.mode.y;
 let s=frame.sun.xyz;let sr=length(d-s);
 let rag=noise4(vec2f(d.x*67.+d.z*81.,d.y*153.)).rg-.5;
 let height=d.y+rag.x*.008;
 let arc=exp(-sr*2.85);
 let bloom=exp(-sr*6.);
 let dusk=1.-abs(night*2.-1.);
 let violet=mix(pal.s0.rgb,frame.deep.rgb,.22);
 var c=mix(pal.s1.rgb*.88+frame.fog.rgb*.12,violet,smoothstep(.02,.58,height-.18*arc));
 c=mix(c,pal.s2.rgb,smoothstep(.05,.91,arc)*.88);
 c+=vec3f(.36,.20,.065)*bloom*dusk;
 let radius=mix(.068,.048,smoothstep(.64,.99,night));
 let penumbra=sr+rag.y*.0014-radius;
 let aa=max(.0003,fwidth(sr));
 let disc=1.-smoothstep(-aa,aa,penumbra);
 let corona=(1.-smoothstep(0.,.094,penumbra))*.35;
 let paper=mix(vec3f(1.,.927,.70),vec3f(.80,.88,1.),smoothstep(.59,.98,night));
 c=mix(c,paper,disc+corona*(1.-disc));
 let t=frame.dye[11].w;
 // No cloud at the horizon, and nothing to light where the sky is bare.
 if(d.y>.025){
 let cloud=roll(d,t,!mirror);
 let base=.625-.046*dusk-.12*rain;
 let edge=cloud-base+rag.x*.017;
 if(edge>-.02){
 var lit=cloud-.032;
 if(!mirror){lit=roll(normalize(d+.016*s+vec3f(0,.006,0)),t,true);}
 let mass=smoothstep(-.012,.013,edge);
 let gleam=smoothstep(.008,.139,cloud-lit);
 let rim=1.-smoothstep(.003,.019,abs(edge));
 let deep=mix(pal.c1.rgb,violet,.34)*(.96-.27*rain);
 let warm=mix(pal.c0.rgb,paper,.21*arc);
 let tone=mix(deep,warm,.16+.49*gleam+.14*arc);
 var billow=mix(tone,warm,smoothstep(.45,.55,gleam)*(.36+.51*arc));
 billow=mix(billow,mix(pal.line.rgb,warm,smoothstep(.22,.38,gleam)),.52*rim);
 let strength=smoothstep(.025,.215,d.y)*(.63+.27*smoothstep(.16,.33,d.y));
 c=mix(c,billow,mass*strength);
 }
 }
 let plume=1.-smoothstep(.013,.169,d.y);
 c=mix(c,frame.fog.rgb+frame.key.rgb*vec3f(.2,.25,.23)*arc,plume*.87);
 c=mix(c,frame.shade.rgb,rain*(.22+.33*(1.-arc)));
 c+=.012*rag.x;
 if(frame.mode.x>=1.){return vec4f(c,1.);}
 let mono=dot(c,vec3f(.32,.56,.12));
 let e=.02+1.06*mono+(skyGrain(vec2f(az,d.y)*22.,az,22.)-.5)*.084;
 var grey=mix(vec3f(.105,.11,.135),vec3f(.215,.22,.25),smoothstep(.17,.23,e));
 grey=mix(grey,vec3f(.37,.375,.40),smoothstep(.32,.37,e));
 grey=mix(grey,vec3f(.60,.605,.62),smoothstep(.49,.53,e));
 grey=mix(grey,vec3f(.95,.945,.925),smoothstep(.70,.74,e));
 let day=mix(mix(vec3f(.66),vec3f(.955),smoothstep(.57,.63,mono)),vec3f(1.,.27,.09),smoothstep(.16,.3,c.r-max(c.g*1.08,c.b)-.04)*.42*smoothstep(.22,.55,arc));
 dome=clamp(d.y,0.,1.);return vec4f(stitch(c,mix(day,grey,night),frame.eye.xyz+d*14.),1.);
}
// ---
struct Vein{
 @builtin(position) clip:vec4f,
 @location(0) w:vec3f,
 @location(1) n:vec3f,
 @location(2) local:vec4f,
 @location(3) gain:vec3f,
}
fn gardenGain(p:vec3f,n:vec3f,k:f32)->vec3f{
 if(select(frame.mode.y,0.,clearSky)+select(frame.mode.z,0.,clearSky)<=0.){return vec3f(1.);}
 var color=vec3f(1.);
 // Across the street the two lanterns that reach a crown are mounted
 // either side of it. Follow them, rather than evaluating all eight.
 let block=frame.edition.x>0.;
 let base=select(0,clamp(i32(floor((p.x+5.)*.5))+3,3,6),block);
 let end=select(i32(frame.shift.x),base+2,block);
 for(var j=base;j<end;j++){
   let l=frame.lamps[j].xyz-p;let d2=dot(l,l);
   color+=color*frame.lampRGB[j].rgb*(select(.46,.79,block)*k*frame.lamps[j].w*(.12+max(0.,dot(n,l)*inverseSqrt(d2+.0001)))/(d2+.42));
 }
 return color;
}
fn gardenNight(c:vec3f,w:vec3f,leaves:bool)->vec3f{
 let x=dot(c,vec3f(.30,.56,.14));
 var day=vec3f(0);
 if(select(frame.mode.z,0.,clearSky)<1.){
   let g=x*(1.+.06*select(frame.mode.y,0.,clearSky));
   var k=mix(vec3f(.035),vec3f(.43),smoothstep(.164,.236,g));
   k=mix(k,vec3f(.66),smoothstep(.324,.396,g));k=mix(k,vec3f(.955),smoothstep(.57,.63,g));
   if(select(frame.mode.z,0.,clearSky)==0.){return k;}
   day=k;
 }
 let h=vec2f(w.x+w.z*.83,w.y+w.z*.71);
 let g=vec2f(.8*h.x+.6*h.y,-.6*h.x+.8*h.y);
 let grain=noise4(g*1.7).r-.5;
 let e=.02+1.06*x+grain*.10+(noise4(g*7.).g-.5)*.05;
 let red=smoothstep(.063,.22,c.r-max(c.g*1.08,c.b));
 var k=mix(vec3f(.105,.11,.135),vec3f(.215,.22,.25),smoothstep(.17,.23,e));
 k=mix(k,vec3f(.37,.375,.40),smoothstep(.32,.37,e));
 k=mix(k,vec3f(.60,.605,.62),smoothstep(.49,.53,e));
 k=mix(k,vec3f(.95,.945,.925),smoothstep(.70,.74,e));k*=1.+grain*.18;
 var q=mix(vec3f(.36,.045,.035),vec3f(.76,.13,.05),smoothstep(.20,.28,e));
 q=mix(q,vec3f(1.,.27,.09),smoothstep(.46,.56,e));
 return mix(day,mix(k,q,select(0.,red,leaves)),select(frame.mode.z,0.,clearSky));
}
fn gardenSun(w:vec3f,n:vec3f,overcast:f32)->f32{
 if(select(frame.mode.y,0.,clearSky)>=1.){return overcast;}
 return mix(sunlight(w,n),overcast,select(frame.mode.y,0.,clearSky));
}
fn backlight(w:vec3f)->f32{
 let x=dot(normalize(w-frame.eye.xyz),frame.sun.xyz)*.5+.5;
 return x*x*x*x;
}
fn leafPigment(a:Vein)->vec4f{
 let n=a.n;let p=a.local.xy;let seed=a.local.w;
 let k=dot(n,frame.sun.xyz)*.6+a.local.z*.35+(seed-.5)*.5;
 let s=gardenSun(a.w+n*.25,n,.4);let fw=max(fwidth(k),.02);
 let amberLeaf=smoothstep(.64,.69,seed);
 let l0=mix(vec3f(.478,.118,.094),vec3f(.87,.341,.11),amberLeaf);
 let l1=mix(vec3f(.91,.263,.11),vec3f(1.,.693,.225),amberLeaf);
 let l2=mix(vec3f(1,.627,.29),vec3f(1.,.902,.614),amberLeaf);
 var c=mix(l0,l1,smoothstep(-.02-fw,-.02+fw,k));
 c=mix(c,l2,smoothstep(.42-fw,.42+fw,k)*smoothstep(.3,.5,s));
 c*=mix(frame.shade.rgb*1.45,frame.key.rgb,.30+.70*s);
 c+=l1*frame.key.rgb*backlight(a.w)*s*.45;
 c=(c+.03)*a.gain-.03;
 let mid=p.y+.065*sin(p.x*3.+seed*8.);
 let aa=max(.018,fwidth(mid)*.59);
 let width=clamp(.060-.046*(p.x+.5),.004,.07);
 let stem=(1.-smoothstep(width-aa,width+aa,abs(mid)))*smoothstep(.44,.77,seed)*(1.-smoothstep(.24,.84,p.x));
 let lit=smoothstep(.17,.61,dot(c,vec3f(.30,.59,.11)));
 let facet=smoothstep(-aa,aa,mid);
 let notch=(1.-smoothstep(.042-aa,.042+aa,abs(p.x-.12-.96*abs(p.y))))*step(.82,seed);
 let cut=max(stem,notch);var leaf=c*(.84+.19*facet)+vec3f(.11,.06,.02)*lit*facet;
 leaf=mix(leaf,mix(vec3f(.24,.03,.025),vec3f(1.,.89,.50),lit),cut*.85);
 if(here>=1.){let lit=leaf+vec3f(.051,.035,.021)*smoothstep(2.5,4.,foundation(a.w))*(1.-select(frame.mode.z,0.,clearSky));return vec4f(air(lit,a.w),1.);}
 let warm=clamp(leaf.r*.32+.46*k+.19*(seed-.5),0.,1.);
 var block=gardenNight(leaf*mix(.64,.85,smoothstep(.1,.7,warm))+vec3f(.028,.012,.012),a.w,true);
 if(select(frame.mode.z,0.,clearSky)>0.){
   // The cold back of a folded leaf takes ink instead of the red plate.
   let cool=(1.-smoothstep(.0,.24,warm))*(1.-smoothstep(.17,.37,leaf.r))*(.2+.49*seed);
   block=mix(block,vec3f(.112,.107,.136),cool);
 }
 if(select(frame.mode.z,0.,clearSky)<1.){
   let moon=block;let intensity=dot(leaf,vec3f(.30,.59,.11));
   block=mix(vec3f(.55,.049,.015),vec3f(1.,.248,.064),smoothstep(.15,.55,intensity));
   block=mix(block,vec3f(1.,.51,.19),smoothstep(.47,.68,intensity));
   block=mix(block,mix(vec3f(.17,.015,.014),vec3f(1.,.88,.47),lit),cut*.75);
   block=mix(block,moon,select(frame.mode.z,0.,clearSky));
 }
 leaf+=vec3f(.051,.035,.021)*smoothstep(2.5,4.,foundation(a.w))*(1.-select(frame.mode.z,0.,clearSky));
 let chip=abs(a.w.x)<2.06&&abs(a.w.z)<1.4&&a.w.y<2.78;
 return vec4f(air(stitch(leaf,block,a.w),a.w),select(1.,.98,chip));
}
fn grassPigment(a:Vein)->vec4f{
 let s=gardenSun(a.w+vec3f(0,.05,0),a.n,.45);let bl=noise4(a.w.xz*5.).r;
 let y=a.local.y;let seed=a.local.w;
 let g0=vec3f(.173,.275,.196);let g1=vec3f(.392,.533,.235);let g2=vec3f(.824,.8,.384);
 var c=mix(g0*.75,g0,smoothstep(0.,.25,y));c=mix(c,g1*(.82+.4*bl),smoothstep(.15,.65,y));
 c=mix(c,mix(g1*1.35,g2,.55),smoothstep(.55,1.,y)*(.25+.75*s));
 if(seed>.965){c=mix(c,vec3f(1.,.45,.16),smoothstep(.72,.76,y));}
 else if(seed>.94){c=mix(c,vec3f(1.,.96,.86),smoothstep(.76,.80,y));}
 c*=mix(frame.shade.rgb*1.7,frame.key.rgb,s*.85+.15);
 c+=g2*frame.key.rgb*backlight(a.w)*y*s*.5;
 c=(c+.03)*a.gain-.03;
 if(here>=1.){return vec4f(air(c,a.w),1.);}
 return vec4f(air(stitch(c,gardenNight(c*mix(1.,.59,select(frame.mode.z,0.,clearSky)),a.w,false),a.w),a.w),1.);
}
fn seam(q:f32,w:f32)->f32{
 let dw=max(.00001,fwidth(q));
 return (1.-smoothstep((w-.5)*dw,(w+.6)*dw,abs(fract(q+.5)-.5)))*(1.-smoothstep(.10,.40,dw));
}
fn joinery(k:u32,face:vec2f,q:vec2f,who:f32,dye:vec3f,dry:f32)->vec4f{
 var lit=0.;var al=dye;let ink=vec3f(.09,.071,.122);
 if(k==30u){
   let bars=abs(fract(face*vec2f(2.,floor(2.+who*2.99)))-.5);
   let panes=step(bars.x,.42)*step(bars.y,.455)*step(abs(face.x-.5),.46)*step(abs(face.y-.5),.475);
   let shine=step(.5,fract((q.x*.8+q.y)*.55+frame.eye.x*.12))*step(.35,dry);
   var pane=mix(vec3f(.13,.14,.22),vec3f(.42,.52,.58),shine*.55);
   pane=mix(pane,vec3f(.86,.78,.66),step(.44,who)*step(.53,abs(face.x-.5)*2.+.25*(1.-face.y)));
   al=mix(dye,pane,panes);lit=panes*.55*step(.45,noise4(vec2f(who*37.,9.)).r);
 }else if(k==31u){
   let y=face.y*13.;let center=step(abs(face.x-.5),.42)*step(abs(face.y-.5),.46);
   al*=1.-.30*center*step(.5,fract(y))*(1.-smoothstep(.2,.5,fwidth(y)));
   al=mix(al,ink,.8*center*seam(y,.6));
 }else if(k==33u){
   let c=face*vec2f(2.,3.);let f=abs(fract(c)-.5);let d=max(f.x,f.y);
   al*=1.-.14*step(d,.36);
   al=mix(al,ink,.85*max(seam(d-.36,1.5),seam(face.x-.5,1.1)));
   if(face.y>.70&&d<.33){al=mix(vec3f(.12,.12,.19),vec3f(.95,.62,.3),step(.6,fract((face.x+face.y)*9.))*.5);}
   al=mix(al,vec3f(.98,.68,.28),1.-smoothstep(.022,.03,length((face-vec2f(.56,.45))*vec2f(1.,2.))));
 }else if(k==34u){
   let c=q/vec2f(2.1+1.1*who,2.75+.35*who)+vec2f(7.,5.)*who;
   let f=abs(fract(c)-.5);let on=step(.12,noise4(floor(c)+who*30.).r);
   let glass=step(f.x,.19)*step(f.y,.29)*on;
   al=mix(al,al*1.12+.05,step(f.x,.245)*step(f.y,.335)*on);
   al=mix(al,vec3f(.15,.13,.2),glass);lit=glass*.7*step(.5,noise4(floor(c)+2.5).r);
 }
 return vec4f(al,lit);
}
fn bodyVertex(p:vec3f,n:vec3f,cardUV:vec2f,id:u32,mirror:bool)->Ray{
 let h=instance(id);let k=u32(h.x.w);
 let w=animateBody(h,p);let N=normal(h,n);
 let steps=abs(h.o.w)==4.||(k==38u&&length(h.x.xyz)>2.&&abs(h.y.y)>.45);
 let tangent=normalize(select(vec3f(N.z,0.,-N.x),vec3f(1.,0.,0.),abs(N.y)>.985));
 var uv=vec2f(dot(w,tangent),w.y);
 if(h.o.w==1.){uv.x=h.z.w+dot(w-h.o.xyz-land.origin.xyz,tangent);}
 if(abs(N.y)>.72||(h.o.w==2.&&abs(N.y)>.48)){
  let a=select(0.,h.z.w,h.o.w==2.||abs(h.o.w)==4.);
  uv=mat2x2f(cos(a),sin(a),-sin(a),cos(a))*w.xz;
  if((k==23u||k==38u)&&h.o.w==0.){let u=normalize(h.x.xz);uv=vec2f(dot(w.xz,u),dot(w.xz,vec2f(-u.y,u.x)));}
 }
 if(k==6u){uv=cardUV*vec2f(length(h.x.xyz),length(h.y.xyz));}
 if(k==9u||k==10u||k==12u){uv=vec2f(cardUV.x,1.-cardUV.y);}
 if(k==41u||k==42u||h.o.w==3.){uv=cardUV;}
 var lamps=vec3f(0.);var q=w;
 if(mirror){
   q-=2.*frame.focal.xyz*dot(frame.focal,vec4f(w,1.));
   if(frame.shift.y>0.){lamps=gardenGain(w,N,frame.shift.y)-1.;}
 }
 let seed=select(fract(h.y.w),fract(dot(h.o.xyz,vec3f(14.7,.139,3.8))),k==41u||k==42u);
 let t=p.z*select(1.,-1.,h.o.w<0.);
 var tread=vec3f(2.,2.,0.);
 if(steps){
  if(N.y>.65){tread=vec3f((t+.5)*length(h.z.xyz),(.5-t)*length(h.z.xyz),1.);}
  else{tread=vec3f((.5-p.y)*length(h.y.xyz),2.,2.);}
 }
 let r=vec4f(0.);let xz=false;
 let ok=select(n.z,n.y,xz)*sign(r.w)>.92;
 let chart=(r.xy+(abs(r.zw)-2.)*select(p.xy,p.xz,xz))/vec2f(4096.,frame.edition.w);
 return Ray(frame.viewProj*vec4f(q,1.),w,N,uv,vec4f(h.tint.rgb,h.x.w),lamps,vec3f(p.xy+.5,seed),tread,h.tint.w,select(vec2f(-1.),chart,ok));
}
// Four oriented boxes from the camera: what stands in them and is small opens.
fn gone(w:vec3f)->f32{
 var k=0.;
 for(var i=0u;i<u32(frame.screen.w);i++){
  let b=frame.open[i*2u+1u];
  if(b.w<=k||w.y<b.y-.1||w.y>b.z+.1){continue;}
  let a=frame.open[i*2u];let d=w.xz-a.xy;let c=cos(b.x);let s=sin(b.x);
  if(abs(d.x*c+d.y*s)<a.z+.1&&abs(d.y*c-d.x*s)<a.w+.1){k=b.w;}
 }
 return k;
}
fn nowhere(ix:u32)->vec4f{return vec4f(bitcast<f32>(0x7fc00000u|(ix&1u)));} // a corner that is no number takes its whole triangle away
@vertex fn world(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) uv:vec2f,@builtin(instance_index) id:u32)->Ray{return bodyVertex(p,n,uv,id,false);}
@vertex fn mirrorWorld(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) uv:vec2f,@builtin(instance_index) id:u32)->Ray{return bodyVertex(p,n,uv,id,true);}
@fragment fn mirrorInk(i:Ray)->@location(0) vec4f{
 let k=u32(i.dye.w);
 if(dot(frame.focal,vec4f(i.w,1.))<.055||k==38u||k==23u||k==2u||k==40u||k==7u||k==29u){discard;}
 let t=i.dye.rgb*mix(frame.shade.rgb,frame.key.rgb,.14+.72*max(0.,dot(frame.sun.xyz,i.n)));
 return vec4f(select(t+i.lamps,vec3f(1.,.52,.11),i.dye.w==5.||i.dye.w==13.),1.);
}
// The plain colour of a built thing: its tint times the mean of its sheet.
fn plainOf(k:u32,dye:vec3f,uv:vec2f)->vec3f{
 var shade=dye;
 if(k==2u||k==38u||k==23u||k==7u){return vec3f(.67,.66,.70);}
 if(k==20u){return mix(vec3f(1.),dye,.27)*textureSampleLevel(stock,coreRepeat,vec2f(.25),3,8.).rgb;}
 if(k==9u||k==10u||k==12u){return vec3f(.55,.42,.40);}
 let plaster=k==21u||k==27u||k==22u||k==32u||k==25u;
 if(plaster||k==40u||k==29u||k==3u||k==26u||k==0u){shade*=vec3f(1.19,1.23,1.29);}
 if(plaster){shade=mix(shade,vec3f(1.05,1.07,1.13),.24);}
 return shade*textureSampleLevel(mineral,coreRepeat,uv*.25,select(select(0,1,k==22u||k==32u),2,k==25u),7.).rgb;
}
@fragment fn farBlock(i:Ray)->@location(0) vec4f{return laid(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv,1.);}
@fragment fn farLand(i:Surface)->@location(0) vec4f{return laid(plainLand(i),i.w,normalize(i.n.xyz),i.w.xz,0.);}
@fragment fn farTwig(a:Twig)->@location(0) vec4f{return laid(plainLeaf(a),a.w,a.n,a.w.xz,1.);}
fn plainLand(i:Surface)->vec3f{
 let a=mineralNo(i.material&15u);let b=mineralNo((i.material>>4u)&15u);let v=i.uv*.25;
 let one=select(vec3f(.74,.70,.65),textureSampleLevel(rocks,coreRepeat,v,max(a,0),7.).rgb,a>=0);
 let two=select(one,textureSampleLevel(rocks,coreRepeat,v,max(b,0),7.).rgb,b>=0);
 let c=mix(one,two,i.n.w)*i.tint.rgb;
 let sand=i32(land.sky.w);if(sand<0){return c;}
 let weight=mix(select(0.,1.,i32(i.material&15u)==sand),select(0.,1.,i32((i.material>>4u)&15u)==sand),i.n.w);
 return mix(c,vec3f(.96,.86,.76),weight);
}
fn plainLeaf(a:Twig)->vec3f{
 let kind=a.kind&7u;var g=vec3f(.36,.47,.22);
 if(kind==2u){g=vec3f(.24,.35,.24);}if(kind==3u){g=vec3f(.80,.26,.12);}if(kind==5u){g=vec3f(.52,.43,.28);}
 return g*mix(.85,1.15,a.leaf.y);
}
struct Draft{@builtin(position) pos:vec4f}
@group(1) @binding(0) var draft:texture_2d<f32>;
// The outline of the distance: where a thing ends before something farther.
// 1/distance is straight across a plane, so open ground draws nothing.
@fragment fn farOutline(@builtin(position) p:vec4f)->@location(0) vec4f{
 let edge=vec2i(textureDimensions(draft))-1;let at=vec2i(p.xy);
 let q=p.xy;
 // Colours meet along a torn brush edge, not along the sides of triangles.
 let curl=noise4(q*.043).rg+.55*noise4(q*.131+17.).gb-.775;
 let c0=textureLoad(draft,at,0);
 if(c0.a==0.){return c0;}
 let e0=c0.a*c0.a;
 var c=c0.rgb;
 let moved=textureLoad(draft,clamp(at+vec2i(curl*select(1.2,24.,(u32(c0.b*255.+.5)&1u)==0u)),vec2i(0),edge),0);
 if(abs(moved.a-c0.a)<.03){c=moved.rgb;}
 let hand=noise4(q*.021+vec2f(5.,53.)).rg;let nib=noise4(q*.11+71.).r;
 let r=1.1+1.5*hand.r+.6*nib;
 var line=0.;
 for(var i=0;i<4;i++){
  let a=f32(i)*.7853982;let o=vec2f(cos(a),sin(a));
  for(var ring=0;ring<2;ring++){
   let v=vec2i(round(o*(r+f32(ring)*.8-.4)));
   let x=textureLoad(draft,clamp(at+v,vec2i(0),edge),0).a;let y=textureLoad(draft,clamp(at-v,vec2i(0),edge),0).a;
   let gap=2.*e0-x*x-y*y;
   line+=smoothstep(.10,.22,gap/e0)*.25;
  }
 }
 let d=100./max(e0,1e-5);
 let broken=smoothstep(.27,.36,hand.g+.22*(nib-.5));
 let ink=mix(pal.line.rgb,frame.fog.rgb*.62,.12+.60*smoothstep(180.,2600.,d));
 return vec4f(mix(c,ink,min(1.,line*1.7)*broken*(1.-.85*smoothstep(700.,4000.,d))),c0.a);
}
@fragment fn timber(i:Ray)->@location(0) vec4f{
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let shade=i.dye.rgb*vec3f(1.19,1.23,1.29);
 return surfaceAt(Surface(i.clip,i.w,vec4f(normalize(i.n),0.),i.uv,vec4f(shade,0.),0u,0.),7u);
}
@fragment fn surface(i:Ray)->@location(0) vec4f{
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let k=u32(i.dye.w);let w=i.w;let n=normalize(i.n);let seed=i.form.z;
 if(k==15u){return vec4f(air(pal.c0.rgb,w),1.);}
 var shade=i.dye.rgb;
 let stone=k==2u||k==38u||k==23u||k==7u;
 let plaster=k==21u||k==27u||k==22u||k==32u||k==25u;
 let road=k==40u||k==29u;
 let floor=(road||stone)&&n.y>.65;
 if(stone){shade=vec3f(1.);}
 if(k==20u){shade=mix(vec3f(1.),shade,.27);}
 if(k==9u||k==10u||k==12u){shade=vec3f(1.);}
 if(plaster||road||k==3u||k==26u||k==0u){shade*=vec3f(1.19,1.23,1.29);}
 if(plaster){shade=mix(shade,vec3f(1.05,1.07,1.13),.24);}
 let glow=smoothstep(.22,.68,select(frame.mode.z,0.,clearSky)+.027*(w.x-frame.me.x));
 var emit=k==5u||k==13u;
 if(k==30u||k==31u||k==33u||k==34u||k==4u){
  let detail=joinery(select(k,30u,k==4u),i.form.xy,i.uv,seed,shade,noise4(i.uv*4.).r);
  shade=detail.rgb;emit=detail.a>0.&&glow>.01;
  if(emit){shade=mix(shade,vec3f(1.,.53,.22),glow*detail.a*1.54);}
 }
 let page=Surface(i.clip,w,vec4f(n,0.),i.uv,vec4f(shade,0.),k,glow);
 return surfaceAt(page,select(7u,8u,emit));
}
@fragment fn sprout(i:Ray)->@location(0) vec4f{
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let k=u32(i.dye.w);let w=i.w;let n=normalize(i.n);let seed=i.form.z;
  let gain=gardenGain(w,n,select(frame.mode.z,0.,clearSky)*1.7+.61*select(frame.mode.y,0.,clearSky));
  if(k==41u){return grassPigment(Vein(i.clip,w,n,vec4f(i.uv,0.,seed),gain));}
  return leafPigment(Vein(i.clip,w,n,vec4f(i.uv.y*2.-1.,i.uv.x-.5,.35,seed),gain));

}
// Façade route: no clothes, street details or reflected water. Built three
// times: paint only, ink only, and with the torn edge between the two.
@fragment fn lime(i:Ray)->@location(0) vec4f{
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let k=select(u32(i.dye.w),washCode,washCode!=0u);let w=i.w;let n=normalize(i.n);
 let uv=i.uv*.25;
 let base=mix(i.dye.rgb*vec3f(1.19,1.23,1.29),vec3f(1.05,1.07,1.13),.24);
 let tint=select(base,mix(vec3f(1.),i.dye.rgb,.27),k==20u);
 let a=Surface(i.clip,w,vec4f(n,0.),i.uv,vec4f(tint,i.wall),k,0.);
 let field=settled(w,n);
 let mark=textureSample(press,coreRepeat,uv);
 let mineralLayer=select(select(0,1,k==22u||k==32u),2,k==25u);
 let raised=textureSample(mineral,coreRepeat,uv+vec2f(.0019,-.0024),mineralLayer).a;
 var relief=textureSample(mineral,coreRepeat,uv,mineralLayer);
 var shoulder=raised;
 if(k==20u){
  relief=wallAt(a);
  var offset=a;offset.uv+=vec2f(.0019,-.0024)*4.;
  shoulder=wallAt(offset).a;
 }
 if(runs>=0&&i.wall>=2.){relief=aged(a,relief);}
 let lip=clamp(f16(shoulder-relief.a)*7.h,-1.h,1.h);
 let al=relief.rgb*tint;
 let local=coreLamp(w,n,vec3f(.97053));
 let paint=layPigment(al,n,field.r,field.g,f32(lip),0.,foundation(w),local,
    frame.sun.xyz,frame.key.rgb,frame.shade.rgb,frame.deep.rgb,frame.mode.y,frame.mode.z);
 var c=vec3f(paint.colour);
 if(rent>-.03){c=pressPigment(vec3f(paint.colour),vec3f(paint.tone),mark,relief.a,f32(lip),0.,pal.line.rgb);}
 if(rent>=.62){return vec4f(air(c,w),1.);}
 var drawing=c;
 if(rent<.03){drawing=paperInk(w,vec3f(paint.colour),al,f32(paint.strength)*(.55+.45*max(0.,dot(frame.sun.xyz,n))),vec3f(paint.local),mark,1u);}
 return vec4f(air(stitchAt(c,drawing,w,rent),w),1.);
}
@fragment fn facade(i:Ray)->@location(0) vec4f{
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let k=u32(i.dye.w);let w=i.w;let n=normalize(i.n);let seed=i.form.z;
 if(k==15u){return vec4f(air(pal.c0.rgb,w),1.);}
 var shade=i.dye.rgb;
 let stone=k==2u||k==38u||k==23u||k==7u;
 let plaster=k==21u||k==27u||k==22u||k==32u||k==25u;
 let road=k==40u||k==29u;
 let floor=(road||stone)&&n.y>.65;
 if(stone){shade=vec3f(1.);}
 if(k==20u){shade=mix(vec3f(1.),shade,.27);}
 if(k==9u||k==10u||k==12u){shade=vec3f(1.);}
 if(plaster||road||k==3u||k==26u||k==0u){shade*=vec3f(1.19,1.23,1.29);}
 if(plaster){shade=mix(shade,vec3f(1.05,1.07,1.13),.24);}
 let glow=smoothstep(.22,.68,select(frame.mode.z,0.,clearSky)+.027*(w.x-frame.me.x));
 var emit=k==5u||k==13u;
 let page=Surface(i.clip,w,vec4f(n,0.),i.uv,vec4f(shade,0.),k,glow);
 {
  var plate=page;plate.tint.w=i.wall;plate.n.w=i.tread.x;plate.ignite=i.tread.y;
  if(abs(i.tread.z-1.)<.5){plate.material=43u;}
  if(i.tread.z>1.5){plate.material=44u;}
  return panel(plate,false,true,i.chart);
 }
}
@fragment fn slabPaint(i:Ray)->@location(0) vec4f{
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let k=u32(i.dye.w);let w=i.w;let n=normalize(i.n);let seed=i.form.z;
 if(k==15u){return vec4f(air(pal.c0.rgb,w),1.);}
 var shade=i.dye.rgb;
 let stone=k==2u||k==38u||k==23u||k==7u;
 let plaster=k==21u||k==27u||k==22u||k==32u||k==25u;
 let road=k==40u||k==29u;
 let floor=(road||stone)&&n.y>.65;
 if(stone){shade=vec3f(1.);}
 if(k==20u){shade=mix(vec3f(1.),shade,.27);}
 if(k==9u||k==10u||k==12u){shade=vec3f(1.);}
 if(plaster||road||k==3u||k==26u||k==0u){shade*=vec3f(1.19,1.23,1.29);}
 if(plaster){shade=mix(shade,vec3f(1.05,1.07,1.13),.24);}
 let glow=smoothstep(.22,.68,select(frame.mode.z,0.,clearSky)+.027*(w.x-frame.me.x));
 var emit=k==5u||k==13u;
 let page=Surface(i.clip,w,vec4f(n,0.),i.uv,vec4f(shade,0.),k,glow);
 {
  var plate=page;plate.tint.w=0.;plate.n.w=i.tread.x;plate.ignite=i.tread.y;
  if(abs(i.tread.z-1.)<.5){plate.material=43u;}
  if(i.tread.z>1.5){plate.material=44u;}
  return panel(plate,floor,false,i.chart);
 }
}
struct Line{
 @builtin(position) pos:vec4f,
 @location(0) w:vec3f,@location(1) attr:vec3f
}
@vertex fn stroke(@builtin(instance_index) index:u32,@builtin(vertex_index) ix:u32)->Line{
 let idx=order[index-2097152u];let h=shown(original[idx>>8u]);let e=edges[idx&255u];
 let a=animateBody(h,e.a.xyz);let b=animateBody(h,e.b.xyz);
 let look=frame.eye.xyz-(a+b)*.5;
 let f1=dot(normal(h,e.u.xyz),look)>0.;
 let f2=dot(normal(h,e.v.xyz),look)>0.;

// A slab has four candidate parallels, but only one free lip. Pick the
// *outside* edge of the front instead of stroking both moulding strips.
// Suppress the small returns when less than 12 pixels remain behind them.
 let l=length(b-a);
 let depth=length(look);
 let silhouette=f1!=f2;
 let size=vec3f(length(h.x.xyz),length(h.y.xyz),length(h.z.xyz));
 let thin=min(size.x,min(size.y,size.z));
 let ctr=(e.a.xyz+e.b.xyz)*.5;
 let horizontal=abs(e.a.x-e.b.x)>.8;
 let section=h.o.w==1.;
 let tread=h.x.w==38.||h.x.w==23.;
 let slab=section&&size.y<.51&&size.x>.66;
 let px=frame.screen.y/(max(.35,depth)*2.*length(frame.invVP[1].xyz));
 let face=dot(h.z.xyz,look);
 let front=face*ctr.z>0.;
 let edgeToward=dot(h.y.xyz,look)*ctr.y>0.;
 let rim=horizontal&&front&&!edgeToward;
 let small=l*px<12.||l<.096;
 var keep=true;
 if(slab){
   keep=horizontal&&front&&ctr.y<0.&&size.z*px>11.&&size.z>.12&&size.y>.076;
 }else if(tread){
   keep=horizontal&&ctr.y>0.&&ctr.z*select(1.,-1.,h.o.w<0.)<0.&&l>1.3&&size.y<.52;
 }else if(section){
   keep=silhouette&&front&&size.z*px>12.;
   if(size.y>.5&&size.x>.5&&size.z>.12){keep=keep||rim;}
   if(h.x.w==33.){keep=front;}
 }else if(!silhouette&&thin<.085){keep=false;}
 if(small||!keep||depth>min(FAR1,l*38.+4.)){return Line(vec4f(2,2,2,1),a,vec3f(0.));}
 let force=select(mix(.32,1.,smoothstep(.18,1.35,l))*mix(.56,.82,smoothstep(.032,.2,thin)),.76,slab);
 let seed=vec2f(fract(dot(a,vec3f(.196,.37,14.01)))*73.+.817,select(force,.49,tread));
 if(!f1&&!f2){return Line(vec4f(2,2,2,1),a,vec3f(0.));}
 let len=length(b-a);
 let dir=(b-a)/len;
 let over=select(min(.085,len*.113),.024,slab);
 let x=mix(-over,len+over,f32(ix/2u)/8.);
 let p=a+dir*x;
 let D=max(.06,length(frame.eye.xyz-p));
 let q=p+(frame.eye.xyz-p)/D*select(.012+.0035*D,.005+.001*D,tread);
 var P=frame.viewProj*vec4f(q,1.);
 let Q=frame.viewProj*vec4f(q+dir*.02*D,1.);
 let s=(Q.xy/Q.w-P.xy/P.w)*frame.screen.xy;
 let pr=vec2f(-s.y,s.x)/max(.0001,length(s));
 let end=min(x+over,len+over-x)/max(over*3.,.02*D);
 let rand=noise4(vec2f(x*3.96+seed.x*17.,seed.x*5.3)).r;
 var width=select(1.25,6.65,frame.edition.y>1.)*frame.screen.z*seed.y*select(.62,1.25,f1!=f2)*clamp(6.5/D,.42,1.7)*(.44+1.12*rand)*mix(.25,1.,smoothstep(0.,1.,end));
 var off=(noise4(vec2f(x*2.7+93.+seed.x*17.,seed.x*5.3)).r-.5)*1.52*frame.screen.z*clamp(6./D,.3,1.3);
 let upright=(section||h.x.w==22.||h.x.w==21.||h.x.w==27.)&&abs(dir.y)>.98&&frame.edition.y>1.&&D<9.;
 let near=select(0.,1.-smoothstep(5.,9.,D),upright);
 if(near>0.){
   let id=dot(a.xz,vec2f(18.931,9.21));
   let bend=noise4(vec2f(p.y*2.31+id,id)).rg-.5;
   let cap=frame.screen.z*(1.73+.92*bend.y+.37*rand);
   width=mix(width,min(width,cap),near);
   off=mix(off,(bend.x*1.36+(rand-.5)*.57)*frame.screen.z,near);
 }
 let t=(f32(ix%2u)*2.-1.)*(width*.5+.75);
 P=vec4f(P.xy+pr*(off+t)*2./frame.screen.xy*P.w,P.zw);
 return Line(P,p,vec3f(t,width*.5,select(select(.98,-1.,tread),3.+near,upright)));
}
@fragment fn outline(i:Line)->@location(0) vec4f{
 takeSide(i.w);let mist=mix(vec3f(.40),frame.fog.rgb*.62,here);let nibInk=mix(vec3f(.045,.04,.055),pal.line.rgb,here);
 let reach=distance(frame.eye.xyz,i.w);let fade=smoothstep(12.,37.,reach)*.36+.18*smoothstep(60.,150.,reach);
 let leave=1.-smoothstep(FAR0+5.,FAR1-3.,reach);
 if(i.attr.z>4.5){
  let grain=noise4((i.w.xy+i.w.z*vec2f(.81,.37))*1.76);
  let broken=smoothstep(.04,.31,grain.r+.12*grain.g);
  let cover=clamp(i.attr.y*(.69+.66*grain.b)-abs(i.attr.x)+.5,0.,1.);
  return vec4f(mix(nibInk,mist,fade*.86),cover*broken*leave);
 }
 if(frame.edition.y>1.&&i.attr.z<3.){
   let grind=noise4((i.w.xy+i.w.z*.69)*5.87);
   if(grind.r<.23){discard;}
 }
 let white=select(0.,.78,frame.edition.x!=0.&&select(frame.mode.z,0.,clearSky)>.7&&i.w.y>1.);
 let ink=mix(nibInk,vec3f(.99,.971,.926)*select(i.attr.z,.98,i.attr.z>=3.),white);
 let dry=noise4((i.w.xy+i.w.z*.69)*5.87).r;
 var taper=select(smoothstep(.22,.32,dry),smoothstep(.34,.66,dry),i.attr.z<0.);
 if(i.attr.z>=3.){
   let id=dot(i.w.xz,vec2f(18.931,9.21));
   let pool=noise4(vec2f(i.w.y*2.31+id,id)).gb;
   let run=i.w.y*6.7+pool.x*2.3+id;
   let nib=noise4(vec2f(run,id+59.)).rg;
   let pressWeight=.41*pool.y+.39*nib.x+.20*nib.y;
   let broken=smoothstep(.36,.43,pressWeight);
   let swell=.60+.55*smoothstep(.27,.75,nib.x*.35+pool.x*.65);
   taper=mix(taper,broken*swell,i.attr.z-3.);
 }
 let depth=distance(frame.eye.xyz,i.w);
 return vec4f(mix(ink,mix(mist,vec3f(.42),white),fade),leave*clamp(i.attr.y*taper-abs(i.attr.x)+.5,0.,1.));
}
// ---
struct Billboard{ @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) w:vec3f, @location(2) info:vec2f }
fn card(w:vec3f,vertex:u32,size:vec2f,bias:f32,info:vec2f)->Billboard{
 let uv=vec2f(f32(vertex&1u),f32(vertex>>1u))*2.-1.;
 let p=frame.viewProj*vec4f(w,1.);
 let scale=vec2f(length(frame.invVP[0].xyz),length(frame.invVP[1].xyz));
 return Billboard(vec4f(p.xy+uv*size/scale,p.z-bias,p.w),uv,w,info);
}
@vertex fn lampCard(@builtin(vertex_index) v:u32,@builtin(instance_index) index:u32)->Billboard{
 let i=index;
 let w=frame.lamps[i].xyz;
 if(gone(w)>.5){return Billboard(vec4f(2,2,2,1),vec2f(0.),w,vec2f(0.));}
 return card(w,v,vec2f(select(1.12,1.55,index<2u)),.004,vec2f(f32(i),0.));
}
@fragment fn halo(i:Billboard)->@location(0) vec4f{
 takeSide(i.w);
 let q=i.uv;let t=frame.eye.w;
 let rough=noise4(q*4.8+vec2f(t*.25,t*-.39)+i.info.x).rg-.5;
 let r=length(q+rough*.034);
 let hot=1.-smoothstep(.06,.227,r);
 let outer=1.-smoothstep(.12,.95,r);
 let radius=1.-smoothstep(.17,.28,r);
 let line=1.-smoothstep(.003,.011,abs(r-.27));
 let hatch=1.-smoothstep(.18,.24,length(fract(q*18.)-.5));
 let pigment=.64*hot+.16*radius+.36*outer*outer+.045*line*step(.09,rough.y)+.043*hatch*outer*outer;
 let hue=select(frame.lampRGB[u32(i.info.x)].rgb,vec3f(1.,.44,.095),i.info.x>2.);
 let flicker=.94+.038*sin(t*2.1+i.info.x)+.029*sin(t*3.81+i.w.x);
 let ignite=frame.lampRGB[u32(i.info.x)].w;
 let power=(.025+.70*ignite+.48*select(frame.mode.y,0.,clearSky)-.25*select(frame.mode.z,0.,clearSky)*select(frame.mode.y,0.,clearSky))*mix(.77,1.,here);
 return vec4f(stitch(hue,mix(vec3f(.71),hue,.28),i.w)*flicker*pigment,power);
}
// Outermost crests receive a hull, never the diagonals inside a roof.
// Reject every covered sample against the exact sky depth.
// Expand the actual silhouette by a fixed nib in metres per pixel. Scale
// each local axis separately so a spindle and a rounded pot both take ink.
@vertex fn shell(@builtin(vertex_index) ix:u32,@location(0) p:vec3f,@builtin(instance_index) index:u32)->Line{
 let h=instance(index);let w=animateBody(h,p);
 let d=distance(frame.eye.xyz,w);
 let span=vec3f(length(h.x.xyz),length(h.y.xyz),length(h.z.xyz));
 let size=max(span.x,max(span.y,span.z));
 let pressure=min(1.,size*117./max(.1,d))*(1.-smoothstep(17.,26.,d));
 let nib=select(.67,1.51,frame.edition.y>1.)*frame.screen.z*pressure*clamp(6.6/max(.1,d),.47,1.28);
 let grain=noise4((p.xy+p.z*vec2f(.8,.41))*3.7+h.o.xz*.825).r;
 let scale=(1.+(grain-.5)*.81)*nib*2.*length(frame.invVP[1].xyz)/frame.screen.y;
 let s=1.+min(vec3f(.42),2.*scale*d/max(span,vec3f(.025)));
 var P=frame.viewProj*vec4f(animateBody(h,p*s),1.);
 // Keep the original painted face in front, even along a slanted plane.
 let eyeDepth=(frame.viewProj*vec4f(animateBody(h,vec3f(0.)),1.)).w;
 P.z=max(P.z+min(.12,scale*2.5),P.w*(1.00007143-1.00007143/max(.1,eyeDepth+size*.17)));
 if(pressure<.01){P=nowhere(ix);}
 let pos=(p.xy+p.z*vec2f(.67,.46))*min(vec2f(3.),span.xy)+h.o.xz;
 return Line(P,w,vec3f(pos,pressure));
}
@fragment fn shellInk(i:Line)->@location(0) vec4f{
 takeSide(i.w);
 let bristle=noise4(i.attr.xy*6.37).rg;
 let load=smoothstep(.277,.411,bristle.r*.8+bristle.g*.2);
 let fade=smoothstep(9.,28.,distance(frame.eye.xyz,i.w));
 return vec4f(mix(mix(vec3f(.04,.035,.05),pal.line.rgb*.74,here),mix(vec3f(.36),frame.fog.rgb*.50,here),fade*.56),i.attr.z*load);
}
@vertex fn crest(@builtin(vertex_index) ix:u32,@location(0) p:vec3f,@location(1) n:vec3f,@builtin(instance_index) index:u32)->Line{
 let h=instance(index);
 let w=animateBody(h,p);let d=length(frame.eye.xyz-w);
 var P=frame.viewProj*vec4f(w,1.);
 let k=u32(h.x.w);
 // The old fixed upward bias lifted an entire thin eave clear of its
 // source against bright sky. Expand the actual screen silhouette about
 // an interior point instead. The ink always overlaps its own source.
 let roof=k==24u||k==35u||k==36u||k==28u;
 let built=h.o.w==1.&&(k==0u||(k>=20u&&k<=37u&&k!=23u));
 if(!built&&!roof){return Line(vec4f(2,2,2,1),w,vec3f(0.));}
 let Q=frame.viewProj*vec4f(animateBody(h,vec3f(0.)),1.);
 let delta=(P.xy*Q.w-Q.xy*P.w)*frame.screen.xy;
 let r=max(length(delta),.0001);
 let ink=5.75*frame.screen.z*clamp(6.5/d,.42,1.3)*(.6+.8*noise4((p.xy+p.z)*10.24).r);
 let spread=delta/r*min(ink,.16*r/max(.01,Q.w*P.w))*smoothstep(.0,.35,P.w)*(1.-smoothstep(FAR0,FAR1-5.,d));
 P=vec4f(P.xy+spread*2./frame.screen.xy*P.w,P.w,P.w);
 return Line(P,w,vec3f(0.,2.,.96));
}
// The same falling ink as garden. A scrolling neighbourhood replaces the
// street's fixed ceiling. A given drop stays put when the camera travels.
@vertex fn rainVertex(@builtin(instance_index) index:u32,@builtin(vertex_index)i:u32)->Vein{
 let a=textureLoad(coreNoise,vec2i(i32(index%256u),i32(index/256u)),0);
 let t=frame.eye.w;let ink=1.-frame.mode.x;
 let fall=fract((a.z*9.+t*(7.6+5.4*a.w))/9.)*9.;
 let lean=.145+.039*sin(t*.71+a.x*4.);
 let delta=vec2f(a.x*15.-7.5+fall*lean,a.y*12.7-7.5);
 let span=vec2f(15.,12.7);
 let centre=frame.eye.xz+vec2f(frame.viewProj[0].w,frame.viewProj[2].w)*3.8;
 let xz=delta+span*round((centre-delta)/span);
 let p=vec3f(xz.x,frame.eye.y-2.1+9.-fall,xz.y);
 let up=vec3f(-lean,1.,-.029);
 let nearShot=smoothstep(.22,.96,a.w);
 var strength=(.11+.35*nearShot)*smoothstep(.0,.14,foundation(p));
 let extent=vec2f((.0064+.0022*nearShot)*mix(1.,1.61,ink),.082+.18*nearShot);
 strength*=mix(1.34,1.98,ink)*mix(.56,1.,smoothstep(.0,1.9,distance(frame.eye.xyz,p)));
 let heat=select(0.,exp(-length(frame.lamps[0].xyz-p)*1.8),frame.shift.x>0.);
 var clip=frame.viewProj*vec4f(p,1.);
 strength*=smoothstep(1.55,3.8,clip.w)*(1.-smoothstep(.4,.5,max(abs((xz-centre).x)/span.x,abs((xz-centre).y)/span.y)));
 let onset=.61*a.x;
 strength*=smoothstep(onset,onset+.16,select(frame.mode.y,0.,clearSky));
 let axis=normalize((frame.viewProj*vec4f(up,0.)).xy*frame.screen.xy);
 let scale=frame.viewProj[1].y;
 let q=vec2f(f32(i&1u),f32(i>>1u))*2.-1.;
 let d=(extent.y*q.y*axis+extent.x*q.x*vec2f(axis.y,-axis.x))*scale;
 clip.x+=d.x*frame.screen.y/frame.screen.x;
 clip.y+=d.y;
 return Vein(clip,p,vec3f(heat,1.,strength),vec4f(q,0,0),vec3f(1));
}
@fragment fn rainInk(a:Vein)->@location(0) vec4f{
 let q=a.local.xy;let rain=a.n.y>.5;
 let cut=abs(q.x)+select(abs(q.y),.5*abs(q.y-.05),rain);
 let mask=1.-smoothstep(.39,1.,cut);
 let color=mix(mix(vec3f(1.,.88,.54),vec3f(.87,.91,1.),select(frame.mode.y,0.,clearSky)),vec3f(1.,.57,.14),a.n.x);
 let ink=mix(vec3f(.09,.071,.122),vec3f(.99),select(1.,smoothstep(.24,.48,q.x+.11*q.y),rain));
 var alpha=a.n.z*mask;
 if(!rain&&select(frame.mode.y,0.,clearSky)<.5){alpha*=.075+.925*sunlight(a.w,vec3f(0,1,0));}
 return vec4f(stitch(color,ink,a.w),alpha);
}

@fragment fn flatInk(i:Ray)->@location(0) vec4f{return vec4f(i.dye.rgb,1.);}

@group(2) @binding(1) var lightSheet:texture_2d<f32>;
// A stretch uniform is shared by every draw in the stretch. Material
// numbers in the mesh are local; GPU layers can be recycled independently.
struct Stretch {
 origin:vec4f,wind:vec4f,sea:vec4f,sky:vec4f,
 planes:array<vec4f,2>,pad0:vec4f,pad1:vec4f
}
@group(1) @binding(5) var<uniform> land:Stretch;
@group(1) @binding(6) var rocks:texture_2d_array<f32>;
struct Corner {
 @location(0) p:vec3f,@location(1) normal:vec4f,@location(2) uv:vec2f,
 @location(3) tint:vec4f,@location(4) id:u32
}
@vertex fn terrain(i:Corner)->Surface{
 let w=i.p+land.origin.xyz;
 return Surface(frame.viewProj*vec4f(w,1.),w,i.normal,i.uv,vec4f(i.tint.rgb*1.275,i.tint.a),i.id,f32(i.id>>16u)/255.);
}
// Only open water can follow the reflected tide plane. Its
// vertex height is then the local wave relative to mean water.
@vertex fn tidal(i:Corner)->Surface{
 var w=i.p+land.origin.xyz;
 if(i.id==0x54494445u){w.y-=frame.focal.w;}
 return Surface(frame.viewProj*vec4f(w,1.),w,i.normal,i.uv,vec4f(i.tint.rgb*1.275,i.tint.a),i.id,0.);
}
@vertex fn castTerrain(@location(0) p:vec3f)->@builtin(position) vec4f{
 return frame.lightVP*vec4f(p+land.origin.xyz,1.);
}
fn mineralNo(k:u32)->i32{return i32(land.planes[(k>>2u)&1u][k&3u]);}
fn rockPaint(i:Surface)->vec4f{
 let a=mineralNo(i.material&15u);let b=mineralNo((i.material>>4u)&15u);
 let part=i.n.w;
 let uv=i.uv*.25;
 if(a<0&&b<0){return vec4f(.74,.70,.65,.5);}
 if(a==b||part<.004||part>.996||a<0||b<0){
  return textureSample(rocks,coreRepeat,uv,select(a,b,a<0||(b>=0&&part>.996)));
 }
 let l=textureSample(rocks,coreRepeat,uv,a);let r=textureSample(rocks,coreRepeat,uv,b);
 let k=part+((l.a-.5)*.7+(r.a-.5)*.4+(noise4(i.uv*3.1).r-.5)*.5)*4.*part*(1.-part);
 return mix(l,r,smoothstep(.35,.65,k));
}
@fragment fn landPaint(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 let n=normalize(i.n.xyz);let w=i.w;let up=smoothstep(.45,.75,n.y);
 if(takeFar(w)){
  return distant(plainLand(i),w,n,w.xz);
 }
 let relief=rockPaint(i);let al=relief.rgb*i.tint.rgb;
 let mark=textureSample(press,coreRepeat,i.uv*.25+i.ignite*.37);
 let layer=mineralNo(select(i.material&15u,(i.material>>4u)&15u,i.n.w>.5));
 let far=distance(frame.eye.xyz,w);
 var lip=0.;
 if(far<45.&&layer>=0){
  let shoulder=textureSample(rocks,coreRepeat,i.uv*.25+vec2f(.0019,-.0024),layer).a;
  lip=clamp((shoulder-relief.a)*7.,-1.,1.)*(1.-smoothstep(15.,45.,far));
 }
 // The local light frustum covers 58 m. Retire its receiver before
 // oblique, distant hills can project through its sides.
 var field=vec4f(1.);
 if(far<90.){field=mix(settled(w,n),field,smoothstep(24.,85.,far));}
 let deposited=layPigment(al,n,field.r,i.tint.a*field.g,lip,up,0.,vec3f(0.),
    frame.sun.xyz,frame.key.rgb,frame.shade.rgb,frame.deep.rgb,frame.mode.y,frame.mode.z);
 var c=vec3f(deposited.colour);
 if(land.sky.y>.01&&n.y>.65&&far<35.){
   let pond=noise4(w.xz*1.5).r*.86+noise4(w.xz*3.7).g*.14+land.sky.y*.08;
   c=water(i,c,pond,al).colour;
 }
 var printed=pressPigment(c,vec3f(deposited.tone),mark,relief.a,lip,up,pal.line.rgb);
 printed*=soleContact(w);
 if(rent>=9.){return vec4f(air(printed,w),1.);}
 var drawing=printed;
 if(rent<.03){
  let grey=vec3f(dot(c,vec3f(.30,.56,.14)));let stone=vec3f(dot(al,vec3f(.29,.57,.14)));
  drawing=paperInk(w,grey,stone,field.r,vec3f(0.),mark,2u)*soleContact(w);
 }
 return vec4f(air(stitchAt(printed,drawing,w,rent),w),1.);
}
@fragment fn grassPrint(a:Vein)->@location(0) vec4f{
 takeSide(a.w);
return grassPigment(a);}
@fragment fn river(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 let q=i.uv+vec2f(0.,-.45*frame.eye.w);
 // Wind combs the reflected sky into long strokes. Foam belongs to the banks.
 let still=smoothstep(.25,.9,max(fwidth(q.x)*.54,fwidth(q.y)*3.8));
 let waves=mix(noise4(q*vec2f(.54,3.8)).rg,vec2f(.5)+.35*(noise4(q*vec2f(.021,.11)).rg-.5),still);
 let tint=i.tint.rgb*.784;
 let c=mix(vec3f(.08,.15,.17),tint,.48+.38*waves.r);
 let blue=c*mix(vec3f(1.),frame.shade.rgb,frame.mode.z);
 var waterInk=mix(water(i,c,1.,c).colour,blue,.64);
 if(rent<9.){
  // Black water, the mirror cut into it, and the crests left as paper.
  let print=water(i,vec3f(.05),1.,vec3f(.05)).colour;
  let cut=mix(vec3f(.035,.036,.05),print,smoothstep(.40,.58,waves.r));
  waterInk=stitchAt(waterInk,mix(cut,vec3f(.93),smoothstep(.66,.70,waves.g)*.8),i.w,rent);
 }
 let foam=smoothstep(.71,.81,waves.g*.71+i.tint.a*.29);
 let c0=air(mix(waterInk,pal.c0.rgb,foam*.81),i.w);
 let delta=i.w-frame.eye.xyz;
 let reach=length(delta);
 if(reach<=310.){return vec4f(c0,1.);}
 // The open sea meets the same low sky as the horizon shader.
 let sun=pow(max(dot(delta/reach,frame.sun.xyz)*.5+.5,0.),5.);
 let horizon=mix(pal.s1.rgb,frame.fog.rgb*1.04+frame.key.rgb*sun*.3,.92);
 return vec4f(mix(c0,horizon,smoothstep(310.,1200.,reach)*here),1.);
}
struct Twig{@builtin(position) pos:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,@location(2) leaf:vec4f,@location(3) @interpolate(flat) kind:u32}
struct Sprig{@location(0) root:vec4f,@location(1) form:vec4f}
fn twigAt(b:Sprig,i:u32,sway:vec3f)->Twig{
 let grade=i/100u;let j=i%100u;let count=array<u32,3>(13u,7u,3u)[grade];let m=j/6u;let c=array<u32,6>(0u,1u,2u,0u,2u,3u)[j%6u];
 let kind=u32(b.form.z);let hue=fract(b.form.z);
 let len=array<f32,6>(.44,.50,.42,.30,.26,.24)[kind];let fat=array<f32,6>(.27,.15,.075,.24,.30,.26)[kind];let open=array<f32,6>(1.0,1.25,.75,.8,1.2,.9)[kind];let sag=array<f32,6>(.35,.75,.22,-.12,.05,-.05)[kind];
 let axis=vec3f(sin(b.form.x)*cos(b.form.y),sin(b.form.y),cos(b.form.x)*cos(b.form.y));
 let side=normalize(vec3f(axis.z,0.,-axis.x)+vec3f(1e-4,0,0));let up=cross(axis,side)*select(-1.,1.,cross(axis,side).y>0.);
 let t=(f32(m)+.55)/f32(count);let last=m==count-1u;let hand=select(-1.,1.,(m&1u)==1u);let r=fract(sin(b.form.w*91.7+f32(m)*7.3)*437.5);
 let stem=(b.root.xyz+land.origin.xyz)+(axis*t+vec3f(0,-1,0)*sag*t*t)*b.root.w+sway*t*t*b.root.w;
 let along=normalize(axis-vec3f(0,1,0)*sag*2.*t);
 let turn=select(open*(.85+.3*r),0.,last);
 var prof=1.;if(kind==1u){prof=1.18*(1.-t)+.14;}else if(kind==0u){prof=.75+.5*r;}else if(kind==2u){prof=1.05-.5*t;}
 let L=b.root.w*len*prof*array<f32,3>(1.,1.35,2.1)[grade];
 let dir=normalize(along*cos(turn)+side*hand*sin(turn)+up*(.25-.5*r)*.6);
 let flat0=normalize(cross(dir,up+vec3f(.01,0,0)));let nn=normalize(cross(flat0,dir));let face=nn*select(-1.,1.,nn.y>0.);
 var p=stem;var v=vec2f(0.);var bend=0.;
 if(c==1u){p+=dir*L*.42+flat0*L*fat+face*L*.07;v=vec2f(1.,.42);bend=.5;}
 if(c==2u){p+=dir*L-vec3f(0,1,0)*L*.16;v=vec2f(0.,1.);}
 if(c==3u){p+=dir*L*.42-flat0*L*fat+face*L*.07;v=vec2f(1.,.42);bend=-.5;}
 let n=normalize(face-flat0*bend*select(-1.,1.,j%6u<3u)*.0+vec3f(0,.5,0));
 return Twig(frame.viewProj*vec4f(p,1.),p,n,vec4f(v,hue,t),kind+select(0u,8u,j%6u>2u));
}
// Crowns are not solids. A branch crossing the fighter's line of sight
// shrinks at its own root. Its original shape still casts a shadow.
fn clearing(p:vec3f)->f32{
 if(p.y<frame.me.y+2.2){return 1.;}
 var k=1.;let v=p-frame.eye.xyz;let l=length(v);let ray=v/max(l,.01);
 for(var j=0;j<2;j++){
  let to=select(frame.me.xyz,frame.foe.xyz,j==1)+vec3f(0.,.9,0.)-frame.eye.xyz;
  k*=mix(1.,max(smoothstep(1.2,2.,length(cross(to,ray))),smoothstep(0.,.8,l-length(to))),select(1.,frame.foe.w,j==1));
 }
 return k;
}
@vertex fn twig(b:Sprig,@builtin(vertex_index) i:u32)->Twig{
 let t=frame.eye.w;let g=sin(t*1.3+b.root.x*.3+b.root.z*.2)*.5+sin(t*2.9+b.root.x*.9+b.form.w*6.)*.3;
 var branch=b;let root=b.root.xyz+land.origin.xyz;branch.root.w*=clearing(root);
 var grade=0u;
 if(i<200u){let d=distance(root,frame.eye.xyz)+7.*fract(b.form.w*61.7);grade=max(i/100u,select(select(0u,1u,d>12.),2u,d>34.));}
 else{grade=2u;}
 let j=i%100u;if(j>=array<u32,3>(78u,42u,18u)[grade]){var none:Twig;none.pos=nowhere(i);return none;}
 return twigAt(branch,grade*100u+j,vec3f(land.wind.x,0.,land.wind.y)*land.wind.z*(.10+.10*g));
}
@vertex fn twigShade(b:Sprig,@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return frame.lightVP*vec4f(twigAt(b,i,vec3f(0.)).w,1.);}
// ---
struct Blade{@location(0) root:vec4f,@location(1) form:vec4f}
@vertex fn sward(b:Blade,@builtin(vertex_index) i:u32)->Vein{
 let d=distance((b.root.xyz+land.origin.xyz),frame.eye.xyz);
 // fewer and broader with distance, each shrinking away before it is left out
 let keep=clamp(1.25-d/land.wind.w,.10,1.);let seed=fract(b.form.w);let rank=fract(b.form.w*61.7);
 let grow=smoothstep(rank-.06,rank,keep)*step(.0001,b.root.w)*(1.-smoothstep(85.,128.,d));
 if(grow<=0.){return Vein(vec4f(2,2,2,1),vec3f(0),vec3f(0),vec4f(0),vec3f(1));}
 // eleven corners near, seven, then five far away
 let grade=i/100u;let j=i%100u;let last=array<u32,3>(6u,10u,4u)[grade];let y=f32(j/2u)/f32(last/2u);
 let l=select(vec2f((f32(j&1u)*2.-1.)*(1.-.62*y*y),y),vec2f(0.,1.),j==last);
 let t=frame.eye.w;let a=b.root+vec4f(land.origin.xyz,0.);let wide=1./sqrt(keep);
 let gust=sin(t*1.6+a.x*.35+a.z*.27)*.5+sin(t*3.3+a.x*.8+b.form.w*6.)*.2+(noise4(a.xz*.6-land.wind.xy*t*1.7).r-.5)*1.1;
 let bend=vec2f(cos(b.form.x),sin(b.form.x))*b.form.y+land.wind.xy*(min(.85,land.wind.z*.85)*(1.+.45*gust));
 let side=normalize(cross(vec3f(0,1,0),frame.eye.xyz-a.xyz)+vec3f(-bend.y,0.,bend.x)*.35);
 let h=a.w*grow;let k=min(1.,length(bend)*.5);
 let w=a.xyz+side*(b.form.z*wide*l.x)+vec3f(bend.x*(.35+.65*l.y),1.05-.30*l.y*k,bend.y*(.35+.65*l.y))*l.y*h*(1.-.16*k);
 let n=normalize(vec3f(-bend.x*.4,1.,-bend.y*.4));
 let hue=noise4(a.xz*.33).r;
 return Vein(frame.viewProj*vec4f(w,1.),w,n,vec4f(l,0.,seed),mix(vec3f(1.),land.sea.yzw,.45+.9*hue));
}
@fragment fn twigPaint(a:Twig)->@location(0) vec4f{
 takeSide(a.w);
 if(takeFar(a.w)){
  return distant(plainLeaf(a),a.w,a.n,a.w.xz);
 }

 let kind=a.kind&7u;let hue=a.leaf.z;let d=distance(a.w,frame.eye.xyz);
 var g0=vec3f(.173,.275,.196);var g1=vec3f(.392,.533,.235);var g2=vec3f(.824,.8,.384);
 if(kind==2u){g0=vec3f(.12,.20,.19);g1=vec3f(.24,.37,.25);g2=vec3f(.52,.60,.36);}
 if(kind==3u){g0=vec3f(.42,.10,.08);g1=vec3f(.86,.26,.11);g2=vec3f(1.,.58,.27);}
 if(kind==5u){g0=vec3f(.27,.24,.17);g1=vec3f(.50,.42,.24);g2=mix(vec3f(.80,.60,.64),vec3f(.90,.76,.46),step(.62,hue));}
 let s=sunlight(a.w+vec3f(0,.04,0),a.n);let bl=noise4(a.w.xz*4.+a.w.y*3.).r;
 let y=a.leaf.y;let x=a.leaf.x;
 var c=mix(g0,g1,smoothstep(.05,.55,y*.55+hue*.75+(bl-.5)*.35));
 c=mix(c,mix(g1*1.3,g2,.6),smoothstep(.45,1.05,y*.45+hue*.6+a.leaf.w*.25)*(.2+.8*s));
 if((kind==0u||kind==1u)&&hue>.93){c=mix(vec3f(.91,.26,.11),vec3f(1.,.63,.29),y);}
 c*=select(1.,.80,a.kind>7u);
 c*=mix(frame.shade.rgb*1.45+.02,frame.key.rgb,s*(.35+.65*smoothstep(-.1,.7,dot(a.n,frame.sun.xyz))));
 c+=g2*frame.key.rgb*pow(max(0.,dot(normalize(a.w-frame.eye.xyz),frame.sun.xyz)),3.)*s*.35;
 // the pen round each leaf and its rib, while a leaf is wide enough to carry it
 let px=fwidth(x)+1e-4;let edge=min(y-.42*x,1.-y-.58*x)*1.3;
 let near=1.-smoothstep(9.,24.,d);
 c=mix(c,pal.line.rgb,(1.-smoothstep(.045,.045+px,edge))*.82*near);
 c=mix(c,g0*.7,(1.-smoothstep(.03,.03+px,x))*.6*near);
 if(rent<9.){c=stitchAt(c,gardenNight(c*mix(1.,.59,frame.mode.z),a.w,kind==3u),a.w,rent);}
 return vec4f(air(c,a.w),1.);
}
struct Puff{@builtin(position) pos:vec4f,@location(0) uv:vec2f,@location(1) w:vec3f,@location(2) k:vec2f}
@vertex fn sprayCard(@location(0) at:vec4f,@builtin(vertex_index) v:u32,@builtin(instance_index) j:u32)->Puff{
 let uv=vec2f(f32(v&1u),f32(v>>1u))*2.-1.;let t=frame.eye.w;let k=fract(t*(.05+.05*fract(at.w*7.))+fract(at.w*13.7));
 let r=at.w*(.55+.75*k);let w=at.xyz+land.origin.xyz+vec3f(land.wind.x*k*r*.8,r*(.25+.8*k),land.wind.y*k*r*.8);
 let rx=normalize(vec3f(frame.viewProj[0].x,0.,frame.viewProj[2].x));
 let q=w+rx*uv.x*r*1.5+vec3f(0.,uv.y*r,0.);
 return Puff(frame.viewProj*vec4f(q,1.),uv,q,vec2f(k,f32(j)));
}
@fragment fn sprayPaint(i:Puff)->@location(0) vec4f{
 takeSide(i.w);
 let q=i.uv;let t=frame.eye.w;
 let d=length(q)+(noise4(q*4.2+i.k.y*13.+t*.21).r-.5)*.62+(noise4(q*11.+i.k.y*7.).g-.5)*.26;
 let env=smoothstep(0.,.18,i.k.x)*(1.-smoothstep(.45,1.,i.k.x));
 let c=mix(frame.fog.rgb*.92,vec3f(.90,.90,.89),smoothstep(-.5,.6,q.y+.3*q.x));
 return vec4f(air(c,i.w),env*(.42*(1.-smoothstep(.50,.62,d))+.24*(1.-smoothstep(.1,.95,d))));
}
@vertex fn landPen(@location(0) start:vec3f,@location(1) finish:vec3f,@location(2) n1:vec3f,@location(3) n2:vec3f,@location(4) seed:vec2f,@builtin(vertex_index) ix:u32)->Line{
 let a=start+land.origin.xyz;let b=finish+land.origin.xyz;
 let look=frame.eye.xyz-(a+b)*.5;
 let f1=dot(n1,look)>0.;
 let f2=dot(n2,look)>0.;
 if(!f1&&!f2){return Line(vec4f(2,2,2,1),a,vec3f(0.));}
 let len=length(b-a);
 let dir=(b-a)/len;
 let over=select(min(.035,len*.06),min(.085,len*.113),frame.edition.y>1.);
 let x=mix(-over,len+over,select(f32(ix/2u)/8.,f32((ix-18u)/2u)/3.,ix>=18u));
 let p=a+dir*x;
 let D=length(frame.eye.xyz-p);
 let house=seed.x<0.;
 let q=p+(frame.eye.xyz-p)/D*select(.012+.0035*D,.016+.00021*D,house);
 var P=frame.viewProj*vec4f(q,1.);
 let Q=frame.viewProj*vec4f(q+dir*.02*D,1.);
 let s=(Q.xy/Q.w-P.xy/P.w)*frame.screen.xy;
 let pr=vec2f(-s.y,s.x)/max(.0001,length(s));
 let end=min(x+over,len+over-x)/max(over*3.,.02*D);
 let rand=noise4(vec2f(x*3.96+seed.x*17.,seed.x*5.3)).r;
 var width=select(1.25,5.25,frame.edition.y>1.)*frame.screen.z*seed.y*select(.62,1.25,f1!=f2)*clamp(6.5/D,.42,1.7)*(.44+1.12*rand)*mix(.25,1.,smoothstep(0.,1.,end));
 var off=(noise4(vec2f(x*2.7+93.+seed.x*17.,seed.x*5.3)).r-.5)*1.52*frame.screen.z*clamp(6./D,.3,1.3);
 // A long roof keeps its line across the lagoon. Anchor the hand to the
 // edge, not the camera. The ends taper over centimetres, not whole metres.
 if(house){
  let swell=.66+.62*rand;
  let tip=.75+.25*smoothstep(0.,.26,min(x+over,len+over-x));
  let nib=select(.79,1.56,frame.edition.y>1.)*seed.y*frame.screen.z;
  width=nib*select(.66,1.,f1!=f2)*swell*tip*(1.+.32*(1.-smoothstep(20.,96.,D)));
  off*=1.43;
 }
 let t=(f32(ix%2u)*2.-1.)*(width*.5+.75);
 P=vec4f(P.xy+pr*(off+t)*2./frame.screen.xy*P.w,P.zw);
 return Line(P,p,vec3f(t,width*.5,select(select(.32+.54*rand,.98,f1!=f2),5.,house)));
}
// A 8×8 torus of 4 m terrain stamps. The slot is a pure function of
// the world coordinate; tags prevent old light leaking after eviction.
struct Stamp{origin:vec4f}
@group(2) @binding(2) var<uniform> stampArea:Stamp;
struct TilePoint {
 @builtin(position) clip:vec4f,
 @location(0) w:vec3f,@location(1) n:vec3f
}
fn stonePoint(w:vec3f,n:vec3f)->TilePoint{
 let uv=(w.xz-stampArea.origin.xy)/4.;
 let clip=vec4f((uv*2.-1.)*vec2f(1,-1),.5-(w.y-stampArea.origin.z)/128.,1.);
 return TilePoint(clip,w,n);
}
@vertex fn terrainPoint(i:Corner)->TilePoint{return stonePoint(i.p+land.origin.xyz,normalize(i.normal.xyz));}
@vertex fn blockPoint(@location(0) p:vec3f,@location(1) n:vec3f,@builtin(instance_index) index:u32)->TilePoint{
 let h=instance(index);
 return stonePoint(animateBody(h,p),normal(h,n));
}
fn tag(tile:vec2f)->f32{
 let ij=vec2u(vec2i(tile));
 return f32(1u+((ij.x*37u+ij.y*167u)%251u))/255.;
}
@fragment fn settlePlace(i:TilePoint)->@location(0) vec4f{
 let n=normalize(i.n);
 if(n.y<.38){discard;}
 let visibility=filteredSun(i.w,n);
 let h=fract(i.w.y/16.);
 return vec4f(visibility,contact(i.w,n),h,tag(stampArea.origin.xy*.25));
}
fn settled(w:vec3f,n:vec3f)->vec4f{
 if(n.y<.4){return vec4f(sunlight(w,n),1.,0.,0.);}
 let tile=floor(w.xz*.25);
 let slot=tile-8.*floor(tile*.125);
 let uv=(slot+clamp(fract(w.xz*.25),vec2f(.5/192.),vec2f(1.-.5/192.)))*.125;
 let field=textureSampleLevel(lightSheet,edgeSampler,uv,0.);
 let h=abs(fract(w.y/16.-field.z+.5)-.5);
 if(h>.012||abs(tag(tile)-field.w)>.0019){return vec4f(sunlight(w,n),1.,0.,0.);}
 if(field.r==0.){return field;}
 return vec4f(min(field.r,openSky(w,n)),field.g,0.,0.);
}


// Thin cut flecks advect in a wrapping volume; never slide with the eye.
// They share the paper/rain fragment, depth and the near sun shadow.
@vertex fn dustVertex(@builtin(instance_index) index:u32,@builtin(vertex_index)i:u32)->Vein{
 let a=textureLoad(coreNoise,vec2i(i32(index%256u),i32(index/256u)+18),0);
 let t=frame.eye.w;
 let span=vec3f(12.,5.,12.);
 let p=a.xyz*span+vec3f(.24*t+sin(2.*a.w+t*.73)*.19,cos(18.*a.x+t*.57)*.22-.045*t,.083*t);
 let w=p+span*round((frame.eye.xyz-p)/span);
 let q=vec2f(f32(i&1u),f32(i>>1u))*2.-1.;
 let az=a.z*21.+t*(.42+.9*a.w);
 let unit=vec2f(cos(az),sin(az));
 // A sunlit fleck opens and closes as the face turns. Keep the same
 // trajectory and shade volume through dusk; thin out the extra dust.
 let daylight=1.-frame.mode.z;
 let glint=.5+.5*cos(az*2.+7.*a.y);
 let wing=(q.x*unit+q.y*vec2f(-unit.y,unit.x)*1.87)*(.0014+a.w*.0042)*(1.+daylight*(.21+.32*glint));
 let clip=frame.viewProj*vec4f(w,1.);
 let extent=abs(w-frame.eye.xyz)/span;
 let fade=(1.-smoothstep(.36,.49,max(extent.x,max(extent.y,extent.z))))*smoothstep(.55,2.,clip.w);
 let share=select(1.,daylight,index>=396u);
 let amount=fade*frame.shift.w*share*(.14+.52*a.z+daylight*(.10+.47*glint));
 return Vein(vec4f(clip.xy+wing*vec2f(frame.screen.y/frame.screen.x,1.)*frame.viewProj[1].y,clip.zw),w,vec3f(0.,0.,amount),vec4f(q,0.,0.),vec3f(1.));
}

// A second tier for the road beyond the twelve near actors. One instanced
// mesh, no rig, paint sheets or skinning. Coordinates are world metres.
// Seven tapered octagonal courses: hood, mantle, hem, two arms, two boots.
struct Walker { @location(0) at:vec4f, @location(1) gait:vec4f }
struct FarInk {
 @builtin(position) pos:vec4f,@location(0) w:vec3f,
 @location(1) n:vec3f,@location(2) dye:vec3f
}
fn walkPoint(a:Walker,id:u32)->FarInk{
 let piece=id/48u;
 let corner=array<u32,6>(0u,2u,1u,1u,2u,3u)[id%6u];
 let top=f32(corner&1u);let i=(id/6u+(corner>>1u))&7u;
 let az=f32(i)*.7853981634;
 let enemy=a.gait.x>.5;
 let side=select(-1.,1.,(piece&1u)==0u);
 let gait=a.gait.z;let swing=sin(a.gait.y)*gait;
 let up=abs(cos(a.gait.y))*.046*gait;
 let coat=select(vec3f(.79,.18,.054),vec3f(.23,.18,.22),enemy);
 let shade=vec3f(.087,.055,.107);
 var dye=coat;var radius=vec2f(.149,.15);var p=vec3f(0.,1.48+top*.23,0.);
 if(piece==0u){radius*=1.-top*.96;dye=select(shade,coat,enemy||(i>1u&&i<7u));}
 else if(piece==1u){radius=vec2f(.20,.149)+vec2f(.096,.037)*top;p.y=.88+.6*top;}
 else if(piece==2u){
  radius=vec2f(.31,.255)*(1.-top*.31);p.y=.49+.46*top;p.z=-(1.-top)*(.084+.13*gait);
  dye*=select(.72,.48,enemy);
 }else if(piece<5u){
  p=vec3f(side*(.29-.038*top),.77+.63*top,-side*swing*.26*(1.-top));
  radius=vec2f(.052+.042*top);dye=mix(shade,coat,.62*top);
 }else{
  p=vec3f(side*.113,top*.82+(1.-top)*.14*max(0.,swing*side),side*swing*.29*(1.-top));
  radius=vec2f(.075,.104);dye=shade;
 }
 let ring=vec2f(sin(az),cos(az));
 p+=vec3f(radius.x*ring.x,up*min(1.,p.y*2.),radius.y*ring.y);
 let turn=mat2x2f(cos(a.at.w),-sin(a.at.w),sin(a.at.w),cos(a.at.w));
 let pos=turn*p.xz;let norm=turn*ring;
 let w=a.at.xyz+vec3f(pos.x,p.y,pos.y)*a.gait.w;
 let n=normalize(vec3f(norm.x,.29,norm.y));
 return FarInk(frame.viewProj*vec4f(w,1.),w,n,dye);
}
@vertex fn walkers(a:Walker,@builtin(vertex_index) id:u32)->FarInk{return walkPoint(a,id);}
@vertex fn walkerShade(a:Walker,@builtin(vertex_index) id:u32)->@builtin(position) vec4f{
 return frame.lightVP*vec4f(walkPoint(a,id).w,1.);
}
@fragment fn walkerInk(i:FarInk)->@location(0) vec4f{
 takeSide(i.w);
 let n=normalize(i.n);
 let s=sunlight(i.w,n)*smoothstep(-.05,.34,dot(n,frame.sun.xyz));
 let edge=smoothstep(.15,.43,abs(dot(n,normalize(i.w-frame.eye.xyz))));
 let pigment=i.dye*mix(frame.shade.rgb,frame.key.rgb,s);
 let c=mix(pal.line.rgb,pigment,edge);
 let k=mix(pal.line.rgb,i.dye,edge*select(.04,.84,i.dye.r>.47));
 return vec4f(air(stitch(c,k,i.w),i.w),1.);
}
