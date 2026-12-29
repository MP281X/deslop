enable f16; diagnostic(off, derivative_uniformity);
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
// Everything about the rim is worked out here, once and first: which side this
// pixel lies on, how far from the rim, and four shares for stitchAt(). What
// follows then needs no more of it than those few numbers, and stays cheap.
var<private> here:f32=1.;     // 1 paint, 0 ink
var<private> rent:f32=9.;     // how far from the rim, under 0 ink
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
 back=select(1.,wet,dry);here=select(0.,back,g>0.);rent=select(g,min(g,.0299),dry);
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
 let paint=mix(vec3f(1.,.959,.86),mix(mix(ink,colour,back),vec3f(1.,.945,.84),tear.w),tear.z);
 return mix(mix(ink,vec3f(.015,.011,.028),tear.x),paint,tear.y);
}
fn stitch(colour:vec3f,ink:vec3f,world:vec3f)->vec3f{rip(world);return stitchAt(colour,ink);}
fn coreWipe(w:vec3f)->f32{rip(w);return here;}

@group(0) @binding(7) var clouds:texture_2d<f32>;
@group(0) @binding(9) var glass:texture_2d<f32>;
@group(0) @binding(10) var<uniform> pal:Palette;
@group(0) @binding(11) var coreRoom:texture_3d<f32>;
@group(0) @binding(12) var occlusion:texture_depth_2d;
@group(0) @binding(13) var edgeSampler:sampler;
@group(0) @binding(15) var nearestDepth:sampler;
@group(0) @binding(21) var cubeAtlas:texture_depth_2d;
fn foundation(w:vec3f)->f32{return dot(frame.focal,vec4f(w,1.))/max(.5,frame.focal.y);}
fn coreLightUV(p:vec3f)->vec3f{
 return (frame.lightVP*vec4f(p,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-.000066);
}
@group(0) @binding(16) var mobile:texture_depth_2d;
@group(0) @binding(19) var farStatic:texture_depth_2d;
fn farSunlight(w:vec3f,n:vec3f)->f32{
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
 return textureSampleCompareLevel(mobile,corePCF,p.xy,p.z-.00004);
}
fn sunlight(w:vec3f,n:vec3f)->f32{
 let p=coreLightUV(w+n*.013);
 let edge=max(abs(p.x-.5),abs(p.y-.5));
 if(edge>=.49||p.z<0.||p.z>1.){return farSunlight(w,n);}
 let staticLight=textureSampleCompareLevel(coreStatic,corePCF,p.xy,p.z);
 let near=select(min(openSky(w,n),staticLight),0.,staticLight==0.);
 let blend=smoothstep(.37,.48,edge);
 if(blend<=0.){return near;}
 return mix(near,farSunlight(w,n),blend);
}
fn coreProbe(uv:vec3f,face:f32)->vec3f{
 return textureSampleLevel(coreRoom,coreRepeat,vec3f(uv.xy,(uv.z+face)/6.),0.).rgb*3.;
}
fn lampGain(w:vec3f)->f32{
 let rise=.24+.18*(noise4(w.xz*.07).r-.5);
 return smoothstep(rise,rise+.22,frame.mode.z)+.52*frame.mode.y;
}
fn coreLamp(w:vec3f,n:vec3f,al:vec3f)->vec3f{
 if(frame.shift.x==0.||frame.mode.y+frame.mode.z<=0.){return vec3f(0.);}
 let p=(w-frame.dye[11].xyz+n*.13+vec3f(16.,8.,16.))/vec3f(32.,16.,32.);
 if(any(abs(p-.5)>vec3f(.5))){return vec3f(0.);}
 let uv=clamp(p,vec3f(.008,.011,.008),vec3f(.992,.989,.992));
 let k=n*n;
 var local=vec3f(0.);
 if(k.x>.016){local+=coreProbe(uv,select(0.,1.,n.x<0.))*k.x;}
 if(k.y>.016){local+=coreProbe(uv,select(2.,3.,n.y<0.))*k.y;}
 if(k.z>.016){local+=coreProbe(uv,select(4.,5.,n.z<0.))*k.z;}
 return local*(al*.95+.078)*(mix(1.,.84,frame.mode.z)*lampGain(w));
}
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
// Dev mode's own fog over whatever the air left: none of it in the world of the day. side: how far the place is in colour.
fn murky(c:vec3f,d:f32,side:f32)->vec3f{
 if(frame.fog.w<=0.){return c;}
 return mix(c,mix(vec3f(.80),frame.fog.rgb*1.076-.045,side),frame.fog.w*(1.-exp(-.05*max(0.,d-3.))));
}
fn air(colour:vec3f,world:vec3f)->vec3f{
 if(frame.edition.x>0.){return colour;}
 let ray=world-frame.eye.xyz;
 let d=length(ray);
 let side=coreWipe(world);
 if(d<=7.&&(side==1.||frame.mode.y==0.)){return murky(colour*1.076-.045,d,side);}
 let heightAbove=max(0.,world.y-pal.bounce.w);
 let valley=exp(-heightAbove*.072);
 let rain=frame.mode.y;
 let night=frame.mode.z*side;
 let density=pal.mist.w;
 let midMist=smoothstep(18.,115.,d)*valley*(.24+.30*rain)*density;
 let farMist=smoothstep(65.,380.,d)*(.38+.30*valley)*density+smoothstep(220.,900.,d)*.32;
 let mistAmt=min(.90-.38*smoothstep(500.,3000.,d),midMist+farMist);
 // Red on paper stays red far away and never turns pink.
 let plain=mix(1.-smoothstep(.12,.35,max(colour.r,max(colour.g,colour.b))-min(colour.r,min(colour.g,colour.b))),1.,side);
 let sunPhase=pow(clamp(dot(ray/max(d,.001),frame.sun.xyz)*.5+.5,0.,1.),3.5);
 let backlit=frame.key.rgb*sunPhase*(.22+.24*valley)*(1.-.80*rain)*(1.-.62*night);
 let tint=mix(frame.fog.rgb,pal.mist.rgb,.62)*(.92+.14*valley)+backlit+night*(.032+.09*valley)*frame.key.rgb;
 let fog=mix(mix(vec3f(.91-.08*rain),vec3f(.30,.305,.335),night),tint,side);
 var result=mix(colour,fog,mistAmt*plain);
 let weight=smoothstep(10.,28.,d)*plain;
 let scatter=(.014+.022*valley+.032*sunPhase)*weight*(1.-.86*rain)*(1.-.46*night);
 result+=mix(vec3f(.46),frame.key.rgb,side)*scatter*(1.-result*.74);
 let wash=(1.-side)*(1.-.65*night)*rain;
 result=mix(result*(1.-wash*.137),vec3f(.95),wash*weight*(.11+.28*valley));
 result=result*1.076-.045;
 return murky(result,d,side);
}
// A body one fights stays solid and dark: haze only from far down the street.
fn solidAir(colour:vec3f,world:vec3f)->vec3f{
 let d=distance(frame.eye.xyz,world);let far=smoothstep(24.,70.,d);
 let near=murky(select(colour*1.076-.045,colour,frame.edition.x>0.),d,1.);
 if(far<=0.){return near;}
 return mix(near,air(colour,world),far);
}

