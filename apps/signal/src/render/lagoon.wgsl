struct Step { at:vec4f, push:vec4f }
struct Run { heels:array<Step,8>, front:array<vec4f,16>, motion:vec4f }
@group(1) @binding(0) var paint:texture_2d<f32>;
@group(1) @binding(1) var<uniform> run:Run;
@group(1) @binding(3) var brush:sampler;
struct Vertex {
 @location(0) p:vec4i, @location(1) n:vec4f, @location(2) uv:vec2f, @location(3) colour:vec4f
}
struct BankVertex {
 @invariant @builtin(position) pos:vec4f, @location(0) w:vec3f, @location(1) n:vec3f,
 @location(2) uv:vec2f, @location(3) shade:f32, @location(4) @interpolate(flat) fitting:i32, @location(5) @interpolate(flat) bark:f32
}
struct Shade { @builtin(position) pos:vec4f,@location(0) uv:vec2f }
@vertex fn occluder(i:Vertex)->Shade{
 return Shade(frame.lightVP*vec4f(vec3f(i.p.xyz)/512.,1.),i.uv);
}
@fragment fn gaps(i:Shade){
 if(textureSample(paint,brush,i.uv).a<.45){discard;}
}
// Read the same pressure strip as the cloth solver. The delay is the
// time it takes a material to give, not a phase chosen for each object.
fn gust(p:vec2f,delay:f32)->f32{
 let s=clamp(32.-dot(p,frame.wind.xy)*run.motion.z-delay*run.motion.y,0.,62.999);
 let i=u32(s);
 let j=i+1u;
 return mix(run.front[i/4u][i%4u],run.front[j/4u][j%4u],fract(s));
}
fn bend(root:vec3f,lift:f32)->vec2f{
 var push=vec2f(0.);
 if(distance(root.xz,frame.me.xz)>5.){return push;}
 // The live two soles and blade, then the short elastic return. A boot
 // overhead can't press a tuft on the bank below the bridge.
 for(var j=0;j<12;j++){
  let hit=frame.brush[j];
  let delta=root.xz-hit.xz;
  let height=hit.y-root.y;
  let reach=select(.49,.36,j%3==2);
  let weight=hit.w*(1.-smoothstep(.007,reach*reach,dot(delta,delta)));
  let contact=smoothstep(-.47,-.08,height)*(1.-smoothstep(lift+.04,lift+.28,height));
  push+=delta*(weight*contact/max(.087,length(delta)));
 }
 return push/max(1.,length(push));
}
fn vertex(i:Vertex,inverted:bool)->BankVertex {
 var p=vec3f(i.p.xyz)/512.;
 if(i.uv.y>.25 && (i.uv.y<.75 || i.uv.x<.5) && run.motion.x>0.){
  let tip=saturate((.988-fract(i.uv.y*4.))/.976);
  if(i.n.w>0.){
   let offset=vec3f((i.colour.gb*255.-128.)/128.,(i.n.w*127.-24.)/64.);
   let root=p-offset.xzy;
   let lift=max(0.,offset.z);
   let force=gust(root.xz,.036+.095*lift);
   let wind=frame.wind.xy*force*(.17+.14*lift);
   let flex=wind+.93*bend(root,lift);
   // Bend through an arc about the packed pivot shared with the flower.
   let angle=length(flex);
   let travel=flex*(lift*sin(angle)/max(.0001,angle));
   p+=vec3f(travel.x,lift*(cos(angle)-1.),travel.y);
  }else if(i.uv.y>.5 && i.uv.x>.75){
   let bob=gust(p.xz,.41);
   p+=vec3f(.043*frame.wind.x,.016,.043*frame.wind.y)*bob;
  }else{
   let crown=i.uv.y<.5 && i.uv.x<.75;
   let delay=select(.08,.31,crown)+.11*tip;
   let pull=gust(p.xz,delay)*tip*select(.09,.18,crown);
   p+=vec3f(frame.wind.x,.17*i.n.y,frame.wind.y)*pull;
  }
 }
 // Unbroken where the lip meets the rock; the free sheet billows
 // between uneven tongues, including in the reflected pass.
 if(i.uv.y>.75 && i.uv.x>.5){
  let t=(i.uv.y-.753)/.244;
  let flight=t-frame.eye.w*run.motion.x*.67;
  let curl=sin(p.x*11.+flight*13.)+.46*sin(p.x*23.-flight*21.);
  let lift=smoothstep(.0,.08,t)*(1.-smoothstep(.15,.43,t));
  p.y+=.135*lift*curl;
  p.z+=.076*curl*smoothstep(.0,.13,t);
 }
 let w=select(p,p*vec3f(1.,-1.,1.),inverted);
 return BankVertex(frame.viewProj*vec4f(w,1.),p,i.n.xyz,i.uv,i.colour.r*1.25,i.p.w,1.-i.colour.a);
}
const FLAGSTONE=-32768;
@vertex fn scene(i:Vertex)->BankVertex{return vertex(i,false);}
@fragment fn depthOnly(){}
@vertex fn ridge(@location(0) a:vec4f,@location(1) b:vec4f,@builtin(vertex_index) ix:u32)->Sweep{
 if(whole()){return blank();}
 return sweep(a.xyz,b.xyz,a.w,b.w,ix,0.);
}
@vertex fn reflection(i:Vertex)->BankVertex{return vertex(i,true);}
@vertex fn poolVertex(i:Vertex)->BankVertex{
 let p=vec3f(i.p.xyz)/512.;
 return BankVertex(frame.viewProj*vec4f(p.x,0.,p.z,1.),p,i.n.xyz,i.uv,1.,0,0.);
}
// Tile numbers are the Blender atlas slots, not mesh material IDs. Mirror
// inside the gutter and take derivatives before folding the coordinates.
const CEDAR=vec2f(0,0);
const GRANITE=vec2f(1,0);
const MOSS=vec2f(2,0);
const LAGOON=vec2f(3,0);
const PETALS=vec2f(0,2);
const MEADOW=vec2f(2,2);
const FALL=vec2f(2,3);
const CROWN=vec2f(3,3);
fn swatch(tile:vec2f,p:vec2f)->vec3f{
 let uv=1.-abs(fract(.5*p)*2.-1.);
 return textureSampleGrad(paint,brush,.25*tile+.0065+.237*uv,.237*dpdx(p),.237*dpdy(p)).rgb;
}
// A canopy gap casts a broad patch with a finer broken fringe. Anchor
// the mask on the light ray so it runs from rail to tread to water.
fn dapple(w:vec3f)->f32{
 let q=w.xz-w.y*frame.sun.xz/frame.sun.y;
 let wind=frame.wind.xy*gust(q,.31);
 let gap=noise4(q*1.14-wind*.19).g+.38*noise4(q*4.6-wind*.83).b+.12*noise4(q*13.).r;
 return .14+.86*smoothstep(.64,.74,gap);
}
const landings=array<vec2f,3>(vec2f(-9.22,-5.51),vec2f(-7.71,-6.31),vec2f(-5.9,-7.05));
fn sun(w:vec3f,n:vec3f)->f32{
 return sunlight(w+frame.sun.xyz*.025,n);
}
fn bootContact(w:vec3f)->f32{
 var contact=0.;
 for(var j=0;j<i32(frame.footCount);j++){
  let foot=frame.feet[j];
  let d=(w-foot.xyz)/foot.w;
  let gap=1.-smoothstep(.023,.18,abs(d.y));
  contact=max(contact,gap*(1.-smoothstep(.009,.051,dot(d.xz,d.xz))));
 }
 return contact;
}
fn cavern(w:vec3f)->f32{
 let throat=w.xz-vec2f(3.35,9.);
 let along=dot(throat,vec2f(.75,.66));
 let side=abs(dot(throat,vec2f(.66,-.75)));
 return smoothstep(-2.38,1.77,along+.66*side);
}
fn bankFace(i:BankVertex,mirror:bool)->vec3f{
 let flat=normalize(cross(dpdy(i.w),dpdx(i.w)));
 // Hewn sides and end caps share vertices. Use the exposed face,
 // reversing the reflected winding, not the averaged bevel normals.
 if(i.fitting!=0){return select(flat,-flat,mirror);}
 if(i.uv.x>.25){return normalize(i.n);}
 let plane=flat*sign(dot(flat,i.n));
 // Shallow turns share the broad face. A fault has split normals at its lip.
 let weight=smoothstep(.055,.4,1.-dot(plane,i.n));
 return normalize(mix(i.n,plane,.14+.72*weight));
}
fn mineral(i:BankVertex,n:vec3f)->vec3f{
 let w=i.w;
 if(i.uv.x>.75){return stitch(vec3f(1.,.91,.61),PAPER,w);}
 let timber=i.uv.x>.5;
 let sand=(i.uv.x>.25 && !timber) || i.fitting==FLAGSTONE;
 let top=abs(n.y)>.56;
 let q=select(select(w.xy,w.zy,abs(n.x)>abs(n.z)),w.xz,top);
 let d=distance(frame.eye.xyz,w);
 let pool=lamplight(w,n);
 let sunlight=sun(w,n)*dapple(w);
 let facing=smoothstep(-.08,.38,dot(n,frame.sun.xyz));
 let lit=sunlight*facing;
 var base=vec3f(0.);
 var accent=0.;
 var contact=0.;
 if(n.y>.45 && d<13.){contact=bootContact(w)*(1.-smoothstep(10.,13.,d));}
 if(timber){
  let deck=i.fitting==0 && n.y>.62 && abs(w.x+1.85)<1.32 && abs(w.z)<6.;
  let board=floor(w.z/.3);
  let u=w.x+1.85;
  let height=w.y+.02667*w.z*w.z;
  let post=i.bark>0. || (!top && i.fitting!=0 && abs(height-2.28)>.115);
  var grain=select(vec2f(w.z*.36,(height+w.x*.24)*.88),vec2f(w.y*.38,(w.x+w.z)*1.3),post);
  if(deck){
   let seed=noise4(vec2f(board+.5,4.5));
   grain=w.xz*vec2f(.34,.81)+seed.rg;
   let socket=vec2f(abs(u)-1.03,w.z-1.5*round(w.z/1.5));
   contact=max(contact,1.-smoothstep(.082,.178,length(socket)));
   let gap=w.z-round(w.z/.3)*.3+.005*sin(3.1*u+board);
   accent=pencil(u*113.,gap/max(.001,fwidth(w.z)),d,seed.b,1.19);
   base=swatch(CEDAR,grain)*(.91+.15*seed.b)*(.75+.25*smoothstep(.0,.032,abs(gap)));
   base=mix(base,vec3f(1.,.88,.69),.19);
  }else{
   base=swatch(CEDAR,grain)*select(vec3f(.79,.76,.73),vec3f(.49,.54,.6),i.bark>0.);
   let fibre=fract(grain.y*9.+.47*base.r)-.5;
   accent=.42*pencil(grain.x*93.,fibre/max(.01,fwidth(grain.y)*9.),d,.72,.54);
  }
 }else{
  let axes=pow(abs(n),vec3f(5.));
  let weight=axes/max(.001,dot(axes,vec3f(1.)));
  let rock=weight.x*swatch(GRANITE,vec2f(w.z,-w.y)*.21)+weight.y*swatch(GRANITE,w.xz*.26)+
           weight.z*swatch(GRANITE,vec2f(w.x,-w.y)*.21);
  let p=vec2f(.76*w.x-.63*w.z,-w.y+.34*w.x+.44*w.z);
  let mass=noise4(w.xz*.84+w.y*.37).r+.18*noise4(p*4.).b;
  if(sand){
   let blades=swatch(MEADOW,w.xz*.51);
   let path=1.-smoothstep(1.18,1.77,abs(w.x+1.85));
   let verge=smoothstep(.61,.77,mass+.53*(blades.g-.6)-.48*path-.51*cavern(w));
   base=mix(vec3f(.83,.719,.567)+.74*(rock-.54),blades,verge);
  }else{
   let moss=swatch(MOSS,p*.36);
   let cover=mass+.33*(moss.g-.5)+.37*n.y;
   base=mix(rock*vec3f(.93,1.,1.04),moss,smoothstep(.69,.82,cover));
  }
 }
 let cut=cavern(w)*(1.-smoothstep(4.,8.,w.y));
 let occlusion=max(contact,1.-smoothstep(.18,.46,i.shade));
 let bounce=.14+.12*n.y-.19*cut;
 let light=saturate(bounce+(.98-bounce)*lit);
 let shade=saturate(1.-light+.44*(.78-i.shade)+.38*(.45-base.g));
 let dark=max(occlusion,shade*(1.-.28*frame.mode.y)*(1.-saturate(pool)));
 let c=(gouache(base,light,w)*(.53+.54*i.shade)+gold*pool)*(1.-.49*occlusion);
 return drawing(c,w,q*select(1.,2.,timber),dark,max(accent,.48*occlusion));
}
fn botanical(i:BankVertex)->vec3f{
 let pigment=textureSampleBias(paint,brush,i.uv,select(0.,.48,i.uv.y<.5));
 if(pigment.a<.42){discard;}
 let w=i.w;
 let n=normalize(i.n);
 let key=sun(w,vec3f(0.,1.,0.));
 let canopy=i.uv.y<.5 && i.uv.x<.75;
 let pad=i.uv.y>.5 && i.uv.y<.75 && i.uv.x>.75;
 let flower=i.uv.y>.75 && i.uv.x<.25;
 let grass=i.uv.y>.5 && i.uv.y<.75 && i.uv.x>.25 && i.uv.x<.5;
 let uv=fract(i.uv*4.);
 let blot=noise4(w.xy*1.6+w.z*.6);
 let light=smoothstep(.24,.94,.31*i.shade+.34*key+.14*n.y+.28*blot.r+.27*(pigment.g-.4));
 let p=vec2f(.76*w.x-.63*w.z,-w.y+.34*w.x+.44*w.z);
 let tile=select(select(MOSS,CROWN,canopy),MEADOW,grass);
 var base=swatch(tile,uv*.91+p*.16)*(.82+.29*pigment.g);
 if(flower){
  base=swatch(PETALS,uv);
  if(length(uv-.5)<.104){base=vec3f(1.,.78,.28);}
 }
 let colour=gouache(base*mix(vec3f(.63,.77,.83),vec3f(1.03,1.,.85),light),light,w);
 if(whole()){return colour;}
 let d=distance(w,frame.eye.xyz);
 let dark=saturate(.89-light+.37*(uv.y-.45)+select(0.,.26*(1.-light),canopy)+.49*(blot.b-.5));
 let axis=uv.x-.5-.019*sin(uv.y*5.);
 let vein=pencil(uv.y*97.,axis/max(.001,fwidth(axis)),d,.67,.91);
 let rib=uv.y+.42*abs(axis)+.037*sin(uv.x*16.);
 let ribs=pencil(uv.x*66.,(fract(rib*6.)-.5)/max(.001,fwidth(rib)*6.),d,.19,.56);
 let throat=length(uv-vec2f(.5,.53))-.105;
 let petal=pencil(uv.x*87.,throat/max(.001,fwidth(throat)),d,.72,.73);
 let detail=length(vec2f(dpdx(pigment.g),dpdy(pigment.g)));
 let fold=select(max(vein,.57*ribs)*(1.-smoothstep(.06,.32,abs(axis))),petal,flower);
 let contour=pencil(uv.y*178.,(pigment.a-.45)/max(.02,fwidth(pigment.a)),d,.34,.86);
 let ink=max(contour,max(.62*smoothstep(.04,.31,detail),select(fold,0.,canopy||pad)));
 // Follow the local plane instead of projecting all crowns onto one
 // diagonal. A card seen end-on must not acquire horizontal stripes.
 let plane=cross(dpdx(w),dpdy(w));
 let tangent=normalize(vec2f(plane.z,-plane.x)+vec2f(1e-10));
 let branch=vec2f(dot(w.xz,tangent),w.y+.034*sin(w.x*4.+w.z))*1.13;
 return drawing(colour,w,branch,dark,ink);
}
fn cascade(i:BankVertex)->vec3f{
 let uv=(i.uv-vec2f(.503,.753))/.244;
 let side=i.shade<.75;
 let span=select(3.06-.37*uv.y,.51,side);
 let pixel=clamp(fwidth(uv.x)*span,.002,.25);
 let t=uv.y;
 let time=frame.eye.w*run.motion.x;

 // t is time of flight in the mesh, not height. The same carved silhouette
 // appears in the mirror. Let the rock show through the thin end of a run.
 let left=uv.x*span;
 let right=span-left;
 let d=distance(i.w,frame.eye.xyz);
 let flight=t-.67*time;
 let fold=noise4(vec2f(left*2.7,flight*5.7))-.5;
 let strand=noise4(vec2f(left*13.+fold.g*.26,flight*9.3))-.5;
 let twist=.038*sin(t*7.-.4)+.036*fold.r+.021*strand.g;
 let sheet=select(right-.84+.26*t-.071*sin(3.*t)-twist,1.,side);
 let cleft=abs(sheet)-.142*smoothstep(.22,.96,t+.135*fold.g);
 let split=abs(left-.49+.17*t+twist)-.063*smoothstep(.06,.27,t+.09*fold.r);
 let fringe=.019+twist*.56+.061*t*t+.052*t*strand.r;
 let rim=min(min(min(left,right)-fringe,cleft),select(split,1.,side));
 if(rim<0.){discard;}
 let fade=1.-smoothstep(.81,1.,t);
 let track=t*637.;
 let ridge=left-1.42+.37*t-.062*sin(4.*t)-twist*.52;
 let tail=1.-smoothstep(.02,.18,abs(fract(flight+.48)-.5));
 var lead=pencil(track,(rim-.012)/pixel,d,.89,.98);
 let seam=left-.155+.073*t+twist*.47;
 lead=max(lead,pencil(track,seam/pixel,d,.27,.39+1.53*tail)*(.25+.75*tail));
 if(!side){
  let rush=1.-smoothstep(.016,.14,abs(fract(t-.62*time+.16)-.5));
  let flick=1.-smoothstep(.014,.11,abs(t-.19+.023*sin(time*3.)));
  lead=max(lead,pencil(track,ridge/pixel,d,.16,.41+2.67*rush)*(.23+.77*rush));
  lead=max(lead,pencil(track,(left-.88+.28*t+twist)/pixel,d,.63,.54+2.31*flick)*(.19+.81*flick));
  lead=max(lead,pencil(track,(right-.125-.13*t+twist)/pixel,d,.71,.64+1.07*tail)*.62);
 }

 // Catch a few threads with the side of the pencil. Packets lengthen as
 // they accelerate and taper at each end, without scrolling a painted map.
 let ribbon=left+.049*sin(6.*t)+.013*strand.b+.028*fold.r;
 let lane=ribbon*6.6;
 let seed=fract(floor(lane)*.754+.48);
 let phase=t-(.63+.046*seed)*time+seed*3.1;
 let pulse=1.-smoothstep(.001,.117,abs(fract(phase)-.5));
 let along=(fract(lane)-.5)/(pixel*5.7);
 let stroke=pencil(track,along,d,seed,.41+1.85*pulse)*pulse;
 lead=max(lead,stroke*(.51+.49*seed));
 let skip=smoothstep(.05,.29,strand.b+.44*fold.g);
 let cool=saturate(.77*exp(-rim*9.)+.46*exp(-abs(ridge-.053)*16.)+
    .29*skip*smoothstep(.32,.68,seed)+.16*fold.g+.11*strand.r+.18*pulse);

 let u=uv.x+.024*sin(15.*flight+uv.x*9.);
 let stream=swatch(FALL,vec2f(u,.32+flight));
 let fast=swatch(FALL,vec2f(u*1.71+.1,1.58+2.*flight));
 let foam=smoothstep(.87,1.,t+.093*(fast.r-.62))+.37*pulse;
 let water=mix(stream,fast,.42)*mix(vec3f(.91,1.,1.05),vec3f(.44,.81,.96),cool)+.092*strand.r;
 let body=mix(water,vec3f(.97,.99,.95),saturate(foam))*mix(frame.key.rgb,vec3f(1.),.44);
 return stitch(body,mix(PAPER*(1.-.078*cool),GRAPHITE,saturate(lead*fade*1.41)),i.w);
}
@fragment fn stone(i:BankVertex)->Sheet{
 let deck=i.uv.x>.5 && abs(i.w.x+1.85)<1.24 && abs(i.w.z)<6.02 && i.w.y<1.6;

 let n=bankFace(i,false);
 // Do not outline each plank twice. The brush draws the join itself.
 let tread=deck && i.fitting==0 && abs(n.x)<.45;
 var tone=mineral(i,n);
 if(n.y>.5 && distance(frame.me.xz,i.w.xz)<14.){
  for(var j=0;j<8;j++){
   let step=run.heels[j].at;
   let age=frame.eye.w-step.w;
   if(run.heels[j].push.w==0. || step.z<0. || age>2. || abs(step.z-i.w.y)>.13){continue;}
   let along=run.heels[j].push.xy;
   let local=i.w.xz-step.xy;
   let toe=dot(local,along);
   let side=abs(dot(local,vec2f(-along.y,along.x)));
   let boot=max(side-.078+toe*.088,abs(toe+.045)-.149);
   let stamp=1.-smoothstep(-.01,.012,max(boot,.026-abs(toe+.09)));
   tone*=1.-.82*stamp*(1.-smoothstep(.28,2.,age));
  }
 }
 var sheet=finishPaint(tone,i.w,n);
 sheet.colour.a=(1.-.12*here)*select(select(.76,.89,i.uv.x>.5),.18,tread);
 return sheet;
}
@fragment fn leafCard(i:BankVertex)->Sheet{
 if(i.uv.y<.5 && i.uv.x<.75 && distance(i.w,frame.eye.xyz)<3.16){discard;}
 var leaf=finishPaint(botanical(i),i.w,i.n);
 leaf.colour.a=.62*(1.-.14*here);
 return leaf;
}
// Swim below the surface, then project onto the water depth. This keeps
// parallax from the submerged mesh without cutting through a passing boot.
@vertex fn current(i:Vertex)->BankVertex{
 var v=vertex(i,false);
 if(i.uv.y<.25){
  let along=(i.uv.x-.003)/.244;
  let phase=frame.eye.w*run.motion.x;
  let orbit=phase*.64+i.uv.y*34.;
  let tail=sin(phase*6.-along*4.+orbit)*(1.-along);
  let axis=normalize(vec2f(.54*cos(orbit),-.32*sin(orbit)));
  let spine=along*.59-.37;
  let side=v.w.z-f32(i.p.w)/512.;
  let fin=side+.093*tail;
  v.w.x+=.54*sin(orbit)+spine*(axis.x-1.)-fin*axis.y;
  v.w.z+=.32*cos(orbit)+spine*axis.y+fin*axis.x-side;
  let ray=v.w-frame.eye.xyz;
  let surface=frame.eye.xyz+ray*((frame.eye.y-.002)/max(.001,-ray.y));
  v.pos=frame.viewProj*vec4f(surface,1.);
  v.w=vec3f(surface.x,v.w.y,surface.z);
 }
 return v;
}
@fragment fn torrent(i:BankVertex)->Sheet{
 if(i.uv.y>.75){
  return finishPaint(cascade(i),i.w,vec3f(0.));
 }
 return shallows(i,true);
}
fn clipReflection(w:vec3f){
 if(w.y<0.){discard;}
}
@fragment fn bankDepth(i:BankVertex){clipReflection(i.w);}
@fragment fn inverted(i:BankVertex)->@location(0) vec4f{
 clipReflection(i.w);
 // Coverage comes from the material, not its brightness in either world.
 if(i.uv.y<.25){
  let timber=i.uv.x>.5 && i.w.y<2.8;
  return vec4f(mineral(i,bankFace(i,true)),select(.26,1.,timber));
 }
 if(i.uv.y>.75 && i.uv.x>.5){return vec4f(cascade(i),0.);}
 return vec4f(botanical(i),.37);
}
// The reflected light breaks into a ribbon along the sightline to each lamp.
fn column(w:vec3f,lamp:vec3f,wave:vec2f)->f32{
 let ray=lamp.xz-frame.eye.xz;
 let at=w.xz-frame.eye.xz;
 let delta=dot(at,normalize(vec2f(ray.y,-ray.x)))+.63*wave.x;
 let travel=dot(at,ray)/max(.01,dot(ray,ray));
 let lengthwise=smoothstep(.12,.36,travel)*(1.-smoothstep(.59,.96,travel));
 return lengthwise*exp(-delta*delta*17.)*(.21+smoothstep(.014,.157,wave.y));
}
@fragment fn poolPaint(i:BankVertex)->Sheet{return shallows(i,false);}
// Koi replace the bed pigment, never the reflection, wake or foam above it.
fn shallows(i:BankVertex,koi:bool)->Sheet{
 let w=vec3f(i.w.x,0.,i.w.z);
 let v=normalize(frame.eye.xyz-w);
 let t=frame.eye.w;
 let flow=t*run.motion.x;
 let axis=frame.wind.xy;
 // Stretch the strokes across the sightline. The pools and wakes
 // stay rooted in the bed while the glints follow the viewer.
 let away=normalize(vec2f(frame.viewProj[0].w,frame.viewProj[2].w)+vec2f(.00001));
 let q=vec2f(dot(w.xz,vec2f(away.y,-away.x)),dot(w.xz,away));

 // No fract() on an atlas quadrant: continuous, crossing wave trains.
 let current=w.xz-axis*flow*.32;
 let swell=noise4(current*1.31)-.5;
 let drift=q.y+.27*swell.r+.042*sin(2.4*q.x+flow);
 let ripple=noise4(vec2f(q.x*1.6-.41*flow,drift*8.6+flow*1.7))-.5;
 let hair=noise4(vec2f(q.x*3.9+.43*flow,drift*21.7-flow*3.4))-.5;
 let f=swell.rgb*.28;
 let g=ripple.rgb*.24+hair.rgb*.14;
 // Cross two slowly drifting, world-locked washes. Neither rotates
 // with a quick camera turn; only the fine glints follow the viewer.
 let m=vec2f(w.x-.59*w.z,w.z+.7*w.x);
 let washA=swatch(LAGOON,m*vec2f(.149,.126)+vec2f(.031,-.018)*flow);
 let washB=swatch(LAGOON,m*vec2f(.231,.202)-vec2f(.045,.018)*flow);
 let paintWave=mix(washA,washB,smoothstep(.26,.65,noise4(w.xz*.53).r));
 let swellColour=paintWave.rg-vec2f(.22,.55);
 let wave=(.62*swellColour+f.rg+.61*g.gb+.074*hair.rb)*(.81+.42*gust(w.xz,.22));
 let uv=i.pos.xy/frame.screen.xy;
 let depth=smoothstep(.0,1.52,-i.w.y);
 let key=sun(w,vec3f(0.,1.,0.))*mix(.69,1.,dapple(w));
 let poolColour=min(paintWave,vec3f(.63,.78,.73))*mix(vec3f(.91,1.17,1.09),vec3f(.72,1.03,1.02),depth);
 let shore=select(1.-smoothstep(.0,.13,-i.w.y+f.y*.22),0.,koi);
 let d=min(distance(w.xz,landings[1])*.81,min(distance(w.xz,landings[0]),distance(w.xz,landings[2])));
 let foam=1.-smoothstep(.51,1.68,d+wave.x*1.26+g.y*.9);

 var rings=0.;
 if(d<3.8){
  let eddy=noise4(w.xz*3.24-axis*.84*flow)-.5;
  rings=pow(.5+.5*sin(d*12.-flow*5.+eddy.r*2.7+g.x*4.),8.)*
   (1.-smoothstep(.7,3.8,d))*smoothstep(-.16,.33,eddy.g+.77*ripple.r);
 }

 // A moving foot parts the water. A planted foot sends one crest out
 // from its impact, and the same slope displaces the reflected drawing.
 var froth=0.;
 var shadow=0.;
 var slope=vec2f(0.);
 let pixel=max(.003,.71*length(fwidth(w.xz)));
 let reach=distance(w,frame.eye.xyz);
 if(distance(w.xz,frame.me.xz)<4. && run.motion.x>0.){
  for(var j=0;j<2;j++){
   let head=frame.brush[j];
   let tail=frame.brush[j+6];
   let delta=head.xz-tail.xz;
   let span=dot(delta,delta);
   if(head.w==0. || tail.w==0. || span<.0016 || head.y>.03 || tail.y>.03){continue;}
   let a=saturate(dot(w.xz-tail.xz,delta)/span);
   let rel=w.xz-tail.xz-delta*a;
   let lip=abs(length(rel)-(.28-.17*a)+wave.x*.095);
   let pull=smoothstep(.0016,.037,span)*(.24+.76*a);
   froth=max(froth,(1.-smoothstep(.012,.061,lip))*pull);
   shadow=max(shadow,(1.-smoothstep(.014,.047,lip))*pull*.68);
  }
 }
 for(var j=0;j<8;j++){
  let step=run.heels[j].at;
  let age=t-step.w;
  if(step.z>=0. || age>.83){continue;}
  let push=run.heels[j].push;
  let rel=w.xz-step.xy;
  let radius=length(rel);
  let normal=rel/max(.001,radius);
  let front=dot(normal,push.xy);
  let lip=radius-.085-age*(.93+.26*push.z+.13*front)+.073*wave.x;
  let fade=(1.-smoothstep(.12,.83,age))*min(1.,.34+.5*push.z);
  let broken=smoothstep(-.52,.23,front+.46*sin(12.*normal.y)+wave.y*2.);
  let strength=fade*(.21+.79*broken);
  let crest=1.-smoothstep(.012,.051,abs(lip));
  froth=max(froth,crest*strength);
  if(abs(lip)<.12){
   let stroke=pencil(dot(rel,vec2f(93.,61.)),lip/pixel,reach,fract(step.w),1.37);
   shadow=max(shadow,max(stroke,.24*crest)*strength);
  }
  slope+=normal*(crest-.6*(1.-smoothstep(0.,.08,abs(lip+.09))))*fade;
 }
 let mirror=textureSampleLevel(glass,edgeSampler,uv+(wave+slope*.24)*vec2f(.051,.125),0.);
 let image=mirror.rgb;
 let bubbles=saturate(foam*(.88+g.r)+shore*.145+rings*.46+froth*run.motion.x);
 let lights=column(w,lampA,wave)+column(w,lampB,wave)+column(w,lampC,wave);
 // Along the two stringers, every other post runs down through the pool.
 let pile=vec2f(abs(w.x+1.85)-1.03,w.z-3.*clamp(round(w.z/3.),-2.,2.));
 let radius=length(pile);
 let foot=1.-smoothstep(.08,.57,radius+wave.x*.24);
 let arc=1.-smoothstep(.012,.036,abs(radius-.28-wave.y*.61));
 let contactFoam=arc*smoothstep(.014,.11,f.x+g.y);
 let dye=select(poolColour,mix(vec3f(.94,.84,.59),vec3f(.76,.38,.19),i.shade),koi);
 let reflected=.19+.36*pow(1.-saturate(v.y),3.);
 let skyLight=saturate((frame.key.r-frame.key.b-.15)*1.8);
 let skyRefl=paintedSky(reflect(-v,vec3f(wave.x*.18,1.,wave.y*.18)));
 let bounce=mix(mix(skyRefl,image,.68),frame.fog.rgb*frame.key.rgb,skyLight*(.35+.35*key));
 let pool=mix(gouache(dye,.22+.78*key,w),bounce,reflected+skyLight*.28)+wave.x*.085+gold*lights*.18;
 let body=mix(pool*(1.-foot*.38-shadow*.41),vec3f(.96,.97,.91),max(bubbles,.78*contactFoam));
 let wake=max(contactFoam,max(shadow*run.motion.x,rings*(.48+g.x)));

 // A dark mark belongs to the post and its broken echo. Skip tangles
 // where ripples are narrower than a pixel. No outline at a box boundary.
 let band=drift*4.68+.37*ripple.g+.27*swell.b+.64*flow;
 let spacing=max(.01,length(vec2f(dpdx(band),dpdy(band))));
 let bridge=1.-smoothstep(.21,1.04,radius+.31*swell.r);
 let shoreTone=.24*(1.-smoothstep(0.,1.5,-i.w.y));
 let weight=max(bridge*mix(.72,1.,mirror.a),max(mirror.a*.64,shoreTone));
 var reflection=0.;
 if(weight>0. && spacing<.96){
  let seed=fract(floor(band)*.618);
  let dry=smoothstep(-.29,.21,ripple.r+.67*hair.b);
  let patches=noise4(vec2f(q.x*3.1+flow*.18,floor(band)*17.));
  let short=smoothstep(.30,.76,patches.g+.14*dry+.22*hair.g);
  let lifted=fract(band)-.5+.25*(seed-.5)+.095*hair.r;
  let slat=pencil(q.x*98.,lifted/spacing,reach,seed,.54+1.15*mirror.a);
  reflection=slat*.86*weight*short*(.45+.55*dry)*(1.-smoothstep(.4,.96,spacing));
 }
 let paper=PAPER*(1.-.08*foot-.075*weight-.035*mirror.a-.19*select(0.,1.,koi));
 let glint=smoothstep(.39,.57,swellColour.x+.48*swellColour.y+.52*wave.y)*smoothstep(-.23,.12,ripple.r);
 let washout=stitch(body+vec3f(.32,.27,.15)*glint,mix(paper,GRAPHITE,max(reflection,wake*.53)),w);
 return finishPaint(washout,w,vec3f(0.));
}
struct Haze { @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) opacity:f32, @location(2) w:vec3f }
@vertex fn mist(@builtin(vertex_index) j:u32,@builtin(instance_index) index:u32)->Haze{
 let k=f32(index);
 let uv=vec2f(f32(j%2u),f32(j/2u))*2.-1.;
 // Windborne pollen and torn leaves share the spray draw, not the
 // combat particle budget. Fade out at the ends of each short flight.
 if(index>=27u){
  let seed=fract(vec3f(k*.618034,k*.754878,k*.56984));
  let time=frame.eye.w*run.motion.x;
  let age=fract(k*.4142+time*(.064+.053*seed.z));
  let root=(seed.xy-.5)*vec2f(19.,23.);
  let force=gust(root,.12);
  let xz=root+frame.wind.xy*((age-.5)*4.+.39*force);
  let y=.46+3.68*seed.z+.27*sin(k+age*8.)+.16*force;
  let centre=vec3f(xz.x,y,xz.y);
  let angle=time*(1.+seed.y)+k;
  let axis=vec2f(cos(angle),sin(angle));
  let right=normalize(cross(vec3f(0.,1.,0.),frame.eye.xyz-centre));
  let offset=axis*uv.x*.012+vec2f(-axis.y,axis.x)*uv.y*.034;
  let w=centre+right*offset.x+vec3f(0.,offset.y,0.);
  let fade=run.motion.x*smoothstep(.08,.27,age)*(1.-smoothstep(.65,.94,age));
  return Haze(frame.viewProj*vec4f(w,1.),uv,6.+fade,w);
 }
 let lamp=index>=24u;
 let source=select(select(lampA,lampB,index==25u),lampC,index==26u);
 // Six impact fans, six drifting wisps and twelve ballistic drops.
 let flow=index%3u;
 let bed=landings[flow]+vec2f(.19,.49);
 let fan=index<6u;
 let drop=index>=12u;
 let speed=select(select(.29,.64,fan),1.04,drop);
 let a=fract(frame.eye.w*run.motion.x*(speed+.027*sin(k*2.7))+k*.618);
 let spread=vec2f(sin(17.*k+2.),cos(7.*k));
 let drift=gust(bed,.13+.37*a)*select(select(1.48,.46,fan),.29,drop);
 let outflow=spread*select(1.11,1.58,drop);
 let wind=frame.wind.xy*drift;
 let xz=bed+.13*spread+a*outflow+wind*a*a;
 let height=select(select(.63,.77,flow==2u),1.,flow==1u);
 let arc=5.9;
 let rise=select(select(.18+1.48*a,.15+.39*a,fan)*height,.15+arc*a*(1.-a),drop);
 let centre=vec3f(xz.x,rise,xz.y);
 let p=select(centre,source+normalize(frame.eye.xyz-source)*.28,lamp);
 let reach=distance(frame.eye.xyz,centre);
 let extent=select(select(vec2f(1.47,.85),vec2f(.94,.53),fan),vec2f(.063,.134)*smoothstep(.0,11.,reach),drop);
 let size=select(extent*select((1.+.45*a)*height,1.,drop),vec2f(.92),lamp);
 let right=normalize(cross(vec3f(0.,1.,0.),frame.eye.xyz-p));
 let dx=dot(outflow+wind*2.*a,right.xz);
 let dy=arc*(1.-2.*a);
 let tangent=normalize(vec2f(dx,dy)+vec2f(.01));
 let point=select(uv*size,vec2f(tangent.y,-tangent.x)*uv.x*size.x+tangent*uv.y*size.y,drop && !lamp);
 let w=p+right*point.x+vec3f(0.,point.y,0.);
 let fade=smoothstep(0.,.18,a)*(1.-smoothstep(.59,1.,a));
 // Let the camera pass through the plume without veiling the fight.
 let thin=mix(.37,1.,smoothstep(1.9,6.8,reach));
 let strength=select(select(.61,.91,fan)*thin,run.motion.x,drop);
 let opacity=fade*strength+select(select(0.,4.,fan),2.,drop);
 return Haze(frame.viewProj*vec4f(w,1.),uv,select(opacity,-1.,lamp),w);
}
// Composite the pencil over the wash before fading the whole wisp. Using
// its coverage for both colour and alpha would square away the fine ends.
fn sprayEdge(wash:vec3f,body:f32,mark:f32,fade:f32)->vec4f{
 let alpha=mix(body,1.,mark);
 return vec4f(mix(wash,GRAPHITE,mark/max(.001,alpha)),alpha*fade);
}
@fragment fn spray(i:Haze)->@location(0) vec4f{
 let r=dot(i.uv,i.uv);
 let pigment=coreWipe(i.w);
 if(i.opacity<0.){
  return vec4f(.95,.48,.12,(.17*exp(-r*13.)+.044*exp(-r*4.))*pigment);
 }
 if(i.opacity>=6.){
  let tint=mix(vec3f(.86,.95,.48),vec3f(1.,.88,.59),noise4(i.w.xz*.73).r);
  return vec4f(tint,(i.opacity-6.)*pigment*(1.-smoothstep(.19,.97,r)));
 }
 if(i.opacity>=4.){
  // The crest of each fan lifts in an open, tapering arc.
  let x=i.uv.x;
  let gap=i.uv.y-.32+1.46*x*x-.26*x+.33*(noise4(i.uv*5.7+i.w.xz).g-.5);
  let crest=pencil(x*62.,gap/max(.001,fwidth(gap)),8.,.61,1.58-.72*x)*(1.-smoothstep(.42,.79,abs(x)));
  let body=(1.-smoothstep(-.24,.0,gap))*(1.-smoothstep(.46,1.,r));
  // A soft graphite underside separates white spray from white water.
  let shade=.31*smoothstep(.04,.35,-gap)*(1.-smoothstep(.35,.68,-gap));
  let froth=stitchAt(vec3f(1.02,1.06,1.11),PAPER*(1.-shade));
  return sprayEdge(froth,body,crest*(1.-pigment),(i.opacity-4.)*smoothstep(0.,.11,i.w.y));
 }
 if(i.opacity>=2.){
  // A hard, tapered white flick follows the arc, not a blurred mist sprite.
  let edge=abs(i.uv.x)+.54*abs(i.uv.y)+.27*i.uv.y;
  let coverage=1.-smoothstep(.63,.98,edge);
  let tip=mix(stitchAt(vec3f(1.81,1.67,1.42),vec3f(1.)),GRAPHITE,(1.-pigment)*smoothstep(.14,.55,edge));
  return vec4f(tip,(i.opacity-2.)*coverage);
 }
 let plume=(noise4(i.uv*3.7+i.w.xz*.87).rgb-.5)*.49+(noise4(i.uv*10.4).rgb-.5)*.19;
 let density=smoothstep(.03,.78,1.-r+plume.r*1.34+plume.g*.88)*(1.-smoothstep(.71,1.,r));
 let foam=stitchAt(vec3f(1.04,1.04,1.01)+plume.b*.25,PAPER*(.975+.23*plume.b));

 let curl=pencil(i.uv.x*72.,(r-.54-plume.r*.66)/max(.005,fwidth(r)),8.,.27,1.1);
 let edge=saturate(1.48*curl*smoothstep(-.09,.49,i.uv.y)*smoothstep(-.12,.15,plume.g));
 return sprayEdge(foam,density*.8,edge*(1.-pigment),i.opacity*smoothstep(.0,.21,i.w.y));
}
struct Horizon { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
@vertex fn domeVertex(@builtin(vertex_index) j:u32)->Horizon{
 let xy=vec2f(select(-1.,3.,j==1u),select(-1.,3.,j==2u));
 return Horizon(vec4f(xy,.999999,1.),xy*vec2f(.5,-.5)+.5);
}
@fragment fn daylight(i:Horizon)->Sheet{
 let r=frame.invVP*vec4f(i.uv*vec2f(2.,-2.)+vec2f(-1.,1.),.5,1.);
 let direction=normalize(r.xyz-frame.eye.xyz*r.w);
 let w=frame.eye.xyz+direction*1023.;
 dome=smoothstep(.02,.67,direction.y);
 return finishPaint(stitch(paintedSky(direction),PAPER,w),w,vec3f(0.));
}
@fragment fn skyImage(i:Horizon)->@location(0) vec4f{
 let r=frame.invVP*vec4f(i.uv*vec2f(2.,-2.)+vec2f(-1.,1.),.5,1.);
 let direction=normalize(r.xyz-frame.eye.xyz*r.w);
 return vec4f(paintedSky(vec3f(direction.x,abs(direction.y),direction.z)),0.);
}

@group(1) @binding(0) var page:texture_2d<f32>;
@group(1) @binding(1) var sheetNormals:texture_2d<f32>;
@group(1) @binding(2) var field:texture_depth_2d;
@group(1) @binding(3) var glow:texture_2d<f32>;
struct Print { @location(0) colour:vec4f, @builtin(frag_depth) z:f32 }
@fragment fn bleed(i:Horizon)->@location(0) vec4f{
 var colour=vec3f(0.);
 for(var j=-1;j<=1;j++){
  for(var k=-1;k<=1;k++){
   let c=textureSampleLevel(page,edgeSampler,i.uv+vec2f(f32(j),f32(k))*3./frame.screen.xy,0.).rgb;
   colour+=c*smoothstep(.94,1.,c.r)*smoothstep(.16,.42,c.r-c.b);
  }
 }
 return vec4f(colour/9.,1.);
}
// The same point of the pencil finds the changing silhouette of a cloak,
// a branch or a cliff. Sample the whole drawing along the drag; keep the
// unshifted depth for the blade, warnings and controls drawn afterwards.
@fragment fn impression(i:Horizon)->Print{
 let xy=vec2i(i.pos.xy);
 let z=textureLoad(field,xy,0);
 let px=1./frame.screen.xy;
 let data=textureLoad(sheetNormals,xy,0);
 let d=exp2(data.w*10.)-1.;
 let pos=i.pos.xy;
 let paper=noise4(pos*.149);
 let texture=noise4(pos*.47);
 let fibre=(texture.r-.5)*.031+(paper.b-.5)*.016;
 let pigment=textureLoad(page,xy,0);
 let halo=textureSampleLevel(glow,edgeSampler,i.uv,0.).rgb*.093;
 // The centre sample owns the contour. A displaced sample must never
 // borrow the weight of an actor to outline the daylight bank.
 if(pigment.a==0.){
  return Print(vec4f(murky(pigment.rgb+halo+fibre,d,frame.mode.x),1.),z);
 }
 let h=hand(pos.x+.63*pos.y+noise4(pos*.017).r*18.,.43,d);
 let drag=(vec2f(h.drift,hand(pos.y-.57*pos.x,.15,d).drift)*.61+(paper.xy-.5)*.49+(texture.gb-.5)*.33);
 // Local ink can cover only part of a daylight frame (the Doorman
 // or a critical strike). Recover the same surface used by the tear.
 if(!whole()){
  let surface=frame.invVP*vec4f(i.uv*vec2f(2.,-2.)+vec2f(-1.,1.),z,1.);
  rip(surface.xyz/surface.w);
 }
 let uv=i.uv+px*drag*(1.-.92*here);
 let nib=clamp(frame.screen.y/780.,.93,1.46)*(.79+.21*data.y)*(1.-.38*smoothstep(12.,165.,d));
 let size=mix(max(.62,h.width+.52*paper.g),nib+.16*h.width,here);
 var edge=0.;
 var crease=0.;
 for(var j=0;j<4;j++){
  let axis=array<vec2f,4>(vec2f(1,0),vec2f(0,1),vec2f(-1,0),vec2f(0,-1))[j];
  let other=textureSampleLevel(sheetNormals,edgeSampler,uv+axis*size*px,0.);
  let delta=other.w-data.w;
  edge=max(edge,smoothstep(.005,.031,delta));
  crease=max(crease,smoothstep(.14,.46,length(other.xyz-data.xyz)));
 }
 // Drag the silhouette only. Never slide hatching over a flat receiver.
 let ink=textureSampleLevel(page,edgeSampler,mix(i.uv,uv,max(edge,crease)),0.);
 let mass=smoothstep(.05,.24,length(data.xyz-.5));
 let key=max(edge,.47*crease)*mass*pigment.a;
 let pressure=(.26+.74*h.load)*(.76+.24*texture.r);
 let opacity=key*mix(pressure,.64+.35*pressure,here);
 let colour=mix(ink.rgb+halo,GRAPHITE,opacity);
 return Print(vec4f(murky(colour+fibre,d,frame.mode.x),1.),z);
}
