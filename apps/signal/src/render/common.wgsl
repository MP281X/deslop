diagnostic(off, derivative_uniformity);
struct Frame {
 viewProj:mat4x4f, lightVP:mat4x4f, invVP:mat4x4f,
 eye:vec4f,screen:vec4f,mode:vec4f,sun:vec4f,key:vec4f,shade:vec4f,deep:vec4f,fog:vec4f,me:vec4f,
 lamps:array<vec4f,8>,lampRGB:array<vec4f,8>,edition:vec4f,shift:vec4f,focal:vec4f,dye:array<vec4f,12>,open:array<vec4f,8>,foe:vec4f,@size(64) footCount:f32,zone:vec4f,ebb:vec4f,faces:array<vec4f,6>,wind:vec4f,cage:array<vec4f,2>,brush:array<vec4f,12>,feet:array<vec4f,72>
}
@group(0) @binding(0) var<uniform> frame:Frame;

@group(0) @binding(1) var coreNoise:texture_2d<f32>;
@group(0) @binding(2) var coreRepeat:sampler;
@group(0) @binding(3) var coreStatic:texture_depth_2d;

@group(0) @binding(5) var corePCF:sampler_comparison;

fn ribbonBlack(plane:f32)->vec3f{return mix(vec3f(.066,.056,.088),vec3f(.140,.126,.176),plane);}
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
 back=select(1.,wet,dry);here=select(0.,back,g>0.);
 if(g>.63){return;}
 tear=vec4f(0.);if(g<-.6){return;}
 let ground=there<cut;let mine=strike[3].w<0.;
 var aa=clamp(slope,.002,.023);var small=q*vec2f(16.,21.);var wide=q*1.93;var deep=1.;
 if(ground){
  q=w.xz+w.y*vec2f(.7,.45);aa=clamp(slope,.002,.09);wide=q*1.1;
  small=q*vec2f(11.,14.)/exp2(floor(log2(max(1.,unitAt(w)))));
 }else{deep=smoothstep(0.,.09,select(style,1.-style,mine));}
 let bite=pencil(q.y*13.,g/aa,distance(w,frame.eye.xyz),.71,1.4);
 let lip=(.016+.088*pow(noise4(wide+31.).b,2.))*deep;let grit=noise4(small+72.).g;let rim=lip+max(0.,grit-.69)*.38;
 tear=vec4f(max(bite,smoothstep(-rim-aa,-rim+aa,g)*smoothstep(-lip-.22-aa,-lip-.22+aa,g)),smoothstep(-aa,aa,g),smoothstep(.018-aa,.018+aa,g),0.);
 if(!ground){
  if(mine){tear.z=max(tear.z,step(aa,g));}
  else{tear.w=smoothstep(.04,.16,g)*(1.-smoothstep(.19,.34,g))*smoothstep(.77,.91,grit);}
 }
}
fn stitchAt(colour:vec3f,ink:vec3f)->vec3f{
 let paint=mix(vec3f(1.,.959,.86),mix(mix(ink,colour,back),vec3f(1.,.945,.84),tear.w),tear.z);
 return mix(mix(ink,GRAPHITE,tear.x*.88),paint,tear.y);
}
fn stitch(colour:vec3f,ink:vec3f,world:vec3f)->vec3f{rip(world);return stitchAt(colour,ink);}
fn coreWipe(w:vec3f)->f32{rip(w);return here;}

@group(0) @binding(9) var glass:texture_2d<f32>;
@group(0) @binding(13) var edgeSampler:sampler;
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
 let shade=compareSun(w+n*sunLift(n),frame.lightVP,coreStatic,corePCF,.000066,0.);
 if(shade==0.){return 0.;}
 return min(openSky(w,n),select(shade,1.,shade<0.));
}



