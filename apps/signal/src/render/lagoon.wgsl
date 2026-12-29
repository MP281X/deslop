// Local to the lagoon: xz, elevation and time. Dry prints have negative stamps.
struct Run { heels:array<vec4f,8>, trail:array<vec4f,8>, motion:vec4f }
@group(1) @binding(0) var paint:texture_2d<f32>;
@group(1) @binding(1) var<uniform> run:Run;
@group(1) @binding(3) var brush:sampler;
struct Vertex {
 @location(0) p:vec4i, @location(1) n:vec4f, @location(2) uv:vec2f, @location(3) colour:vec4f
}
struct BankVertex {
 @builtin(position) pos:vec4f, @location(0) w:vec3f, @location(1) n:vec3f,
 @location(2) uv:vec2f, @location(3) shade:f32, @location(4) @interpolate(flat) fitting:i32, @location(5) @interpolate(flat) bark:f32
}
struct Shade { @builtin(position) pos:vec4f,@location(0) uv:vec2f }
@vertex fn occluder(i:Vertex)->Shade{
 return Shade(frame.lightVP*vec4f(vec3f(i.p.xyz)/512.,1.),i.uv);
}
@fragment fn gaps(i:Shade){
 if(textureSample(paint,brush,i.uv).a<.45){discard;}
}
fn vertex(i:Vertex,inverted:bool)->BankVertex {
 var p=vec3f(i.p.xyz)/512.;
 if(i.uv.y>.25 && (i.uv.y<.75 || i.uv.x<.5)){
  let tip=1.-fract(i.uv.y*4.);
  // A slow front crosses the grove; the shorter wave arrives later at
  // the top of each spray. Never sample screen coordinates for wind.
  let phase=dot(p.xz,vec2f(.88,.53))-frame.eye.w*1.72;
  let gust=.69+.31*sin(.47*phase+.33*p.y);
  let sway=gust*(sin(phase)+.31*sin(phase*2.35+p.y*2.6));
  // The packed stem is shared by the blade and its blossom. The push
  // follows the path, not the current facing, then releases from the tip.
  if(i.n.w>0.){
   let offset=vec3f((i.colour.gb*255.-128.)/128.,(i.n.w*127.-24.)/64.);
   let root=p.xz-offset.xy;
   var push=vec2f(0.);
   var bootContact=0.;
   for(var j=0;j<8;j++){
    let hit=run.trail[j];
    let delta=root-hit.xy;
    let age=frame.eye.w-hit.w;
    if(hit.w>0. && abs(p.y-offset.z-hit.z)<1.15){
     let bend=(1.-smoothstep(.12,.79,length(delta)))*(1.-smoothstep(.08,.47,age));
     push+=delta*bend;
     bootContact=max(bootContact,bend);
    }
   }
   let side=push/max(.11,length(push));
   let lift=max(0.,offset.z);
   let angle=bootContact*run.motion.x;
   let travel=side*(lift*.94*angle);
   p+=vec3f(travel.x,-lift*.46*angle*angle,travel.y);
   p+=vec3f(.093,0.,.041)*sway*lift*run.motion.x;
  }else{
   p+=vec3f(.074,.018,.036)*sway*tip*run.motion.x;
  }
 }
 let w=select(p,p*vec3f(1.,-1.,1.),inverted);
 return BankVertex(frame.viewProj*vec4f(w,1.),p,i.n.xyz,i.uv,i.colour.r*1.25,i.p.w,1.-i.colour.a);
}
const FLAGSTONE=-32768;
@vertex fn scene(i:Vertex)->BankVertex{
 var v=vertex(i,false);
 if(abs(i.colour.a-.5)<.02){
  let tangent=frame.viewProj*vec4f(i.n.xyz,0.);
  let delta=(tangent.xy*v.pos.w-v.pos.xy*tangent.w)*frame.screen.xy;
  let axis=delta/max(.001,length(delta));
  let pressure=(i.colour.r*255.-128.)/80.;
  let over=i.colour.a*255.-128.;
  let pixel=vec2f(-axis.y,axis.x)*pressure-axis*over;
  let taper=1.-smoothstep(7.,19.,distance(frame.eye.xyz,v.w));
  v.pos=vec4f(v.pos.xy+pixel*2.*taper*v.pos.w/frame.screen.xy,v.pos.z-.00004,v.pos.w);
 }
 return v;
}
@vertex fn reflection(i:Vertex)->BankVertex{return vertex(i,true);}
@vertex fn poolVertex(i:Vertex)->BankVertex{
 let p=vec3f(i.p.xyz)/512.;
 return BankVertex(frame.viewProj*vec4f(p.x,0.,p.z,1.),p,i.n.xyz,i.uv,1.,0,0.);
}
fn wash(p:vec2f)->vec3f{
 return textureSampleLevel(paint,brush,.751+fract(p)*.248,0.).rgb-.5;
}
// A second sheet records the direction of the stone and log distance.
// Keep the original depth for the fight, including water up to the knees.
struct Sheet { @location(0) colour:vec4f, @location(1) marks:vec4f }
const landings=array<vec2f,3>(vec2f(-9.22,-5.51),vec2f(-7.71,-6.31),vec2f(-5.9,-7.05));
const gold=vec3f(1.,.736,.415);
const lampA=vec3f(-3.61,3.54,0.);
const lampB=vec3f(-.09,3.48,-1.5);
const lampC=vec3f(-2.94,2.54,7.35);
fn lanternLight(w:vec3f,p:vec3f)->f32{
 let d=w-p;
 return .45/(.56+dot(d,d)*1.48);
}
fn finishPaint(c:vec3f,w:vec3f,n:vec3f)->Sheet{
 let d=distance(w,frame.eye.xyz);
 return Sheet(vec4f(c*.53,1.),vec4f(n*.5+.5,log2(1.+d)/6.));
}
fn sun(w:vec3f,n:vec3f)->f32{
 return sunlight(w+frame.sun.xyz*.025,n);
}
fn bootContact(w:vec3f,p:vec3f)->f32{
 let d=w-p;
 return (1.-smoothstep(.012,.124,dot(d.xz,d.xz)))*(1.-smoothstep(.023,.22,abs(d.y)));
}
fn cavern(w:vec3f)->f32{
 let throat=w.xz-vec2f(3.35,9.);
 let along=dot(throat,vec2f(.75,.66));
 let side=abs(dot(throat,vec2f(.66,-.75)));
 return smoothstep(-2.38,1.77,along+.66*side);
}
fn bankFace(i:BankVertex)->vec3f{
 let flat=normalize(cross(dpdy(i.w),dpdx(i.w)));
 let plane=flat*sign(dot(flat,i.n));
 // Shallow turns share the broad face. A fault has split normals at its lip.
 let weight=smoothstep(.055,.4,1.-dot(plane,i.n));
 return normalize(mix(i.n,plane,.14+.72*weight));
}
fn mineral(i:BankVertex,n:vec3f)->vec3f{
 let w=i.w;
 if(i.uv.x>.75){return vec3f(1.86,1.38,.58);}
 let wood=i.uv.x>.5;
 let sand=i.uv.x>.25 && !wood;
 let slab=i.fitting==FLAGSTONE;
 if(slab && i.shade<.08){return vec3f(.061,.036,.087);}
 let cut=cavern(w);
 let fleck=wash(w.xz*.19+w.y*vec2f(.04,.23)).r;
 let washEdge=smoothstep(.03,.055,fleck+.06*n.x);
 var base=mix(vec3f(.64,.435,.371),vec3f(.79,.581,.429),washEdge);
 if(sand || slab){
  base=mix(vec3f(.87,.615,.351),vec3f(.99,.78,.49),washEdge);
  if(slab && n.y<.56){
   base=mix(vec3f(.17,.135,.28),vec3f(.74,.37,.21),smoothstep(.46,.63,i.shade));
  }
  base*=mix(vec3f(.29,.44,.53),vec3f(1.),smoothstep(-.04,.23,w.y+fleck*.19));
 }
 if(wood){
  let vertical=abs(n.y)<.62 && i.fitting!=0;
  let grain=select(vec2f(w.x*.18,w.z*1.35),vec2f((w.x+w.z)*1.44,w.y*.18),vertical);
  let stripe=smoothstep(.06,.14,wash(grain).r);
  base=mix(vec3f(.84,.52,.31),vec3f(1.05,.78,.41),stripe);
  if(i.bark>0.){base*=vec3f(.61,.71,.83);}
 }
 let key=sun(w,n);
 let direct=dot(n,frame.sun.xyz);
 let ochre=smoothstep(-.3,.24,direct+.12*fleck);
 let lit=smoothstep(.12,.27,direct*key+fleck*.21);
 let bounce=mix(vec3f(.155,.178,.365),vec3f(.45,.44,.63),n.y*.5+.5);
 let warm=mix(bounce,vec3f(1.09,.94,.76),ochre*.81);
 let inner=abs(dot(n,normalize(frame.eye.xyz-w)));
 let bevel=pow(1.-saturate(inner),2.6)*cut;
 let arch=smoothstep(7.85,10.32,w.z+max(0.,w.x-4.)*1.14)*smoothstep(1.47,2.,w.y);
 let cover=max(cut,arch)*(1.-smoothstep(4.,8.,w.y));
 let opening=select(1.-cover*.99,1.,sand || (abs(n.y)>.62 && w.y<1.6));
 let light=mix(warm*(1.-cover*.66),vec3f(1.68,1.32,.81)*(.81+.27*direct),lit*opening)+gold*bevel*.78;
 let lamps=lanternLight(w,lampA)+lanternLight(w,lampB)+lanternLight(w,lampC);
 let soles=frame.soleL.w*max(bootContact(w,frame.soleL.xyz),bootContact(w,frame.soleR.xyz));
 let shade=(1.-.66*soles)*(1.-.5*cut*smoothstep(8.81,10.57,w.z+fleck*1.64)*(1.-smoothstep(1.25,1.8,w.y)));
 let ambient=vec3f(.12,.144,.185)+vec3f(.21,.22,.21)*cover;
 // The opening reflects cool skylight into the vault. Late sun slips
 // through gaps in the canopy and picks out the ridges of the stone.
 let vein=wash(w.xz*.41+w.y*vec2f(.28,-.43)).g;
 let flecks=smoothstep(.03,.095,vein+fleck*.55+.04*n.y);
 let gap=smoothstep(5.,8.,w.z);
 let dapple=gap*(.14+.86*flecks);
 let fracture=select(1.,.61+.39*smoothstep(.46,.79,i.shade),!wood && !sand);
 let skylight=vec3f(.29,.38,.54)*(.6+.4*n.y);
 var keyLight=light+gold*lamps;
 if(wood){
  let crown=smoothstep(-.4,.74,n.y);
  let split=wash(vec2f(w.x*.7+w.z*.42,w.y*.49+w.x*.23)).r;
  base*=.69+.31*smoothstep(-.09,.06,split+.07*n.x);
  keyLight+=vec3f(.39,.34,.25)*(.35+crown);
  base*=.64+.36*smoothstep(.04,.47,w.y);
 }else if(sand || slab){
  keyLight=mix(keyLight,skylight,.94*(gap-dapple));
 }else{
  let ridge=saturate(.45+.44*n.y-.32*n.x+vein);
  let cliff=smoothstep(6.,15.,length(w.xz-vec2f(2.,6.)));
  base=mix(base,vec3f(.26,.51,.65)+vein*.28,cliff);
  keyLight=mix(keyLight,skylight+vec3f(.22,.37,.45)*ridge,cliff*.59);
  keyLight+=cover*(skylight*.64+gold*ridge*(.28+1.23*flecks));
 }
 return shade*fracture*(base*(.25+i.shade*.85)*keyLight+ambient);
}
fn botanical(i:BankVertex)->vec3f{
 let pigment=textureSampleBias(paint,brush,i.uv,select(0.,.48,i.uv.y<.5));
 if(pigment.a<.42){discard;}
 let w=i.w;
 let n=normalize(i.n);
 let key=sun(w,vec3f(0.,1.,0.));
 let canopy=i.uv.y<.5 && i.uv.x<.75;
 let pad=i.uv.y>.5 && i.uv.y<.75 && i.uv.x>.75;
 let axis=select(abs(n.y),dot(n,frame.sun.xyz),canopy);
 let level=axis*.6+key*.52+pigment.g*.8;
 let middle=smoothstep(.58,.68,level);
 let bright=smoothstep(1.1,1.24,level);
 let ramp=mix(mix(vec3f(.24,.31,.36),vec3f(.66,.68,.45),middle),vec3f(1.26,1.077,.64),bright);
 let ivy=i.uv.y>.75 && i.uv.x>.25;
 let backlight=select(0.,.64*smoothstep(.22,.82,abs(n.x)),ivy);
 let tips=select(0.,.38*smoothstep(.15,.83,axis),canopy && i.uv.x>.5);
 let flower=(i.uv.y>.75 && i.uv.x<.25) || (i.uv.y>.5 && i.uv.y<.75 && i.uv.x>.5 && i.uv.x<.75);
 let hanging=i.uv.y<.5 && !canopy && i.w.y>1.92;
 let transmission=select(.14,.08+.67*abs(n.z)*smoothstep(.48,1.12,i.shade),hanging || ivy);
 let leaf=pigment.rgb*(ramp*vec3f(.95,1.12,1.)+vec3f(1.3,1.04,.56)*(transmission+backlight+tips))*i.shade;
 var colour=leaf+vec3f(.026,.043,.071);
 if(pad){colour=pigment.rgb*vec3f(1.14,1.05,.77);}
 if(flower){colour=pigment.rgb*vec3f(1.24,.91,1.01);}
 // Follow the painted folds on the petals and leaves. The crown's
 // short pencil runs are bound to its branch card, not to the view.
 let uv=fract(i.uv*4.);
 let fold=1.-smoothstep(.24,.56,select(pigment.g,pigment.r,flower));
 // Shade the underside of each whole branch, not each leaf boundary.
 let branch=vec2f(.71*(w.x-w.z),w.y+.046*sin(w.x*4.+w.z))*.14;
 let hatch=orchardHand(branch,.77,.011,4.2,vec2f(3.,7.),dpdx(branch),dpdy(branch));
 let shade=1.-smoothstep(.26,1.34,.52*level+.52*n.y+.37*(1.-uv.y));
 let vein=abs(uv.x-.5-.025*sin(uv.y*5.));
 let rib=(1.-smoothstep(.006,.015+fwidth(uv.x),vein))*(1.-smoothstep(.46,.51,abs(uv.y-.52)));
 let throat=uv-vec2f(.5,.53);
 let petal=1.-smoothstep(.016,.039+fwidth(uv.x),abs(length(throat)-.103));
 let veinInk=select(rib*.51,petal*.74,flower);
 let foldInk=max(.43*fold,select(veinInk,0.,pad || (i.uv.y>.5 && i.uv.y<.75 && i.uv.x<.5)));
 let pressure=select(foldInk,.07*fold+.41*hatch*shade,canopy);
 let sheet=mix(PAPER,vec3f(.45,.42,.46),shade*select(.07,.22,canopy));
 return mix(stitch(colour,sheet,w),penInk(),pressure);
}
// A single searching stroke: dwell towards the shoulder, then lift.
// Width is in metres across the sheet, filtered once at the projected scale.
fn fallLine(offset:f32,pressure:f32,pixel:f32)->f32{
 let radius=.021*pressure;
 return nibCoverage(offset/pixel,radius/pixel)*min(1.,2.*radius/pixel);
}
fn cascade(i:BankVertex)->vec3f{
 let uv=(i.uv-vec2f(.503,.753))/.244;
 let side=i.shade<.75;
 let span=select(3.06-.37*uv.y,.51,side);
 let pixel=clamp(fwidth(uv.x)*span,.002,.25);
 let t=uv.y;
 let time=frame.eye.w*run.motion.x;
 let left=uv.x*span;
 let right=span-left;
 let rim=min(left,right);
 let fade=1.-smoothstep(.85,1.,t);
 let drag=.78+.49*sin(17.*t+uv.x*4.)+.27*sin(t*31.);
 var lead=fallLine(rim-.012,drag,pixel)*.8;
 let peel=.035*sin(t*7.+.3)+.014*sin(t*16.);
 lead=max(lead,fallLine(left-.074-peel,.84*(1.-smoothstep(.45,.88,t)),pixel)*.54);
 // Offset the three flight clocks; no repeated texture or horizontal seams.
 let one=fract(t-.61*time+.12)-.5;
 let two=fract(t-.68*time+.68)-.5;
 let three=fract(t-.56*time+.35)-.5;
 let a=1.-smoothstep(.01,.091,abs(one));
 let b=1.-smoothstep(.012,.13,abs(two));
 let c=1.-smoothstep(.0,.117,abs(three));
 let rake=.019*sin(6.*t+time*1.7);
 lead=max(lead,fallLine(right-.112-.064*t-rake,.18+b*1.06,pixel)*(.38+.57*b));
 if(!side){
  lead=max(lead,fallLine(left-.27+.16*t+peel+rake,.4+a*1.18,pixel)*(.34+.66*a));
  lead=max(lead,fallLine(right-.58+.25*t*t-peel,.26+c*1.35,pixel)*(.55+.45*c));
  lead=max(lead,fallLine(left-1.22+.24*t-rake,1.65*b,pixel)*.91);
 }
 // Narrow strands separate at the lip and vanish into the landing spray.
 let comb=fallLine(left-.43+.16*t+peel,.36+.72*c,pixel);
 lead=max(lead,comb*(1.-smoothstep(.19,.62,t))*.81);
 let paper=stitch(mix(vec3f(1.37,1.63,1.78),vec3f(.42,.83,1.04),
  (.18+.59*exp(-rim*4.)+.12*sin(7.*left+peel*3.))*fade),PAPER,i.w);
 return mix(paper,penInk(),lead*fade);
}
// The same orchard hatching and paper as the country, in local stone
// and timber coordinates. The plank joins belong to the material.
fn joinery(i:BankVertex,n:vec3f,tone:vec3f)->vec3f{
 let w=i.w;
 let wood=i.uv.x>.5;
 let q=select(select(w.xy,w.zy,abs(n.x)>abs(n.z)),w.xz,n.y>.45);
 // Let small clusters collect at the shaded foot of a plane, not
 // across every sunlit face. The paper and the paint share this plate.
 let dark=saturate(.38-.41*n.y-.35*dot(n,frame.sun.xyz)+.8*(.8-i.shade));
 let pool=noise4(q*2.7).rg;
 let shadow=smoothstep(.19,.74,dark+.28*(pool.r-.5));
 let cell=floor(q*.63);
 let patchUV=fract(q*.63)-.5;
 let hand=dice2(cell);
 let hatch=orchardHand(patchUV,.63+.35*hand.g,.034,.45,cell,dpdx(q)*.63,dpdy(q)*.63);
 var accent=hatch*shadow*.35*smoothstep(.08,.57,hand.r);
 if(wood && i.fitting==0 && n.y>.62 && abs(w.x+1.85)<1.32 && abs(w.z)<6.){
  let board=round(w.z/.3);
  let u=w.x+1.85;
  let gap=w.z-board*.3+.012*sin(board*2.3)*u+.009*sin(u*3.1+board);
  let join=nibCoverage(gap/max(.001,fwidth(w.z)),.57+.32*pool.g);
  let press=smoothstep(.3,.75,noise4(vec2f(u*1.6,board)).r);
  accent=max(accent,join*(.37+.62*press));
 }
 takeSide(w);

 let timber=wood && i.bark==0. && i.uv.x<.75;
 // Brace ends take the weight of the arch. Keep the deck surface open.
 if(timber && i.fitting!=0 && abs(n.x)>.65 && w.y<1.24){
  let brace=w.zy-vec2f(3.*round(w.z/3.),.55);
  let cut=orchardHand(brace,-.71,.074,1.34,vec2f(12.,8.),dpdx(brace),dpdy(brace));
  accent=max(accent,.72*cut);
 }
 let base=countryInk(w,n,tone,vec3f(.93),.65-.35*dark,accent);
 let mass=select(.025,.11,timber)*shadow;
 return mix(mix(base,PAPER,(1.-here)*.86),penInk(),max(mass,accent));
}
@fragment fn stone(i:BankVertex)->Sheet{
 let bank=i.uv.x>.25 && i.uv.x<.5;
 let deck=i.uv.x>.5 && abs(i.w.x+1.85)<1.24 && abs(i.w.z)<6.02 && i.w.y<1.6;
 if(abs(i.bark-.5)<.02){return finishPaint(penInk(),i.w,vec3f(0.));}
 let flat=bankFace(i);
 let plane=normalize(cross(dpdy(i.w),dpdx(i.w)));
 let n=select(select(flat,normalize(i.n),bank || i.uv.x>.5),plane*sign(dot(plane,i.n)),i.fitting==FLAGSTONE);
 // Do not outline each plank twice. The brush draws the join itself.
 let tread=deck && i.fitting==0 && abs(n.x)<.45;
 // Shorter normals keep the etched stone cross-hatch off the painted bark.
 let mark=select(n,n*.62,i.bark>0.);
 var tone=joinery(i,n,mineral(i,n));
 if(n.y>.5 && distance(frame.me.xz,i.w.xz)<14.){
  for(var j=0;j<8;j++){
   let step=run.heels[j];
   let age=frame.eye.w+step.w;
   if(step.w>=0. || age>2. || abs(step.z-i.w.y)>.13){continue;}
   let prev=run.heels[(j+1)%8];
   let along=normalize(step.xy-prev.xy+vec2f(.0001));
   let local=i.w.xz-step.xy;
   let toe=dot(local,along);
   let side=abs(dot(local,vec2f(-along.y,along.x)));
   let boot=max(side-.078+toe*.088,abs(toe+.045)-.149);
   let stamp=1.-smoothstep(-.01,.012,max(boot,.026-abs(toe+.09)));
   tone*=1.-.82*stamp*(1.-smoothstep(.28,2.,age));
  }
 }
 var sheet=finishPaint(tone,i.w,select(mark,vec3f(0.,.31,0.),tread));
 // Leave the far cheek open in places. The model carries the longer
 // pencil returns; a second hard outline would close the whole shape.
 sheet.colour.a=.28+.38*smoothstep(.17,.85,.82-i.shade+.38*(1.-n.y));
 if(i.uv.x>.5 && i.uv.x<.75 && i.bark==0.){
  let pressure=noise4(vec2f(i.w.y*2.+i.w.x,i.w.z*1.4)).g;
  sheet.colour.a=select(.41+.59*smoothstep(.15,.64,pressure),.07,tread);
 }
 return sheet;
}
@fragment fn leafCard(i:BankVertex)->Sheet{
 if(i.uv.y<.5 && i.uv.x<.75 && distance(i.w,frame.eye.xyz)<3.16){discard;}
 takeSide(i.w);
 var leaf=finishPaint(botanical(i),i.w,i.n*.18);
 leaf.colour.a=select(.37,.35,i.uv.y<.5);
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
  takeSide(i.w);
  let depth=log2(1.+distance(i.w,frame.eye.xyz))/6.;
  return Sheet(vec4f(cascade(i)*.53,1.),vec4f(.5,.5,.5,depth));
 }
 return shallows(i,true);
}
@fragment fn inverted(i:BankVertex)->@location(0) vec4f{
 if(i.w.y<0.){discard;}
 if(i.uv.y<.25){return vec4f(mineral(i,bankFace(i)),1.);}
 if(i.uv.y>.75 && i.uv.x>.5){return vec4f(cascade(i),1.);}
 return vec4f(botanical(i),1.);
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
 let axis=vec2f(.79,.613);
 let f=wash(w.xz*.12+axis*(dot(w.xz,axis)*.61-flow*.083));
 let g=wash(w.xz*.21+axis*(dot(w.xz,axis)*.84+flow*.13));
 let wave=f.rg+g.gb;
 let uv=i.pos.xy/frame.screen.xy;
 let near=1.-smoothstep(.72,2.1,distance(w.xz,frame.me.xz));
 let image=textureSampleLevel(glass,edgeSampler,uv+wave*vec2f(.054,.128),0.).rgb;
 let depth=smoothstep(.0,1.52,-i.w.y);
 let key=sun(w,vec3f(0.,1.,0.));
 let deep=mix(vec3f(.074,.36,.41),vec3f(.084,.64,.65),key);
 var poolColour=mix(vec3f(.13,.96,.78),deep,depth);
 if(koi){
  let scale=mix(vec3f(1.36,1.44,1.22),vec3f(1.55,.48,.12),smoothstep(.59,.71,i.shade));
  poolColour=scale*(.82+.18*i.n.y);
 }
 let red=smoothstep(.082,.18,image.r-max(image.g,image.b));
 let reflected=mix(.12+.27*pow(1.-saturate(v.y),3.),.88,red);
 let glint=smoothstep(.138,.18,wave.y)*(.06+key*.14)*(1.-near);
 let shore=select(1.-smoothstep(.0,.13,-i.w.y+f.y*.22),0.,koi);
 let d=min(distance(w.xz,landings[1])*.81,min(distance(w.xz,landings[0]),distance(w.xz,landings[2])));
 let foam=1.-smoothstep(.51,1.68,d+wave.x*1.26+g.y*.9);
 let rings=pow(.5+.5*sin(d*14.-flow*4.+g.x*3.),12.)*(1.-smoothstep(1.,3.,d));
 // Join short, diverging sheetNormals along the actual path, not the current heading.
 var froth=0.;
 var shadow=0.;
 if(distance(w.xz,frame.me.xz)<5.){
  var head=vec4f(frame.me.xz,frame.me.y,t);
  for(var j=0;j<8;j++){
   let tail=run.trail[j];
   let delta=head.xy-tail.xy;
   let span=length(delta);
   if(span>.018 && tail.w>0. && tail.z<0.){
    let axis2=delta/span;
    let rel=w.xz-tail.xy;
    let a=clamp(dot(rel,axis2)/span,0.,1.);
    let age=t-mix(tail.w,head.w,a);
    let halfWidth=.15+age*1.36+wave.x*.19;
    let wing=abs(dot(rel,vec2f(-axis2.y,axis2.x)))-halfWidth;
    let end=dot(rel,axis2)-a*span;
    let stroke=length(vec2f(wing,end));
    let fade=1.-smoothstep(.19,.48,age);
    shadow=max(shadow,(1.-smoothstep(.054,.096,stroke))*fade);
    froth=max(froth,(1.-smoothstep(.026,.051,stroke))*fade);
   }
   head=tail;
   let step=run.heels[j];
   let age=t-step.w;
   if(step.w>0. && age<.38){
    let rel=w.xz-step.xy;
    let prev=run.heels[(j+1)%8];
    let way=normalize(step.xy-select(run.trail[3].xy,prev.xy,prev.w!=0.)+vec2f(.0001));
    let local=vec2f(dot(rel,vec2f(-way.y,way.x)),dot(rel,way));
    let lip=abs(length(local*vec2f(.79,1.))-.075-age*.99-wave.x*.31);
    let splash=(1.-smoothstep(.032,.068,lip))*(1.-smoothstep(.09,.38,age));
    let fan=smoothstep(-.07,.086,local.y+.3*local.x+wave.y*.57);
    froth=max(froth,splash*fan);
    shadow=max(shadow,(1.-smoothstep(.067,.098,lip))*fan*(1.-smoothstep(.09,.38,age)));
   }
  }
 }
 let bubbles=saturate(foam*(.88+g.r)+shore*.145+rings*.46+froth*run.motion.x);
 let lights=column(w,lampA,wave)+column(w,lampB,wave)+column(w,lampC,wave);
 // Along the two stringers, every other post runs down through the pool.
 let pile=vec2f(abs(w.x+1.85)-1.03,w.z-3.*clamp(round(w.z/3.),-2.,2.));
 let radius=length(pile);
 let foot=1.-smoothstep(.08,.57,radius+wave.x*.24);
 let arc=1.-smoothstep(.012,.036,abs(radius-.28-wave.y*.61));
 let contactFoam=arc*smoothstep(.014,.11,f.x+g.y);
 let lane=1.-smoothstep(.04,1.56,abs(w.x+1.85+.22*w.z));
 let cut=smoothstep(.026,.05,wave.x-.41*wave.y);
 let caustic=cut*key*(1.-depth)*.19;
 let pool=(mix(poolColour,image,reflected)*.98+glint)*(1.-foot*.64)
  +vec3f(.235,.26,.18)*lane*(.56+.44*key+wave.y)+vec3f(.48,.53,.35)*caustic+lights*vec3f(.79,.39,.089)*(1.-red);
 let jade=mix(pool,vec3f(.066,.55,.49),near*.29*(1.-red));
 let beneath=mix(jade,vec3f(.018,.054,.107),shadow*run.motion.x*.87);
 let body=mix(beneath,vec3f(1.34,1.23,.89),max(bubbles,.78*contactFoam));
 let wake=max(contactFoam,max(shadow*run.motion.x,rings*(.48+g.x)));
 let streak=smoothstep(.105,.18,wave.y)*(.052+.13*(1.-key));
 // The bridge casts broken horizontal pencil strokes across the current.
 let shadeUV=vec2f(w.x-w.z,w.x+w.z+wave.x*.035);
 let under=1.-smoothstep(.85,1.9,abs(w.x+1.85)+max(0.,abs(w.z)-5.));
 let slats=orchardHand(shadeUV*.1,0.,.032,1.2,vec2f(37.,5.),dpdx(shadeUV)*.1,dpdy(shadeUV)*.1);
 let paper=mix(PAPER,vec3f(1.),foam)-vec3f(streak+.135*foot+under*(.055+.52*slats)+select(0.,.26,koi));
 return finishPaint(mix(stitch(body,paper,w),penInk(),.51*wake),w,vec3f(0.));
}
struct Haze { @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) opacity:f32 }
@vertex fn mist(@builtin(vertex_index) j:u32,@builtin(instance_index) index:u32)->Haze{
 let k=f32(index);
 let uv=vec2f(f32(j%2u),f32(j/2u))*2.-1.;
 let lamp=index>=24u;
 let source=select(select(lampA,lampB,index==25u),lampC,index==26u);
 // Six impact fans, six drifting wisps and twelve ballistic drops.
 let flow=index%3u;
 let bed=landings[flow];
 let speed=select(.22,.79,index>=12u);
 let a=fract(frame.eye.w*run.motion.x*(speed+.027*sin(k*2.7))+k*.618);
 let fan=index<6u;
 let drop=index>=12u;
 let spread=vec2f(sin(17.*k+2.),cos(7.*k));
 let xz=bed+spread*(.13+a*select(.73,2.34,drop));
 let height=select(select(.63,.77,flow==2u),1.,flow==1u);
 let rise=select(select(1.11+2.69*a,.24+.53*a,fan)*height,.19+13.8*a*(1.-a),drop);
 let centre=vec3f(xz.x,rise,xz.y);
 let p=select(centre,source+normalize(frame.eye.xyz-source)*.28,lamp);
 let extent=select(select(vec2f(.98,.89),vec2f(.92,.71),fan),vec2f(.058,.131)*smoothstep(.0,13.,distance(frame.eye.xyz,centre)),drop);
 let size=select(extent*select((1.+.45*a)*height,1.,drop),vec2f(.92),lamp);
 let right=normalize(cross(vec3f(0.,1.,0.),frame.eye.xyz-p));
 let dx=dot(spread,right.xz)*2.34;
 let dy=13.8*(1.-2.*a);
 let tangent=normalize(vec2f(dx,dy)+vec2f(.01));
 let point=select(uv*size,vec2f(tangent.y,-tangent.x)*uv.x*size.x+tangent*uv.y*size.y,drop && !lamp);
 let w=p+right*point.x+vec3f(0.,point.y,0.);
 let fade=smoothstep(0.,.18,a)*(1.-smoothstep(.59,1.,a));
 // Let the camera pass through the plume without veiling the fight.
 let thin=mix(.37,1.,smoothstep(4.,15.,distance(frame.eye.xyz,centre)));
 let strength=select(select(.45,.78,fan)*thin,run.motion.x,drop);
 let opacity=fade*strength+select(select(0.,4.,fan),2.,drop);
 return Haze(frame.viewProj*vec4f(w,1.),uv,select(opacity,-1.,lamp));
}
@fragment fn spray(i:Haze)->@location(0) vec4f{
 let r=dot(i.uv,i.uv);
 if(i.opacity<0.){
  return vec4f(.95,.48,.12,select(.43*exp(-r*13.)+.13*exp(-r*4.),0.,frame.mode.x<=0.));
 }
 if(i.opacity>=4.){
  // The crest of each fan lifts in an open, tapering arc.
  let x=i.uv.x;
  let gap=i.uv.y-.36+1.84*x*x-.21*x;
  let crest=fallLine(gap,1.68-1.26*x,max(.001,fwidth(gap)))*(1.-smoothstep(.42,.79,abs(x)));
  let body=(1.-smoothstep(-.24,.0,gap))*(1.-smoothstep(.46,1.,r));
  let froth=select(vec3f(1.37,1.57,1.71),vec3f(1.),frame.mode.x<=0.);
  return vec4f(mix(froth,vec3f(.09,.07,.08),crest)*.53,(i.opacity-4.)*max(crest,body));
 }
 if(i.opacity>=2.){
  // A hard, tapered white flick follows the arc, not a blurred mist sprite.
  let edge=abs(i.uv.x)+.54*abs(i.uv.y)+.27*i.uv.y;
  let coverage=1.-smoothstep(.54,.91,edge);
  let tip=select(vec3f(1.81,1.67,1.42),mix(vec3f(1.),vec3f(.23,.21,.24),smoothstep(.14,.55,edge)),frame.mode.x<=0.);
  return vec4f(tip*.53,(i.opacity-2.)*coverage);
 }
 let plume=wash(i.uv*.69);
 let density=smoothstep(.03,.78,1.-r+plume.r*1.34+plume.g*.88)*(1.-smoothstep(.71,1.,r));
 let foam=select(vec3f(1.29,1.19,1.03)+plume.b*.25,vec3f(1.),frame.mode.x<=0.);
 return vec4f(foam*.53,density*i.opacity);
}
struct Horizon { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
@vertex fn domeVertex(@builtin(vertex_index) j:u32)->Horizon{
 let xy=vec2f(select(-1.,3.,j==1u),select(-1.,3.,j==2u));
 return Horizon(vec4f(xy,.999999,1.),xy*vec2f(.5,-.5)+.5);
}
@fragment fn daylight(i:Horizon)->Sheet{let r=frame.invVP*vec4f(i.uv*vec2f(2.,-2.)+vec2f(-1.,1.),.5,1.);
 let direction=normalize(r.xyz-frame.eye.xyz*r.w);
 let zenith=smoothstep(.02,.67,direction.y);
 let sky=mix(vec3f(.46,.91,1.),vec3f(.083,.38,.81),zenith);
 return Sheet(vec4f(sky,1.),vec4f(.5,.5,.5,1.));}
@fragment fn skyImage(i:Horizon)->@location(0) vec4f{return vec4f(.68,.91,1.,1.);}

@group(1) @binding(0) var page:texture_2d<f32>;
@group(1) @binding(1) var sheetNormals:texture_2d<f32>;
@group(1) @binding(2) var field:texture_depth_2d;
@group(1) @binding(3) var glow:texture_2d<f32>;
// Gather only luminous paint at quarter resolution. Blur again as it
// returns to paper; the hard contours never enter the bloom buffer.
@fragment fn bleed(i:Horizon)->@location(0) vec4f{
 var colour=vec3f(0.);
 for(var j=-1;j<=1;j++){
  for(var k=-1;k<=1;k++){
   let c=textureSampleLevel(page,edgeSampler,i.uv+vec2f(f32(j),f32(k))*3./frame.screen.xy,0.).rgb;
   colour+=max(vec3f(0.),c-vec3f(.43,.42,.41));
  }
 }
 return vec4f(colour*.21,1.);
}
struct Print { @location(0) colour:vec4f, @builtin(frag_depth) z:f32 }
fn aces(x:vec3f)->vec3f{
 let a=x*x*.82;
 return sqrt(saturate((a*(2.51*a+.03))/(a*(2.43*a+.59)+.14)));
}
// A sheaf of sunlit mist. Project the view segment into the plane
// normal to the sunlight and integrate a soft-edged beam up to depth d.
fn beam(eye:vec2f,ray:vec2f,d:f32,offset:f32,width:f32)->f32{
 let p=(eye-vec2f(offset,0.))*vec2f(width,.26);
 let r=ray*vec2f(width,.26);
 let inverse=inverseSqrt(.0001+dot(r,r));
 let mid=-dot(p,r)*inverse;
 let miss=p+mid*r*inverse;
 let span=smoothstep(-1.6,1.6,d/inverse-mid)-smoothstep(-1.6,1.6,-mid);
 return span*exp(-dot(miss,miss));
}
fn shafts(dir:vec3f,d:f32)->f32{
 let centre=frame.eye.xyz-vec3f(-5.18,5.25,-3.86);
 // The shadow direction is the common axis of both shafts.
 let across=normalize(cross(frame.sun.xyz,vec3f(-.75,0.,-.66)));
 let along=cross(frame.sun.xyz,across);
 let eye=vec2f(dot(centre,across),dot(centre,along));
 let ray=vec2f(dot(dir,across),dot(dir,along));
 let broken=.57+.43*smoothstep(.26,.65,noise4((eye+ray*20.)*vec2f(3.,1.4)).g);
 return broken*(.71*beam(eye,ray,d,3.94,1.33)+.67*beam(eye,ray,d,-2.16,1.86));
}
@fragment fn impression(i:Horizon)->Print{
 let xy=vec2i(i.pos.xy);
 let z=textureLoad(field,xy,0);
 let data=textureLoad(sheetNormals,xy,0);
 let d=exp2(data.w*6.)-1.;

 let painting=textureLoad(page,xy,0);
 let c=painting.rgb/.53;

 let corner=frame.invVP*vec4f(i.uv*vec2f(2.,-2.)+vec2f(-1.,1.),z,1.);
 let w=corner.xyz/max(.000001,corner.w);
 let dir=normalize(w-frame.eye.xyz);

 let strength=1.-smoothstep(4.,33.,d);
 let stone= smoothstep(.16,.29,length(data.xyz-.5));
 let size=.58+.38*smoothstep(.68,.92,painting.a)*stone+strength*.82*(.37+.72*stone)*clamp(frame.screen.y/942.,.71,1.42);

 let pen=(.87-.44*smoothstep(8.,34.,d));
 var edge=0.;
 var halo=vec3f(0.);
 var smoothing=vec3f(0.);
 takeSide(w);
 for(var j=0;j<4;j++){
  let axis=array<vec2f,4>(vec2f(1,0),vec2f(0,1),vec2f(-1,0),vec2f(0,-1))[j];
  let p=i.uv+axis*size/frame.screen.xy;
  let other=textureSampleLevel(sheetNormals,edgeSampler,p,0.);
  let change=length(other.xyz-data.xyz);
  let rim=smoothstep(.002,.029,other.w-data.w);
  let crease=pen*smoothstep(.1,.45,change);
  edge=max(edge,max(rim,crease));
  let nearby=textureSampleLevel(page,edgeSampler,i.uv+axis*.88/frame.screen.xy,0.).rgb/.53;
  smoothing+=nearby*.25;
  if(here>.0){halo+=textureSampleLevel(glow,edgeSampler,i.uv+axis*5.7/frame.screen.xy,0.).rgb*.112;}
 }
 let strokesOn=smoothstep(.012,.06,length(data.xyz-.5));
 let line=outlinePaint(Line(i.pos,w,vec3f(.5,edge,5.)));
 let ink=line.a*strokesOn*(.69+.22*stone);
 let aa=smoothstep(.046,.21,length(c-smoothing));
 let etch=mix(mix(c,smoothing,aa*.31),line.rgb,painting.a*ink);
 if(here<=0.){
  return Print(vec4f(select(etch,PAPER,data.w>.998),1.),z);
 }
 let haze=smoothstep(6.,31.,d)*.58;
 let through=smoothstep(3.,16.,distance(frame.eye.xz,landings[1]));
 let towardSun=smoothstep(-.37,.46,dot(dir,frame.sun.xyz));
 let scatter=shafts(dir,d)*mix(.21,1.,through)*mix(.19,1.,towardSun)*mix(.18,1.,smoothstep(5.,15.,d));
 let lit=mix(etch,vec3f(.49,.85,1.12),haze)+gold*scatter*.36+halo*.51;
 // Apply the lobby lighting and fog, as on fighters. Clear noon is unchanged.
 let weather=mix(vec3f(1.),frame.key.rgb,max(frame.mode.y,frame.mode.z));
 return Print(vec4f(murky(aces(lit*weather),d,here),1.),z);
}
