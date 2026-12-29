enable f16; diagnostic(off, derivative_uniformity);
override clearSky:bool=false;
override paintOnly:bool=false;
override inkOnly:bool=false;
override family:u32=0u; // what timber is given: 0 anything, 1 neither leaves nor cloth, 2 leaves, 3 cloth
struct Frame {
 viewProj:mat4x4f, lightVP:mat4x4f, invVP:mat4x4f,
 eye:vec4f,screen:vec4f,mode:vec4f,sun:vec4f,key:vec4f,shade:vec4f,deep:vec4f,fog:vec4f,me:vec4f,
 lamps:array<vec4f,8>,lampRGB:array<vec4f,8>,edition:vec4f,shift:vec4f,focal:vec4f,dye:array<vec4f,12>,open:array<vec4f,8>,foe:vec4f,soleL:vec4f,soleR:vec4f,farA:vec4f,farB:vec4f,zone:vec4f,ebb:vec4f,faces:array<vec4f,4>,heavy:array<vec4f,2>,bolt:vec4f,wind:vec4f,cage:array<vec4f,2>,
 farLightVP:mat4x4f
}
@group(0) @binding(0) var<uniform> frame:Frame;

struct Palette{
  s0:vec4f,s1:vec4f,s2:vec4f,c0:vec4f,c1:vec4f,line:vec4f,
  lit:vec4f,mid:vec4f,dark:vec4f,bounce:vec4f,mist:vec4f,
  waterLow:vec4f,waterMid:vec4f,waterHigh:vec4f,foam:vec4f,foliage:vec4f,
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
fn lum(c:vec3f)->f32{return dot(c,vec3f(.30,.56,.14));}
fn whole()->bool{return frame.mode.x>=1.&&frame.zone.z<=0.&&frame.ebb.w<=0.;}
fn unitAt(w:vec3f)->f32{return clamp(distance(frame.eye.xyz,w)/7.,.35,14.);}
fn lies(w:vec3f)->f32{
 if(seen){return kept;}
 seen=true;let unit=unitAt(w);
 let R=frame.zone.z;let dying=frame.zone.w<0.;var ground=9.; // he is dead: ink only where both still lie
 if(R>0.&&dome<0.){
  let v=w.xz-frame.zone.xy;let r=length(v);let play=min(1.4,.05+.28*R);let band=max(0.,frame.zone.w);var g=r-R;
  // The noise moves the rim by 1.1 play at most, and nothing is drawn .65 beside it.
  if(g< -play*1.1-unit*.65){ground=-9.;kept=-9.;if(!dying){wet=0.;return kept;}}
  else if(g<play*1.1+unit*.65+band*1.5){let p=w.xz*.50+w.y*vec2f(.31,.23)+17.3;g+=play*((noise4(p).r-.5)*1.35+(noise4(p*3.7).g-.5)*.62+(noise4(p*13.).b-.5)*.18);kept=g/unit;ground=kept;
    if(band>.02){let q=w.xz+w.y*vec2f(.71,-.53);wet=smoothstep(0.,1.,g/band+(noise4(q*2.4).r-.5)*.5+(noise4(q*.62+9.).b-.5)*.4);}}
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
// Everything about the rim is worked out here, once and first: which side this
// pixel lies on, how far from the rim, and four shares for stitchAt(). What
// follows then needs no more of it than those few numbers, and stays cheap.
var<private> here:f32=1.;     // 1 paint, 0 ink
var<private> rent:f32=9.;
var<private> day:f32=0.;
const KEY=vec3f(1.0000,0.9569,0.8627);const SHADE=vec3f(0.4980,0.4667,0.5882);const DEEP=vec3f(0.1647,0.1412,0.2510);
fn sunlit()->vec3f{if(paintOnly){return frame.key.rgb;}return mix(frame.key.rgb,KEY,day);}
fn shaded()->vec3f{if(paintOnly){return frame.shade.rgb;}return mix(frame.shade.rgb,SHADE,day);}
fn deepest()->vec3f{if(paintOnly){return frame.deep.rgb;}return mix(frame.deep.rgb,DEEP,day);}
fn hour()->f32{if(paintOnly){return select(frame.mode.z,0.,clearSky);}return select(mix(frame.mode.z,0.,day),0.,clearSky);}     // how far from the rim, under 0 ink
var<private> ripped:bool=false;
var<private> back:f32=1.;     // how much colour is back behind a drying rim
var<private> tear:vec4f=vec4f(0.,1.,1.,0.); // black lip, paint side, past the white lip, peel
fn rip(w:vec3f){
 if(ripped){return;}ripped=true;
 if(whole()){return;}
 let there=lies(w);let dry=(frame.ebb.w>0.||frame.zone.w>0.)&&wet<1.;let style=frame.mode.x;
 var cut=9.;var q=vec2f(0.);
 if(style<=0.){cut=-9.;}else if(style<1.&&there>-.6){q=cutCoords(w);cut=cutField(q)*strike[3].w;}
 let g=min(there,cut);let slope=fwidth(g)*.61;
 back=select(1.,wet,dry);here=select(0.,back,g>0.);rent=select(g,min(g,.0299),dry);day=select(1.-back,1.,g<0.);
 if(g>.63){return;}
 tear=vec4f(0.);if(g<-.6){return;}
 let ground=there<cut;let mine=strike[3].w<0.;
 var aa=clamp(slope,.002,.023);var small=q*vec2f(16.,21.);var wide=q*1.93;var deep=1.;
 if(ground){
  q=w.xz+w.y*vec2f(.7,.45);aa=clamp(slope,.002,.09);wide=q*1.1;
  small=q*vec2f(11.,14.)/exp2(floor(log2(max(1.,unitAt(w)))));
 }else{deep=smoothstep(0.,.09,select(style,1.-style,mine));}
 let lip=(.037+.22*pow(noise4(wide+31.).b,2.))*deep;let grit=noise4(small+72.).g;let rim=lip+max(0.,grit-.69)*.86;
 tear=vec4f(smoothstep(-rim-aa,-rim+aa,g)*smoothstep(-lip-.22-aa,-lip-.22+aa,g),smoothstep(-aa,aa,g),smoothstep(.018-aa,.018+aa,g),0.);
 if(!ground){
  if(mine){tear.z=max(tear.z,step(aa,g));}
  else{tear.w=smoothstep(.04,.16,g)*(1.-smoothstep(.19,.34,g))*smoothstep(.77,.91,grit);}
 }
}
fn stitchAt(colour:vec3f,ink:vec3f)->vec3f{
 if(inkOnly){return ink;}if(paintOnly||clearSky){return colour;}
 let paint=mix(vec3f(1.,.959,.86),mix(mix(ink,colour,back),vec3f(1.,.945,.84),tear.w),tear.z);
 return mix(mix(ink,vec3f(.015,.011,.028),tear.x),paint,tear.y);
}
fn stitch(colour:vec3f,ink:vec3f,world:vec3f)->vec3f{
 if(paintOnly||clearSky){return colour;}if(inkOnly){return ink;}
 rip(world);return stitchAt(colour,ink);
}
const FAR0=115.;const FAR1=150.;const FARTOP=.62;const FARKNEE=.15;const FARREACH=.83;const FARSPAN=2.12655;
@group(0) @binding(17) var distances:texture_2d_array<f32>;
// What the painted distance holds for this pixel, and how sure it is (a).
var<private> drawn:vec4f;
fn stepOf(d:f32)->f32{return sqrt(100./max(d,100.));}
fn faceOf(d:vec3f)->u32{let a=abs(d);if(a.x>a.z){return select(3u,1u,d.x>0.);}return select(2u,0u,d.z>=0.);}
fn faceAt(f:u32)->vec4f{if(f==0u){return frame.faces[0];}if(f==1u){return frame.faces[1];}if(f==2u){return frame.faces[2];}return frame.faces[3];}
// Under 0: this quarter does not reach that far round.
fn farTap(w:vec3f,at:vec4f,face:u32)->vec4f{
 if(at.w<0.){return vec4f(0.);}
 let d=w-at.xyz;var r=vec2f(-d.x,d.z);
 if(face==1u){r=vec2f(d.z,d.x);}else if(face==2u){r=vec2f(d.x,-d.z);}else if(face==3u){r=vec2f(-d.z,-d.x);}
 if(r.y<=0.){return vec4f(-1.);}
 let across=atan(r.x/r.y)/FARREACH;if(abs(across)>.999){return vec4f(-1.);}
 let q=-d.y/r.y;let t=abs(q)/FARKNEE;let down=sign(q)*log(t+sqrt(t*t+1.))/FARSPAN;
 if(abs(down)>.998){return vec4f(0.);}
 let dots=vec2f(across,down)*.5*vec2f(textureDimensions(distances));let torn=(noise4(dots*2.3).rg+noise4(dots*.83+37.).ba-1.)*1.5*smoothstep(1.3,2.2,farDot(w-frame.eye.xyz));
 let sheet=vec2f(textureDimensions(distances));let layer=i32(at.w);
 var c=textureSampleLevel(distances,edgeSampler,(dots+torn)/sheet+.5,layer,0.);
 let pull=length(torn);
 if(pull>.02){
  let way=torn/pull*1.8;let own=textureSampleLevel(distances,edgeSampler,dots/sheet+.5,layer,0.);
  let sides=max(lum(textureSampleLevel(distances,edgeSampler,(dots+way)/sheet+.5,layer,0.).rgb),lum(textureSampleLevel(distances,edgeSampler,(dots-way)/sheet+.5,layer,0.).rgb));
  let thin=.65*smoothstep(.03,.14,max(lum(c.rgb),lum(own.rgb))-sides);
  if(thin>0.){c=textureSampleLevel(distances,edgeSampler,(dots+torn*(1.-thin))/sheet+.5,layer,0.);}
 }
 // The picture speaks only for the thing it saw there.
 return vec4f(c.rgb,1.-smoothstep(.035,.07,abs(c.a-stepOf(length(d)))));
}
// How many pixels one dot of the painted distance covers here: it is fine at the horizon and coarse far below it,
// so from a tower, a glide or through a long lens the thing itself is painted instead.
fn farDot(v:vec3f)->f32{
 let q=abs(v.y)/max(abs(v.x),abs(v.z));
 let lens=.5*frame.screen.y*length(vec3f(frame.viewProj[0].y,frame.viewProj[1].y,frame.viewProj[2].y));
 return lens*max(.001,.00648*sqrt(q*q+FARKNEE*FARKNEE)/(1.+q*q));
}
// True beyond the middle: the pixel is the picture, and distant() fills gaps.
fn takeFar(w:vec3f)->bool{
 let d=distance(w,frame.eye.xyz);drawn=vec4f(0.);
 if(d<FAR0||frame.farB.z<=0.){return false;}
 let coarse=smoothstep(3.,4.,farDot(w-frame.eye.xyz));if(coarse>=1.){return false;}
 var face=faceOf(w-frame.eye.xyz);let at=faceAt(face);
 var a=farTap(w,at,face);
 if(a.a<0.){face=faceOf(w-at.xyz);a=max(farTap(w,faceAt(face),face),vec4f(0.));}
 let t=frame.farB.y;
 if(t>0.&&u32(frame.farB.x)==face){
  let b=max(farTap(w,frame.farA,face),vec4f(0.));let sum=a.a*(1.-t)+b.a*t;
  if(sum>.001){a=vec4f((a.rgb*a.a*(1.-t)+b.rgb*b.a*t)/sum,min(1.,sum));}else{a=vec4f(0.);}
 }
 a.a*=1.-coarse;drawn=a;
 return d>FAR1&&coarse<=0.;
}
fn distant(albedo:vec3f,w:vec3f,n:vec3f,uv:vec2f)->vec4f{
 let d=distance(w,frame.eye.xyz);var c=drawn.rgb;
 if(drawn.a<1.){c=mix(farPaint(albedo,w,n,uv,d),c,drawn.a);}
 if(paintOnly){return vec4f(c,1.);}
 return vec4f(murky(mix(farInk(c),c,here),d,here),1.);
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

// END far hand
fn takeSide(w:vec3f){
 if(paintOnly||clearSky){return;}
 if(inkOnly){here=0.;rent=-9.;day=1.;return;}
 rip(w);
}
// How far inside the opening a point of the glass lies. Most of the glass is
// far from the rim and leaves after no noise, or after one look at it.
fn cutField(q0:vec2f)->f32{
 let mine=strike[3].w<0.;let s=select(frame.mode.x,1.-frame.mode.x,mine);let more=select(.37,0.,mine);
 let q=mat2x2f(.825,.565,-.565,.825)*(q0+vec2f(.01,1.));let r=abs(q.y);let d=q.x;
 let run=smoothstep(.04,1.,(s*44.-r)/(.72+s*8.));
 let w=s*(2.44+4.18*s*s+32.*pow(s,18.))*mix(.91,1.09,smoothstep(-.075,.075,d))*run;
 let play=min(.64+.07*r,w*.60);var g=w-abs(d)-.018-(1.-run)*1.84;
 if(g>play+.82){return 3.;}if(g<-play-.82){return -3.;}
 let track=vec2f(q.y*.91,log(r+.6)*2.1)+select(9.7,0.,d>0.)+17.3;
 g+=play*(noise4(track).r-.5)*1.35;
 if(g>play*.5+.82){return 3.;}if(g<-play*.5-.82){return -3.;}
 let mid=noise4(track*3.7);g+=play*((mid.g-.5)*.9+(noise4(track*13.+d*.02).b-.5)*.45);
 if(g>.82){return 3.;}if(g<-.82){return -3.;}
 let open=smoothstep(0.,.087,s);
 g+=((noise4(q*vec2f(3.1,.34)+7.).r-.5)*.49+(noise4(q*3.+40.).g-.5)*.22)*open;
 if(!mine){let fleck=noise4(q*7.5+90.).b;g+=more*(1.-smoothstep(.2,.5,abs(g)))*(smoothstep(.76,.94,fleck)-1.+smoothstep(.06,.21,fleck))*open;}
 return g;
}
fn cutCoords(world:vec3f)->vec2f{
 let ray=strike*vec4f(world,1.);
 return ray.xy*7./max(.7,-ray.z);
}
@group(0) @binding(7) var clouds:texture_2d<f32>;
@group(0) @binding(9) var glass:texture_2d<f32>;
@group(0) @binding(10) var<uniform> pal:Palette;
struct Body { x:vec4f, y:vec4f, z:vec4f, o:vec4f, tint:vec4f }
struct Pose { x:vec4f, y:vec4f, z:vec4f }
struct Edge { a:vec4f,b:vec4f,u:vec4f,v:vec4f }
// All forms share one vertex book. An instanced draw has no high bits.
// For a combined draw, keep the lamp face and pick the row in the high half.
@group(1) @binding(6) var<storage,read> bookOfForms:array<vec4f>;
fn pieceNumber(point:u32,row:u32)->u32{
 let hi=point>>16u;
 return select(row,(row&0xffc00000u)|(hi-1u),hi!=0u);
}
@group(1) @binding(0) var<storage,read> original:array<Body>;
@group(1) @binding(3) var<storage,read> order:array<u32>;
fn placed(j:u32)->Body{if(j>=2097152u){return original[order[j-2097152u]];}return original[j];}
// The one place where a thing opens. Faces, every kind of line, shadow and
// mirror all ask here, so none of them can stay behind. Houses, walls, roofs,
// stairs and ground never open.
fn instance(j:u32)->Body{return shown(placed(j));}
fn shown(body:Body)->Body{
 var h=body;
 // The ship's pennants and funnel plume are moving sheets, not walls.
 // Open the part crossing the line to the player, including the pen pass.
 if(h.y.w>=10. && (h.x.w==44. || h.x.w==6.) && land.origin.x!=0.){
  let to=frame.me.xyz+vec3f(0.,.95,0.)-frame.eye.xyz;
  let p=animateBody(h,vec3f(0.))-frame.eye.xyz;
  let t=clamp(dot(p,to)/max(.001,dot(to,to)),0.,1.);
  let r=.5*length(abs(h.x.xyz)+abs(h.y.xyz)+abs(h.z.xyz));
  let scale=max(.0001,smoothstep(.86,1.22,length(p-to*t)-r));
  h.x=vec4f(h.x.xyz*scale,h.x.w);h.y=vec4f(h.y.xyz*scale,h.y.w);h.z=vec4f(h.z.xyz*scale,h.z.w);
 }
 let kind=u32(h.x.w);
 if(kind==41u||kind==42u||kind==45u){
  let s=clearing(h.o.xyz+land.origin.xyz);h.x=vec4f(h.x.xyz*s,h.x.w);h.y=vec4f(h.y.xyz*s,h.y.w);h.z=vec4f(h.z.xyz*s,h.z.w);
  return h;
 }
 // Flowers, pots and branches can extend well beyond their centres.
 // Make room for the whole object before its nearest face meets the lens.
 let centre=h.o.xyz+land.origin.xyz;
 let delta=centre-frame.eye.xyz;
 if(dot(delta,delta)<25. && loose(h)){
  let radius=.5*length(abs(h.x.xyz)+abs(h.y.xyz)+abs(h.z.xyz));
  let scale=max(.001,smoothstep(.72,2.1,length(delta)-min(radius,2.7)));
  h.x=vec4f(h.x.xyz*scale,h.x.w);h.y=vec4f(h.y.xyz*scale,h.y.w);h.z=vec4f(h.z.xyz*scale,h.z.w);
 }
 if(frame.screen.w>0.){
  let k=gone(centre);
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
 if(fract(h.x.w)==.25||fract(h.x.w)==.75||(k==28u&&h.y.w>=10.)){return true;}
 if(k==49u||k==52u){return true;}
 if(k>=53u&&k<=59u){return false;}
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
@vertex fn swing(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->@builtin(position) vec4f{
 let ix=point&65535u;let index=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;

 return frame.lightVP*vec4f(animateBody(instance(index),p),1.);
}
@vertex fn shade(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->@builtin(position) vec4f{
 let ix=point&65535u;let id=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;

 if(movesBody(instance(id))){return vec4f(2,2,2,1);}
 return frame.lightVP*vec4f(animateBody(instance(id),p),1.);
}
struct Ray {
 @builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,
 @location(2) uv:vec2f,@location(3) @interpolate(flat) dye:vec4f,
 @location(4) lamps:vec3f,@location(5) form:vec3f,@location(6) tread:vec3f,@location(7) @interpolate(flat) wall:f32,@location(8) chart:vec2f,
 @location(9) loc:vec4f,@location(10) near:vec3f,@location(11) @interpolate(flat) size:vec4f,@location(12) @interpolate(flat) own:vec3f,@location(13) @interpolate(flat) axisX:vec4f,@location(14) @interpolate(flat) axisY:vec4f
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
@group(0) @binding(21) var cubeAtlas:texture_depth_2d;
fn settledHeight(w:vec3f)->f32{return w.y-frame.edition.z;}
fn foundation(w:vec3f)->f32{return dot(frame.focal,vec4f(w,1.))/max(.5,frame.focal.y);}
@vertex fn height(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->@builtin(position) vec4f{
 let ix=point&65535u;let index=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;

 let h=instance(index);let w=animateBody(h,p);
 if(movesBody(h)||h.x.w==15.||h.x.w==41.){return vec4f(2,2,2,1);}
 let xz=(w.xz-frame.dye[11].xz)/32.;
 return vec4f(xz.x,-xz.y,.5-settledHeight(w)/16.,1.);
}
@vertex fn terrainHeight(i:Corner)->@builtin(position) vec4f{
 let w=i.p+land.origin.xyz;
 let xz=(w.xz-frame.dye[11].xz)/32.;
 return vec4f(xz.x,-xz.y,.5-settledHeight(w)/16.,1.);
}
fn contact(w:vec3f,n:vec3f)->f32{if(frame.mode.w==1.){return 1.;}
 let p=w+n*.014;
 let xz=p.xz-frame.dye[11].xz;
 if(any(abs(xz)>vec2f(31.95))){return 1.;}
 let y=settledHeight(p);
 if(abs(y)>7.92){return 1.;}
 var ao=0.;
 for(var i=0;i<20;i++){
  let a=f32(i)*2.399963;
  let unit=vec2f(cos(a),sin(a));
  let r=(f32(i)+.5)*.05;
  let reach=.035+r*r*1.85;
  let uv=(xz+unit*reach)/64.+.5;
  let z=16.*(.5-textureGather(occlusion,nearestDepth,clamp(uv,vec2f(.001),vec2f(.999))));
  let f=fract(uv*1024.-.5);
  let dark=smoothstep(vec4f(0.),vec4f(reach*1.73),z-y);
  let blend=mix(mix(dark.w,dark.z,f.x),mix(dark.x,dark.y,f.x),f.y);
  let mask=select(.54*max(0.,dot(unit,n.xz)),1.,n.y>.65);
  ao+=blend*mask;
 }
 return 1.-min(.8,ao*.087)*(1.-smoothstep(26.,31.95,max(abs(xz.x),abs(xz.y))));
}
fn coreLightUV(p:vec3f)->vec3f{
 return (frame.lightVP*vec4f(p,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-.000066);
}
@group(0) @binding(16) var mobile:texture_depth_2d;
@group(0) @binding(19) var farStatic:texture_depth_2d;
fn farSun(w:vec3f,n:vec3f)->f32{
 let nl=max(0.,dot(n,frame.sun.xyz));
 let biasN=mix(.72,.30,nl);
 let p=(frame.farLightVP*vec4f(w+n*biasN,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-.0016);
 let edge=max(abs(p.x-.5),abs(p.y-.5));
 if(edge>.5||p.z<0.||p.z>1.){return 1.;}
 let t=1./1024.;
 let s=(
  textureSampleCompareLevel(farStatic,corePCF,p.xy+vec2f(t,0.),p.z)+
  textureSampleCompareLevel(farStatic,corePCF,p.xy-vec2f(t,0.),p.z)+
  textureSampleCompareLevel(farStatic,corePCF,p.xy+vec2f(0.,t),p.z)+
  textureSampleCompareLevel(farStatic,corePCF,p.xy-vec2f(0.,t),p.z)
 )*.25;
 return mix(s,1.,smoothstep(.40,.49,edge));
}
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
 let high=(1.+2.*f)*.25;
 let a=p.xy-(f+(1.-f)/(3.-2.*f))*.00048828125;
 let b=p.xy+(1.-f+f/(1.+2.*f))*.00048828125;
 let s00=textureSampleCompareLevel(mobile,corePCF,a,depth);
 let s10=textureSampleCompareLevel(mobile,corePCF,vec2f(b.x,a.y),depth);
 let s01=textureSampleCompareLevel(mobile,corePCF,vec2f(a.x,b.y),depth);
 let s11=textureSampleCompareLevel(mobile,corePCF,b,depth);
 let shadow=mix(mix(s00,s10,high.x),mix(s01,s11,high.x),high.y);
 return mix(shadow,level,smoothstep(5.,8.,d));
}
fn sunLift(n:vec3f)->f32{let base=mix(.013,.031,smoothstep(.48,.91,n.y));if(n.y>=.4){return base;}let l=abs((frame.lightVP*vec4f(n,0.)).xyz);return max(base,.821289*(l.x+l.y)-2.72*l.z+.0005);}
fn sunlight(w:vec3f,n:vec3f)->f32{
 let p=coreLightUV(w+n*sunLift(n));
 let edge=max(abs(p.x-.5),abs(p.y-.5));
 if(edge>=.49||p.z<0.||p.z>1.){return farSun(w,n);}
 let shade=textureSampleCompareLevel(coreStatic,corePCF,p.xy,p.z);
 let near=select(min(openSky(w,n),shade),0.,shade==0.);
 let blend=smoothstep(.37,.48,edge);
 if(blend<=0.){return near;}
 return mix(near,farSun(w,n),blend);
}
fn filteredSun(w:vec3f,n:vec3f)->f32{if(frame.mode.w==2.){return 1.;}
 let p=coreLightUV(w+n*sunLift(n));
 let edge=max(abs(p.x-.5),abs(p.y-.5));
 if(edge>=.49||p.z<0.||p.z>1.){return farSun(w,n);}
 var sun=0.;
 let projected=(frame.lightVP*vec4f(n,0.)).xyz;
 let slope=vec2f(-projected.x,projected.y)*.13182/max(.0001,abs(projected.z));
 let arc=frame.sun.w*.73;
 // The first four filter comparisons distinguish fully open or fully
 // blocked patches. Integrate the long penumbra only where needed.
 let radius=.125+arc*2.;
 var gap=0.;var blocks=0.;
 for(var j=0;j<16;j++){
  let h=poisson[j]*radius;
  let at=clamp(p.xy+h/58.,vec2f(.001),vec2f(.999));let f=fract(at*2048.-.5);
  let dz=(p.z-textureGather(coreStatic,nearestDepth,at))*220.;
  let share=vec4f((1.-f.x)*f.y,f.x*f.y,f.x*(1.-f.y),(1.-f.x)*(1.-f.y))*smoothstep(vec4f(0.),vec4f(.02),dz-.005-max(0.,dot(h,slope)));
  blocks+=dot(share,vec4f(1.));gap+=dot(share,dz);
 }
 let penumbra=clamp(gap/max(.05,blocks)*arc,.045,.38);
 let centre=textureSampleCompareLevel(coreStatic,corePCF,p.xy,p.z);
 if(blocks==0.){
   sun=1.;
 }else{
   var coverage=0.;
   for(var i=0;i<4;i++){
    let h=poisson[i*4+3]*penumbra;
    coverage+=textureSampleCompareLevel(coreStatic,corePCF,p.xy+h/58.,p.z-max(0.,dot(h,slope))/220.);
   }
   if(blocks>=15.98&&coverage+centre==0.){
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
 // Smoothly hand off from the 58 m crisp near cascade into the 220 m far cascade without any pop.
 let reach=abs(p.xy-coreLightUV(frame.eye.xyz).xy);
 let handoff=max(smoothstep(.27,.39,max(reach.x,reach.y)),smoothstep(.37,.48,edge));
 let near=smoothstep(.08,.92,sun);
 if(handoff<=0.){return near;}
 return mix(near,farSun(w,n),handoff);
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
 let rise=.24+.18*(noise4(w.xz*.07).r-.5);
 return smoothstep(rise,rise+.22,select(frame.mode.z,0.,clearSky))+.52*select(frame.mode.y,0.,clearSky);
}
// By night every lamp lays one pool on ground and walls, with the edge of a brushstroke and dark between them; none at dusk or on ink.
@group(0) @binding(18) var pools:texture_2d<f32>;
fn pool(w:vec3f,n:vec3f)->vec3f{
 let dark=smoothstep(.66,.96,hour());let off=abs(w.xz-frame.eye.xz);let far=max(off.x,off.y);
 if(dark<=0.||far>58.){return vec3f(0.);}
 let hand=noise4(w.xz*.47+w.y*.31).rg-.5;let hair=noise4(vec2f(dot(w.xz,vec2f(.93,.37))*.55,dot(w.xz,vec2f(-.37,.93))*4.7)+w.y*2.3).b-.5;
 let m=textureSampleLevel(pools,coreRepeat,(w.xz+hand*.9)/128.,0.);
 if(m.x<.03){return vec3f(0.);}
 let ray=vec3f(m.z/m.x,m.y/m.x-w.y,m.w/m.x);
 let nl=dot(n,ray)/max(.35,length(ray));
 let q=m.x*(1.-smoothstep(2.8,5.6,abs(ray.y)))+hair*.20;
 let body=smoothstep(.44,.49,q);let core=smoothstep(.84,.92,q);
 let e=(.30*body+.34*core)*(.20+.80*max(nl,0.))*smoothstep(-.25,.05,nl);
 return mix(vec3f(1.,.43,.15),vec3f(1.,.64,.29),core)*e*POOL*dark*min(frame.shift.y,1.)*(1.-smoothstep(46.,58.,far));
}
const POOL=1.;
// Ink takes no light of a lamp, close to its rim neither.
fn anyLamp(w:vec3f,n:vec3f,al:vec3f)->vec3f{if(clearSky||inkOnly||(!paintOnly&&rent<=-.03)){return vec3f(0.);}return pool(w,n)*(al*.95+.078)+coreLamp(w,n,al);}
// The light in the nearest cage: its place and strength, and how the cage is turned.
fn cageTurn(d:vec3f)->vec3f{let q=frame.cage[1];let u=-q.xyz;let t=2.*cross(u,d);return d+q.w*t+cross(u,t);}
fn cageLight(w:vec3f,n:vec3f)->vec3f{
 let power=frame.cage[0].w;if(power<=0.){return vec3f(0.);}
 let ray=frame.cage[0].xyz-w;let d=length(ray);if(d>6.5){return vec3f(0.);}
 let l=ray/max(d,.001);let nl=dot(n,l);if(nl<=-.10){return vec3f(0.);}
 let bare=(.12+.88*max(nl,0.))*smoothstep(-.10,.10,nl)*power/(.22+d*d*.62)*(1.-smoothstep(4.2,6.5,d));
 if(bare<.04){return vec3f(0.);} // too faint to be seen, and most of its ground
 let q=cageTurn(-l);
 // The bars throw their stripes, sharp near him and gone after three metres; hood and cloak keep his back and what is above him dark.
 let bar=abs(fract(atan2(q.x,q.z)*11./6.2832)-.5)*2.;let soft=.10+.16*d;
 let ribs=mix(1.,smoothstep(.18-soft,.18+soft,bar),(1.-smoothstep(1.2,4.2,d))*smoothstep(.34,.42,d));
 let shut=smoothstep(.30,.42,d);
 let open=mix(1.,(1.-smoothstep(.60,.80,q.y))*(1.-.92*smoothstep(.10,-.45,q.z)*step(-.86,q.y)),shut);
 let grain=noise4(w.xz*2.3+w.y*1.7).r*.6+noise4(w.xz*9.+w.y*5.).g*.4-.5;
 var e=bare*ribs*open;
 e*=1.+grain*.9;
 let pool=.30*smoothstep(.10,.14,e)+.55*smoothstep(.42,.50,e)+.9*smoothstep(1.25,1.45,e)+e*.22;
 return mix(vec3f(.10,.46,.95),vec3f(.38,.86,1.),smoothstep(.4,1.6,e))*pool*mix(.50,1.05,frame.mode.z);
}
fn coreLamp(w:vec3f,n:vec3f,al:vec3f)->vec3f{return lanterns(w,n,al)+cageLight(w,n)*(al*.95+.05);}
fn lanterns(w:vec3f,n:vec3f,al:vec3f)->vec3f{
 if(clearSky||frame.shift.x==0.||select(frame.mode.y,0.,clearSky)+hour()<=0.){return vec3f(0.);}
 let gain=lampGain(w);if(gain<=.004){return vec3f(0.);}
 let p=(w-frame.dye[11].xyz+n*.13+vec3f(16.,8.,16.))/vec3f(32.,16.,32.);
 if(any(abs(p-.5)>vec3f(.5))){return vec3f(0.);}
 let uv=clamp(p,vec3f(.008,.011,.008),vec3f(.992,.989,.992));
 let k=n*n;
 var local=vec3f(0.);
 if(k.x>.016){local+=coreProbe(uv,select(0.,1.,n.x<0.))*k.x;}
 if(k.y>.016){local+=coreProbe(uv,select(2.,3.,n.y<0.))*k.y;}
 if(k.z>.016){local+=coreProbe(uv,select(4.,5.,n.z<0.))*k.z;}
 let l=local*(al*.95+.078)*(mix(1.,.84,hour())*gain);if(paintOnly){return l;}return mix(l,vec3f(lum(l)),day);
}


// Dev mode's own fog over whatever the air left: none of it in the world of the day. side: how far the place is in colour.
fn murky(c:vec3f,d:f32,side:f32)->vec3f{
 if(frame.fog.w<=0.){return c;}
 return mix(c,mix(vec3f(.80),frame.fog.rgb*1.076-.045,side),frame.fog.w*(1.-exp(-.05*max(0.,d-3.))));
}
fn air(colour:vec3f,world:vec3f)->vec3f{
 if(frame.edition.x>0.){return colour;}
 if(paintOnly||here>=1.){return paintedAir(colour,world);}
 let ray=world-frame.eye.xyz;
 let d=length(ray);
 if(d<=7.&&frame.mode.y==0.){return murky(colour*1.076-.045,d,here);}
 let heightAbove=max(0.,world.y-pal.bounce.w);
 let valley=exp(-heightAbove*.072);
 let rain=select(frame.mode.y,0.,clearSky);
 let night=hour();
 let density=pal.mist.w;
 let midMist=smoothstep(18.,115.,d)*valley*(.24+.30*rain)*density;
 let farMist=smoothstep(65.,380.,d)*(.38+.30*valley)*density+smoothstep(220.,900.,d)*.32;
 let mistAmt=min(.90-.38*smoothstep(500.,3000.,d),midMist+farMist);
 // Red on paper stays red far away and never turns pink.
 let plain=mix(1.-smoothstep(.12,.35,max(colour.r,max(colour.g,colour.b))-min(colour.r,min(colour.g,colour.b))),1.,here);
 let sunPhase=pow(clamp(dot(ray/max(d,.001),frame.sun.xyz)*.5+.5,0.,1.),3.5);
 let backlit=sunlit()*sunPhase*(.22+.24*valley)*(1.-.80*rain)*(1.-.62*night);
 let tint=mix(frame.fog.rgb,pal.mist.rgb,.62)*(.92+.14*valley)+backlit+night*(.032+.09*valley)*sunlit();
 let fog=mix(mix(vec3f(.91-.08*rain),vec3f(.30,.305,.335),night),tint,here);
 var result=mix(colour,fog,mistAmt*plain);
 let weight=smoothstep(10.,28.,d)*plain;
 let scatter=(.014+.022*valley+.032*sunPhase)*weight*(1.-.86*rain)*(1.-.46*night);
 result+=mix(vec3f(.46),sunlit(),here)*scatter*(1.-result*.74);
 let wash=(1.-here)*(1.-.65*night)*rain;
 result=mix(result*(1.-wash*.137),vec3f(.95),wash*weight*(.11+.28*valley));
 result=result*1.076-.045;
 // The last of the middle turns into the picture without a border.
 if(drawn.a>0.){result=mix(result,mix(farInk(drawn.rgb),drawn.rgb,here),drawn.a*smoothstep(FAR0,FAR1,d));}
 return murky(result,d,here);
}

@vertex fn projection(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->@builtin(position) vec4f{
 let ix=point&65535u;let code=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;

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
@vertex fn wipe(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,1.,1.);}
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
  power+=hue*e*1.75;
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
  let power=1.75;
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




struct Water{ colour:vec3f, wash:vec3f }
// The mural and figures are stamped into the water with one field of incised arcs.
// A slow field with a clean contour: the card's own filter moves in steps of 1/256.
fn slow(p:vec2f)->vec2f{
 let q=p-.5;let f0=fract(q);let f=f0*f0*(3.-2.*f0);let c=vec2i(floor(q));
 let a=textureLoad(coreNoise,c&vec2i(255),0);let b=textureLoad(coreNoise,(c+vec2i(1,0))&vec2i(255),0);
 let d=textureLoad(coreNoise,(c+vec2i(0,1))&vec2i(255),0);let e=textureLoad(coreNoise,(c+1)&vec2i(255),0);
 return mix(mix(a,b,f.x),mix(d,e,f.x),f.y).rg;
}
fn water(surf:Surface,c:vec3f,pz:f32,al:vec3f)->Water{
 let xz=surf.w.xz;
 let flow=frame.eye.w;
 let border=1.;
 let fw=clamp(fwidth(pz),.003,.045);
 let run=max(length(dpdx(xz)),length(dpdy(xz)));let dab=soft(xz*vec2f(.31,.19)+.21,1,log2(max(run,.0002)*322.)).rg-.5;let fleck=soft(turned(xz,.6)*vec2f(.9,.42),1,log2(max(run,.0002)*936.)).r-.5;
 let pond=smoothstep(.645-fw,.645+fw,pz+(dab.x*.30+fleck*.16)*smoothstep(.45,.60,pz))*border;
 let wet=max(smoothstep(.645-fw,.645+fw,pz)*border,select(frame.mode.y,0.,clearSky)*.83);
 if(wet<.001){return Water(c,vec3f(0.));}
 // One sheet of cut concentric arcs; shadows reappear between them.
 let chop=noise4(xz*vec2f(3.1,13.)+vec2f(.64,1.21)*flow).rg-.5;
 var rp=chop*vec2f(.0034,.009)+vec2f(fleck*.012,dab.x*.055+fleck*.03);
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
 let grey=mix(vec3f(.09),vec3f(.63),smoothstep(.07,.22,proof.g*(1.+3.*frame.mode.z)));
 let mr=vec3h(mix(grey,proof,here));
 let v=normalize(frame.eye.xyz-surf.w);
 let glance=f16(clamp(1.-v.y,.0,1.));
 let glossy=mix(vec3h(c)*(1.h-f16(wet)*.54h),mr,f16(wet*smoothstep(-.09,.05,fleck+dab.y*.5))*(.10h+.42h*glance*glance*glance));
 // A thin sheet on the stone: the joints show through, and one pale line runs round it.
 let film=f16(mix(1.,.82,here*(1.-select(frame.mode.y,0.,clearSky))));
 var col=mix(glossy,mix(vec3h(c)*vec3h(.50h,.48h,.56h),mr,(.59h+.34h*glance*glance)*film*f16(.15+.85*smoothstep(-.14,-.01,fleck+dab.y*.5))),f16(pond));
 let wetInk=.37h+.63h*f16(pond);
 col=col*(1.h-trough*.23h)+mix(vec3h(sunlit()),vec3h(1.),.38h)*rim*(.29h+.43h*f16(pond));
 return Water(vec3f(col),vec3f(.16*wet+.08*pond,f32(min(1.h,ring*1.7h*wetInk)),f32(min(1.h,gleam*1.45h*wetInk))));
}
// The one ink. It takes no colour and no strength from the hour: where the sun
// falls is paper, shade is grey under the hatching, lamps are white, and only a
// thing that is red by itself stays red. s0: how much sun lies here.
var<private> level:f32=0.; // how flat the thing being drawn lies, 1 a floor
// The rows of a tiled roof, for the pen: red on paper would be one flat field without them.
var<private> tileInk:f32=0.;
fn paperInk(w:vec3f,c0:vec3f,al0:vec3f,s0:f32,local0:vec3f,mark0:vec4f,k:u32)->vec3f{
 if(k==8u){return vec3f(1.,.985,.94);}
 let sun=smoothstep(.10,.42,s0);let v=lum(al0);
 // What the brush made darker or lighter here than sun or shade alone: corners, seams.
 let press=clamp(sqrt(max(0.,lum(c0-local0))/(v*mix(lum(shaded()),lum(sunlit()),sun)+.03)),.62,1.12);
 var x=(.36+.64*min(v,1.))*mix(.42,1.02,sun)*press+.9*min(lum(local0),.8)+(mark0.r-.5)*.11;
 if(k==2u){x=max(x,.25*smoothstep(.2,.42,v));}
 let tooth=mark0.g+mark0.b*.58;let e=x-.07*tooth;
 let flat=smoothstep(.72,.92,level);let grey=max(select(0.,.23*flat,frame.zone.z>0.),.05+.33*smoothstep(.13,.20,e)+.27*smoothstep(.36,.42,e)+.31*smoothstep(.57,.63,e));
 let bar=select(select(select(select(.43,.54,k==0u||k==3u||k==26u),.36,k==6u),.25,k==52u),2.,k==49u);let red=smoothstep(bar,bar+.035,(al0.r-max(al0.g,al0.b))/max(al0.r,.05)-.16*smoothstep(.72,.92,level));
 let pen=mix(vec3f(grey,grey,grey*.985+.004),mix(vec3f(.52,.055,.035),vec3f(1.,.24,.08),smoothstep(.12,.50,e)),red)*(1.-.88*tileInk*red);
 return pen*(1.-.07*frame.mode.z)*(1.-.57*tooth*(1.-smoothstep(.29,.63,e)));
}
// The same four pigment pages as the street. Tiled pages use gradients
// before wrapping, and stop inside the last texel of their own quadrant.
fn stockAt(i:Surface)->vec4f{return pageAt(i.material,i.uv);}

// Wall metres, including the distance around a corner. Whitewash lifts in
// small shelves on top of a deeper mineral ground. Runoff starts at the
// actual soffit of the fitted windows and follows the fitted drainpipes.

struct UnderLeaf {
 @builtin(position) clip:vec4f,
 @location(0) pos:vec2f,
 @location(1) @interpolate(flat) extent:vec2f
}
@vertex fn leafCast(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->UnderLeaf{
 let ix=point&65535u;let index=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;let words1=bookOfForms[ix*2u+1u];let uv=words1.zw;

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
const HAND=true;
const SCALE:f32=0.4600;const TONE:f32=1.1000;const HUES:f32=0.9500;const EDGE:f32=0.0260;const EDGEK:f32=1.0000;const EDGERUN:f32=2.4000;const BREAK:f32=0.3600;const INKPX:f32=5.0000;const INKALL:f32=0.8000;const HATCH:f32=0.3400;const GROUND:f32=0.9500;
// BEGIN painter
// Every surface strokeSheet in by hand: broad gouache, with the pen over it. The strokes were painted once, at the start (sheet.js);
// here a surface reads them once, in its own metres and axes, so that they turn, fall and fly with it.
@group(0) @binding(4) var strokeSheet:texture_2d_array<f32>;
fn strokes(p:vec2f,gx:vec2f,gy:vec2f,page:i32)->vec2f{return textureSampleGrad(strokeSheet,coreRepeat,p,page,gx,gy).rg;}
fn stroked(p:vec2f,page:i32)->vec2f{return textureSample(strokeSheet,coreRepeat,p,page).rg;} // where p runs on without a seam
fn dice2(p:vec2f)->vec4f{return textureLoad(coreNoise,vec2i(floor(p))&vec2i(255),0);}
fn turned(p:vec2f,a:f32)->vec2f{let c=cos(a);let s=sin(a);return vec2f(c*p.x-s*p.y,s*p.x+c*p.y);}
// the painter's box: what stands beside a colour when it is mixed again. Colours are half floats, the chip holds twice as many.
fn warmH(c:vec3h)->vec3h{return c*vec3h(1.20,1.02,.74)+vec3h(.045,.014,.0);}
fn coolH(c:vec3h)->vec3h{return c*vec3h(.76,.87,1.06)+vec3h(.004,.010,.030);}
fn paleH(c:vec3h)->vec3h{return mix(c*1.22h,vec3h(1.,.86,.62),.20h);}
fn deepH(c:vec3h)->vec3h{return c*vec3h(.60,.50,.62)+vec3h(.0,.0,.012);}
fn warmer(c:vec3f)->vec3f{return vec3f(warmH(vec3h(c)));}
fn cooler(c:vec3f)->vec3f{return vec3f(coolH(vec3h(c)));}
fn paler(c:vec3f)->vec3f{return vec3f(paleH(vec3h(c)));}
fn deeper(c:vec3f)->vec3f{return vec3f(deepH(vec3h(c)));}
// a colour as the brush left it: t from the sheet, how.x contrast of tone, how.y how far the hues part
fn coatH(base:vec3h,t:vec2h,how:vec2h)->vec3h{
 var c=base*(1.h+(clamp(t.x,.17h,.83h)-.5h)*1.7h*how.x);
 c=mix(c,coolH(c),smoothstep(.40h,.20h,t.y)*how.y);
 c=mix(c,warmH(c),smoothstep(.60h,.80h,t.y)*how.y);
 c=mix(c,paleH(c)*1.10h,smoothstep(.84h,.97h,t.x)*min(1.h,how.x*1.2h));
 return mix(c,deepH(c)*vec3h(.50,.46,.58),smoothstep(.16h,.03h,t.x)*min(1.h,how.x*1.3h));
}
fn coat(base:vec3f,t:vec2f,how:vec2f)->vec3f{return vec3f(coatH(vec3h(base),vec2h(t),vec2h(how)));}
// noise with round corners, for contours one can see
fn round4(p:vec2f)->vec4f{let q=p-.5;let i=floor(q);let f=fract(q);return noise4(i+f*f*(3.-2.*f)+.5);}
// The pen keeps its width on the picture: the sheet is taken at the size that fits, and two sizes meet softly.
fn penAt(uv:vec2f,px:f32,a:f32,off:vec2f)->f32{
 let level=log2(max(px,.0002)*1100.);let whole=floor(level);let s=exp2(-whole);let f=smoothstep(.43,.57,level-whole);
 let p=turned(uv,a)*s;let lod=max(0.,log2(px*s*1040.));
 var k=0.;
 if(f<1.){k=(1.-f)*textureSampleLevel(strokeSheet,coreRepeat,p+off,4,lod).r;}
 if(f>0.){k+=f*textureSampleLevel(strokeSheet,coreRepeat,p*.5+off,4,max(0.,lod-1.)).r;}
 return k;
}
struct Form{ uv:vec2f,gx:vec2f,gy:vec2f, half:vec2f, edge:vec4f, out0:vec3f,out1:vec3f, n:vec3f, round:f32 }
// Where on the thing are we, and along what would a hand move here?
fn form(i:Ray)->Form{
 let L=i.loc.xyz;let S=i.size.xyz*.5;let mesh=i32(i.size.w);let a=abs(i.near);
 var f:Form;
 f.edge=vec4f(9.);f.half=vec2f(9.);f.n=normalize(i.near/i.size.xyz); // a mesh squeezed into its box leans otherwise than it was made
 let k=u32(i.dye.w);let plank=mesh==0&&(k==0u||k==3u||k==26u||k==51u);
 if(!plank&&i.axisX.w>0.){ // a thing that brings its own metres
  f.n=normalize(i.near);f.uv=i.uv;f.gx=dpdx(i.uv);f.gy=dpdy(i.uv);f.round=1.;f.out0=vec3f(0.,1.,0.);f.out1=vec3f(0.,1.,0.);return f;
 }
 if(mesh==4){ // a triangle of a larger sheet, a sail or a big flag: one hand goes over all of them
  f.uv=i.uv;f.gx=dpdx(i.uv);f.gy=dpdy(i.uv);f.half=vec2f(1.6);f.round=.3;f.out0=vec3f(0.,1.,0.);f.out1=vec3f(0.,1.,0.);return f;
 }
 let drum=mesh==1||mesh==29||mesh==2;let ball=mesh==3||mesh==30;
 if(ball||(drum&&a.y<.8)){
  let dx=dpdx(L);let dy=dpdy(L);let r=max(.5*(S.x+S.z),.002);let q=vec2f(L.x/S.x,L.z/S.z);let rim=max(length(q),.03);
  let T=vec2f(-q.y,q.x)/rim;f.uv=vec2f(atan2(q.y,q.x)*r,L.y);
  f.gx=vec2f(dot(dx.xz,T)/rim,dx.y);f.gy=vec2f(dot(dy.xz,T)/rim,dy.y);
  if(ball){f.n=normalize(L/(S*S));f.round=1.;}
  else{f.n=normalize(vec3f(q.x/S.x,select(0.,.55/S.y,mesh==2),q.y/S.z));f.round=.8;f.edge=vec4f(9.,9.,S.y-L.y,S.y+L.y);}
  if(!ball&&S.y>S.x*2.2){f.uv=f.uv.yx;f.gx=f.gx.yx;f.gy=f.gy.yx;f.edge=f.edge.zwxy;} // a pole is painted up and down
  f.half=vec2f(r*3.14,S.y);f.out0=vec3f(0.,1.,0.);f.out1=vec3f(0.,1.,0.);
  return f;
 }
 if(mesh==6){let g=i.uv.yx;f.uv=g;f.gx=dpdx(g);f.gy=dpdy(g);f.half=vec2f(S.y,S.x);
  f.out0=vec3f(0.,1.,0.);f.out1=vec3f(1.,0.,0.);f.round=.35;return f;}
 var U=vec3f(1.,0.,0.);var V=vec3f(0.,1.,0.); // flat faces: along the longer side
 if(a.x>a.y&&a.x>a.z){U=vec3f(0.,0.,1.);}
 else if(a.y>a.z){V=vec3f(0.,0.,1.);}
 if(dot(S,V)>dot(S,U)){let t=U;U=V;V=t;}
 f.uv=vec2f(dot(L,U),dot(L,V));f.gx=dpdx(f.uv);f.gy=dpdy(f.uv);
 f.half=vec2f(dot(S,U),dot(S,V));f.out0=U;f.out1=V;
 if(mesh==0||drum){f.edge=vec4f(f.half.x-f.uv.x,f.half.x+f.uv.x,f.half.y-f.uv.y,f.half.y+f.uv.y);}
 if(drum){let r=length(L.xz/S.xz)*S.x;f.edge=vec4f(S.x-r,9.,9.,9.);}
 return f;
}
// one edge: x the light stroke, y the dark one
fn rim(q:f32,way:vec3f,along:f32,len:f32,thin:f32,px:f32,up:vec3f,sun:vec3f,seed:vec2f,tone:f32)->vec2f{
 let o=dot(way,up)+.55*dot(way,sun);
 let press=noise4(vec2f(along*EDGERUN/clamp(len*1.6,.35,2.5)+seed.x*70.,seed.y*50.));
 let w=min(.20*thin,EDGE)*(.35+1.25*press.r)+px*.6;
 let on=smoothstep(BREAK,BREAK+.12,press.g)*smoothstep(-.05,.45,o);
 let inkw=min(px*INKPX*(.35+1.2*press.b),.16*thin+px*.7);
 let lower=smoothstep(.25,-.35,o);let gap=smoothstep(.20,.30,press.a);
 return vec2f(on*(1.-smoothstep(w-px,w+px*.5,q+1.4*w*(tone-.5))),gap*max(lower,INKALL*(1.-.75*on))*(1.-smoothstep(inkw-px,inkw+px*.4,q)));
}
struct Hue{base:vec3f,scale:f32,page:i32,tone:f32,hue:f32,gloss:f32,lines:f32,turn:f32}
fn stuff(k:u32,c:vec3f)->Hue {
 if(k==46u){return Hue(c*1.12,.62,0,.72,.9,.55,0.,0.);}              // clay: bands round the pot
 if(k==47u){return Hue(c*1.05,1.5,0,.5,.8,.5,0.,.5);}                // fruit
 if(k==48u){return Hue(c*1.25+.012,.9,1,.7,.7,.0,.0,0.);}            // fur and soft bodies
 if(k==49u){return Hue(vec3f(.36,.215,.165)*(.6+1.6*c.g),.55,0,1.,1.,.0,1.,0.);} // bark
 if(k==52u){return Hue(c*1.32+vec3f(.02,.0,.0),1.5,5,.85,.9,.0,.0,0.);}  // leaves, a mass of them
 if(k==6u){return Hue(c*1.08,.42,0,.55,.7,.0,.0,0.);}                // cloth, painted down its fall
 if(k==28u||k==16u){return Hue(c*1.10+.012,1.1,0,.8,.6,1.,.25,0.);}  // metal
 if(k==51u){return Hue(c*1.18+.01,.6,0,.75,.75,.1,.55,0.);}          // painted wood
 if(k==26u||k==3u||k==0u){return Hue(c*1.22+vec3f(.012,.004,.004),.6,0,.95,.9,.0,1.,0.);} // wood
 return Hue(c*1.1,.8,1,.7,.8,.0,.2,0.);
}
fn propPaint(i:Ray)->vec4f{
 let k=u32(i.dye.w);let skew=i.size.w==4.;let seed=select(i.own,vec3f(.37,.61,.5),skew);let f=form(i);
 let m=stuff(k,i.dye.rgb);let E=frame.eye.xyz-i.w;let d=length(E);let leafy=select(k==52u,family==2u,family!=0u);let cloth=select(k==6u,family==3u,family!=0u);let S=frame.sun.xyz;
 var W=normalize(i.n);if(!leafy&&!cloth&&f.round>=.8&&i.axisX.w==0.){W=normalize(i.axisX.xyz*f.n.x+i.axisY.xyz*f.n.y+cross(i.axisX.xyz,i.axisY.xyz)*(i.axisY.w*f.n.z));} // drums and balls are round, whatever their mesh
 let ny=f16(W.y);let nl=f16(dot(W,S));let round=f16(f.round);let one=f16(seed.z)-.5h;
 let px=max(length(f.gx),length(f.gy))+.00002;
 let place=vec2f(seed.x,seed.y)*7.31;let a=m.turn+(seed.z-.5)*.10;
 // A large thing gets a larger brush.
 let own=clamp(max(f.half.x,f.half.y),.09,2.);let reach=select(1.,clamp(.45+.55*own,.55,1.7),f.half.x<8.);
 let sc=m.scale*SCALE/reach;
 let at=turned(f.uv,a)*sc+place;var mix_:vec2f;
 mix_=soft(at,m.page,log2(px*sc*740.));
 let t=vec2h(mix_);
 let load=clamp(t.x,.2h,.8h)-.5h;let base=vec3h(m.base);
 // 1. the colour as it was mixed
 var al=coatH(base*(1.h+select(.16h,.05h,cloth)*one),t,vec2h(f16(m.tone*select(.68,1.1,leafy)),f16(m.hue*HUES))*(1.h-.35h*f16(smoothstep(8.,30.,d))));
 // 2. darker and cooler toward its foot and into the corners, by strokes rather than a ramp
 var foot=smoothstep(.0h,.62h,f16(clamp(i.loc.w*1.5,0.,1.))+.16h*load);
 if(leafy){foot=smoothstep(-.38h,.25h,f16(i.loc.y/i.size.y)+load*.5h);}
 al=mix(deepH(al),al,mix(.36h,1.h,foot));
 let low=f16(f.out1.x*i.axisX.y+f.out1.y*i.axisY.y+f.out1.z*(i.axisX.z*i.axisY.x-i.axisX.x*i.axisY.z)*i.axisY.w);
 if(!skew&&!cloth&&f.round<.5&&f.half.y<8.&&abs(low)>.4h){al*=1.h+.22h*clamp(f16(f.uv.y/max(f.half.y,.001))*sign(low)+load*1.6h,-1.h,1.h);}
 // 3. what only this material has
 if(k==46u&&i.axisX.w>0.&&d<24.){
  // the glaze that was poured over the shoulder and ran: tongues, each with its own width and length
  let y=f.uv.y;let around=f.uv.x;let ld=f32(load);
  let col=around*15.+seed.x*40.+.35*sin(around*31.);let tongue=dice2(vec2f(floor(col),seed.y*250.));let x=fract(col)*2.-1.;
  let line=.355-.06*seed.z+.02*ld-(.035+.17*tongue.r*tongue.r)*pow(max(0.,1.-x*x),.55)*step(.3,tongue.g);
  let raw=mix(vec3h(.66,.34,.215),base,.25h)*(1.h+load*f16(1.1*TONE));
  al=mix(mix(raw,al,.18h),al*1.06h,f16(smoothstep(line-.004,line+.004,y)));
  al*=1.h-.42h*f16(1.-smoothstep(.0,.009,abs(y-line+.004)))*smoothstep(.36h,.52h,t.x);
 }
 if(cloth&&d<40.){ // folds: soft, painted, wider toward the free end
  let across=f.uv.y;let down=f.uv.x;
  let fold=f16(round4(vec2f(across*17.+seed.x*60.+.6*sin(down*3.+seed.y*9.),down*1.1+seed.y*30.)).r)-.5h+.3h*load;
  al=mix(al,deepH(al),.72h*smoothstep(.02h,.19h,-fold));al=mix(al,paleH(al),.45h*smoothstep(.07h,.21h,fold));
 }
 // 4. Unified 3-tier tonal ramp + translucent backlit foliage for leafy props.
 let soft=select(mix(.03h,.10h,round),.5h,skew);let curved=.14h+.56h*round;
 let half_=smoothstep(-soft,soft,nl+load*curved-.02h);
 var see=0.h;if(half_>0.h){see=f16(sunOn(i.w+W*select(.019,.23,leafy)));}
 let strength=see*half_;
 let rain=f16(frame.mode.y);let key=vec3h(sunlit());let sh=vec3h(shaded());
 let wide=max(.10h,soft);
 let hemi=smoothstep(-wide,wide,f16(dot(W,normalize(S+vec3f(0.,.55,0.))))*.48h+ny*.42h+load*.48h+f16(pal.mid.w));
 let darkTier=sh*vec3h(pal.dark.rgb)*1.75h*mix(vec3h(.82h,.76h,.90h),vec3h(1.h),foot);
 let under=max(0.h,-ny)*.6h+.4h*max(0.h,1.h-abs(ny));
 let bounce=vec3h(pal.bounce.rgb)*key*(.34h+.46h*under)*(1.h-.65h*f16(smoothstep(.2,1.8,i.loc.w)));
 let midTier=sh*vec3h(pal.mid.rgb)*1.48h*mix(vec3h(.86h,.82h,.94h),vec3h(1.04h,1.01h,1.08h),foot)+bounce+.06h*key;
 let litTier=vec3h(pal.lit.rgb)*key*mix(.95h,1.10h,smoothstep(.2h,.7h,nl));
 let lamp=vec3h(anyLamp(i.w,W,vec3f(al)));
 let shadeC=mix(mix(coolH(al)*.88h,al,.25h)*darkTier,al*midTier,hemi);
 var litC=mix(al,warmH(al),f16(pal.lit.w))*litTier;
 litC=mix(litC,paleH(al)*key*1.16h,see*smoothstep(-.05h,.05h,nl-.66h+load*.7h)*round*(.42h+.4h*f16(m.gloss)));
 var c=mix(shadeC,litC,strength);
 if(leafy){
  let trans=f16(foliageTranslucency(i.w,W,f32(see),f32(foot)));
  c+=mix(al,vec3h(pal.foliage.rgb),.45h)*key*trans;
 }
 c*=mix(vec3h(1.),vec3h(.90,.915,.96),rain);
 if(d<34.&&!leafy){
  let ink=vec3h(pal.line.rgb);let away=f16(d);
  // 6. subtle pen hatching reserved for deep shadows
  let deep=(1.h-strength)*(1.h-.65h*hemi);
  if(d<20.&&deep>.35h){
   c=mix(c,ink,f16(penAt(f.uv,px,(seed.z-.5)*.5,place.yx))*f16(HATCH)*deep*(1.h-smoothstep(8.h,20.h,away)));
  }
  c=mix(c,c*vec3h(.48h,.43h,.58h),.72h*(1.h-f16(smoothstep(.0,.16,i.loc.w+.10*f32(load))))); // grounded foot contact
  // small hard lights on metal and glaze
  if(m.gloss>.3){
   let V=E/d;let g=f16(max(dot(W,normalize(S+V)),0.))+load*.13h;let gloss=f16(m.gloss);
   c+=key*(gloss*smoothstep(.93h,.955h,g)*(.30h+.7h*see))*.62h;
   c+=midTier*.36h*gloss*smoothstep(.945h,.965h,f16(dot(W,normalize(vec3f(0.,1.,0.)+V*.9)))+load*.13h)*round;
  }
 }
 c+=lamp;
 if(!paintOnly&&rent<.63){
  var drawing=vec3f(c);if(!paintOnly&&rent<.03){drawing=paperInk(i.w,vec3f(c),vec3f(al),f32(strength),vec3f(lamp),vec4f(.5,penAt(f.uv,px,.1,place)*.8,0.,0.),k);}
  return vec4f(air(stitchAt(vec3f(c),drawing),i.w),1.);
 }
 return vec4f(air(vec3f(c),i.w),1.);
}
// air() as it comes out in a painted place, read from what airTable() wrote (height-grounded valley mist + sun phase).
@group(0) @binding(14) var airs:texture_3d<f32>;
const AIRFROM=3.;const AIRSPAN=11.55;
fn paintedAir(colour:vec3f,world:vec3f)->vec3f{
 let ray=world-frame.eye.xyz;
 let d=length(ray);
 let phase=pow(clamp(dot(ray/max(d,.001),frame.sun.xyz)*.5+.5,0.,1.),3.5);
 let h=clamp((world.y-pal.bounce.w)/48.,0.,1.);
 let at=vec3f(log2(max(d,AIRFROM)/AIRFROM)*(127./128./AIRSPAN)+.5/128.,h*(15./16.)+.5/16.,.125+.25*phase);
 let c=colour*textureSampleLevel(airs,edgeSampler,at,0.).rgb+textureSampleLevel(airs,edgeSampler,at+vec3f(0.,0.,.5),0.).rgb;
 if(drawn.a<=0.){return c;}
 return mix(c,murky(drawn.rgb,d,1.),drawn.a*smoothstep(FAR0,FAR1,d));
}
// Precomputed 3D valley-mist LUT: distance (x), height above valley floor 0..48 m (y), away/toward sun scatter (z).
@group(0) @binding(23) var airPages:texture_storage_3d<rgba16float,write>;
@compute @workgroup_size(8,8,1) fn airTable(@builtin(global_invocation_id) id:vec3u){
 let d=AIRFROM*exp2(f32(id.x)/127.*AIRSPAN);
 let heightAbove=f32(id.y)/15.*48.;
 let valley=exp(-heightAbove*.072);
 let rain=frame.mode.y;let night=frame.mode.z;let key=frame.key.rgb;
 let density=pal.mist.w;
 let midMist=smoothstep(18.,115.,d)*valley*(.24+.30*rain)*density;
 let farMist=smoothstep(65.,380.,d)*(.38+.30*valley)*density+smoothstep(220.,900.,d)*.32;
 let share=min(.90-.38*smoothstep(500.,3000.,d),midMist+farMist);
 let murk=frame.fog.w*(1.-exp(-.05*max(0.,d-3.)));
 for(var facing=0u;facing<2u;facing++){
  let sunPhase=f32(facing);
  let backlit=key*sunPhase*(.22+.24*valley)*(1.-.80*rain)*(1.-.62*night);
  let tint=mix(frame.fog.rgb,pal.mist.rgb,.62)*(.92+.14*valley)+backlit+night*(.032+.09*valley)*key;
  let light=key*(.014+.022*valley+.032*sunPhase)*smoothstep(10.,28.,d)*(1.-.86*rain)*(1.-.46*night);
  let kept=(1.-light*.74)*1.076*(1.-murk);
  textureStore(airPages,vec3u(id.xy,facing),vec4f((1.-share)*kept,0.));
  textureStore(airPages,vec3u(id.xy,facing+2u),vec4f(tint*share*kept+(light*1.076-.045)*(1.-murk)+(frame.fog.rgb*1.076-.045)*murk,0.));
 }
}
// 2-cascade sun shadow query for props and foliage.
fn sunOn(w:vec3f)->f32{
 let p=coreLightUV(w);
 let edge=max(abs(p.x-.5),abs(p.y-.5));
 if(edge>=.49||p.z<0.||p.z>1.){return farSun(w,vec3f(0.,1.,0.));}
 let still=textureSampleCompareLevel(coreStatic,corePCF,p.xy,p.z);
 let near=select(min(still,textureSampleCompareLevel(mobile,corePCF,p.xy,p.z-.00004)),0.,still==0.);
 let blend=smoothstep(.37,.48,edge);
 if(blend<=0.){return near;}
 return mix(near,farSun(w,vec3f(0.,1.,0.)),blend);
}
fn byHand(k:u32)->bool{return k==0u||k==3u||k==6u||k==14u||k==16u||k==26u||k==28u||(k>=46u&&k<=52u);}
// Far off, light and shade are two large shapes, and what they are cast by is not seen: a foot in violet with a ragged upper edge.
fn mass(w:vec3f,n:vec3f,t:f32)->f32{
 let along=dot(w.xz,normalize(vec2f(-n.z,n.x)+vec2f(.0001,0.)));let h=settledHeight(w);
 let step_=noise4(vec2f(floor(along*.11)*3.7+.5,17.5)).r;let lean=noise4(vec2f(along*.05,71.)).g;
 return smoothstep(-.5,.5,h-3.-9.*step_-6.*(lean-.5)-1.6*(t-.5));
}
struct Wall{al:vec3f,t:vec2f,big:vec2f}
// Walls, in metres of the wall: large quiet blocks, then bricks or stones of which a painter leaves out many.
fn wallCoat(k:u32,uv:vec2f,n:vec3f,dye:vec3f,d:f32,level:f32)->Wall{
 let brick=k==25u;let ashlar=k==22u||k==32u;
 let big=washAt(uv,level);var t=big;
 var c=mix(dye*vec3f(1.19,1.23,1.29),vec3f(1.05,1.07,1.13),.24)*vec3f(.86,.82,.80);
 if(brick||ashlar){
  // The page is cut along its joints and every piece read somewhere else: no wall shows it twice.
  let gx=dpdx(uv);let gy=dpdy(uv);
  let size=select(vec2f(.92,.41),vec2f(.29,.098),brick);let tile=select(vec2f(5.,12.),vec2f(16.,48.),brick);
  let p=uv/size;let row=floor(p.y);let R=floor(p.y/6.);let odd=row-2.*floor(row*.5);
  let shift=floor(dice2(vec2f(R*3.7+11.,R*1.3)).r*4.);
  let C=floor((p.x-.5*odd+shift)/4.);let id=dice2(vec2f(C*1.9+R*7.,R*5.1+C));
  let s=1./(size*tile);
  t=strokes((p+vec2f(floor(id.r*16.),2.*floor(id.g*24.)))/tile,gx*s,gy*s,select(3,2,brick));
  if(brick){c*=vec3f(1.12,1.02,.96);}
  c*=1.+(t.x-.5)*1.5*(1.-.6*smoothstep(26.,60.,d));
 }
 if(k==20u){ // glazed tiles, blue on white
  let g=uv*.5;let flower=length(abs(fract(g*10.)-.5)-.19);
  c=mix(vec3f(1.),dye,.27)*.84*mix(vec3f(1.),vec3f(.29,.51,.73),(1.-smoothstep(.124,.143,flower))*.72);
 }
 return Wall(washed(c,big,1.2),t,big);
}
// The wash over a whole surface: two sizes that never meet the same way twice, light and dark some metres apart, and no edge.
// What is soft is read once, at the size it has on the glass: the filter for slanted surfaces took up to four reads each for washes and scratches nobody sees sharper.
fn levelOf(uv:vec2f)->f32{let x=dpdx(uv);let y=dpdy(uv);return 10.02+.25*log2(max(dot(x,x)*dot(y,y),1e-24));}
fn soft(p:vec2f,page:i32,level:f32)->vec2f{return textureSampleLevel(strokeSheet,coreRepeat,p,page,level).rg;}
fn washAt(uv:vec2f,level:f32)->vec2f{return .62*soft(uv*.061+.13,1,level-4.03)+.38*soft(turned(uv,1.1)*.149+.37,1,level-2.75);}
fn washed(c:vec3f,t:vec2f,how:f32)->vec3f{
 let h=vec3h(c)*(1.h+f16((t.x-.5)*2.5*how));let g=f16((t.y-.5)*4.*how);
 return vec3f(mix(mix(h,coolH(h),clamp(-g,0.h,.4h)),warmH(h),clamp(g,0.h,.4h)));
}
// Long thin scratches that cross, as over every wall of the settled picture. x: how much ink
// The pen is the same on every wall, so they are drawn larger on a far one; two sizes meet softly.
fn scratches(uv:vec2f,d:f32,level:f32)->f32{
 let size=max(0.,log2(max(d,1.)/7.));let whole=floor(size);let s=.23*exp2(-whole);let f=smoothstep(.46,.60,size-whole);
 let q=turned(uv,.21)*.61+.31;let l=level-2.12-whole;
 var k=0.;if(f<1.){k=(1.-f)*(soft(uv*s,4,l).g+.8*soft(q*s,4,l-.71).g);}
 if(f>0.){k+=f*(soft(uv*s*.5,4,l-1.).g+.8*soft(q*s*.5,4,l-1.71).g);}
 return min(1.,k);
}
// Now and then something drawn: a crack, a place where the coat fell, a few chips. x ink, y what is bare
fn drawn_(uv:vec2f,often:f32,level:f32)->vec2f{
 let g=uv/vec2f(2.9,2.3);let row=floor(g.y);let q=vec2f(g.x+.37*row,g.y);let id=dice2(vec2f(floor(q.x)*5.+row*3.,row*7.+11.));
 if(id.r>often){return vec2f(0.);}
 let at=(q-floor(q)-.5-(id.gb-.5)*vec2f(.36,.28))*vec2f(2.9,2.3)*.125; // two metres of wall are one of the sixteen
 if(any(abs(at)>vec2f(.118))){return vec2f(0.);}
 let n=u32(id.a*15.99);let s=soft((vec2f(f32(n&3u),f32(n>>2u))+.5)*.25+at,6,level-3.);return vec2f(smoothstep(.28,.92,s.r),s.g);
}
fn wallPaint(i:Ray,k:u32)->vec4f{
 let w=i.w;let n=normalize(i.n);let d=distance(w,frame.eye.xyz);
 let level=levelOf(i.uv);let p=wallCoat(k,i.uv,n,i.dye.rgb,d,level);var al=p.al;
 var hurt=vec2f(0.);if(k!=20u&&d<45.){hurt=drawn_(i.uv,select(.17,.46,k==21u||k==27u),level)*(1.-smoothstep(28.,45.,d));}
 if(k==21u||k==27u){al=mix(al,al*vec3f(.80,.66,.60)*(1.+(stroked(i.uv/vec2f(4.64,4.7),2).x-.5)*2.2),hurt.y*.85);}
 var scratch=0.;if(d<80.){scratch=scratches(i.uv,d,level)*(1.-smoothstep(30.,80.,d));}
 let field=settled(w,n);let lip=clamp((p.t.x-.5)*.7,-1.,1.);
 var see=field.r;let away=smoothstep(30.,46.,d);var foot=1.;
 if(away>0.){foot=mix(1.,mass(w,n,p.big.x),away);see*=mix(.25,1.,foot);}
 let local=anyLamp(w,n,vec3f(.97053))*(1.-.72*see*(1.-smoothstep(.5,1.,hour())));
 let paint=layPigment(al,n,see,field.g,lip,0.,foundation(w),local,frame.sun.xyz,sunlit(),shaded(),deepest(),frame.mode.y,hour());
 var c=vec3f(paint.colour);let strength=f32(paint.strength);
 c=mix(cooler(c)*.80,c,mix(1.,foot,.8*(1.-strength)));
 let px=max(length(dpdx(i.uv)),length(dpdy(i.uv)));var pen=0.;
 if(px<.02){pen=penAt(i.uv,px,.1,vec2f(.2))*(1.-smoothstep(.007,.02,px))*smoothstep(.50,.42,p.big.x);}
 let shade=1.-strength;
 c=mix(c,pal.line.rgb,max(max(pen*.22*shade*shade,scratch*(.05+.18*shade*shade)),hurt.x*.65));
 if(!paintOnly&&rent<.63){
  var drawing=c;if(!paintOnly&&rent<.03){drawing=paperInk(w,vec3f(paint.colour),al,strength*(.55+.45*max(0.,dot(frame.sun.xyz,n))),vec3f(paint.local),vec4f(.5,pen*.8,0.,0.),1u);}
  c=stitchAt(c,drawing);
 }
 return vec4f(air(c,w),1.);
}
// Anything flat that no one has a better word for: posters, roof tiles, steps, reveals.
fn pageAt(k:u32,uv:vec2f)->vec4f{
 let gx=dpdx(uv);let gy=dpdy(uv);
 if(k==9u||k==10u||k==12u){ // paper on a wall: one big shape in two colours
  let q=uv-.5;let r=length(q*vec2f(1.,1.25)+vec2f(0.,.08));let ring=smoothstep(.27,.275,r);
  let t=strokes(uv*.4,gx*.4,gy*.4,1);let a=select(vec3f(.90,.83,.72),vec3f(.20,.17,.24),k==12u);
  var c=mix(vec3f(.80,.20,.07),a,ring);c=mix(c,vec3f(.13,.10,.17),step(.40,abs(q.y-.02))*step(abs(fract(uv.x*9.)-.5),.36)*step(abs(q.x),.38));
  return vec4f(coat(c,t,vec2f(.6)),.5);
 }
 if(k==24u||k==35u){ // tiles: rows that hang over one another
  let p=uv/vec2f(.24,.34);let row=floor(p.y);let id=dice2(vec2f(floor(p.x+.5*row)*3.,row*5.));let q=vec2f(fract(p.x+.5*row)-.5,fract(p.y));
  let near=1.-smoothstep(.04,.14,max(length(gx),length(gy)));let t=strokes(uv*.33+id.xy,gx*.33,gy*.33,1);
  let shade=1.-near*(.42*smoothstep(.30,.02,q.y+.6*q.x*q.x)+.22*smoothstep(.34,.5,abs(q.x)));
  if(!paintOnly){tileInk=near*step(.17,id.b)*max(smoothstep(.17,.07,q.y+.6*q.x*q.x),.75*smoothstep(.43,.48,abs(q.x))*step(.45,id.r));}
  return vec4f(washed(vec3f(.92)*(1.+near*(.17*(id.r-.5)+select(0.,-.20,id.g>.93))),t,1.2)*shade,.5);
 }
 return flatPage(uv);
}
fn flatPage(uv:vec2f)->vec4f{let t=stroked(uv*.30,1);return vec4f(washed(vec3f(.80,.77,.77),t,1.1),t.x);}
// Paving: every stone has its own size, tilt and direction of the brush. Joints starve with distance.
fn stones(i:Surface)->vec4f{
 let uv=i.uv; // rows and pitch are the plan of ground.js: grass and mosaics know where the joints run
 let gx=dpdx(uv);let gy=dpdy(uv);let blur=max(length(gx),length(gy));
 let far=distance(i.w,frame.eye.xyz);
 let sharp=(1.-smoothstep(.012,.075,blur))*(1.-smoothstep(9.,46.,far));
 let level=levelOf(uv);let big=washAt(uv,level);let field=washed(vec3f(.695,.680,.700),big,1.25);
 if(sharp<=0.){return vec4f(field,.51);}
 let chisel=noise4(uv*9.);let p=uv+(chisel.rg-.5)*.016;
 let y=p.y*1.72;let row=i32(floor(y));let size=courseBits(vec2i(17731,row));let pitch=.90+.49*size.g;
 let x=p.x/pitch+size.r*13.;let near=i32(floor(x+.5));let mark=courseBits(vec2i(near,row));
 let split=f32(near)+(mark.r-.5)*.37;let which=select(near-1,near,x>=split);
 let id=courseBits(vec2i(which,row));let body=vec2f(x-f32(which)-.5,fract(y)-.5);
 let side=abs(x-split)*pitch;let edge=(.5-abs(body.y))/1.72;let gap=min(side,edge);
 // every stone one tone; where the foot wore it, a soft light place
 let t=soft(turned(uv,id.x*3.)*.31+id.xz*3.7,1,level-1.69);
 var c=field*(1.+.17*(id.y-.5)+(t.x-.5)*1.1+.07*dot(id.yz-.5,body));
 c*=1.-.20*(1.-smoothstep(.0,.13+.10*chisel.b,gap));
 // the joint: a pen line pressed and lifted, here a wedge, there nearly gone
 let press=noise4(vec2f(select(uv.x*1.9,uv.y*2.3,side<edge)+f32(row)*17.3,f32(near)*7.7+.5));
 let w=.002+.024*press.r*press.r+blur*.45;let line=(1.-smoothstep(w-blur*.6,w+blur*.6,gap))*smoothstep(.16,.26,press.g+.12*(chisel.a-.5));
 c=mix(c,vec3f(.15,.11,.20),line*.90);
 var k=0.;if(sharp>.12){ // every stone was scratched by itself, so one look is enough
  k=min(1.,soft(turned(uv*1.3,(id.y-.5)*1.2)*.17+id.zx,4,level-2.17).g*1.3)*smoothstep(.12,.3,sharp);}
 var ink=k*.30;if(blur<.02){ink=max(ink,.5*penAt(uv,blur,id.x*2.,id.xy)*(1.-smoothstep(.007,.02,blur))*step(.70,id.z)*smoothstep(.56,.44,t.x));}
 let hurt=drawn_(uv*1.2+5.,.16,level+.26);ink=max(ink,hurt.x*.85);
 c=mix(c,vec3f(.24,.18,.30),ink);
 return vec4f(mix(field,c,sharp),.51-.12*line*sharp);
}
// A leaf that lies or hangs alone: one touch of the brush, darker where it was pressed first.
fn leafDab(i:Ray)->vec3f{
 let base=smoothstep(.1,.75,i.uv.y);let k=fract(i.form.z*7.3)-.5;
 return mix(vec3f(.66,.54,.66),vec3f(1.08,1.06,1.),base)*(1.+k*.28);
}
// Open country and the stone of far houses. What it is made of (EARTH, by number), how the brush goes on it.
fn earth(k:i32)->vec3f{
 // A switch returning constants becomes a dynamically indexed table on
 // some Metal paths, even in programs that never reach this part of the road.
 var rgb=vec3f(.70,.68,.70);
 rgb=select(rgb,vec3f(.58,.60,.24),k==1);
 rgb=select(rgb,vec3f(.40,.35,.36),k==2);
 rgb=select(rgb,vec3f(.59,.58,.47),k==3);
 rgb=select(rgb,vec3f(.78,.56,.40),k==4);
 rgb=select(rgb,vec3f(.64,.54,.47),k==5);
 rgb=select(rgb,vec3f(.85,.65,.41),k==6);
 rgb=select(rgb,vec3f(.67,.64,.62),k==7);
 rgb=select(rgb,vec3f(.40,.45,.18),k==8);
 rgb=select(rgb,vec3f(.83,.78,.72),k==9);
 rgb=select(rgb,vec3f(.59,.58,.47),k==10);
 rgb=select(rgb,vec3f(.55,.53,.55),k==11);
 rgb=select(rgb,vec3f(.90,.88,.91),k==12);
 rgb=select(rgb,vec3f(.80,.78,.84),k==13);
 return rgb;
}
fn brushed(at:vec2f,rock:bool,far:f32)->vec2f{ // strokes grow with the distance, so that they stay strokes; on rock they are long and lie across
 let uv=at*select(vec2f(1.),vec2f(.42,1.05),rock);
 let level=max(0.,log2(max(far,1.)/22.));let whole=floor(level);let f=smoothstep(.55,.95,level-whole);
 let s=.17*exp2(-whole);let gx=dpdx(uv)*s;let gy=dpdy(uv)*s;
 let a=strokes(uv*s,gx,gy,1);if(f<=0.){return a;}
 return mix(a,strokes(uv*s*.5+.37,gx*.5,gy*.5,1),f);
}
fn isRock(k:i32)->bool{return k==3||k==4||k==7||k==9||k==10||k==11;}
struct Soil{al:vec3f,t:vec2f}
fn soil(i:Surface,far:f32)->Soil{
 let a=mineralNo(i.material&15u);let b=mineralNo((i.material>>4u)&15u);let part=select(i.n.w,select(0.,1.,a==0),a==0||b==0||a==b);
 let main=select(a,b,part>.5);let t=brushed(i.uv+i.ignite*3.,isRock(main),far);
 // two grounds meet in strokes, never on a line
 let k=smoothstep(.40,.60,part+(t.x-.5+.7*(t.y-.5))*2.2*4.*part*(1.-part));
 let base=mix(earth(a),earth(b),k);var tint=i.tint.rgb;
 if(a==0){tint=mix(tint,vec3f(dot(tint,vec3f(.35,.45,.2))),.45);} // built stone keeps near the paving's grey
 return Soil(coat(base*tint,t,vec2f(.38*TONE,.40*HUES)),t);
}
// Translucent backlit foliage transmission shared across trees, leaves, twigs, grass and leafy props.
fn foliageTranslucency(w:vec3f,n:vec3f,s:f32,openCrown:f32)->f32{
 let viewDir=normalize(w-frame.eye.xyz);
 let back=pow(clamp(dot(viewDir,frame.sun.xyz),0.,1.),2.6);
 let wrap=smoothstep(-.55,.45,-dot(n,frame.sun.xyz))*.55+.45;
 let rain=select(frame.mode.y,0.,clearSky);
 let calm=(1.-.72*rain)*(1.-.78*smoothstep(.55,1.,hour()));
 return pal.foliage.w*(.25+.75*s)*(.35+.65*openCrown)*clamp(back*.85+wrap*.28,0.,1.25)*calm;
}
// The same page of the brush atlas and the same 3-tier + translucent foliage shading as tree crowns.
fn treeWash(i:Surface)->vec4f {
 let w=i.w;let d=distance(w,frame.eye.xyz);let fade=smoothstep(16.,65.,d);
 let n=normalize(i.n.xyz);
 let weights=pow(abs(n),vec3f(3.));let a=weights/max(.001,weights.x+weights.y+weights.z);
 let level=max(0.,log2(max(.01,d)*.15));let t=a.x*soft(w.zy*.53,5,level)+a.y*soft(w.xz*.53,5,level)+a.z*soft(w.xy*.53,5,level);
 let s=sunlight(w+n*.12,n);
 let light=smoothstep(-.27,.33,dot(n,frame.sun.xyz)+(t.x-.5)*1.53+.15*n.y)*(.35+.65*s);
 let hemi=smoothstep(-.15,.35,n.y*.65+dot(n,frame.sun.xyz)*.35);
 let colour=coat(mix(vec3f(.21,.26,.18),vec3f(.53,.59,.22),light),t,vec2f(.83,.56));
 let darkT=shaded()*pal.dark.rgb*2.0;
 let midT=shaded()*pal.mid.rgb*1.60+pal.bounce.rgb*.22;
 let litT=sunlit()*pal.lit.rgb;
 var c=colour*mix(mix(darkT,midT,hemi),litT,light);
 c+=mix(vec3f(.53,.59,.22),pal.foliage.rgb,.5)*sunlit()*foliageTranslucency(w,n,s,.5+.5*n.y);
 return vec4f(air(mix(c,vec3f(.51,.52,.33)*litT,fade*.52),w),1.);
}
fn fieldGlint(p:vec2f)->f32{
 let a=dot(p,vec2f(.867423,.497571));let b=dot(p,vec2f(-.497571,.867423));
 let warp=noise4(vec2f(b*.075,a*.02)).r*.95+noise4(vec2f(b*.31+40.,a*.08)).g*.13;
 let at=(frame.eye.w*10.5-a)/36.+warp;let k=floor(at);
 let l=(vec3f(fract(at))-vec3f(.12,.255,.40))/vec3f(.05,.08,.034);
 let torn=noise4(vec2f(b*.16+k*5.1,a*.05)).rgb;
 return min(1.,dot(exp(-l*l)*smoothstep(vec3f(.15,.10,.25),vec3f(.6,.6,.65),torn),vec3f(1.,.80,.50))*(.65+.95*noise4(vec2f(b*.052+k*7.3,k*3.1+a*.006)).b));
}

// Tufts painted on green ground, as dark as the blades that stand there: the meadow keeps its mass between them and where they
// thin out. They grow with the distance as the strokes do, so they never blur into one flat green.
fn turf(w:vec3f,al:vec3f,up:f32,far:f32)->f32{
 let green=smoothstep(.03,.12,al.g-max(al.r,al.b))*up;if(green<=0.){return 0.;}
 let level=log2(max(1.,far/5.));let whole=floor(level);let s=exp2(-whole);let q=w.xz+w.y*vec2f(.6,.4);
 let n=mix(noise4(q*13.*s).rg,noise4(q*6.5*s).rg,smoothstep(.4,1.,level-whole));
 return green*(.35+.65*smoothstep(.40,.60,n.r+.35*(n.g-.5)));
}
fn landHand(i:Surface)->vec4f{
 if((i.material&4096u)!=0u){return treeWash(i);}

 let n=normalize(i.n.xyz);let w=i.w;let up=smoothstep(.45,.75,n.y);let far=distance(frame.eye.xyz,w);
 let p=soil(i,far);let al=p.al;
 // 2-cascade sun shadows cover 220 m seamlessly; no 58 m cutoff pop.
 let field=settled(w,n);
 var see=field.r;
 let away=smoothstep(65.,150.,far);var foot=1.;
 if(away>0.&&up<1.){foot=mix(1.,mass(w,n,p.t.x),away*(1.-up));see*=mix(.35,1.,foot);}
 let paint=layPigment(al,n,see,i.tint.a*field.g,clamp((p.t.x-.5)*1.7,-1.,1.),up,0.,anyLamp(w,n,vec3f(.97053)),frame.sun.xyz,sunlit(),shaded(),deepest(),frame.mode.y,hour());
 var c=vec3f(paint.colour);let strength=f32(paint.strength);
 c=mix(cooler(c)*.82,c,mix(1.,foot,.75*(1.-strength)));
 if(land.sky.y>.01&&n.y>.65&&far<35.){let pond=noise4(w.xz*1.5).r*.86+noise4(w.xz*3.7).g*.14+land.sky.y*.08;c=water(i,c,pond,al).colour;}
 c*=mix(vec3f(1.),vec3f(.72,.82,.90),turf(w,al,up,far));
 let sand=i32(land.sky.w);
 if(sand>=0){
  let weight=mix(select(0.,1.,i32(i.material&15u)==sand),select(0.,1.,i32((i.material>>4u)&15u)==sand),i.n.w);
  if(weight>.001){c=mix(c,dune(w,n,field,far)*(1.+(p.t.x-.5)*.30),weight);}
 }
 let px=max(length(dpdx(i.uv)),length(dpdy(i.uv)));var pen=0.;
 if(px<.03){pen=penAt(i.uv,px,.2,vec2f(i.ignite))*(1.-smoothstep(.012,.03,px));c=mix(c,pal.line.rgb,pen*HATCH*.38*(1.-strength)*(1.-strength));}
 if((i.material&8192u)!=0u){
  let s=i.uv.x;let e=i.uv.y;
  let d=abs(e)+.45*sin(s*.27)+(p.t.x-.5)*.46;
  let ed=smoothstep(.67,1.56,abs(e-.43*sin(s*.39))+(p.t.x-.5)*1.6);
  let track=mix(vec3f(.79,.62,.40),vec3f(.57,.395,.235),ed);
  let dust=coat(track,p.t,vec2f(.46,.22))*mix(shaded()*pal.mid.rgb*1.5,sunlit()*pal.lit.rgb,.40+.60*see);
  c=mix(c,dust,(1.-smoothstep(2.4,5.3,d))*.46);
 }
 if((i.material&16384u)!=0u){
  let lime=vec3f(.83,.79,.70)*(.72+.28*p.t.x)*i.tint.r;
  let limePaint=layPigment(lime,n,see,i.tint.a*field.g,0.,up,0.,vec3f(0.),frame.sun.xyz,sunlit(),shaded(),deepest(),frame.mode.y,hour());
  c=vec3f(limePaint.colour);
 }
 if((i.material&32768u)!=0u){
  let bed=sandstone(w,vec3f(.808,.529,.380));
  let bedPaint=layPigment(bed.al,n,see,i.tint.a*field.g,0.,up,0.,vec3f(0.),frame.sun.xyz,sunlit(),shaded(),deepest(),frame.mode.y,hour());
  c=mix(c,vec3f(bedPaint.colour)*(1.-bed.pen*.42),.93);
 }
 c*=soleContact(w);
 if(rent>=.63){return vec4f(air(c,w),1.);}
 var drawing=c;
 if(!paintOnly&&rent<.03){let grey=vec3f(dot(c,vec3f(.30,.56,.14)));let stone=vec3f(dot(al,vec3f(.29,.57,.14)));drawing=paperInk(w,grey,stone,field.r,vec3f(0.),vec4f(.5,pen*.8,0.,0.),2u)*soleContact(w);}
 return vec4f(air(stitchAt(c,drawing),w),1.);
}
// The distance, for the picture that is made once: 3-tier biome tones + height-grounded valley mist.
fn farPaint(colour:vec3f,w:vec3f,n:vec3f,uv:vec2f,distance_:f32)->vec3f{
 let v=w-frame.eye.xyz;let steep=smoothstep(.86,.70,n.y);
 let at=vec2f(atan2(v.x,v.z),v.y/max(length(v.xz),1.)*1.5)*3.0239; // 19 sheets round the horizon
 let t=textureSampleLevel(strokeSheet,coreRepeat,mix(at*vec2f(1.,1.6),turned(at,.7+.5*n.x),step(.5,steep)),1,1.6).rg;
 let big=textureSampleLevel(strokeSheet,coreRepeat,at*vec2f(.32,.63)+.37,1,1.).rg;
 let load=(t.x-.5)*.55+(big.x-.5)*.75;
 let nl=dot(n,frame.sun.xyz);var lit=smoothstep(-.05,.05,nl+load*.45-.04);
 lit*=mix(1.,mix(.35,1.,smoothstep(-.1,.1,big.y-.45)),steep);
 let al=coat(mix(colour,vec3f(dot(colour,vec3f(.3,.55,.15))),.12),mix(big,t,.35),vec2f(.50,.55));
 let hemi=smoothstep(-.15,.38,n.y*.55+dot(n,normalize(frame.sun.xyz+vec3f(0.,.5,0.)))*.45+pal.mid.w);
 let darkT=shaded()*pal.dark.rgb*1.85;
 let midT=shaded()*pal.mid.rgb*1.55+pal.bounce.rgb*.20;
 let shade=mix(mix(cooler(al)*.9,al,.25)*darkT,al*midT,hemi);
 let light=mix(al,warmer(al),pal.lit.w)*sunlit()*pal.lit.rgb;
 let c=mix(shade,light,lit);
 // Height-grounded valley mist + backlit sun phase matching air() and airTable().
 let heightAbove=max(0.,w.y-pal.bounce.w);
 let valley=exp(-heightAbove*.072);
 let q=log2(max(distance_,60.)/60.)*1.12+load*.14;let step_=floor(q)+smoothstep(.72,1.,fract(q));
 let toward=pow(clamp(dot(normalize(v),frame.sun.xyz)*.5+.5,0.,1.),3.5);
 let haze=mix(frame.fog.rgb,pal.mist.rgb,.65)*(.92+.14*valley)+sunlit()*toward*(.20+.22*valley)*(1.-.80*frame.mode.y);
 let mistAmt=clamp(1.-exp(-(.22+.18*valley)*pal.mist.w*step_*(1.+.45*frame.mode.y)),0.,.92);
 return mix(c,haze,mistAmt);
}
// END painter


// BEGIN shared-surface
// Unified 3-tier tonal lighting ramp (dark hue-shifted shadow, cool hemisphere bounce mid-tone, warm directional lit).
// Shared across walls, stone, cliffs, terrain, roofs, floors and trees.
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
 let key=vec3h(keyLight);let sh=vec3h(shade);let floorPart=f16(up);
 let dry=(1.h-rain)*(1.h-night);
 let halfSun=normalize(sun+vec3f(0.,.55,0.));
 let hemi=smoothstep(-.18h,.36h,f16(n.y)*.55h+f16(dot(n,halfSun))*.45h+f16(pal.mid.w)+f16(lip)*.28h);
 // Tier 1: dark hue-shifted shadow
 let darkT=sh*vec3h(pal.dark.rgb)*mix(1.62h,1.88h,floorPart)+vec3h(deep)*.22h*dry;
 // Tier 2: cool hemisphere sky + warm/cool ground bounce mid-tone
 var bounce=vec3h(pal.bounce.rgb)*key*(1.h-.65h*night)*(1.h-.45h*rain);
 if(up<1.){
  let reach=f16(1.-smoothstep(.1,4.8,rise));
  bounce*=mix(.45h,1.25h,reach);
 }else{
  bounce*=.32h;
 }
 let midT=sh*vec3h(pal.mid.rgb)*mix(1.38h,1.62h,floorPart)+bounce+key*(1.h-.68h*night)*mix(.08h,.05h,floorPart);
 let shadowTier=mix(darkT,midT,hemi);
 // Tier 3: warm directional lit
 let strength=s*smoothstep(-.05h,.05h,nl+f16(lip)*.56h*smoothstep(-.07h,.26h,nl));
 let litT=key*vec3h(pal.lit.rgb)*mix(.96h,1.08h,smoothstep(.15h,.75h,nl));
 let tone=mix(mix(shadowTier,litT,strength),mix(shadowTier*.76h,key,mix(.16h,.24h,floorPart)+.46h*strength),rain);
 let local=vec3h(lamps)*(al*.95h+.078h)*mix(.88h,1.h,floorPart);
 // Subtle hue-shift between cool shadow and warm sun-kissed lit planes.
 let tintedAl=mix(mix(coolH(al)*.92h,al,hemi),mix(al,warmH(al),f16(pal.lit.w)),strength);
 var c=tintedAl*tone+local;
 if(up<1.){
  c+=al*(1.h-floorPart)*(.045h*s+night*local*.16h+vec3h(.14,.12,.11)*smoothstep(.2h,.49h,al.r)*rain*(1.h-night));
 }
 c*=mix(vec3h(deep)*1.48h,vec3h(1.),ao);
 return Impression(c,tone,local,strength);
}
// Between the two calls: wet paper, worn edges, gold leaf or reflection.
fn pressPigment(base:vec3f,tone:vec3f,mark:vec4f,reliefAlpha:f32,lip:f32,up:f32,line:vec3f)->vec3f{
 let c=vec3h(base);let tooth=f16(reliefAlpha-.5);
 let dim=1.h-smoothstep(.42h,.91h,dot(vec3h(tone),vec3h(.3,.59,.11)));
 var result=c*(1.h+(f16(mark.r)-.5h)*.91h+tooth*.34h+f16(lip)*.21h);
 result=mix(result,vec3h(line),mix(.62h,.46h,f16(up))*max(f16(mark.g),f16(mark.b)*dim*.86h)*(.28h+dim));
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

// Each horizontal course has its own pitch and origin. Each perpendicular
// joint belongs to its two neighbours. No modulo of a texture or the world.
fn courseBits(q:vec2i)->vec3f{
 let p=bitcast<vec2u>(q);
 let seed=p.x*0x9e3779b1u+p.y*0x85ebca77u+0xc2b2ae3du;
 let z=(seed^(seed>>16u))*0x7feb352du;
 let k=(z^(z>>15u))*0x846ca68bu;
 return vec3f((vec3u(k^(k>>16u))>>vec3u(0,10,20))&vec3u(1023))/1023.;
}
// No loop and no array of the frame read by number: that alone cost 1.6 ms.
fn soleOf(w:vec3f,s:vec3f)->f32{
 let a=w-s;return (1.-smoothstep(.028,.052,dot(a.xz,a.xz)+.05*(noise4(w.xz*7.).r-.5)))*(1.-smoothstep(.01,.17,abs(a.y)));
}
fn treads(w:vec3f,s:vec4f)->f32{let a=(w-s.xyz)/max(s.w,.01);if(dot(a.xz,a.xz)>1.6||abs(a.y)>.9){return 0.;}return (1.-smoothstep(.55,1.15,length(a.xz)+.18*(noise4(w.xz*5.).r-.5)))*(1.-smoothstep(.05,.9,abs(a.y)));}
fn soleContact(w:vec3f)->f32{
 var heavy=1.;if(frame.heavy[0].w>0.){heavy=1.-.62*max(treads(w,frame.heavy[0]),treads(w,frame.heavy[1]));}
 return heavy*(1.-.52*frame.soleL.w*max(soleOf(w,frame.soleL.xyz),soleOf(w,frame.soleR.xyz)));
}
fn sett(i:Surface)->vec4f{return slabs(i);}
fn slabs(i:Surface)->vec4f{return stones(i);}
fn reliefAt(i:Surface,wall:bool)->vec4f{return flatPage(i.uv);}
fn panel(i:Surface,ground:bool,wall:bool,chart:vec2f)->vec4f{
 let w=i.w;let k=select(1,2,ground);
 let uv=i.uv*.25;
 let n=normalize(i.n.xyz);
 var field=settled(w,n);
 var relief=vec4f(0.);
 let course=ground&&(i.material==23u||i.material==38u||i.material==43u||i.material==2u);
 if(course){relief=sett(i);}else{relief=reliefAt(i,wall);}

 let al=vec3h(relief.rgb*i.tint.rgb);
 let g=i.uv;
 var mark=vec4f(.5,0.,0.,0.);
 if(course){mark=mix(vec4f(.5,0.,0.,0.),mark,vec4f(.2,.8,.8,.45));}
 let visibility=field.x;
 var lookupLamp=vec3f(0.);if(frame.mode.w!=4.){lookupLamp=anyLamp(w,n,vec3f(.97053));}
 let ao=f16(field.y);
 let rain=f16(select(frame.mode.y,0.,clearSky));let key=vec3h(sunlit());
 // A burin grazes the raised edges of the brickwork. The pigment itself
 // carries the relief: one offset strike, no separate normal sheet.
 var lip=0.h;
 if(!ground){
    var seat=i;seat.uv+=vec2f(.0019,-.0024)*4.;
    lip=f16((relief.a-.5)*1.1);
 }
 let up=select(0.,1.,ground);
 let laid=layPigment(vec3f(al),n,visibility,f32(ao),f32(lip),up,foundation(w),lookupLamp,
   frame.sun.xyz,sunlit(),shaded(),deepest(),select(frame.mode.y,0.,clearSky),hour());
 let strength=laid.strength;let tone=laid.tone;let local=laid.local;
 var c=laid.colour;var wash=vec3h(0.);
 if(course&&(paintOnly||here>=1.)){
  let dusk=f16(1.-abs(hour()*2.-1.));
  let fieldTone=noise4(w.xz*vec2f(.11,.17)+2.73).rg-.5;
  let variation=f16(.97+.16*fieldTone.x+.085*fieldTone.y);
  let bounce=vec3h(.280,.177,.353)*al*(.69h+.31h*ao);
  let ochre=al*vec3h(.90,.605,.535);
  let glow=mix(bounce,ochre,strength);
  c=mix(c,glow*variation+local,.87h*dusk);
 }
 if(ground){
  let reach=1.-smoothstep(10.,23.,distance(w,frame.eye.xyz));
  if(reach>0.||rain>0.||i.material==7u){
  let base=w.xz+select(vec2f(0.),vec2f(.51,.68)*floor(w.y*7.),i.material==43u);
  var pw=base;if(rain>0.){pw+=(slow(base*3.)-.5)*.10;}
  // Rain joins the low places of the paving into puddles.
  var spread=noise4(base*vec2f(.51,.89)+vec2f(31.,.71)).r;var bay=0.;
  if(rain>0.){let bend=(slow(base*.9+5.)-.5)*.9;spread=slow((pw+bend)*vec2f(.43,.61)+vec2f(31.,.71)).r;bay=slow(pw*2.1+bend).y-.5;}
  let texture=noise4(pw*vec2f(2.4,4.7)+7.).g;
  let pond=select(0.,.80*spread+.13*bay+.165,rain>0.);
  let margin=min(i.n.w,i.ignite-.24);
  let basin=smoothstep(.055,.30,margin+.044*(mark.r-.5));
  let coverage=select(pond*reach*basin*smoothstep(.22,.58,f32(ao))-.12*f32(rain),1.,i.material==7u);
  if(i.material==43u){
   let nib=clamp(.65+.45*mark.r+.33*noise4(w.xz*12.).g,.55,1.35);
   let cut=i.n.w+.018*(nib-1.);
   let nick=(1.-smoothstep(.015,.047*nib,cut))*(.37+.53*nib);
   let bevel=(1.-smoothstep(.015,.083,cut))*smoothstep(.0,.017,cut);
   let back=1.-smoothstep(.09,.36,i.ignite+.041*(nib-1.));
   let damp=smoothstep(.18,.57,1.-f32(ao)+.24*back);
   let green=smoothstep(.43,.69,texture+.43*(spread-.5)+.28*(mark.r-.5))*damp;
   c*=1.h-.27h*f16(back);
   c=mix(c,vec3h(.127,.164,.115)+strength*vec3h(.18,.19,.037),f16(green*.82));
   c=mix(c,key*.95h,f16(nick)*(.20h+.41h*strength));
   c+=vec3h(.063,.044,.023)*f16(bevel);
  }
  let puddle=water(i,vec3f(c),coverage+.061*select(frame.mode.y,0.,clearSky),vec3f(al));
  c=vec3h(puddle.colour)*f16(soleContact(w));wash=vec3h(puddle.wash);
  }
 }
 if(i.material==44u){
  c=c*vec3h(.62,.60,.69)+vec3h(.069,.049,.097)*(.7h+.3h*ao);
  c=mix(c,key*.77h,.7h*f16(1.-smoothstep(.0,.015,i.n.w)));
 }
 var result=c;
 if(!inkOnly&&rent>-.03){
  result=vec3h(pressPigment(vec3f(c),vec3f(tone),mark,relief.a,f32(lip),up,pal.line.rgb));
 }
 var drawing=result;
 if(!paintOnly&&rent<.03){
  // Sunlit paving keeps its pink at dusk: settled.
  level=n.y;drawing=vec3h(paperInk(w,vec3f(c),vec3f(al),f32(strength)*(.55+.45*max(0.,dot(frame.sun.xyz,n))),vec3f(local),mark,u32(k)));
  if(ground&&rain>0.){
   drawing=mix(mix(mix(drawing,vec3h(.17),wash.x*rain),vec3h(pal.line.rgb),wash.y),vec3h(1.),wash.z);
  }
 }
 if(!paintOnly&&rent<.63){result=vec3h(stitchAt(vec3f(result),vec3f(drawing)));}
 return vec4f(air(vec3f(result),w),1.);
}
fn surfaceAt(i:Surface,k:u32)->vec4f{
 let w=i.w; let plane=normalize(i.n.xyz);var n=plane;
 let q=stockAt(i);
 let g=i.uv*select(1.,.61,i.material==6u);
 var mark=vec4f(.5,0.,0.,0.);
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
  al+=.095*sunlit()*(1.-smoothstep(.0,.018,abs(bias-.085)))*smoothstep(-.4,.75,tuck);
  mark=vec4f(.5+(mark.r-.5)*.49,mark.gba*.24);
 }
 al=mix(al,al*1.25+.13,wear*.85);

 var s=0.;var local=vec3f(0.);var c=vec3f(0.);
 if(k!=8u){
 s=sunlight(w,plane);
 local=anyLamp(w,n,al);
 let laid=layPigment(al,n,s,1.,(mark.r-.5)*.5,smoothstep(.45,.75,n.y),foundation(w),local,frame.sun.xyz,sunlit(),shaded(),deepest(),select(frame.mode.y,0.,clearSky),hour());
 c=vec3f(laid.colour);
 }else{
  let glow=i.ignite;
  let on=glow+select(frame.mode.y,0.,clearSky)*(1.-glow)*(1.-.85*sin(hour()*3.14159265));
  c=al*(.79+.56*on);c*=min(1.,1./max(c.r,max(c.g,c.b)));c*=mix(vec3f(1.),vec3f(1.,.86,.62)*(1.04-.22*smoothstep(.45,.6,noise4(i.uv*1.3).r)),here*min(1.,on));
  if(al.r>al.b&&foundation(w)>3.){c+=vec3f(.22,.39,.17)*pow(max(0.,dot(n,normalize(frame.eye.xyz-w))),1.5)*(.18+.82*on);}
 }
 var result=c;
 if(!inkOnly&&rent>-.03){
 let dim=1.-smoothstep(.42,.91,dot(c,vec3f(.3,.59,.11))/max(.092,dot(al,vec3f(.3,.59,.11))));
 let pressure=max(mark.g,mark.b*dim*.86);
 result=c*(1.+(mark.r-.5)*.78)+wear*sunlit()*.07;
 result=mix(result,pal.line.rgb,.39*pressure*(.28+dim));
 result*=1.-.32*mark.a*dim;
 result=mix(c,result,.76);
 }
 var drawing=result;
 if(!paintOnly&&rent<.03){
  level=n.y;drawing=paperInk(w,c,al,s*smoothstep(-.04,.04,dot(n,frame.sun.xyz))*(.55+.45*max(0.,dot(n,frame.sun.xyz))),local,mark,k);
 }
 if(!paintOnly&&rent<.63){result=stitchAt(result,drawing);}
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

@fragment fn sky(@builtin(position) pix:vec4f)->@location(0) vec4f{
 let p=pix.xy/frame.screen.xy*vec2f(2.,-2.)+vec2f(-1.,1.);
 let r=frame.invVP*vec4f(p,.5,1.);
 let d=normalize(r.xyz-frame.eye.xyz*r.w);
 return skyAt(d,false);
}
@fragment fn mirrorSky(@builtin(position) pix:vec4f)->@location(0) vec4f{
 let p=pix.xy/ceil(frame.screen.xy*.42)*vec2f(2.,-2.)+vec2f(-1.,1.);
 let r=frame.invVP*vec4f(p,.5,1.);
 let v=normalize(r.xyz-frame.eye.xyz*r.w);
 return skyAt(reflect(v,frame.focal.xyz),true);
}
// The painted sky, gouache. Needs clouds (sky.js) and strokeSheet (sheet.js).
// across: whole times round, so south has no seam
fn sweep(p:vec2f,across:f32,up:f32)->f32{return textureSampleLevel(clouds,coreRepeat,vec2f(p.x*across*.15915494,p.y*up),0.).a-.5;}
fn skyAt(d:vec3f,mirror:bool)->vec4f{
 if(!clearSky&&(frame.mode.x<1.||frame.ebb.w>0.)){dome=clamp(d.y,0.,1.);takeSide(frame.eye.xyz+d*14.);}
 // where the ink dries the colours come back from the settled day's
 let s0=mix(pal.s0.rgb,vec3f(.9412,.8941,.8),day);let s1=mix(pal.s1.rgb,vec3f(.9137,.7255,.549),day);let s2=mix(pal.s2.rgb,vec3f(1.,.2902,.1098),day);
 let c0=mix(pal.c0.rgb,vec3f(1.,.9804,.9412),day);let c1=mix(pal.c1.rgb,vec3f(.8471,.7647,.6588),day);let mist=mix(frame.fog.rgb,vec3f(.9255,.8235,.698),day);
 let az=atan2(d.x,d.z);let night=hour();let rain=frame.mode.y;let t=frame.dye[11].w;
 let s=frame.sun.xyz;let sr=length(d-s);let arc=exp(-sr*2.85);let bloom=exp(-sr*6.);let dusk=1.-abs(night*2.-1.);
 let p=vec2f(az,atanh(clamp(d.y,-.2,.93)));
 let rag=noise4(vec2f(d.x*67.+d.z*81.,d.y*153.)).rg-.5;
 // the air: wide strokes of three close tones, each picked up a little higher or lower on the way from the horizon
 let lean=sin(az*2.)*.06;
 let a0=sweep(p+vec2f(0.,lean),3.,1.5);
 let a1=sweep(p+vec2f(.7,.31+lean),8.,4.1);
 let brush=a0*.75+a1*.25;
 var height=d.y+brush*.26;
 let violet=mix(s0,deepest(),.22);
 var c=mix(s1*.88+mist*.12,violet,smoothstep(.02,.58,height-.18*arc));
 c=mix(c,s2,smoothstep(.05,.91,arc+brush*.22)*.88);
 c+=vec3f(.36,.20,.065)*bloom*dusk;
 c*=1.+brush*.15+a1*vec3f(.07,0.,-.07);
 let behind=c; // the air without the sun's own disc: a cloud before it hides it
 let radius=mix(.068,.048,smoothstep(.64,.99,night));
 let penumbra=sr+rag.y*.0022-radius;let aa=max(.0003,fwidth(sr));
 let disc=1.-smoothstep(-aa,aa,penumbra);let corona=(1.-smoothstep(0.,.094,penumbra+brush*.03))*.35;
 let paper=mix(vec3f(1.,.927,.70),vec3f(.80,.88,1.),smoothstep(.59,.98,night));
 c=mix(c,paper,disc+corona*(1.-disc));
 let haze=mix(mist+sunlit()*vec3f(.2,.25,.23)*arc,behind,.13);
 let low=1.-smoothstep(.02,.19,d.y+brush*.16);
 c=mix(c,haze*(1.+brush*.10),low*.87);
 // the clouds: they drift, and swell a little as they go; their strokes are theirs
 let q=p+vec2f(t*.0009,0.);let slow=textureSampleLevel(strokeSheet,coreRepeat,vec2f(q.x*3.*.15915494,q.y*.5+t*.0006),1,4.).rg-.5;let at=q+slow*vec2f(.13,.09);
 // two moments of the same clouds, 30 s apart, one in each half
 let turn=t/30.;let n=floor(turn);let odd=n-2.*floor(n*.5);let k=max(0.,(turn-n-.03)/.97);
 let v=(1.-clamp(at.y/.85,.004,.996))*.5;
 let m=mix(textureSampleLevel(clouds,coreRepeat,vec2f(at.x*.15915494,v+.5*odd),0.),textureSampleLevel(clouds,coreRepeat,vec2f(at.x*.15915494,v+.5*(1.-odd)),0.),k);
 let b0=sweep(at,7.,3.4);
 let b1=sweep(vec2f(at.x+.3,at.y+.16*sin(at.x*5.)),13.,6.3);
 let fine=noise4(at*vec2f(330.,410.)).r-.5;
 let wet=.5-.36*rain-.10*rain*(slow.x+slow.y);
 let field=m.r-wet;
 var edge=field+b0*.42+fine*.10;
 let run=max(fwidth(edge),.0008);let soft=max(run*.75,.012);
 let cover=smoothstep(-soft,soft,edge);
 if(cover>0.){
  let side=(s.x*d.z-s.z*d.x)*inverseSqrt(max(.0001,dot(s.xz,s.xz)*dot(d.xz,d.xz)));
  let toward=normalize(vec2f(side*.85,.95));
  let lit=dot(m.gb*2.-1.,toward)*(1.-.75*rain)-.22*rain;
  let deep=mix(mix(mix(c1,violet,.34)*(.96-.27*rain),behind,.34),mix(deepest(),s0,.42),.78*rain);let warm=mix(mix(c0,paper,.21*arc),deep*1.55,.70*rain);
  let far=1.-smoothstep(.06,.42,d.y);
  var paint=vec3f(0.);
   let l=lit+b0*.34+b1*.22+fine*.07;let w=max(run*.6,.03);
   paint=mix(deep,mix(deep,warm,.42),smoothstep(-.16-w,-.16+w,l));
   paint=mix(paint,warm,smoothstep(.26-w,.26+w,l)*.90);
   paint*=1.+(b0+b1)*.10;

  paint=mix(paint,haze,far*.50);
  // the pen: only here and there, and mostly where the light is not
   let wide=1.7;let near=1.-smoothstep(wide*.6,wide*1.3,abs(edge-soft)/run*(.7+.9*(fine+.5)));
   let here_=smoothstep(.10,.16,slow.x*1.1+b1*.45-lit*.16);
   paint=mix(paint,mix(pal.line.rgb,haze,far*.45),near*here_*.72);

  if(frame.bolt.w>0.){
    let level=1./max(.05,length(d.xz));let up=d.y*level-frame.bolt.z*.72;
    let g=frame.bolt.w*exp(-3.6*length(vec2f(length(d.xz*level-frame.bolt.xy),up*.62)));
    let v=g*(1.+1.3*lit+b0*1.2+b1*.8);let lip=(1.-smoothstep(.05,.09,edge+b1*.06))*(1.-.85*far);
    paint=mix(paint,vec3f(.50,.40,.66),smoothstep(.13,.15,v)*.55);
    paint=mix(paint,vec3f(.80,.63,.76),smoothstep(.33,.35,v)*.60);
    paint=mix(paint,vec3f(1.,.93,.88),max(smoothstep(.62,.64,v)*.55,lip*smoothstep(.23,.26,g)*.80));
   }
   c=mix(c,paint,cover);
 }
 c=mix(c,mix(shaded(),deepest()*1.3,.86*smoothstep(.03,.34,d.y))*(1.+brush*.3),rain*(.20+smoothstep(.02,.30,d.y)*.30+.24*(1.-arc)));
 c*=1.+(noise4(vec2f(d.x*811.+d.z*701.,d.y*967.)).a-.5)*.045; // paper
 c=murky(c,mix(90.,12.,smoothstep(0.,.9,d.y)),1.);
 if(frame.mode.x>=1.){return vec4f(c,1.);}
 let mono=dot(c,vec3f(.32,.56,.12));
 let e=.02+1.06*mono+(skyGrain(vec2f(az,d.y)*22.,az,22.)-.5)*.084;
 var grey=mix(vec3f(.105,.11,.135),vec3f(.215,.22,.25),smoothstep(.17,.23,e));
 grey=mix(grey,vec3f(.37,.375,.40),smoothstep(.32,.37,e));
 grey=mix(grey,vec3f(.60,.605,.62),smoothstep(.49,.53,e));
 grey=mix(grey,vec3f(.95,.945,.925),smoothstep(.70,.74,e));
 let day=mix(vec3f(.66),vec3f(.955),smoothstep(.57,.63,mono));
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
 if(select(frame.mode.y,0.,clearSky)+hour()<=0.){return vec3f(1.);}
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
// Leaves and grass in the same ink. The colour of the light is taken out first.
fn gardenInk(c0:vec3f,w:vec3f,leaves:bool)->vec3f{
 let c=c0/max(sunlit(),vec3f(.06));
 let h=vec2f(w.x+w.z*.83,w.y+w.z*.71);let g=vec2f(.8*h.x+.6*h.y,-.6*h.x+.8*h.y);
 let e=.05+1.5*lum(c)+(noise4(g*1.7).r-.5)*.12+(noise4(g*7.).g-.5)*.05;
 let grey=.10+.27*smoothstep(.17,.23,e)+.27*smoothstep(.36,.42,e)+.30*smoothstep(.60,.66,e);
 let red=select(0.,smoothstep(.10,.22,c.r-max(c.g,c.b)),leaves);
 return mix(vec3f(grey),mix(vec3f(.52,.055,.035),vec3f(1.,.24,.08),smoothstep(.2,.5,e)),red);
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
 let hemi=smoothstep(-.15,.35,n.y*.6+a.local.z*.4);
 c*=mix(mix(shaded()*pal.dark.rgb*2.0,shaded()*pal.mid.rgb*1.65,hemi),sunlit()*pal.lit.rgb,.25+.75*s);
 c+=mix(l1,pal.foliage.rgb,.35)*sunlit()*foliageTranslucency(a.w,n,s,.5+.5*a.local.z);
 c=(c+.03)*mix(a.gain,vec3f(1.),day)-.03;
 let mid=p.y+.065*sin(p.x*3.+seed*8.);
 let aa=max(.018,fwidth(mid)*.59);
 let width=clamp(.060-.046*(p.x+.5),.004,.07);
 let stem=(1.-smoothstep(width-aa,width+aa,abs(mid)))*smoothstep(.44,.77,seed)*(1.-smoothstep(.24,.84,p.x));
 let lit=smoothstep(.17,.61,dot(c,vec3f(.30,.59,.11)));
 let facet=smoothstep(-aa,aa,mid);
 let notch=(1.-smoothstep(.042-aa,.042+aa,abs(p.x-.12-.96*abs(p.y))))*step(.82,seed);
 let cut=max(stem,notch);var leaf=c*(.84+.19*facet)+vec3f(.11,.06,.02)*lit*facet;
 leaf=mix(leaf,mix(vec3f(.24,.03,.025),vec3f(1.,.89,.50),lit),cut*.85);
 if((paintOnly||here>=1.)){let lit=leaf+vec3f(.051,.035,.021)*smoothstep(2.5,4.,foundation(a.w))*(1.-hour());return vec4f(air(lit,a.w),1.);}
 let intensity=lum(leaf/max(sunlit(),vec3f(.06)));
 var block=mix(vec3f(.55,.049,.015),vec3f(1.,.248,.064),smoothstep(.12,.40,intensity));
 block=mix(block,mix(vec3f(.17,.015,.014),vec3f(1.,.93,.85),lit),cut*.75);
 leaf+=vec3f(.051,.035,.021)*smoothstep(2.5,4.,foundation(a.w))*(1.-hour());
 return vec4f(air(stitch(leaf,block,a.w),a.w),1.);
}
fn grassPigment(a:Vein)->vec4f{
 let s=gardenSun(a.w+vec3f(0,.05,0),a.n,.45);let bl=noise4(a.w.xz*5.).r;
 // Far off a blade is one touch of its lit middle: its dark root would lie on the meadow like pepper.
 let y=mix(a.local.y,.42+.30*a.local.y,smoothstep(12.,45.,distance(a.w,frame.eye.xyz)));let seed=a.local.w;
 let g0=vec3f(.173,.275,.196);let g1=vec3f(.392,.533,.235);let g2=vec3f(.824,.8,.384);
 var c=mix(g0*.75,g0,smoothstep(0.,.25,y));c=mix(c,g1*(.82+.4*bl),smoothstep(.15,.65,y));
 c=mix(c,mix(g1*1.35,g2,.55),smoothstep(.55,1.,y)*(.25+.75*s));
 if(seed>.965){c=mix(c,vec3f(1.,.45,.16),smoothstep(.72,.76,y));}
 else if(seed>.94){c=mix(c,vec3f(1.,.96,.86),smoothstep(.76,.80,y));}
 let hemi=smoothstep(.1,.75,y);
 c*=mix(mix(shaded()*pal.dark.rgb*2.0,shaded()*pal.mid.rgb*1.70,hemi),sunlit()*pal.lit.rgb,s*.82+.18);
 c+=mix(g2,pal.foliage.rgb,.45)*sunlit()*foliageTranslucency(a.w,a.n,s,y)*(.35+.65*y);
 c=(c+.03)*mix(a.gain,vec3f(1.),day)-.03;
 if((paintOnly||here>=1.)){return vec4f(air(c,a.w),1.);}
 return vec4f(air(stitch(c,gardenInk(c,a.w,false),a.w),a.w),1.);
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
struct Glass{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3h,@location(2) lamps:vec3h,@location(3) @interpolate(flat) dye:vec4h}
struct Thin{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec4h,@location(2) uv:vec2f,@location(3) loc:vec3f,@location(4) tread:vec2h,@location(5) @interpolate(flat) a:vec4u,@location(6) @interpolate(flat) b:vec4u}
// a direction in one number: the ball folded onto a square
fn folded(d:vec3f)->u32{let v=d/(abs(d.x)+abs(d.y)+abs(d.z));let o=select(vec2f(-1.),vec2f(1.),v.xy>=vec2f(0.));return pack2x16snorm(select((1.-abs(v.yx))*o,v.xy,v.z>=0.));}
fn unfolded(u:u32)->vec3f{let q=unpack2x16snorm(u);let z=1.-abs(q.x)-abs(q.y);let o=select(vec2f(-1.),vec2f(1.),q>=vec2f(0.));return normalize(vec3f(select((1.-abs(q.yx))*o,q,z>=0.),z));}
fn packed(r:Ray)->Thin{
 let own=vec3u(r.own*511.99);let bits=own.x|(own.y<<9u)|(own.z<<18u)|(u32(r.axisX.w)<<27u)|(select(0u,1u,r.axisY.w>0.)<<28u)|(u32(r.tread.z)<<29u);
 return Thin(r.clip,r.w,vec4h(vec4f(r.n,min(r.loc.w,9.))),r.uv,r.loc.xyz,vec2h(r.tread.xy),
  vec4u(pack2x16float(r.dye.rg),pack2x16float(r.dye.ba),bits,bitcast<u32>(-1.-r.size.w)),
  vec4u(folded(r.axisX.xyz),folded(r.axisY.xyz),pack2x16float(r.size.xy),pack2x16float(vec2f(r.size.z,r.form.z))));
}
fn opened(c:Thin)->Ray{
 let bits=c.a.z;let x=unfolded(c.b.x);let y=unfolded(c.b.y);let hand_=select(-1.,1.,(bits&0x10000000u)!=0u);let s=unpack2x16float(c.b.w);let dim=vec3f(unpack2x16float(c.b.z),s.x);let n=vec3f(c.n.xyz);
 let what=bitcast<f32>(c.a.w); // under -1 a form of the list, over it the plan of a wall
 return Ray(c.clip,c.w,n,c.uv,vec4f(unpack2x16float(c.a.x),unpack2x16float(c.a.y)),vec3f(0.),vec3f(c.loc.xy/max(dim.xy,vec2f(1e-5))+.5,s.y),vec3f(vec2f(c.tread),f32((bits>>29u)&3u)),max(0.,what),vec2f(-1.),
  vec4f(c.loc,f32(c.n.w)),normalize(vec3f(dot(n,x),dot(n,y),dot(n,cross(x,y))*hand_)*dim),vec4f(dim,-1.-what),vec3f(vec3u(bits,bits>>9u,bits>>18u)&vec3u(511u))/511.,vec4f(x,f32((bits>>27u)&1u)),vec4f(y,hand_));
}
fn normal3(h:Body,a:vec3f)->vec3f{
 let v=normalize(a);if(h.y.w<10.){return v;}
 let m=poses[u32(h.y.w)];return vec3f(dot(m.x.xyz,v),dot(m.y.xyz,v),dot(m.z.xyz,v));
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
 // the thing's own axes, so that paint, light and pen turn with it
 let ax=normal3(h,h.x.xyz);let ay=normal3(h,h.y.xyz);let az=normal3(h,h.z.xyz);
 let dim=vec3f(length(h.x.xyz),length(h.y.xyz),length(h.z.xyz));
 let own=fract(sin(vec3f(dot(h.o.xyz,vec3f(12.99,78.2,37.7)),dot(h.o.xyz,vec3f(39.3,11.1,83.1)),dot(h.o.xyz+dim,vec3f(73.1,52.2,9.1))))*4375.85);
 let still=h.o.xyz+h.x.xyz*p.x+h.y.xyz*p.y+h.z.xyz*p.z;
 return Ray(frame.viewProj*vec4f(q,1.),w,N,select(select(uv,vec2f(dot(still.xz,select(vec2f(.707,-.707),vec2f(.707,.707),h.z.x*h.z.z<0.)),still.y),h.tint.w==-5.),cardUV*dim.y,(k==49u||k==52u)&&h.o.w==3.),vec4f(h.tint.rgb,h.x.w),lamps,vec3f(p.xy+.5,seed),tread,max(0.,h.tint.w),select(vec2f(-1.),chart,ok),
  vec4f(p*dim,select(9.,still.y-h.z.w,h.o.w==0.||h.o.w==3.)),n,vec4f(dim,-1.-h.tint.w),own,vec4f(ax,select(0.,1.,h.o.w==3.)),vec4f(ay,select(-1.,1.,dot(cross(ax,ay),az)>0.)));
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
@vertex fn world(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->Thin{
 let ix=point&65535u;let id=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;let words1=bookOfForms[ix*2u+1u];let n=vec3f(words0.w,words1.xy);let uv=words1.zw;
return packed(bodyVertex(p,n,uv,id,false));}
@vertex fn mirrorWorld(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->Glass{
 let ix=point&65535u;let id=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;let words1=bookOfForms[ix*2u+1u];let n=vec3f(words0.w,words1.xy);let uv=words1.zw;
let r=bodyVertex(p,n,uv,id,true);
 // Drop cables, rails and other thread-thin solids from the sea mirror.
 let dims=r.size.xyz;
 let breadth=max(min(dims.x,dims.y),min(max(dims.x,dims.y),dims.z));
 if(abs(frame.focal.w)<.6&&breadth<.32&&r.dye.w!=5.){
  return Glass(vec4f(2.,2.,2.,1.),r.w,vec3h(0.),vec3h(0.),vec4h(0.));
 }
 return Glass(r.clip,r.w,vec3h(r.n),vec3h(r.lamps),vec4h(r.dye));}
@fragment fn mirrorInk(i:Glass)->@location(0) vec4f{
 let k=u32(vec4f(i.dye).w);
 if(dot(frame.focal,vec4f(i.w,1.))<.055||k==38u||k==23u||k==2u||k==40u||k==7u||k==29u||((k>=53u&&k<=57u)||k==59u)){discard;}
 let t=vec4f(i.dye).rgb*mix(frame.shade.rgb,frame.key.rgb,.14+.72*max(0.,dot(frame.sun.xyz,vec3f(i.n))));
 return vec4f(select(t+vec3f(i.lamps),vec3f(1.,.52,.11),vec4f(i.dye).w==5.||vec4f(i.dye).w==13.),1.);
}
// The plain colour of a built thing: its tint times the mean of its sheet.
fn plainOf(k:u32,dye:vec3f,uv:vec2f)->vec3f{
 if(k==55u){return mix(dye*.72,vec3f(.86,.80,.69),.44);}
 if(k>=53u&&k<=59u){return dye*.97;}
 if(k==2u||k==38u||k==23u||k==7u){return vec3f(.67,.66,.70);}
 if(k==20u){return mix(vec3f(1.),dye,.27)*.85;}
 if(k==9u||k==10u||k==12u){return vec3f(.55,.42,.40);}
 if(byHand(k)){return stuff(k,dye).base;}
 if(k==21u||k==27u||k==22u||k==32u||k==25u){return mix(dye*vec3f(1.19,1.23,1.29),vec3f(1.05,1.07,1.13),.24)*select(vec3f(.86,.82,.80),vec3f(.96,.84,.77),k==25u);}
 return dye*vec3f(.92,.90,.92);
}
@fragment fn farBlock(corner:Thin)->@location(0) vec4f{let i=opened(corner);return laid(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv,1.);}
@fragment fn farLand(i:Surface)->@location(0) vec4f{return laid(plainLand(i),i.w,normalize(i.n.xyz),i.w.xz,0.);}
@fragment fn farTwig(a:Twig)->@location(0) vec4f{return laid(plainLeaf(a),a.w,a.n,a.w.xz,1.);}
fn plainLand(i:Surface)->vec3f{
 let a=mineralNo(i.material&15u);let b=mineralNo((i.material>>4u)&15u);let part=select(i.n.w,0.,a==b);
 let torn=noise4(i.w.xz*.043+i.w.y*.05).r+.5*noise4(i.w.xz*.17).g-.75;
 return mix(earth(a),earth(b),smoothstep(.36,.64,part+torn*3.2*part*(1.-part)))*i.tint.rgb;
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
// From a point of the sheet to the strip it is drawn from: farA is the strip's
// middle and half width, then the sheet's size.
fn drafted(p:vec2f)->vec4f{
 let q=p/frame.farA.zw*2.-1.;let t=abs(q.y)*FARSPAN;
 let at=vec2f((tan(q.x*FARREACH)-frame.farA.x)/frame.farA.y,sign(q.y)*FARKNEE*sinh(t)/FARTOP)*.5+.5;
 let size=vec2f(textureDimensions(draft));return textureLoad(draft,vec2i(clamp(at*size,vec2f(0.),size-1.)),0);
}
@fragment fn farOutline(@builtin(position) p:vec4f)->@location(0) vec4f{
 let q=p.xy;
 // Colours meet along a torn brush edge, not along the sides of triangles.
 let curl=noise4(q*.043).rg+.55*noise4(q*.131+17.).gb-.775;
 let c0=drafted(q);
 if(c0.a==0.){return c0;}
 let e0=c0.a*c0.a;
 var c=c0.rgb;
 let moved=drafted(q+curl*select(1.2,24.,(u32(c0.b*255.+.5)&1u)==0u));
 if(abs(moved.a-c0.a)<.03){c=moved.rgb;}
 let hand=noise4(q*.021+vec2f(5.,53.)).rg;let nib=noise4(q*.11+71.).r;
 let r=1.1+1.5*hand.r+.6*nib;
 var line=0.;
 for(var i=0;i<4;i++){
  let a=f32(i)*.7853982;let o=vec2f(cos(a),sin(a));
  for(var ring=0;ring<2;ring++){
   let v=round(o*(r+f32(ring)*.8-.4));
   let x=drafted(q+v).a;let y=drafted(q-v).a;
   let gap=2.*e0-x*x-y*y;
   line+=smoothstep(.10,.22,gap/e0)*.25;
  }
 }
 let d=100./max(e0,1e-5);
 let broken=smoothstep(.27,.36,hand.g+.22*(nib-.5));
 let ink=mix(pal.line.rgb,frame.fog.rgb*.62,.12+.60*smoothstep(180.,2600.,d));
 return vec4f(mix(c,ink,min(1.,line*1.7)*broken*(1.-.85*smoothstep(700.,4000.,d))),c0.a);
}
@fragment fn timber(corner:Thin)->@location(0) vec4f{let i=opened(corner);
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 return tideLine(i.w,propPaint(i));
}
@fragment fn surface(corner:Thin)->@location(0) vec4f{let i=opened(corner);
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
 let glow=smoothstep(.22,.68,select(frame.mode.z,0.,clearSky)+.08*(noise4(w.xz*.06).r-.5));
 var emit=k==5u||k==13u;
 if(k==30u||k==31u||k==33u||k==34u||k==4u){
  let detail=joinery(select(k,30u,k==4u),i.form.xy,i.uv,seed,shade,noise4(i.uv*4.).r);
  shade=detail.rgb;emit=detail.a>0.&&glow>.01;
  if(emit){shade=mix(shade,vec3f(1.,.53,.22),glow*detail.a*1.54);}
 }
 // Dark metal stays light enough for the line on it; no two cloths carry the same marks.
 if(!emit&&(k==14u||k==28u||k==0u||k==26u)){shade=mix(shade,vec3f(.30,.27,.33),.42*(1.-smoothstep(.03,.16,lum(shade))));}
 let page=Surface(i.clip,w,vec4f(n,0.),select(i.uv,i.uv+seed*vec2f(7.31,11.93),k==6u),vec4f(shade,0.),k,glow);
 return tideLine(w,surfaceAt(page,select(7u,8u,emit)));
}
@fragment fn sprout(corner:Thin)->@location(0) vec4f{let i=opened(corner);
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let k=u32(i.dye.w);let w=i.w;let n=normalize(i.n);let seed=i.form.z;
  let gain=gardenGain(w,n,hour()*1.7+.61*select(frame.mode.y,0.,clearSky));
  if(k==41u){return grassPigment(Vein(i.clip,w,n,vec4f(i.uv,0.,seed),gain));}
  let dab=leafDab(i);let lit=leafPigment(Vein(i.clip,w,n,vec4f(i.uv.y*2.-1.,i.uv.x-.5,.35,seed),gain));
  return vec4f(lit.rgb*dab,lit.a);
}
// Façade route: no clothes, street details or reflected water. Built three
// times: paint only, ink only, and with the torn edge between the two.
@fragment fn lime(corner:Thin)->@location(0) vec4f{let i=opened(corner);
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 return wallPaint(i,u32(i.dye.w));
}
@fragment fn facade(corner:Thin)->@location(0) vec4f{let i=opened(corner);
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
 let glow=smoothstep(.22,.68,select(frame.mode.z,0.,clearSky)+.08*(noise4(w.xz*.06).r-.5));
 var emit=k==5u||k==13u;
 let page=Surface(i.clip,w,vec4f(n,0.),i.uv,vec4f(shade,0.),k,glow);
 {
  var plate=page;plate.tint.w=i.wall;plate.n.w=i.tread.x;plate.ignite=i.tread.y;
  if(abs(i.tread.z-1.)<.5){plate.material=43u;}
  if(i.tread.z>1.5){plate.material=44u;}
  return panel(plate,false,true,i.chart);
 }
}
// Paving on a dry day, by itself: with the water, the steps and the rain beside it in one program it cost a third more.
@fragment fn dryPaint(corner:Thin)->@location(0) vec4f{let i=opened(corner);
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let w=i.w;let n=normalize(i.n);
 let relief=sett(Surface(i.clip,w,vec4f(n,i.tread.x),i.uv,vec4f(1.,1.,1.,0.),u32(i.dye.w),i.tread.y));
 let al=relief.rgb*select(vec3f(1.),i.dye.rgb*vec3f(1.19,1.23,1.29),i.dye.w!=2.&&i.dye.w!=23.);let field=settled(w,n);
 let laid=layPigment(al,n,field.x,field.y,0.,select(0.,1.,n.y>.65),foundation(w),anyLamp(w,n,vec3f(.97053)),frame.sun.xyz,sunlit(),shaded(),deepest(),0.,hour());
 var c=laid.colour;
 if(paintOnly||here>=1.){
  let dusk=f16(1.-abs(hour()*2.-1.));let a=vec3h(al);let slow_=noise4(w.xz*vec2f(.11,.17)+2.73).rg-.5;
  let glow=mix(vec3h(.280,.177,.353)*a*(.69h+.31h*f16(field.y)),a*vec3h(.90,.605,.535),laid.strength);
  c=mix(c,glow*f16(.97+.16*slow_.x+.085*slow_.y)+laid.local,.87h*dusk);
 }
 c*=f16(soleContact(w));
 var result=vec3f(c);if(!paintOnly&&rent<.63){
  var drawing=result;if(!paintOnly&&rent<.03){level=n.y;drawing=paperInk(w,result,al,f32(laid.strength)*(.55+.45*max(0.,dot(frame.sun.xyz,n))),vec3f(laid.local),vec4f(.5,0.,0.,0.),2u);}
  result=stitchAt(result,drawing);
 }
 return tideAt(w,vec4f(air(result,w),1.),1.);
}
@fragment fn slabPaint(corner:Thin)->@location(0) vec4f{let i=opened(corner);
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
 let glow=smoothstep(.22,.68,select(frame.mode.z,0.,clearSky)+.08*(noise4(w.xz*.06).r-.5));
 var emit=k==5u||k==13u;
 let page=Surface(i.clip,w,vec4f(n,0.),i.uv,vec4f(shade,0.),k,glow);
 {
  var plate=page;plate.tint.w=0.;plate.n.w=i.tread.x;plate.ignite=i.tread.y;
  if(abs(i.tread.z-1.)<.5){plate.material=43u;}
  if(i.tread.z>1.5){plate.material=44u;}
  return tideAt(w,panel(plate,floor,false,i.chart),1.);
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
 var width=select(1.25,9.4,frame.edition.y>1.)*frame.screen.z*seed.y*select(.62,1.25,f1!=f2)*clamp(6.5/D,.42,1.7)*(.44+1.12*rand)*mix(.25,1.,smoothstep(0.,1.,end));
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
 width=mix(width,min(width,max(1.,thin*px*.42)),smoothstep(9.,16.,D)); // never wider than the thing it draws
 let t=(f32(ix%2u)*2.-1.)*(width*.5+.75);
 P=vec4f(P.xy+pr*(off+t)*2./frame.screen.xy*P.w,P.zw);
 return Line(P,p,vec3f(t,width*.5,select(select(.98,-1.,tread),3.+near,upright)));
}
// The line of lines.js: one stroke of a hand along one edge.
struct Reed{@location(0) a:vec3f,@location(1) body:u32,@location(2) b:vec3f,@location(3) seed:f32,@location(4) n1:vec4f,@location(5) n2:vec4f,@location(6) k:vec4f}
struct Stroke{@builtin(position) pos:vec4f,@location(0) w:vec3f,@location(1) at:vec4f}
@vertex fn reed(r:Reed,@builtin(vertex_index) ix:u32)->Stroke{
 let none=Stroke(vec4f(2.,2.,2.,1.),vec3f(0.),vec4f(0.));
 let a=r.a+land.origin.xyz;let b=r.b+land.origin.xyz;let look=frame.eye.xyz-(a+b)*.5;let D0=length(look);
 let flags=u32(r.k.z);if(D0>r.k.y){return none;}
 let f1=dot(r.n1.xyz,look)>0.;let f2=dot(r.n2.xyz,look)>0.;
 if((!f1&&!f2&&(flags&32u)==0u)||((flags&8u)!=0u&&!f1&&(flags&32u)==0u)){return none;}
 if(frame.screen.w>0.||distance(frame.eye.xyz,(a+b)*.5)<5.){let h=original[r.body];let s=shown(h);if(length(s.x.xyz)+length(s.y.xyz)+length(s.z.xyz)<.8*(length(h.x.xyz)+length(h.y.xyz)+length(h.z.xyz))){return none;}}
 let len=length(b-a);let dir=(b-a)/len;let s1=fract(r.seed*7.13);let s2=fract(r.seed*31.7);
 let reach=min(.17,len*.12);let o0=select(.015,reach*(.45+.75*s1),(flags&1u)!=0u);let o1=select(.015,reach*(.45+.75*s2),(flags&2u)!=0u);
 let t=select(f32(ix/2u)/8.,f32((ix-100u)/2u)/3.,ix>=100u);let x=mix(-o0,len+o1,t);let p=a+dir*x;
 let D=max(.06,length(frame.eye.xyz-p));
 let q=p+(frame.eye.xyz-p)/D*(.012+.0035*D);
 var P=frame.viewProj*vec4f(q,1.);let Q=frame.viewProj*vec4f(q+dir*.02*D,1.);
 let s=(Q.xy/Q.w-P.xy/P.w)*frame.screen.xy;let across=vec2f(-s.y,s.x)/max(.0001,length(s));
 let px=frame.screen.y/(D*2.*length(frame.invVP[1].xyz));
 let end=min(x+o0,len+o1-x)/max(.06,.02*D);
 let rand=noise4(vec2f(x*3.96+r.seed*171.,r.seed*53.)).r;
 var width=REED*frame.screen.z*r.k.w*select(.72,1.12,f1!=f2)*clamp(6.5/D,.42,1.6)*mix(1.,.42,smoothstep(40.,120.,D))*mix(1.,.26,smoothstep(6.,20.,D)*step(r.k.x,.3))*(.40+1.2*rand)*mix(.30,1.,smoothstep(0.,1.,end));
 width=min(width,r.k.x*px*.15)*(1.-smoothstep(.7,1.,D0/r.k.y));
 var off=((noise4(vec2f(x*2.7+93.+r.seed*171.,r.seed*53.)).r-.5)*1.7+(t-.5)*(s1-.5)*2.4)*frame.screen.z*clamp(6./D,.3,1.3);
 if((flags&16u)!=0u){off+=select(-1.,1.,s2>.5)*(2.2+2.*s1)*frame.screen.z*clamp(6./D,.35,1.3);}
 let side=(f32(ix%2u)*2.-1.)*(width*.5+.8);
 P=vec4f(P.xy+across*(off+side)*2./frame.screen.xy*P.w,P.zw);
 return Stroke(P,p,vec4f(side,width*.5,x+r.seed*97.,r.seed));
}
const REED=5.6;
// The line is never lighter than what it runs over: the dark takes it down with the wood.
fn penInk()->vec3f{return pal.line.rgb*(1.-.75*hour());}
@fragment fn reedInk(i:Stroke)->@location(0) vec4f{
 takeSide(i.w);let D=distance(frame.eye.xyz,i.w);
 let step=exp2(floor(log2(max(1.,D/7.))));
 let n=noise4(vec2f(i.at.z*5.87/step,i.at.w*211.));let rough=noise4(vec2f(i.at.z*31./step,i.at.w*97.+sign(i.at.x)*9.)).r;
 let hand=smoothstep(.20,.25,n.r);
 let cover=clamp(i.at.y*(.80+.42*rough)-abs(i.at.x)+.5,0.,1.)*hand*min(1.,i.at.y*1.6);
 let nib=mix(vec3f(.045,.04,.055),penInk()*.72,here);let mist=mix(vec3f(.40),frame.fog.rgb*.62,here);
 return vec4f(murky(mix(nib,mist,.38*smoothstep(12.,60.,D)+.22*smoothstep(60.,150.,D)),D,here),cover*(1.-smoothstep(FAR0+5.,FAR1-3.,D)));
}
// Where a wall meets the ground: a brush of dirt and shade out from the corner, torn at its rim.
struct Foot{@builtin(position) pos:vec4f,@location(0) w:vec3f,@location(1) at:vec4f}
@vertex fn foot(r:Reed,@builtin(vertex_index) ix:u32)->Foot{
 let a=r.a+land.origin.xyz;let b=r.b+land.origin.xyz;let look=frame.eye.xyz-(a+b)*.5;let D0=length(look);
 if(D0>r.k.y||dot(r.n2.xyz,look)<0.){return Foot(vec4f(2.,2.,2.,1.),vec3f(0.),vec4f(0.));}
 if(frame.screen.w>0.||distance(frame.eye.xyz,(a+b)*.5)<5.){let h=original[r.body];let s=shown(h);if(length(s.x.xyz)+length(s.y.xyz)+length(s.z.xyz)<.8*(length(h.x.xyz)+length(h.y.xyz)+length(h.z.xyz))){return Foot(vec4f(2.,2.,2.,1.),vec3f(0.),vec4f(0.));}}
 let flags=u32(r.k.z);let len=length(b-a);let dir=(b-a)/len;let more=r.k.x*.5;
 let t=f32(ix&1u);let out=f32(ix>>1u);let x=mix(-select(0.,more,(flags&1u)!=0u&&r.n2.y>.5),len+select(0.,more,(flags&2u)!=0u&&r.n2.y>.5),t);
 let up=normalize(r.n1.xyz-r.n2.xyz*dot(r.n1.xyz,r.n2.xyz));let p=a+dir*x+up*out*r.k.x+r.n2.xyz*.006;let D=length(frame.eye.xyz-p);
 let q=p+(frame.eye.xyz-p)/max(.1,D)*(.006+.0028*D);
 let ends=vec2f(select(9.,x+more,(flags&1u)!=0u&&r.n2.y>.5),select(9.,len+more-x,(flags&2u)!=0u&&r.n2.y>.5))/more;
 return Foot(frame.viewProj*vec4f(q,1.),p,vec4f(out,ends,r.k.w*(1.-smoothstep(.7,1.,D0/r.k.y))));
}
@fragment fn footWash(i:Foot)->@location(0) vec4f{
 takeSide(i.w);let g=i.w.xz+i.w.y*vec2f(.73,.61);
 let big=noise4(g*1.35);let mid=noise4(g*5.3+31.);let bristle=noise4(g*vec2f(19.,23.)+7.).r;
 let far=max(i.at.x,1.-min(i.at.y,i.at.z));
 let v=1.-far+(big.r-.5)*.62+(mid.g-.5)*.34+(bristle-.5)*.13;
 let body=smoothstep(.50,.60,v)*.24+smoothstep(.74,.80,v)*.20+smoothstep(.95,1.02,v)*.18;
 let rim=(1.-smoothstep(.0,.05,abs(v-.56)))*.07;
 let tint=mix(vec3f(.05,.045,.06),mix(vec3f(.085,.05,.075),pal.line.rgb,.45),here);
 return vec4f(tint,min(.75,(body+rim)*i.at.w)*mix(.72,1.,here)*(1.-smoothstep(1.,1.02,i.at.x)));
}
// Grass and fallen leaves in the corner between a wall and the ground, in clumps.
@vertex fn tuft(r:Reed,@builtin(vertex_index) ix:u32)->Vein{
 let none=Vein(vec4f(2.,2.,2.,1.),vec3f(0.),vec3f(0.),vec4f(0.),vec3f(1.));
 let a=r.a+land.origin.xyz;let b=r.b+land.origin.xyz;let D=distance(frame.eye.xyz,(a+b)*.5);if(D>r.k.y){return none;}
 if(frame.screen.w>0.||distance(frame.eye.xyz,(a+b)*.5)<5.){let h=original[r.body];let s=shown(h);if(length(s.x.xyz)+length(s.y.xyz)+length(s.z.xyz)<.8*(length(h.x.xyz)+length(h.y.xyz)+length(h.z.xyz))){return none;}}
 let j=ix/6u;let c=ix%6u;let f=f32(j);
 let h=fract(vec4f(.7549,.5698,.4302,.8191)*(f+1.)+r.seed*vec4f(17.3,31.1,47.7,61.9));
 let base=mix(a,b,h.x);let clump=noise4(base.xz*.55+3.).r+.35*(noise4(base.xz*2.3).g-.5);let fade=1.-smoothstep(.75,1.,D/r.k.y);
 // From 14 m on blades shrink away one after the other, and those that stay fill out.
 let thin=pow(min(1.,14./D),1.1);
 let flags=u32(r.k.z);let joint=(flags&32u)!=0u;let drift=(flags&64u)!=0u;
 if(j<22u){
  if(drift||(joint&&j>11u)){return none;}
  var thick=smoothstep(.47,.62,clump);if(joint){thick=.45+.4*r.seed;}if(thick<=h.w*.8+.05){return none;}
  let stays=1.-smoothstep(thin-.02,thin+.06,(f+.5)/select(22.,12.,joint)-.06*step(1.,thin));if(stays<=0.){return none;}
  let tall=(.09+.27*thick*h.z)*fade*stays*select(1.,.55,joint);let t=select(array<vec2f,6>(vec2f(-1.,0.),vec2f(1.,0.),vec2f(.2,.66),vec2f(-.8,.3),vec2f(.8,.3),vec2f(0.,1.))[c],vec2f(0.),fade<=0.);
  let away=r.n1.xyz*select(.015+.14*h.y*h.y,(h.y-.5)*.025,joint);let lean=(vec2f(h.w,fract(h.w*7.3))-.5)*1.1+r.n1.xz*select(.35,0.,joint)+vec2f(.10*sin(frame.eye.w*1.7+base.x*1.3+h.x*4.));
  let side=normalize(cross(vec3f(0.,1.,0.),frame.eye.xyz-base));
  let p=base+away+side*t.x*(.0042+.0009*D)*pow(thin,-.35)+vec3f(lean.x*t.y,1.,lean.y*t.y)*t.y*tall;
  return Vein(frame.viewProj*vec4f(p,1.),p,normalize(vec3f(-lean.x*.4,1.,-lean.y*.4)),vec4f(t,0.,h.z*.93),vec3f(1.12,.96,.74));
 }
 if(joint){return none;}
 let left=1.-smoothstep(42.,60.,D);
 let heap=select(smoothstep(.40,.62,1.-clump),.9,drift);if(heap<=h.w*1.1||fade*left<=0.){return none;}
 let t=array<vec2f,6>(vec2f(-.5,0.),vec2f(.02,-.5),vec2f(.5,0.),vec2f(-.5,0.),vec2f(.5,0.),vec2f(-.04,.5))[c];
 let turn=h.z*6.28;let u=vec3f(cos(turn),.10*(h.y-.5),sin(turn));let v=vec3f(-u.z,.25*(h.w-.3),u.x);let size=(.085+.075*h.y)*fade*left;
 let p=base+r.n1.xyz*select(.05+.75*h.y*h.y,(h.y-.5)*(h.w+.3)*r.k.x*1.5,drift)+vec3f(0.,.016,0.)+(u*t.x+v*t.y*.52)*size;
 return Vein(frame.viewProj*vec4f(p+(frame.eye.xyz-p)*.002,1.),p,normalize(vec3f(.1*(h.x-.5),1.,.1)),vec4f(t.x*2.,t.y,.35,h.x),vec3f(1.));
}
@fragment fn tuftPaint(a:Vein)->@location(0) vec4f{
 takeSide(a.w);if(a.local.z>0.){return leafPigment(a);}return grassPigment(a);
}
// A mosaic: every small stone is its own shape, dark or pale as a whole, on a bed of
// dirt that thins out over the slabs. Corners 0-17 the stone, 18-35 its bed, both solid; 36-53 the loose dirt round the whole.
struct Stone{@builtin(position) pos:vec4f,@location(0) w:vec3f,@location(1) @interpolate(flat) kind:vec4f,@location(2) @interpolate(flat) mid:vec2f}
@vertex fn pebble(@location(0) at:vec3f,@location(1) k:vec3f,@location(2) count:f32,@location(3) c0:vec4f,@location(4) c1:vec4f,@location(5) c2:vec4f,@location(6) c3:vec4f,@location(7) reach:f32,@builtin(vertex_index) vertex:u32)->Stone{
 // Near stone: fan size in the hundreds, first its colour then its bed.
 let span=3u*(vertex/100u-1u);let local=vertex%100u;
 let ix=select(vertex,select(local,local+18u-span,local>=span),vertex>=200u);
 let none=Stone(vec4f(2.,2.,2.,1.),vec3f(0.),vec4f(0.),vec2f(0.));let n=u32(count);let far4=ix>=100u;let bed=select(ix>=18u,ix>=106u,far4);let dirt=select(ix>=36u,ix>=112u,far4);let j=select(ix%18u,(ix-100u)%6u,far4);let t=j/3u;let mid=at+land.origin.xyz;
 let D=distance(frame.eye.xyz,mid);if(n<3u||(!far4&&t+2u>=n)||D>reach||(dirt&&k.z<=2.5)||(!dirt&&k.z>2.5)){return none;}
 var i=select(t+j%3u,0u,j%3u==0u);if(far4){i=i*n/4u;}let corners=array<vec2f,8>(c0.xy,c0.zw,c1.xy,c1.zw,c2.xy,c2.zw,c3.xy,c3.zw);var c=corners[i];
 // from 7 to 10.5 m the corners a far stone does without slide onto the line between those it keeps, so nothing jumps
 let slide=select(smoothstep(7.,10.5,D),0.,far4);if(slide>0.){var a=0u;var b=n;for(var m=0u;m<4u;m++){let e=m*n/4u;if(e<=i){a=e;}if(e>i&&b==n){b=e;}}c=mix(c,mix(corners[a],corners[b%n],f32(i-a)/f32(b-a)),slide);}
 c*=1.5*(1.+.09*(f32(n)-4.)*select(slide,1.,far4));
 if(!bed){let l=max(.001,length(c));c*=1.-min(.5,(.055+.055*k.y*k.y)/l);}
 c*=select(1.,1.05,bed&&!dirt); // beds overlap, or the paving glints between them
 if(dirt){c*=1.7;} // dirt runs out under its neighbours
 c*=1.-smoothstep(.8,1.,D/reach);let w=mid+vec3f(c.x,0.,c.y)/9.6;
 // Separate the face from the mortar along the ray, not by 0.2 mm vertically.
 // The latter rounds to the very same depth on a shallow view of the square.
 let bias=select(.01+.002*D,.004+.0012*D,bed);
 let q=w+(frame.eye.xyz-w)*(bias/max(.1,D));
 return Stone(frame.viewProj*vec4f(q,1.),w,vec4f(k.x,k.y,select(0.,1.,bed),k.z),mid.xz);
}
@fragment fn pebblePaint(i:Stone)->@location(0) vec4f{
 takeSide(i.w);let w=i.w;let n=vec3f(0.,1.,0.);let g=noise4(w.xz*vec2f(5.3,4.1));
 var al=vec3f(i.kind.x)*select(vec3f(1.,.975,.94),vec3f(.98,.95,1.08),i.kind.w>1.5)*(.94+.12*g.g);var cover=1.;
 if(i.kind.z>.5){
 let distanceToEye=distance(frame.eye.xyz,w);
 let span=frame.screen.y*abs(frame.eye.y-w.y)/max(1.,9.6*distanceToEye*distanceToEye);
 let joint=mix(al*.76,vec3f(.150,.128,.118)*(.8+.4*g.b),smoothstep(3.,16.,span));
 al=select(joint,vec3f(.150,.128,.118)*(.8+.4*g.b),i.kind.w>2.5);cover=select(1.,.42*smoothstep(.30,.72,g.r+.25*(g.a-.5))*(1.-smoothstep(.1,.85,distance(w.xz,i.mid)*9.6)),i.kind.w>2.5);}
 cover*=1.-smoothstep(FAR0+5.,FAR1-3.,distance(frame.eye.xyz,w));
 let field=settled(w,n);let laid=layPigment(al,n,field.x,field.y,0.,1.,0.,anyLamp(w,n,vec3f(.97053)),frame.sun.xyz,sunlit(),shaded(),deepest(),frame.mode.y,hour());
 var c=vec3f(laid.colour);
 let dusk=1.-abs(hour()*2.-1.);let s=f32(laid.strength);
 c=mix(c,mix(vec3f(.280,.177,.353)*al*(.69+.31*field.y),al*vec3f(.90,.605,.535),s)+vec3f(laid.local),.87*dusk);
 c*=soleContact(w);
 var ink=c;if(here<1.){level=n.y;ink=paperInk(w,vec3f(laid.colour),al,s,vec3f(laid.local),vec4f(.5,0.,0.,0.),1u);}
 return vec4f(air(mix(ink,c,here),w),cover);
}
@fragment fn outline(i:Line)->@location(0) vec4f{
 takeSide(i.w);let mist=mix(vec3f(.40),frame.fog.rgb*.62,here);let reach=distance(frame.eye.xyz,i.w);let nibInk=murky(mix(vec3f(.045,.04,.055),penInk(),here),reach,here);
 let fade=smoothstep(12.,37.,reach)*.36+.18*smoothstep(60.,150.,reach);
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
 let white=select(0.,.78,frame.edition.x!=0.&&hour()>.7&&i.w.y>1.);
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
 return card(w,v,vec2f(1.3),.004,vec2f(f32(i),0.));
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
 let hue=select(frame.lampRGB[u32(i.info.x)].rgb,vec3f(1.,.44,.095),true);
 let flicker=.94+.038*sin(t*2.1+i.info.x)+.029*sin(t*3.81+i.w.x);
 let ignite=frame.lampRGB[u32(i.info.x)].w;
 let power=(.025+.70*ignite+.48*select(frame.mode.y,0.,clearSky)-.25*hour()*select(frame.mode.y,0.,clearSky))*here; // no glow on ink
 return vec4f(stitch(hue,vec3f(.93),i.w)*flicker*pigment,power);
}
// Outermost crests receive a hull, never the diagonals inside a roof.
// Reject every covered sample against the exact sky depth.
// Expand the actual silhouette by a fixed nib in metres per pixel. Scale
// each local axis separately so a spindle and a rounded pot both take ink.
@vertex fn shell(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->Line{
 let ix=point&65535u;let index=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;let words1=bookOfForms[ix*2u+1u];let n=vec3f(words0.w,words1.xy);

 let h=instance(index);let w=animateBody(h,p);
 let d=distance(frame.eye.xyz,w);
 let span=vec3f(length(h.x.xyz),length(h.y.xyz),length(h.z.xyz));
 let size=max(span.x,max(span.y,span.z));
 let pressure=min(1.,size*117./max(.1,d))*(1.-smoothstep(17.,26.,d));
 let nib=select(.67,2.5,frame.edition.y>1.)*frame.screen.z*pressure*clamp(6.6/max(.1,d),.47,1.28);
 let grain=noise4((p.xy+p.z*vec2f(.8,.41))*3.7+h.o.xz*.825).r;
 let scale=(1.+(grain-.5)*.81)*nib*2.*length(frame.invVP[1].xyz)/frame.screen.y;
 let s=1.+min(vec3f(.42),2.*scale*d/max(span,vec3f(.025)));
 let grown=h.x.w==52.||(h.x.w==49.&&h.o.w==3.);
 var P=frame.viewProj*vec4f(animateBody(h,select(p*s,p+n*scale*d*1.2/max(span,vec3f(.025)),grown)),1.);
 // Keep the original painted face in front, even along a slanted plane.
 let eyeDepth=(frame.viewProj*vec4f(animateBody(h,vec3f(0.)),1.)).w;
 P.z=max(P.z+min(.012,scale*.25),P.w*(1.000007143-.1000007143/max(.1,eyeDepth+size*.17)));
 if(pressure<.01){P=nowhere(ix);}
 let pos=(p.xy+p.z*vec2f(.67,.46))*min(vec2f(3.),span.xy)+h.o.xz;
 return Line(P,w,vec3f(pos,pressure));
}
@fragment fn shellInk(i:Line)->@location(0) vec4f{
 takeSide(i.w);
 let bristle=noise4(i.attr.xy*6.37).rg;
 let load=smoothstep(.277,.411,bristle.r*.8+bristle.g*.2);
 let fade=smoothstep(9.,28.,distance(frame.eye.xyz,i.w));
 return vec4f(murky(mix(mix(vec3f(.04,.035,.05),penInk()*.74,here),mix(vec3f(.36),frame.fog.rgb*.50,here),fade*.56),distance(frame.eye.xyz,i.w),here),i.attr.z*load);
}
@vertex fn crest(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->Line{
 let ix=point&65535u;let index=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;let words1=bookOfForms[ix*2u+1u];let n=vec3f(words0.w,words1.xy);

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
 let lean=frame.wind.xy*(frame.wind.z+.045*sin(t*.71+a.x*4.));
 let delta=vec2f(a.x*15.-7.5+fall*lean.x,a.y*12.7-7.5+fall*lean.y);
 let span=vec2f(15.,12.7);
 let centre=frame.eye.xz+vec2f(frame.viewProj[0].w,frame.viewProj[2].w)*3.8;
 let xz=delta+span*round((centre-delta)/span);
 let p=vec3f(xz.x,frame.eye.y-2.1+9.-fall,xz.y);
 let up=vec3f(-lean.x,1.,-lean.y);
 let nearShot=smoothstep(.22,.96,a.w);
 var strength=(.11+.35*nearShot)*smoothstep(.0,.14,foundation(p));
 let extent=vec2f((.0064+.0022*nearShot)*mix(1.,1.61,ink),.14+.31*nearShot);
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

@fragment fn flatInk(corner:Thin)->@location(0) vec4f{let i=opened(corner);return vec4f(i.dye.rgb,1.);}

@group(2) @binding(1) var lightSheet:texture_2d<f32>;
// A stretch uniform is shared by every draw in the stretch. Material
// numbers in the mesh are local; GPU layers can be recycled independently.
struct Stretch {
 origin:vec4f,wind:vec4f,sea:vec4f,sky:vec4f,
 planes:array<vec4f,2>,pad0:vec4f,pad1:vec4f
}
@group(1) @binding(5) var<uniform> land:Stretch;
struct Corner {
 @location(0) p:vec3f,@location(1) normal:vec4f,@location(2) uv:vec2f,
 @location(3) tint:vec4f,@location(4) id:u32
}
@vertex fn terrain(i:Corner)->Surface{
 var w=i.p+land.origin.xyz;
 if((i.id&4096u)!=0u){
  w.x+=.105*sin(frame.eye.w*1.13+w.x*.41+w.z*.28)+.04*sin(frame.eye.w*1.9+w.y);
 }
 // A crown and its dark backing open together. Keep the early depth test.
 var clip=frame.viewProj*vec4f(w,1.);
 if((i.id&6144u)!=0u && frame.screen.w>0. && gone(w)>.5){clip=nowhere(i.id);}
 return Surface(clip,w,i.normal,i.uv,vec4f(i.tint.rgb*1.275,i.tint.a),i.id,f32(i.id>>16u)/255.);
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
// The crest goes pale where it faces the sun. The lee side takes the
// violet of the zenith. Dune ripples cut across the wind, never a UV sheet.
fn dune(w:vec3f,n:vec3f,field:vec4f,far:f32)->vec3f{
 let wind=vec2f(.849,.528);
 let p=vec2f(dot(w.xz,wind),dot(w.xz,vec2f(-wind.y,wind.x)));
 let wash=noise4(p*vec2f(.042,.065)).rgb-.5;
 let eddy=noise4(p*vec2f(.76,.19)+wash.xy*1.6).rg-.5;
 let phase=p.x*3.47+eddy.x*.81+wash.y*3.+eddy.y*.27;
 let sharp=(1.-smoothstep(.17,.5,fwidth(phase)))*(1.-smoothstep(8.,29.,far));
 let ripple=fract(phase);
 let comb=(smoothstep(.4,.96,ripple)-smoothstep(.96,.999,ripple))-.30;
 let drift=smoothstep(-.17,.23,eddy.x+.8*wash.z);
 let ridge=comb*drift*sharp;
 let grain=noise4(p*vec2f(11.,29.)+eddy).g-.5;
 let s=dot(n,frame.sun.xyz);
 let gain=smoothstep(-.018,.33,s+.03*ridge);
 let crest=smoothstep(.33,.74,s);
 let light=field.r*(.10+.90*gain);
 let dusk=1.-abs(hour()*2.-1.);
 let lit=vec3f(.88,.452,.226);
 let rim=vec3f(1.,.638,.328);
 let lee=vec3f(.412,.246,.419);
 let face=mix(lee,mix(lit,rim,crest),light);
 let tone=.985+.085*wash.r+.06*wash.b+.034*eddy.x+.071*ridge+.049*grain*sharp;
 return face*tone*(.71+.29*field.g)*(1.-.26*frame.mode.y);
}
fn mineralNo(k:u32)->i32{return i32(land.planes[(k>>2u)&1u][k&3u]);}

// The packet chooses the entry point. Keep opaque slopes free of discard,
// and the last seam of the Rif out of the rest of the country.
fn groundPaint(i:Surface)->vec4f{
 if(takeFar(i.w)){
  if(drawn.a>=1.){return vec4f(murky(mix(farInk(drawn.rgb),drawn.rgb,here),distance(i.w,frame.eye.xyz),here),1.);}
  return distant(plainLand(i),i.w,normalize(i.n.xyz),i.uv);
 }
 return tideLine(i.w,landHand(i));
}
fn masonry(i:Surface)->vec4f{
 let mode=i.material>>24u;
 let w=i.w;let n=normalize(i.n.xyz);let d=distance(w,frame.eye.xyz);
 if(mode==14u||mode==16u){
  let p=select(vec2f(select(w.x,w.z,abs(n.x)>.57),w.y),w.xz,n.y>.73);
  let split=noise4(p*vec2f(17.,8.)).xy;
  let row=3.12*p.y+.058*split.r;
  let drift=noise4(vec2f(floor(row),12.)).xy;
  let along=p.x*(1.02+.83*drift.r)+drift.g*4.+.051*split.g;
  let joint=vec2f(along,row);let tile=noise4(floor(joint));
  let seam=min(fract(joint),1.-fract(joint));
  let width=min(seam.x*1.52,seam.y);
  let lip=.033+.058*smoothstep(.57,.84,split.y);
  let mortar=1.-smoothstep(lip,lip+.022,width);
  var base=select(i.tint.rgb,vec3f(.78,.583,.431),mode==16u)*(.78+.46*tile.r);
  base*=1.-.43*mortar+.12*step(fract(row),.148);
  if(mode==16u){
   let moss=noise4(p*1.18).g*.69+.22*split.g+.26*mortar;
   base=mix(base,vec3f(.33,.384,.168),smoothstep(.59,.79,moss)*.87);
  }
  return vec4f(fresco(w,n,base,d),1.);
 }
 return vec4f(fresco(w,n,i.tint.rgb,d),1.);
}
fn fieldLight(i:Surface,al:vec3f,lit:vec3f,pasture:bool)->vec4f{
 let w=i.w;let n=normalize(i.n.xyz);let d=distance(w,frame.eye.xyz);
 var c=lit+anyLamp(w,n,al);
 c=countryInk(w,n,c,al,orchardSee,orchardPen);
 if(pasture){
  c*=soleContact(w);
  let path=1.-smoothstep(1.2,2.4,abs(i.uv.y));
  let away=smoothstep(2.,9.,abs(i.uv.y))*(1.-path);
  if(away==0.){return vec4f(air(c,w),1.);}
  return tideLine(w,vec4f(mix(air(c,w),terraceLand(w,n,d),away),1.));
 }
 return vec4f(air(c,w),1.);
}
fn field(i:Surface)->vec4f{
 let w=i.w;let n=normalize(i.n.xyz);let d=distance(w,frame.eye.xyz);
 let road=(i.material&8192u)!=0u;
 let hinterland=(i.material&256u)!=0u&&n.y>.65&&i.n.w<.4;
 if(!road&&!hinterland){
  return tideLine(w,vec4f(terraceLand(w,n,d),1.));
 }
 if(hinterland){
  let al=orchardFloor(w,n,vec3f(.56,.59,.22),0.);
  let c=orchardLight(w,n,al);
  return vec4f(air(countryInk(w,n,c,al,orchardSee,orchardPen),w),1.);
 }
 if(n.y<.34){return tideLine(w,vec4f(terraceLand(w,n,d),1.));}
 if(abs(i.uv.y)>=9.){return tideLine(w,vec4f(terraceLand(w,n,d),1.));}
 let al=orchardFloor(w,n,vec3f(.55,.61,.215),1.-smoothstep(.65,1.58,abs(i.uv.y-.43*sin(i.uv.x*.39))));
 return fieldLight(i,al,orchardLight(w,n,al),true);
}
fn western(i:Surface)->vec4f{
 let mode=i.material>>24u;
 let w=i.w;let n=normalize(i.n.xyz);let d=distance(w,frame.eye.xyz);
 if(mode==4u){return vec4f(air(stitchAt(vec3f(1.,.67,.24)*(.93+.035*sin(6.*frame.eye.w)+.13*noise4(w.xy*2.).r),vec3f(1.)),w),1.);}
 if(mode==5u){
  let p=vec2f(i.uv.x,i.uv.y*5.-frame.eye.w*.55);
  let smoke=noise4(p*1.7).rg-.5;let dust=noise4(p*7.).r-.5;
  let roll=abs(p.x+smoke.g*.43+.15*sin(p.y));
  let ink=.17-roll+.27*smoke.r+.18*dust-i.uv.y*.19;
  if(ink<0.){discard;}
  let body=mix(frame.fog.rgb,vec3f(.53,.43,.45),smoothstep(.04,.44,ink+.087*dust)*.65);
  return vec4f(air(distantSheet(body),w),1.);
 }
 let al=i.tint.rgb;
 let c=orchardLight(w,n,al);
 return fieldLight(i,al,c,false);
}
fn joinRif(given:Surface)->vec4f{
 if((given.material>>24u)==21u&&given.uv.x>548.6){
  // the same corner as the ground beyond 560 carries: its sheets, its tint, how far it is trodden
  let torn=rifTorn(given.uv,given.w);
  if(torn>0.){
   var j=given;let edge=given.tint.r*10.;let rock=given.tint.g>.02;
   let trod=1.-smoothstep(edge*.35,edge*.95,abs(given.uv.y));
   j.material=select(0x7f2044u,0x7f2034u,rock);j.ignite=.498;j.n.w=select(trod,given.tint.g,rock);j.tint=vec4f(mix(vec3f(.963,.820,.746),vec3f(1.039,.889,.790),trod),1.);
   var old=tideLine(j.w,landHand(j));
   // in the shade the old brown turns to dark red at dusk: there it starts in the violet of this place and finds its own by 558.6
   let up=normalize(given.n.xyz);let far=distance(given.w,frame.eye.xyz);let lit=rifSun(given.w,up,far);
   let calm=(1.-lit)*(1.-smoothstep(551.5,558.4,given.uv.x));
   if(calm>0.){
    let al=mix(vec3f(.62,.43,.27),vec3f(.74,.54,.34),trod);
    let shade=countryInk(j.w,up,rifTone(al,lit,j.w,up,far),al,lit,0.);
    old=vec4f(mix(old.rgb,shade,calm),old.a);
   }
   if(torn>=1.){return old;}
   let own=rifPaint(21u,given.w,normalize(given.n.xyz),given.uv,given.tint,given.n.w*32.,distance(given.w,frame.eye.xyz));
   return vec4f(mix(own,old.rgb,torn),1.);
  }
 }
 return vec4f(rifPaint(given.material>>24u,given.w,normalize(given.n.xyz),given.uv,given.tint,given.n.w*32.,distance(given.w,frame.eye.xyz)),1.);
}
@fragment fn landPaint(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return groundPaint(i);
}
@fragment fn fieldsPaint(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return field(i);
}
@fragment fn stonePaint(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return masonry(i);
}
@fragment fn westPaint(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return western(i);
}
@fragment fn rifHand(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return vec4f(rifPaint(i.material>>24u,i.w,normalize(i.n.xyz),i.uv,i.tint,i.n.w*32.,distance(i.w,frame.eye.xyz)),1.);
}
@fragment fn rifCard(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return vec4f(distantSheet(rifSheet(i.uv,i.w)),1.);
}
@fragment fn meeting(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return joinRif(i);
}
@fragment fn grassPrint(a:Vein)->@location(0) vec4f{
 takeSide(a.w);
 if(a.local.z>.5){
   let y=a.local.y;
   let straw=a.local.z>1.5;
   let head=straw&&y>.68;
   let al=mix(vec3f(.29,.215,.126),select(vec3f(.79,.61,.23),vec3f(1.,.79,.356),straw),smoothstep(.12,.95,y));
   let grain=select(1.,.86+.25*step(.4,fract(y*15.+a.local.x*.38)),head);
   let lit=gardenSun(a.w+vec3f(0,.05,0),a.n,.45);
   var c=al*grain*(.77+.38*a.local.w)*mix(shaded()*1.7,sunlit(),.15+.85*lit);
   if(rent<.63){c=stitchAt(c,gardenInk(c,a.w,false));}
   return vec4f(air(c,a.w),1.);
 }
 return grassPigment(a);}

// Stylized reflective water with biome palette, Fresnel planar reflections,
// 64 m shoreline depth-foam (terrain + blocks heightmap) and steep-slope waterfall shading.
@fragment fn river(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 let p=i.w.xz;
 let n=normalize(i.n.xyz);
 let delta=i.w-frame.eye.xyz;let d=length(delta);let ray=delta/max(d,.001);
 let wet=frame.mode.y;let night=hour();let dusk=1.-abs(night*2.-1.);
 let t=frame.eye.w;
 // Steep water surfaces render automatically as cascading animated waterfall sheets.
 if(abs(n.y)<.72){
  let along=dot(p,normalize(vec2f(-n.z,n.x)+vec2f(.0001,0.)));
  let fall=vec2f(along*.85,i.w.y*.58+t*2.45);
  let w0=noise4(fall*vec2f(2.2,.65)).rg;
  let w1=noise4(fall*vec2f(5.8,1.55)+vec2f(w0.x*.6,t*.9)).rg;
  let streak=smoothstep(.26,.78,w0.x*.55+w1.x*.45);
  let foamRibbon=smoothstep(.46,.82,w1.y*.65+w0.y*.35);
  let footMist=1.-smoothstep(0.,1.8,abs(i.w.y+frame.focal.w));
  var wc=mix(pal.waterMid.rgb,pal.waterHigh.rgb,streak);
  wc=mix(wc,pal.foam.rgb,clamp(foamRibbon*.78+footMist*.70,0.,1.)*pal.waterHigh.w);
  wc*=mix(shaded()*1.25,sunlit()*pal.lit.rgb,.35+.65*max(0.,dot(n,frame.sun.xyz)));
  if(!paintOnly&&rent<.63){wc=stitchAt(wc,mix(vec3f(.04,.035,.06),vec3f(1.),max(foamRibbon,footMist)));}
  return vec4f(air(wc,i.w),1.);
 }
 let uv=vec2f(.91*p.y-.415*p.x,.91*p.x+.415*p.y);
 let px=max(length(dpdx(p)),length(dpdy(p)));
 let broad=noise4(uv*vec2f(.041,.122)+vec2f(.027,-.071)*t).rgb-.5;
 let q=uv+vec2f(broad.y*3.,broad.x*1.6)+vec2f(.17,-.36)*t;
 let scale=smoothstep(19.,96.,d);
 let roll=noise4(q*vec2f(.26,1.12)).rgb-.5;
 let near=1.-smoothstep(.085,.56,px);
 let tip=1.-smoothstep(.018,.18,px);
 let bristle=soft(q*vec2f(.056,.41)+roll.xy*.042,1,levelOf(q)-1.9)-.5;
 let chop=(noise4(q*vec2f(.82,6.1)+roll.xy*.58+vec2f(-.13,.47)*t).rg-.5)*tip;
 let heave=sin(dot(p,vec2f(.19,.31))+.83*t+5.*broad.z)*(1.-smoothstep(40.,140.,d));
 let wave=broad.x*.43+.085*heave+near*(roll.x*(1.-scale*.47)+bristle.x*1.24+chop.x*.34+roll.z*scale*.41);
 let edge=.018+min(.19,px*.37);
 let trough=smoothstep(-.17-edge,-.17+edge,wave);
 let crest=smoothstep(.22-edge,.22+edge,wave+.19*chop.y);
 var c=mix(mix(pal.waterLow.rgb,pal.waterMid.rgb,trough),pal.waterHigh.rgb,crest*.84);
 c*=1.+.24*broad.y+.72*bristle.y*near;
 // Depth-based shoreline translucency, caustics and multi-ring scalloped foam from 64 m height map + vertex shoreline.
 let zone=p-frame.dye[11].xz;
 let bakedShore=i.tint.a;
 let bakedShallow=smoothstep(.02,.52,bakedShore);
 let bakedPulse=sin(bakedShore*18.-t*2.1+roll.y*3.2);
 var foam=max(smoothstep(.34,.72,bakedShore+wave*.16),smoothstep(.45,.90,bakedPulse)*smoothstep(.08,.36,bakedShore)*(1.-smoothstep(.48,.78,bakedShore))*.72);
 var shallow=bakedShallow;
 if(bakedShallow>.01){
  let farCaustic=smoothstep(.35,.72,noise4(q*vec2f(.85,1.35)+vec2f(t*.22,-t*.18)).r+bristle.x*.5)*bakedShallow*(1.-.7*wet)*(1.-.65*night);
  c=mix(c,pal.waterHigh.rgb*1.12+vec3f(.03,.07,.05),bakedShallow*.48+farCaustic*.20);
 }
 var shoreDark=0.;
 if(all(abs(zone)<vec2f(31.2))&&abs(settledHeight(i.w))<7.6){
  let at=zone/64.+.5;
  let waterH=settledHeight(i.w);
  let bedHere=16.*(.5-textureSampleLevel(occlusion,nearestDepth,at,0));
  let depthHere=max(0.,waterH-bedHere);
  let clarity=max(.4,pal.waterMid.w);
  let reach=max(.25,pal.foam.w);
  let nearShore=1.-smoothstep(0.,clarity*1.45,depthHere);
  shallow=max(shallow,nearShore);
  // Subtle stylized turquoise caustics in shallow water.
  let caustic=smoothstep(.32,.66,noise4(q*vec2f(.95,1.45)+vec2f(t*.24,-t*.19)).r+bristle.x*.55)*nearShore*(1.-.7*wet)*(1.-.65*night);
  c=mix(c,pal.waterHigh.rgb*1.18+vec3f(.04,.09,.06),nearShore*.56+caustic*.28);
  // Look across nearby height samples for crisp contact surf + receding outer foam ring.
  let spread=(.14+.16*roll.y+.07*chop.x)/64.;
  let h=.5-waterH/16.-.003;
  let dir=normalize(ray.xz+vec2f(.0001));
  let a=textureSampleLevel(occlusion,nearestDepth,at+dir*spread,0);
  let b=textureSampleLevel(occlusion,nearestDepth,at-dir*spread,0);
  let outer=(.48+.20*broad.y+.18*roll.z+.09*sin(t*1.7+uv.y))*reach/64.;
  let e=textureSampleLevel(occlusion,nearestDepth,at+dir*outer,0);
  let f=textureSampleLevel(occlusion,nearestDepth,at-dir*outer,0);
  let shore=step(min(a,b),h);
  let gap=step(h,max(a,b));
  let depthRing=(1.-smoothstep(.04,.50*reach,depthHere))*smoothstep(-.34,.08,roll.z+chop.y*.42);
  let pulse=sin(depthHere*5.2-t*2.1+roll.y*3.2);
  let secondRing=(step(min(e,f),h)*(1.-shore)+smoothstep(.45,.88,pulse)*(1.-smoothstep(.25,1.35*reach,depthHere)))*smoothstep(.08,.30,roll.y+chop.y*.38);
  foam=max(foam,max(max(shore*gap*smoothstep(-.44,-.14,roll.z+chop.y*.48),depthRing*.92),secondRing*.74));
  shoreDark=shore*.24;
 }
 // Crisp Fresnel-weighted planar reflection modulated by wave strokes so water keeps rich jewel chroma.
 let ndotv=clamp(dot(n,-ray),0.,1.);
 let fresnel=pow(1.-ndotv,2.8);
 let fold=smoothstep(-.44,.44,roll.y*.74+broad.x*.26)*2.-1.;
 let distort=near*vec2f(.010*fold+.011*broad.y,.022*roll.x+.010*fold);
 let reflected=textureSampleLevel(glass,edgeSampler,clamp(i.pos.xy/frame.screen.xy+distort,vec2f(.002),vec2f(.998)),0.).rgb;
 let mask=1.-smoothstep(.075,.29,lum(reflected));
 let waveGate=.55+.45*smoothstep(-.18,.28,wave);
 let reflMix=clamp((.06+.34*fresnel+.20*mask+.08*crest)*pal.waterLow.w*waveGate*(1.-.55*shallow),0.,.52);
 c=mix(c,reflected*vec3f(.86,.92,.98),reflMix);
 c*=1.-shoreDark;
 let sun=max(0.,dot(normalize(ray.xz),normalize(frame.sun.xz)));
 let lane=smoothstep(.91,.99,sun+.015*broad.z);
 let ridge=wave+.19*chop.x+.33*roll.z;
 let glint=smoothstep(.34-edge,.34+edge,ridge+.29*roll.y+.15*chop.y-.44*(1.-lane))*near;
 if(all(abs(zone)<vec2f(31.2))&&abs(settledHeight(i.w))<7.6){
  c+=coreLamp(i.w,vec3f(0.,1.,0.),vec3f(.72))*(.16+.84*glint);
 }
 let pale=mix(vec3f(.96,.91,.74),vec3f(1.,.64,.34),dusk);
 c=mix(c,pale,(.14+.68*sqrt(lane))*(1.-.86*mask)*glint*(1.-wet)*(.98-.78*smoothstep(.55,1.,night)));
 let fleck=smoothstep(.26,.39,chop.y+.8*bristle.x)*smoothstep(.06,.27,wave);
 c=mix(c,pal.foam.rgb,.88*max(fleck*.55,smoothstep(.22,.64,foam+.17*wave)));
 if(wet>.01&&px<.046){
  let g=p*1.52;let seed=dice2(floor(g));
  let f=fract(t*.85+seed.z);
  let r=length(fract(g)-.5-(seed.xy-.5)*.24);
  let ring=(1.-smoothstep(.005,.017+px,abs(r-.33*f)))*(1.-smoothstep(.3,.95,f));
  c+=vec3f(.29,.29,.26)*ring*wet*(1.-smoothstep(.009,.046,px));
 }
 c=mix(c,lum(c)*vec3f(.78,.89,1.)+.04,wet*.60);
 c=air(c,i.w);
 if(!paintOnly&&rent<.63){
  let inkBand=mix(vec3f(.055,.048,.075),vec3f(.36,.35,.38),trough*.82);
  let inkWater=mix(inkBand,vec3f(.96,.95,.93),clamp(max(foam,max(crest*.85,glint)),0.,1.));
  c=stitchAt(c,inkWater);
 }
 return vec4f(c,1.);
}

// Instanced animated waterfall sheets detected automatically on steep coastal cliff drops (zero discard).
struct WaterfallOut{
 @builtin(position) pos:vec4f,
 @location(0) w:vec3f,
 @location(1) n:vec3f,
 @location(2) uv:vec3f
}
@vertex fn waterfallVert(
 @location(0) anchor:vec4f,
 @location(1) normalSeed:vec4f,
 @builtin(vertex_index) v:u32
)->WaterfallOut{
 // anchor: xyz = top-centre world position, w = drop height; normalSeed: xyz = outward normal, z/w = width & seed packed in uv.
 let col=f32(v&1u);
 let row=f32(v>>1u)/5.;
 let n=normalize(vec3f(normalSeed.x,0.,normalSeed.z)+vec3f(.0001,0.,0.));
 let right=normalize(vec3f(-n.z,0.,n.x));
 let halfW=max(.6,normalSeed.y*.5);
 let drop=anchor.w;
 // Subtle outward arc as water leaps off the cliff lip.
 let arch=sin(row*1.5708)*.55+row*.35;
 let w=anchor.xyz+right*(col*2.-1.)*halfW+n*arch-vec3f(0.,row*drop,0.);
 return WaterfallOut(frame.viewProj*vec4f(w,1.),w,n,vec3f(col,row,normalSeed.w));
}
@fragment fn waterfallPaint(i:WaterfallOut)->@location(0) vec4f{
 takeSide(i.w);
 let t=frame.eye.w;
 let u=i.uv.x;let v=i.uv.y;let seed=i.uv.z;
 let edgeFade=smoothstep(0.,.22,u)*(1.-smoothstep(.78,1.,u));
 let topFade=smoothstep(0.,.10,v);
 let footMist=smoothstep(.68,1.,v);
 let flow=vec2f(u*2.6+seed*7.,v*3.4-t*2.15);
 let sheet0=noise4(flow*vec2f(1.8,.62)).rg;
 let sheet1=noise4(flow*vec2f(4.6,1.35)+vec2f(sheet0.x*.5,-t*.85)).rg;
 let ribbons=smoothstep(.24,.74,sheet0.x*.56+sheet1.x*.44);
 let bright=smoothstep(.45,.82,sheet1.y*.62+sheet0.y*.38+footMist*.45);
 var c=mix(pal.waterMid.rgb,pal.waterHigh.rgb,.45+.55*ribbons);
 c=mix(c,pal.foam.rgb,clamp(bright*.88+footMist*.62,0.,1.)*pal.waterHigh.w);
 let light=mix(shaded()*pal.mid.rgb*1.55,sunlit()*pal.lit.rgb,.38+.62*max(0.,dot(normalize(i.n),frame.sun.xyz)));
 c*=light;
 c=air(c,i.w);
 let alpha=edgeFade*topFade*clamp(.42+.46*ribbons+.30*footMist,0.,.92);
 if(!paintOnly&&rent<.63){c=stitchAt(c,mix(vec3f(.12,.11,.16),vec3f(1.),max(bright,footMist)));}
 return vec4f(c,alpha);
}

// A thin broken brush of surf on the wet foot of a bank, from real height.
fn tideLine(w:vec3f,c:vec4f)->vec4f{return tideAt(w,c,0.);}
// Upright stone breaks the swell harder than a bank: a broader line that seldom tears.
fn tideAt(w:vec3f,c:vec4f,wall:f32)->vec4f{
 let y=w.y+frame.focal.w;
 if(y<0.||y>.54||abs(frame.focal.w)>.6){return c;}
 let nearFade=1.-smoothstep(22.,58.,distance(frame.eye.xyz,w));
 if(nearFade<=.001){return c;}
 let a=noise4(w.xz*.78+frame.eye.w*.092).rgb;let lap=.045*sin(frame.eye.w*.83+dot(w.xz,vec2f(.19,.31))+4.*a.y);
 let b=noise4(w.xz*5.7).rg;
 let crest=max(.012,.05+.14*a.x+.071*(b.x-.5)+lap);
 let wash=1.-smoothstep(crest,.51,y);
 let width=.012+.067*a.z*a.z+.030*wall;
 let line=1.-smoothstep(width*.33,width+.55*fwidth(y),abs(y-crest));
 let echo=1.-smoothstep(.003,.028+.45*fwidth(y),abs(y-crest*.28));
 let torn=max(line*smoothstep(.42,.60,a.y+.36*(b.y-.5)+.17*wall),echo*smoothstep(.51,.68,a.z+.19*sin(frame.eye.w*1.25+w.x+w.z))*.83)*nearFade;
 var pale=pal.foam.rgb;
 pale=air(mix(pale,lum(pale)*vec3f(.78,.89,1.)+.04,select(frame.mode.y,0.,clearSky)*.66),w);
 return vec4f(mix(c.rgb*(1.-.37*wash*nearFade),mix(vec3f(1.),pale,here),torn),1.);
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
// A continuous corridor from the eye to the body, independent of the four
// openings for rigid props. A leaf never trades places with a flag or a pole.
fn clearing(p:vec3f)->f32{
 let v=p-frame.eye.xyz;
 let line=frame.me.xyz+vec3f(0.,.92,0.)-frame.eye.xyz;
 let t=clamp(dot(v,line)/max(.001,dot(line,line)),0.,1.);
 let gap=length(v-line*t);
 let base=smoothstep(.92,2.65,length(v));
 let leaves=smoothstep(.42,1.75,gap);
 let feet=smoothstep(.14,1.04,distance(p,frame.me.xyz));
 return max(.001,min(base,min(leaves,.22+.78*feet)));
}
@vertex fn twig(b:Sprig,@builtin(vertex_index) i:u32)->Twig{
 let t=frame.eye.w;let g=sin(t*1.3+b.root.x*.3+b.root.z*.2)*.5+sin(t*2.9+b.root.x*.9+b.form.w*6.)*.3;
 var branch=b;let root=b.root.xyz+land.origin.xyz;branch.root.w*=min(clearing(root),smoothstep(.72,2.1,distance(root,frame.eye.xyz)-.85*b.root.w));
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
 let grow=clearing(b.root.xyz+land.origin.xyz)*smoothstep(rank-.06,rank,keep)*step(.0001,b.root.w)*(1.-smoothstep(85.,128.,d));
 if(grow<=0.){return Vein(vec4f(2,2,2,1),vec3f(0),vec3f(0),vec4f(0),vec3f(1));}
 // eleven corners near, seven, then five far away
 let grade=i/100u;let j=i%100u;let last=array<u32,3>(6u,10u,4u)[grade];let y=f32(j/2u)/f32(last/2u);
 let l=select(vec2f((f32(j&1u)*2.-1.)*select(1.-.62*y*y,select(.21,1.,y>.66),b.form.w>=2.),y),vec2f(0.,1.),j==last);
 let t=frame.eye.w;let a=b.root+vec4f(land.origin.xyz,0.);let wide=1./sqrt(keep);
 let gust=fieldGlint(a.xz)*1.3+sin(t*1.6+a.x*.35+a.z*.27)*.5+sin(t*3.3+a.x*.8+b.form.w*6.)*.2+(noise4(a.xz*.6-land.wind.xy*t*1.7).r-.5)*1.1;
 let bend=vec2f(cos(b.form.x),sin(b.form.x))*b.form.y+land.wind.xy*(min(.85,land.wind.z*.85)*(1.+.45*gust));
 let side=normalize(cross(vec3f(0,1,0),frame.eye.xyz-a.xyz)+vec3f(-bend.y,0.,bend.x)*.35);
 let h=a.w*grow;let k=min(1.,length(bend)*.5);
 let w=a.xyz+side*(b.form.z*wide*l.x*grow)+vec3f(bend.x*(.35+.65*l.y),1.05-.30*l.y*k,bend.y*(.35+.65*l.y))*l.y*h*(1.-.16*k);
 let n=normalize(vec3f(-bend.x*.4,1.,-bend.y*.4));
 let hue=noise4(a.xz*.33).r;
 return Vein(frame.viewProj*vec4f(w,1.),w,n,vec4f(l,floor(b.form.w),seed),mix(vec3f(1.),land.sea.yzw,.45+.9*hue));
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
 let hemi=smoothstep(-.15,.35,a.n.y*.65+a.leaf.w*.35);
 c*=mix(mix(shaded()*pal.dark.rgb*2.0,shaded()*pal.mid.rgb*1.65,hemi),sunlit()*pal.lit.rgb,s*(.35+.65*smoothstep(-.1,.7,dot(a.n,frame.sun.xyz))));
 c+=mix(g2,pal.foliage.rgb,.45)*sunlit()*foliageTranslucency(a.w,a.n,s,.4+.6*a.leaf.w);
 // the pen round each leaf and its rib, while a leaf is wide enough to carry it
 let px=fwidth(x)+1e-4;let edge=min(y-.42*x,1.-y-.58*x)*1.3;
 let near=1.-smoothstep(9.,24.,d);
 c=mix(c,pal.line.rgb,(1.-smoothstep(.045,.045+px,edge))*.82*near);
 c=mix(c,g0*.7,(1.-smoothstep(.03,.03+px,x))*.6*near);
 if(!paintOnly&&rent<.63){c=stitchAt(c,gardenInk(c,a.w,kind==3u));}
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
  let nib=select(.79,2.9,frame.edition.y>1.)*seed.y*frame.screen.z;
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
@vertex fn blockPoint(@builtin(vertex_index) point:u32,@builtin(instance_index) row:u32)->TilePoint{
 let ix=point&65535u;let index=pieceNumber(point,row);
 let words0=bookOfForms[ix*2u];let p=words0.xyz;let words1=bookOfForms[ix*2u+1u];let n=vec3f(words0.w,words1.xy);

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
 let daylight=1.-hour();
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
 let pigment=i.dye*mix(shaded(),sunlit(),s);
 let c=mix(pal.line.rgb,pigment,edge);
 let k=mix(pal.line.rgb,i.dye,edge*select(.04,.84,i.dye.r>.47));
 return vec4f(air(stitch(c,k,i.w),i.w),1.);
}

// BEGIN floors
// City floors, by number: 53 worn marble, 54 packed earth, 55 zellige, 56 a runnel. Two programs, dry and rain; none of them asks for the mirror.
struct Floor{al:vec3f,wet:f32,water:f32,pen:f32} // colour, how damp it always is, how much of it is standing water, ink over it
fn marble(uv:vec2f,dye:vec3f,far:f32)->Floor{
 let gx=dpdx(uv);let gy=dpdy(uv);let blur=max(length(gx),length(gy));let level=levelOf(uv);let big=soft(uv*.12+.43,1,level-3.);
 let field=washed(dye*vec3f(.97,.955,.955)+.012,big,.80);
 let sharp=(1.-smoothstep(.014,.085,blur))*(1.-smoothstep(12.,50.,far));if(sharp<=0.){return Floor(field,0.,0.,0.);}
 let chisel=noise4(uv*6.3);let p=uv+(chisel.rg-.5)*.020;
 let y=p.y*1.52;let row=i32(floor(y));let size=courseBits(vec2i(9173,row));let pitch=.98+.62*size.g;
 let x=p.x/pitch+size.r*13.;let near=i32(floor(x+.5));let mark=courseBits(vec2i(near,row+311));
 let split=f32(near)+(mark.r-.5)*.34;let which=select(near-1,near,x>=split);let id=courseBits(vec2i(which,row+311));
 let side=abs(x-split)*pitch;let edge=(.5-abs(fract(y)-.5))/1.52;
 let round_=length(max(vec2f(0.),.06-vec2f(side,edge)));let gap=select(min(side,edge),max(0.,.06-round_),round_>0.); // corners worn round
 let t=big;
 var c=field*(1.+.13*(id.y-.5)+(t.x-.5)*.62);
 c*=1.+vec3f(-.053,-.012,.042)*(id.z-.5);
 // feet polished the middle; dirt stays along the joints
 c*=1.-.17*(1.-smoothstep(.0,.10+.14*chisel.b,gap));c*=1.+.055*smoothstep(.13,.26,gap);
 // Cloudy calcite in the slab, with short, broken veins where the two colours meet.
 let v=vec2f(uv.x+.41*uv.y,uv.y-.52*uv.x)+id.zy*27.;
 let cloud=noise4(v*vec2f(1.48,2.77)).rgb-.5;
 let body=cloud.x+.23*(chisel.b-.5)+.52*(t.y-.5);
 c=mix(c,c*vec3f(.81,.83,.88),smoothstep(.0,.32,body)*.78);
 c*=1.+.055*(1.-smoothstep(-.30,-.03,body));
 let reach=smoothstep(.04,.31,cloud.y)*smoothstep(.01,.08,gap);
 let thread=abs(body-.12+.038*(chisel.r-.5));
 c*=1.-.26*reach*(1.-smoothstep(.004,.033+blur,thread));
 let press=chisel;
 let w=.0015+.013*press.r*press.r+blur*.42;let line=(1.-smoothstep(w-blur*.6,w+blur*.6,gap))*smoothstep(.20,.36,press.g+.12*(chisel.a-.5));
 c=mix(c,vec3f(.26,.19,.27),line*.70);
 var ink=0.;
 if(blur<.02&&id.z>.76){ink=.24*soft(uv*.31+id.xy,4,level-1.69).r*(1.-smoothstep(.007,.02,blur))*smoothstep(.56,.44,t.x);}
 return Floor(mix(field,c,sharp),0.,0.,ink*sharp);
}
fn packedEarth(uv:vec2f,dye:vec3f,far:f32)->Floor{
 let gx=dpdx(uv);let gy=dpdy(uv);let blur=max(length(gx),length(gy));let level=levelOf(uv);
 let big=washAt(uv*1.3+3.,level+.38);var c=washed(dye*vec3f(1.05,1.05,1.07)+.02,big,1.05);
 // swept and trodden one way: long flat strokes, then pale dust that lies in tongues
 let t=soft(turned(uv,.16)*vec2f(.16,.40),1,level-2.2);c*=1.+(t.x-.5)*.62*(1.-.5*smoothstep(12.,45.,far));
 let dust=soft(uv*vec2f(.07,.12)+.61,1,level-3.3);
 c=mix(c,paler(c),smoothstep(.50,.64,dust.x+.22*(t.y-.5))*.42);c=mix(c,cooler(c)*.95,smoothstep(.47,.36,dust.x+.22*(t.x-.5))*.36);
 let sharp=(1.-smoothstep(.004,.016,blur));var ink=0.;
 if(sharp>0.){ // a pebble pressed in, with its shadow
  let g=uv*3.1;let cell=floor(g);let id=dice2(cell);
  if(id.r>.72){let q=turned(fract(g)-.5-(id.gb-.5)*.6,id.a*6.)*vec2f(1.,1.55);let r=.031+.058*fract(id.a*7.3);let e=max(max(abs(q.x),abs(q.y-.31*q.x)),.73*abs(q.x+q.y))+.038*(noise4(uv*62.).r-.5);let aa=blur*3.1;
   let low=1.-smoothstep(r-aa,r+aa,length(q+vec2f(-.016,.024)));let top=1.-smoothstep(r-aa,r+aa,e);
   c=mix(c,deeper(c),low*.62*sharp);c=mix(c,mix(paler(c),vec3f(.62,.55,.53),.45)*(1.+.3*(id.g-.5)),top*.85*sharp);}
  ink=.24*penAt(uv,blur,.25,vec2f(.4))*smoothstep(.52,.40,t.x)*sharp;
 }
 ink=max(ink,drawn_(uv+31.,.20,level).x*.50*(1.-smoothstep(18.,34.,far)));
 return Floor(c,0.,0.,ink);
}
// Eight-pointed stars and the crosses between them, whole ones only: the piece says how many fit. p in metres from its middle.
fn zellige(at:vec2f,dim:vec2f,dye:vec3f,seed:vec2f)->Floor{
 let blur=max(length(dpdx(at)),length(dpdy(at)));let level=levelOf(at);let border=select(0.,.055,min(dim.x,dim.y)>.34);
 let room=dim-2.*border;let n=max(vec2f(1.),round(room/.235));let start=floor(seed*251.);let hand=(noise4(at*17.+start).rg-.5)*.0085;let q=(at+hand)/room*n+n*.5;
 let clay=vec3f(.86,.80,.69);let deep=dye*vec3f(.42,.55,.86)+vec3f(.0,.0,.035);let ochre=vec3f(.83,.55,.22);
 let cell=floor(q);let f=q-cell-.5;let a=abs(f);let star=min(max(a.x,a.y)-.3536,(a.x+a.y)*.7071-.3536);
 let id=dice2(cell*vec2f(3.,5.)+start);let aa=blur/.235;
 var c=dye*1.08;if(((i32(cell.x)+i32(cell.y))&1)==1){c=deep;}
 let inner=min(max(a.x,a.y)-.15,(a.x+a.y)*.7071-.15);
 var joint=abs(star);var tone=id.r;
 if(star>0.){let k=dice2(floor(q+.5)*vec2f(7.,3.)+start);c=clay;tone=k.r;}
 else{c=mix(c,select(clay,ochre,id.g>.55),1.-smoothstep(-aa,aa,inner));joint=min(joint,abs(inner));}
 // one narrow course round the whole
 let rim_=border-min(dim.x*.5-abs(at.x),dim.y*.5-abs(at.y));
 if(rim_>0.){let along=select(at.x,at.y,dim.x*.5-abs(at.x)<dim.y*.5-abs(at.y));let s=along/.11;tone=dice2(vec2f(floor(s)+.5,3.)+start).r;c=deep*1.15;joint=min(abs(fract(s)-.5)*-1.+.5,1.)*.11/.235;joint=min(joint,rim_/.235);}
 else{joint=min(joint,-rim_/.235+step(border,0.));}
 let mean=mix(dye*.72,clay,.44);let near=1.-smoothstep(.10,.42,aa);
 let t=soft(at*.9+tone*3.,1,level-.15);
 c*=1.+.39*(tone-.5)+(t.x-.5)*1.24;                                         // every piece fired and cut by itself
 let lost=step(.94,fract(tone*13.7)+.21*(t.y-.5));c=mix(c,vec3f(.62,.42,.31)*(1.+(t.x-.5)),lost*.9); // glaze gone, the clay shows
 let line=1.-smoothstep(.014,.014+aa+.012,joint);c=mix(c,vec3f(.36,.27,.27),line*.78);
 let worn=washAt(at*2.+start,level+1.);
 return Floor(washed(mix(mean,c,near),worn,.7),.0,0.,.0);
}
// A strip set lower than the paving, stones along both sides and water that always runs, along the longer side.
fn runnel(at:vec2f,dim:vec2f,dye:vec3f,seed:f32)->Floor{
 let flip=dim.y>dim.x;let q=select(at,at.yx,flip);let wide=select(dim.y,dim.x,flip);
 let uv=q+vec2f(seed*31.,0.);let blur=max(length(dpdx(q)),length(dpdy(q)));let level=levelOf(q);
 let big=washAt(uv*1.4,level+.5);var c=washed(dye,big,1.1);
 let s=uv.x/.46+.35*(noise4(vec2f(uv.x*.8,seed*9.)).r-.5);let id=dice2(vec2f(floor(s)+.5,select(3.,9.,q.y>0.)));
 let t=soft(uv*.4+id.rg,1,level-1.3);c*=1.+.26*(id.b-.5)+(t.x-.5)*.9;
 let gap=(.5-abs(fract(s)-.5))*.46;let line=1.-smoothstep(.004,.012+blur,gap);
 c=mix(c,vec3f(.12,.09,.17),line*.75*(1.-smoothstep(.02,.09,blur)));
 let bend=noise4(vec2f(uv.x*1.35,seed*17.+.5));let fine=noise4(vec2f(uv.x*4.1,seed*5.+7.5));
 let half_=wide*(.215+.13*(bend.r-.5)+.055*(fine.g-.5));let middle=wide*.13*(bend.g-.5);let d=half_-abs(q.y-middle);
 let aa=blur*.8+.0025;let water=smoothstep(-aa,aa,d);
 let damp=smoothstep(-.15*wide-.05*(t.x-.5),-.02*wide,d);
 let silver=(1.-smoothstep(.001,.006+aa,abs(d+.004)))*smoothstep(.01,.26,fine.r-.46)*(1.-smoothstep(.005,.04,blur));
 return Floor(c+silver*vec3f(.55,.53,.45),damp*(1.-silver),water,0.);
}
// The wind cuts short, interrupted lips across a rolling wash. The lee is pigment,
// not a normal: it stays visible with the whole dune in the gorge's shadow.
fn drift(w:vec3f,dye:vec3f)->Floor{
 let p=turned(w.xz,.39);let level=levelOf(p);
 let large=noise4(p*.39+13.).rgb-.5;
 let brush=soft(p*vec2f(.17,.53)+large.xy*.14,1,level-1.6)-.5;
 let wind=noise4(p*vec2f(.93,1.42)+large.xy).rg-.5;
 let curl=noise4(p*vec2f(2.35,1.76)+wind*.48).rg-.5;
 let bed=p.y+.53*large.x+.15*wind.x+.078*curl.x+.055*brush.x;
 let phase=bed*3.63+.56*large.z;
 let aa=fwidth(phase);let show=(1.-smoothstep(.15,.55,aa))*(.24+.76*smoothstep(-.29,.19,large.y+.38*wind.y+.48*curl.y+.62*brush.y));
 let u=fract(phase+.5)-.5;
 let lip=1.-smoothstep(.015,.085+.46*aa,abs(u));
 let lee=smoothstep(-.34,-.085,u)*(1.-smoothstep(-.06,.018+aa*.35,u));
 var c=washed(dye,washAt(p,level),.88)*(1.+.14*large.z+.67*brush.x);
 c=mix(c,c*vec3f(.72,.64,.68),lee*show);c=mix(c,paler(c)*1.13,lip*show*.59);
 return Floor(c,0.,0.,0.);
}
// One folded bed through the whole cliff. World height, not face UVs, carries
// its iron and pale seams across the corners, carved ledges and caps.
fn sandstone(w:vec3f,dye:vec3f)->Floor{
 let axis=vec2f(dot(w.xz,vec2f(.82,.57)),w.y+dot(w.xz,vec2f(-.19,.27)));
 let level=levelOf(axis);
 let fold=noise4(w.xz*.105+w.y*.024).rg-.5;
 let grain=noise4(axis*vec2f(.45,.27)+fold).rg-.5;
 let brush=soft(axis*vec2f(.18,.50)+grain*.08,1,level-1.6)-.5;
 let h=w.y+.10*w.x-.061*w.z+2.7*fold.x+.41*grain.x+.08*brush.y;
 let bands=noise4(vec2f(h*1.65,7.5+fold.y)).rg-.5;
 let seam=noise4(vec2f(h*6.4,9.5+grain.y)).r;
 let pale=smoothstep(.015,.23,bands.x+.21*grain.y);
 let iron=smoothstep(.51,.68,seam)*smoothstep(-.26,.15,bands.y)*(1.-smoothstep(.03,.24,fwidth(h)));
 var c=mix(vec3f(.77,.49,.38),dye,.44);
 c=mix(c,vec3f(.98,.82,.62),.56*pale);
 c*=1.+.26*bands.y+.16*grain.y+.86*brush.x;
 c=mix(c,c*vec3f(.68,.53,.58),iron);
 let vein=drawn_(axis*1.17+fold*.28,.68,level+.23).x;
 let cleft=abs(seam-.57+.14*brush.y);
 let ink=max(vein,.62*(1.-smoothstep(.0,.049+fwidth(h),cleft))*iron);
 return Floor(c,0.,0.,ink*.68);
}
// Neighbours share the same cuts. The centre of a stone can wander but
// never far enough for an edge to pass the next centre.
fn cuts(x:f32,row:i32)->vec3f{
 let i=i32(floor(x+.5));
 let seam=f32(i)+.43*(courseBits(vec2i(i,row)).x-.5);
 let sign_=select(-1,1,x>=seam);
 let end=f32(i+sign_)+.43*(courseBits(vec2i(i+sign_,row)).x-.5);
 return vec3f((x-min(seam,end))/abs(end-seam)-.5,f32(min(i,i+sign_)),abs(end-seam));
}
fn setts(uv:vec2f,dye:vec3f,far:f32)->Floor{
 let g=uv*vec2f(9.4,10.6);
 let aa=max(.008,max(length(dpdx(g)),length(dpdy(g))));
 let detail=(1.-smoothstep(.20,.64,aa))*(1.-smoothstep(15.,38.,far));
 let level=levelOf(uv);
 let field=washed(dye*1.10,washAt(uv*.78,level),.91);
 if(detail<.001){return Floor(field,0.,0.,0.);}
 let worn=noise4(uv*vec2f(1.7,2.4))-.5;
 let chips=noise4(uv*39.)-.5;
 let p=g+.78*worn.xy+.17*(noise4(uv*6.7).rg-.5)+chips.rg*.072;
 let row=cuts(p.y,812);
 let x=cuts(p.x+courseBits(vec2i(12,i32(row.y))).x*7.,i32(row.y));
 let id=courseBits(vec2i(i32(x.y),i32(row.y)));
 let v=vec2f(x.x,row.x);let size=vec2f(x.z,row.z);
 let edge=(.5-abs(v))*size;
 let d=min(min(edge.x,edge.y),(edge.x+edge.y-.04-.14*id.z)*.73);
 let dust=smoothstep(-.16,.22,worn.z+.17*chips.b);
 let joint=1.-smoothstep(.011-aa*.38,.038+aa*.64,d+.012*chips.a);
 let stroke=soft(turned(uv,.37)*vec2f(.54,1.22),1,level-.32)-.5;
 let low=1.-smoothstep(.06,.17,id.y);
 let void_=1.-step(.028,id.y);
 let chip=smoothstep(.03,.13,d)*smoothstep(.22,.08,d)*max(0.,v.x-v.y+.31*chips.y)*step(.4,id.z);
 var rock=field*mix(vec3f(.78,.80,.92),vec3f(1.29,1.19,1.06),id.x)*(1.+.23*chip-.31*low);
 rock*=1.-.26*joint-.32*void_;
 rock=mix(rock,field*vec3f(1.06,.96,.91),dust*.69);
 rock*=1.+1.14*stroke.x+.22*worn.w;
 let crack=abs(v.x+v.y*(id.x-.5)*1.5+chips.y*.14);
 let ink=max(joint*smoothstep(-.24,.19,worn.y+.44*chips.z),step(.94,id.z)*(1.-smoothstep(.006,.026+aa,crack)));
 return Floor(mix(field,rock,detail),0.,0.,.75*ink*detail*(1.-dust));
}
fn floorOf(i:Ray,k:u32,far:f32)->Floor{
 if(k==59u){return setts(i.uv,i.dye.rgb,far);}
 if(k==54u){return packedEarth(i.uv,i.dye.rgb,far);}
 if(k==55u){return zellige(i.loc.xz,i.size.xz,i.dye.rgb,i.own.xy);}
 if(k==56u){return runnel(i.loc.xz,i.size.xz,i.dye.rgb,i.own.x);}
 return marble(i.uv,i.dye.rgb,far);
}
// what the water of a runnel shows: the sky that is in the glass on any day, broken by its own running
fn running(i:Ray,under:vec3f)->vec3f{
 let flip=i.size.z>i.size.x;let q=select(i.loc.xz,i.loc.zx,flip);let time=frame.eye.w;let blur=max(length(dpdx(q)),length(dpdy(q)));let near=1.-smoothstep(.02,.10,blur);
 let level=levelOf(q);let a=soft(vec2f(q.x*.55-time*.31,q.y*1.9+i.own.x),1,level+.9);let b=soft(vec2f(q.x*.83-time*.47+.4,q.y*2.6-i.own.y),1,level+1.);
 let speed=q.x-time*.48;
 let wake=noise4(vec2f(speed*2.9,q.y*31.+i.own.y*51.)).rg-.5;
 let run=(.42*(a.x+b.x-1.)+.38*wake.x+.13*wake.y)*near;
 let sky=textureSampleLevel(glass,edgeSampler,i.clip.xy/frame.screen.xy+vec2f(run*.03,run*.012),0.).rgb*vec3f(.88,.90,.98);
 let v=normalize(frame.eye.xyz-i.w);let glance=1.-clamp(v.y,0.,1.);
 var c=mix(under*vec3f(.50,.48,.56),sky,.50+.36*glance*glance);
 let light=smoothstep(.078,.132,run);let dark=1.-smoothstep(-.15,-.062,run);
 c=mix(c,mix(sunlit(),vec3f(1.),.3)*(1.-.55*hour()),light*.55);return mix(c,under*vec3f(.30,.27,.38),dark*.38);
}
fn floorBody(i:Ray,rainy:bool)->vec4f{
 takeSide(i.w);
 if(takeFar(i.w)){return distant(plainOf(u32(i.dye.w),i.dye.rgb,i.uv),i.w,normalize(i.n),i.uv);}
 let w=i.w;let n=normalize(i.n);let far=distance(w,frame.eye.xyz);let k=u32(i.dye.w);let top=n.y>.65;
 var f:Floor;
 if(k==58u){f=sandstone(w,i.dye.rgb);}
 else if(k==57u){f=drift(w,i.dye.rgb);}
 else if(top){f=floorOf(i,k,far);}
 else{ // the side of a step or a kerb: the same stuff, darker toward its foot
  let level=levelOf(i.uv);let big=washAt(i.uv,level);let t=soft(i.uv*.31,1,level-1.69);
  f=Floor(washed(i.dye.rgb*select(vec3f(.93,.91,.92),vec3f(.62,.60,.64),k==55u||k==56u),big,1.)*(1.+(t.x-.5)*.6),0.,0.,scratches(i.uv,far,level)*.14*(1.-smoothstep(20.,50.,far)));
 }
 var al=f.al*mix(vec3f(1.),vec3f(.56,.53,.60),f.wet);
 let field=settled(w,n);let up=select(0.,1.,top);let rain=select(0.,frame.mode.y,rainy);
 let laid=layPigment(al,n,field.x,field.y,0.,up,foundation(w),anyLamp(w,n,vec3f(.97053)),frame.sun.xyz,sunlit(),shaded(),deepest(),rain,hour());
 var c=vec3f(laid.colour);let s=f32(laid.strength);
 if(top&&(paintOnly||here>=1.)){ // the paving's own light at dusk
  let dusk=1.-abs(hour()*2.-1.);let slow_=noise4(w.xz*vec2f(.11,.17)+2.73).rg-.5;
  let glow=mix(vec3f(.280,.177,.353)*al*(.69+.31*field.y),al*vec3f(.90,.605,.535),s);
  c=mix(c,glow*(.97+.16*slow_.x+.085*slow_.y)+vec3f(laid.local),.87*dusk);
 }
 c=mix(c,pal.line.rgb,f.pen);
 if(f.water>0.){c=mix(c,running(i,c),f.water);}
 if(rainy&&top&&(k<=56u||k==59u)){
  let base=w.xz;let pw=base+(slow(base*3.)-.5)*.10;let bend=(slow(base*.9+5.)-.5)*.9;
  let spread=slow((pw+bend)*vec2f(.43,.61)+vec2f(31.,.71)).r;let bay=slow(pw*2.1+bend).y-.5;
  let take=select(select(1.,.90,k==54u),0.,k==55u||k==56u); // tiles and the runnel shed it, earth drinks some
  let coverage=(.80*spread+.13*bay+.165)*take*smoothstep(.22,.58,field.y)-.12*rain;
  let surf=Surface(i.clip,w,vec4f(n,2.),i.uv,vec4f(1.,1.,1.,0.),k,2.);
  if(k==53u){
   // A glaze instead of the pavement's hard pool. Save the dry joints beneath
   // it and pick up the sky only where the flat of the brush touched.
   let marks=soft(turned(base,.19)*vec2f(.47,1.78),1,levelOf(base)+.28)-.5;
   let dash=noise4(base*vec2f(5.1,22.)+marks*.78).rg-.5;
   let stroke=smoothstep(-.08,.24,dash.x+1.4*marks.y);
   let film=smoothstep(.26,.72,coverage+.27*marks.x);
   let reflect_=water(surf,c,.37,al);
   let glint=textureSampleLevel(glass,edgeSampler,i.clip.xy/frame.screen.xy+.058*dash+.14*marks,0.).rgb;
   let polish=mix(c,reflect_.colour,.37+.29*film);
   let solid=smoothstep(.30,.75,al.r);
   c=mix(polish,glint,rain*solid*(.035+.26*stroke)*(.24+.76*film));
  }else{c=water(surf,c,coverage+.061*rain,al).colour;}
 }
 if(top){c*=soleContact(w);}
 if(!paintOnly&&rent<.63){
  var drawing=c;if(rent<.03){level=n.y;drawing=paperInk(w,c,al,s*(.55+.45*max(0.,dot(frame.sun.xyz,n))),vec3f(laid.local),vec4f(.5,0.,0.,0.),2u);}
  c=stitchAt(c,drawing);
 }
 return vec4f(air(c,w),1.);
}
@fragment fn floorDry(corner:Thin)->@location(0) vec4f{return floorBody(opened(corner),false);}
@fragment fn floorWet(corner:Thin)->@location(0) vec4f{return floorBody(opened(corner),true);}
// END floors