fn compareSun(w:vec3f,lightVP:mat4x4f,map:texture_depth_2d,
              pcf:sampler_comparison,bias:f32,margin:f32)->f32{
 let p=(lightVP*vec4f(w,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-bias);
 if(any(abs(p.xy-.5)>vec2f(.5-margin))||p.z<0.||p.z>1.){return -1.;}
 return textureSampleCompareLevel(map,pcf,p.xy,p.z);
}
const gold=vec3f(1.,.736,.415);
const lampA=vec3f(-3.61,3.54,0.);
const lampB=vec3f(-.09,3.48,-1.5);
const lampC=vec3f(-2.94,2.54,7.35);
fn lanternLight(w:vec3f,n:vec3f,p:vec3f)->f32{
 let d=p-w;
 let r=dot(d,d);
 return saturate(.19+dot(d,n)*inverseSqrt(.01+r))/(1.+.69*r);
}
fn lamplight(w:vec3f,n:vec3f)->f32{
 let lamps=lanternLight(w,n,lampA)+lanternLight(w,n,lampB)+lanternLight(w,n,lampC);
 return lamps*(.078+.69*smoothstep(.32,1.,frame.mode.z)+.18*frame.mode.y);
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
// Optional weather veil. side: how far the place is in colour.
fn murky(c:vec3f,d:f32,side:f32)->vec3f{
 if(frame.fog.w<=0.){return c;}
 return mix(c,mix(PAPER,frame.fog.rgb,side),frame.fog.w*(1.-exp(-.05*max(0.,d-3.))));
}

// One sheet for the whole scene. RGB is pigment, alpha is the weight of
// the form. The other attachment carries orientation and optical distance.
const PAPER=vec3f(1.,.959,.887);
const GRAPHITE=vec3f(.119,.093,.092);
struct Sheet { @location(0) colour:vec4f, @location(1) marks:vec4f }
fn finishPaint(c:vec3f,w:vec3f,n:vec3f)->Sheet{
 let d=distance(w,frame.eye.xyz);
 return Sheet(vec4f(c,1.-.06*here),vec4f(n*.5+.5,log2(1.+d)/10.));
}
fn scaleAt(d:f32)->f32{
 return clamp(frame.screen.y/960.,.79,1.66)*(1.12-.38*smoothstep(3.,19.,d));
}
fn strengthAt(d:f32)->f32{
 return .46+.54/(1.+d*.032);
}
// A slow arc, a finer correction and a short return with a lifting point.
// Phase follows the material or the length of the edge, never the clock.
struct Hand { drift:f32, width:f32, load:f32, trace:f32 }
fn hand(t:f32,seed:f32,d:f32)->Hand{
 let s=seed*131.7;
 let broad=sin(t*.029+s);
 let turn=sin(.081*t-s);
 let tooth=sin(.53*t+s);
 let bend=.93*broad+.37*turn+.18*sin(.26*t+s)+.11*tooth;
 let press=.53+.36*sin(.063*t+s+.61*turn)+.17*tooth+.12*sin(1.33*t-s);
 let dry=smoothstep(.12,.42,press+.16*broad);
 let scale=scaleAt(d);
 return Hand(bend*scale,scale*(.48+.65*press),strengthAt(d)*(.11+.89*dry),scale*(1.85+.61*turn));
}
fn pencil(t:f32,across:f32,d:f32,seed:f32,weight:f32)->f32{
 let h=hand(t,seed,d);
 let y=across-h.drift*min(1.,weight);
 let mark=saturate(h.width*weight+.5-abs(y))*saturate(weight*3.);
 let echo=saturate(.89-abs(y-h.trace))*smoothstep(.48,.82,fract(seed))*min(1.,weight);
 return h.load*max(mark,.39*echo);
}
// Local runs, in metres. Reject under-sampled strokes rather than aliasing
// a distant bank into a repeating screen pattern.
fn scumble(q:vec2f,d:f32,dark:f32)->f32{
 let field=noise4(q*1.65);
 let bend=.024*(field.g-.5)+.013*sin(q.x*4.+q.y*.57);
 let p=vec2f(dot(q,vec2f(.8,.6)),dot(q,vec2f(-.6,.8))+bend);
 let lanes=p.y/.083;
 let pitch=max(.0001,length(vec2f(dpdx(lanes),dpdy(lanes))));
 let rhythm=noise4(vec2f(floor(lanes)*9.34+.5,17.5));
 let along=p.x+rhythm.r*2.;
 let run=fract(along*(1.09+.75*rhythm.a))-.5;
 // Place the point and its pressure on the surface, even on a grazing
 // board. Only the antialiasing footprint depends on the view.
 let h=hand(along*94.,rhythm.b,d);
 let across=fract(lanes)-.5+.35*(rhythm.g-.5)+run*(rhythm.b-.5)*.37;
 let scale=scaleAt(d);
 let gap=abs(across-.052*h.drift/scale)-(.09+.033*dark)*h.width/scale;
 let line=saturate(.5-gap/pitch)*(1.-smoothstep(.21,.46,pitch));
 let cluster=smoothstep(.49,.81,dark+.81*(field.r-.5));
 let lift=1.-smoothstep(.33,.51,abs(run)+.11*(rhythm.a-.5));
 // Hand off to wider, world-anchored runs before the fine nib aliases.
 let weight=strengthAt(d);
 let fine=line*mix(h.load,weight,.26*dark)*cluster*lift;
 let coarse=smoothstep(.12,.38,pitch);
 let bank=noise4(q*.062);
 let tone=smoothstep(.48,.98,dark+.36*(bank.r-.5));
 let bands=dot(q,vec2f(-.51,.86))+2.7*bank.g;
 let strokes=noise4(vec2f(dot(q,vec2f(.86,.51))*.85,floor(bands)*7.13));
 let graphite=smoothstep(.22,.74,strokes.r+.37*(bank.b-.5));
 let footprint=max(.0001,fwidth(bands));
 let broad=1.-smoothstep(.04,.10+min(.25,footprint),abs(fract(bands+.28*strokes.g)-.5));
 let ridge=1.-smoothstep(.022,.074+min(.18,footprint*.125),abs(fract(bands*.125+.19*bank.a)-.5));
 let marks=mix(broad*graphite,ridge*smoothstep(.32,.68,noise4(q*.16).b),smoothstep(.13,.41,footprint));
 let wash=mix(marks,.19,smoothstep(1.,3.,footprint));
 return fine+coarse*weight*tone*(.095+.59*wash);
}
fn gouache(base:vec3f,light:f32,w:vec3f)->vec3f{
 // Cool luminous shadow lift + warm sunlit key, then gentle aerial blue-air perspective.
 let value=base*mix(frame.shade.rgb,frame.key.rgb,light)+vec3f(.018,.044,.078)*(1.-light)+vec3f(.016,.024,.032);
 let d=distance(frame.eye.xyz,w);
 let veil=.24*(1.-exp(-.0075*max(0.,d-14.)));
 return mix(value,frame.fog.rgb,veil);
}
fn drawing(c:vec3f,w:vec3f,q:vec2f,dark:f32,accent:f32)->vec3f{
 let d=distance(frame.eye.xyz,w);
 if(coreWipe(w)==1.){return stitchAt(c,PAPER);}
 let ink=max(accent,scumble(q,d,dark)*.87*dark);
 return stitchAt(c,mix(PAPER*(1.-.042*dark-.14*smoothstep(.68,1.,dark)),GRAPHITE,saturate(ink)));
}

// Only the endpoints differ between a posed crease and a static ridge.
// Project once, then carry pixel distances without perspective distortion.
struct Sweep {
 @builtin(position) clip:vec4f,
 @location(0) @interpolate(linear) xy:vec2f,
 @location(1) @interpolate(flat) info:vec4f, @location(2) world:vec4f
}
fn blank()->Sweep{return Sweep(vec4f(0.,0.,2.,1.),vec2f(0.),vec4f(0.),vec4f(0.));}
fn sweep(a:vec3f,b:vec3f,seed:f32,weight:f32,idx:u32,day:f32)->Sweep{
 let A=frame.viewProj*vec4f(a,1.);
 let B=frame.viewProj*vec4f(b,1.);
 if(min(A.w,B.w)<.06){return blank();}
 let delta=(B.xy/B.w-A.xy/A.w)*frame.screen.xy*.5;
 let span=length(delta);
 if(span<3.){return blank();}
 let axis=delta/span;
 let side=f32(idx%2u)*2.-1.;
 let end=f32(idx/2u);
 let d=.5*(A.w+B.w);
 let over=(seed*11.-3.)*smoothstep(6.,48.,span)*scaleAt(d);
 let xy=vec2f(mix(-over,span+over,end),side*5.*scaleAt(d));
 let offset=axis*(xy.x-span*end)+vec2f(-axis.y,axis.x)*xy.y;
 var p=mix(A,B,end);
 p=vec4f(p.xy+offset*2.*p.w/frame.screen.xy,p.z-.000045*p.w,p.w);
 return Sweep(p,xy,vec4f(seed,span,d,weight),vec4f(mix(a,b,end),day));
}
@fragment fn graphite(i:Sweep)->@location(0) vec4f{
 let tip=min(i.xy.x,i.info.y-i.xy.x);
 let taper=mix(.26,1.,smoothstep(-5.,min(8.,i.info.y*.29),tip));
 let fade=smoothstep(3.,12.,i.info.y);
 let ink=pencil(i.xy.x,i.xy.y,i.info.z,i.info.x,taper*i.info.w);
 return vec4f(GRAPHITE,ink*mix(1.,i.world.w,coreWipe(i.world.xyz))*fade*(.52+.48*taper)*min(1.,i.info.w));
}
