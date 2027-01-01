// One way of lighting for every surface of every country. What a thing is made of comes from its row in `grainOf`, which
// colours the light has from `frame.mood`. Nothing here knows a biome, an hour or a weather.
@group(1) @binding(6) var glimpsed:texture_2d<f32>;
@group(1) @binding(7) var gathered:texture_2d<f32>;
@group(1) @binding(8) var daubs:texture_2d<f32>;

fn plantOf(m:f32)->bool{return m==NEEDLE||m==LEAF||m==GRASS||m==PETAL;}
fn figureOf(m:f32)->bool{return m==FIGURE||m==ACCENT;}
fn waterOf(m:f32)->bool{return m==RIVER||m==SHALLOWS||m==KOI;}
// How a surface takes the brush: how far its strokes differ in tone, how much they stand up in the light, how many marks
// of the pen lie on it, and metres to one plate of strokes.
struct Grain { tone:f32, relief:f32, pen:f32, size:f32 }
fn grainOf(m:f32)->Grain{
 if(m==SNOW||m==WHITE){return Grain(.10,.34,0.,3.1);}
 if(plantOf(m)||m==TURF){return Grain(.29,.24,select(0.,.20,m==TURF),2.1);}
 if(m==SAND){return Grain(.22,.62,.34,2.6);}
 if(m==TIMBER||m==LATH||m==SILVER){return Grain(.24,.40,.16,1.5);}
 if(figureOf(m)){return Grain(.08,0.,0.,.8);}
 if(m==VERMILION||m==AMBER||m==IRON||m==BRONZE){return Grain(.16,.2,0.,1.1);}
 return Grain(.26,.85,.13,2.9);
}
// The plane a stroke lies in, without a turn of its own, so that its slope to the light is known.
fn plot(p:vec3f,n:vec3f)->vec2f{
 if(abs(n.y)>.66){return p.xz;}
 return select(vec2f(p.x+.673*p.z,p.y),vec2f(p.z,p.y),abs(n.x)>.77);
}
// The strokes on a surface: small ones that fade out before they could flicker, broad ones over them.
struct Strokes { tone:f32, pen:f32, lift:f32 }
fn strokesOn(p:vec3f,n:vec3f,ray:vec3f,d:f32,g:Grain,broad:f32,blades:bool)->Strokes{
 // On anything else the brush goes aslant, long and narrow, and down the faces of a wall.
 var q=plot(p,n)/g.size;
 q=vec2f(.44*q.x+.50*q.y,1.10*q.x-.96*q.y);
 if(blades){
  // Grass is pulled down the slope, by the nearest of four ways, and one way where there is hardly a slope.
  let fall=vec2f(n.x+.24,n.z)+.08*broad;
  let way=select(select(vec2f(.707,.707*sign(fall.x*fall.y)),vec2f(1.,0.),abs(fall.x)>2.4*abs(fall.y)),vec2f(0.,1.),abs(fall.y)>2.4*abs(fall.x));
  let s=vec2f(dot(p.xz,way)*.48,dot(p.xz,vec2f(-way.y,way.x))*1.5)/g.size;
  q=vec2f(.81*s.x-.58*s.y,.58*s.x+.81*s.y);
 }
 // A plane seen from the side is pressed together one way only: read it a little sharper than its longest pixel.
 let metres=d*2.*length(frame.reach[1].xyz)/frame.screen.y;
 let level=log2(metres*1024./g.size)-.62*log2(max(.06,abs(dot(n,ray))));
 let near=textureSampleLevel(daubs,coreRepeat,q,level);
 let s=frame.sun;
 let toward=select(select(s.xy,s.zy,abs(n.x)>.77),s.xz,abs(n.y)>.66);
 let close=1.-smoothstep(9.,34.,d);
 return Strokes((near.r-.5)*mix(.75,.95,close)+broad*.9,near.g*close,-2.*dot(near.zw-.5,toward));
}
// What reaches the shade: the sky from above, each side of the horizon in its own colour, the ground from below.
fn skyLight(n:vec3f)->vec3f{
 let level=normalize(vec3f(frame.sun.x,.0001,frame.sun.z));
 let around=mix(frame.mood.away,frame.mood.toward,smoothstep(.1,.9,dot(n,level)*.5+.5));
 return mix(mix(frame.mood.below,around,smoothstep(-.7,.1,n.y)),frame.mood.above,smoothstep(.15,.95,n.y));
}
// The brightest paint comes to rest under white paper and keeps the hue of its light on the way there.
fn shoulder(c:vec3f)->vec3f{
 let p=max(c.r,max(c.g,c.b));
 if(p<.8){return c;}
 let top=.8+.155*(1.-exp(-(p-.8)/.26));
 return c*(top/p);
}
// How deep in the shade a place is, in flat steps with a hand-drawn border: x in the sun, y its half tone, z the deep.
fn stepsOf(value:f32)->vec3f{return vec3f(1.-smoothstep(.405,.455,value),smoothstep(.13,.19,value),smoothstep(.58,.67,value));}
fn lightOn(n:vec3f,steps:vec3f,held:f32,bounced:vec3f)->vec3f{
 var shade=(skyLight(n)+bounced)*(1.-.15*steps.z);
 // What is shut in goes warm and dark, never grey.
 shade*=mix(vec3f(1.),vec3f(.48,.39,.46),held);
 let sun=frame.mood.sun*mix(vec3f(1.),vec3f(.90,.89,.93),steps.y)*(1.-.34*held);
 // The border of a shadow is its warmest place.
 let rim=steps.x*(1.-steps.x)*4.;
 return mix(shade,sun,steps.x)+rim*vec3f(.11,.015,-.03)*frame.mood.sun;
}
// Lamps in flat rings with a torn edge. Whoever stands before one of the nearest throws his shadow away from it.
fn lampsOn(p:vec3f,n:vec3f,torn:f32)->vec3f{
 if(frame.mood.lamps<=0.){return vec3f(0.);}
 var sum=0.;
 for(var k=0;k<3;k++){
  let lamp=frame.lamps[k];
  if(lamp.w<=0.){break;}
  let v=lamp.xyz-p;
  let r2=dot(v,v);
  if(r2>72.){continue;}
  let r=sqrt(r2);
  let l=v/max(r,.01);
  var e=lamp.w*(.16+.84*saturate(dot(n,l)*1.15+.1))/(.55+.42*r2)*(1.-smoothstep(25.,70.,r2));
  if(k<2&&e>.03){
   let axis=frame.hero+vec3f(0.,.95,0.)-p;
   let along=clamp(dot(axis,l),0.,r);
   let off=(axis-l*along)*vec3f(1.,.42,1.);
   e*=1.-.85*(1.-smoothstep(.16,.34+.05*along,length(off)))*step(.25,along);
  }
  sum+=e;
 }
 if(sum<.05){return vec3f(0.);}
 let e=sum*(1.+.55*torn);
 let rings=.42*smoothstep(.09,.14,e)+.42*smoothstep(.28,.36,e)+.55*smoothstep(.75,.9,e)+.34*min(e,2.2);
 return frame.mood.lamp*mix(vec3f(1.,.82,.78),vec3f(1.,1.08,1.25),smoothstep(.2,1.4,e))*rings*frame.mood.lamps;
}
// How paint takes a lamp: what is green already holds the yellow in it, and would else burn orange.
fn lampPaint(base:vec3f,plant:bool)->vec3f{return select(base,mix(base,vec3f(luminance(base)),.45)*vec3f(.62,.72,.9),plant);}
// Air in sheets, as washes laid one over the other: warm towards the sun, thick in the valleys, each with a torn edge.
fn airOver(c:vec3f,p:vec3f,ray:vec3f,d:f32,torn:f32)->vec3f{
 let low=1.-smoothstep(-6.,20.,p.y-frame.hero.y+6.*torn);
 let veil=1.-exp(-max(0.,d-9.)*frame.mood.haze*(1.+1.5*low));
 let s=veil*5.+.5*torn;
 let laid=(floor(s)+smoothstep(.38,.62,fract(s)))*.2;
 let warm=pow(saturate(dot(ray,frame.sun)*.5+.5),3.);
 // What lies farthest goes over into the sky behind it.
 let air=mix(mix(frame.mood.air,frame.mood.glow,warm),frame.mood.horizon,.8*saturate(d*.0009-.36));
 return mix(c,air,saturate(mix(veil,laid,.55))*.9);
}
// Where a lid of cloud is torn the light falls through in flat bars, all from one place, over whatever is far enough.
fn shaftsAt(ray:vec3f,d:f32)->f32{
 let power=frame.mood.shafts*smoothstep(30.,150.,d);
 if(rainless||power<=0.){return 0.;}
 let side=normalize(vec3f(-frame.sun.z,0.,frame.sun.x));
 // The gap stands a little beside the sun, high up, so that the bars slant.
 let gap=normalize(frame.sun+.42*side+vec3f(0.,.62,0.));
 if(dot(ray,gap)<0.){return 0.;}
 let v=ray-gap*dot(ray,gap);
 let up=cross(side,gap);
 let down=-dot(v,up);
 if(down<=0.){return 0.;}
 let a=dot(v,cross(up,gap))/down;
 let r=length(v);
 let bars=smoothstep(.47,.55,noise4(vec2f(a*6.5+3.,7.5)).r)*.62+smoothstep(.52,.60,noise4(vec2f(a*17.,21.5)).g)*.38;
 return power*bars*(1.-smoothstep(.5,.95,abs(a)))*smoothstep(.07,.3,r)*(1.-smoothstep(.55,1.05,r))*smoothstep(-.1,.02,ray.y);
}

// The mirror of whatever water there is: sea, river or puddle. Walks the small picture along the mirrored ray, each step
// longer than the last, then closes in on the edge in the full one. Nothing in the way: the sky that stands there.
fn mirrored(at:vec3f,r:vec3f,jitter:f32)->vec4f{
 let a=frame.viewProj*vec4f(at+frame.eye,1.);
 let b=frame.viewProj*vec4f(r,0.);
 let small=vec2f(textureDimensions(glimpsed));
 var t=(.12+.03*length(at))*(1.+.4*jitter);
 var last=0.;
 for(var k=0;k<3;k++){
  let c=a+b*t;
  if(c.w<.1){break;}
  let uv=c.xy/c.w*vec2f(.5,-.5)+.5;
  if(any(uv<vec2f(0.))||any(uv>=vec2f(1.))){break;}
  let there=textureLoad(glimpsed,vec2i(uv*small),0).a;
  let mine=length(at+r*t);
  // The water itself is no hit: only what stands up out of it.
  if(mine>there&&mine-there<(t-last)*1.6+.12&&viewRay(uv).y*there>at.y+.05){
   var near=last;
   var far=t;
   for(var j=0;j<3;j++){
    let m=.5*(near+far);
    let e=a+b*m;
    let z=textureLoad(ranges,vec2i((e.xy/e.w*vec2f(.5,-.5)+.5)*frame.screen),0).r;
    if(length(at+r*m)>z){far=m;}else{near=m;}
   }
   let m=a+b*far;
   let hit=m.xy/m.w*vec2f(.5,-.5)+.5;
   let z=textureLoad(ranges,vec2i(hit*frame.screen),0).r;
   if(abs(length(at+r*far)-z)<.35+.25*far){
    let edge=smoothstep(0.,.07,min(hit.x,1.-hit.x))*smoothstep(0.,.05,hit.y);
    return vec4f(textureSampleLevel(glimpsed,edgeSampler,hit,0.).rgb,edge);
   }
  }
  last=t;
  t*=3.2;
 }
 return vec4f(0.);
}
fn openSkyAt(r:vec3f)->vec3f{
 let h=max(r.y,0.);
 let warm=pow(saturate(dot(normalize(vec3f(r.x,.0001,r.z)),normalize(vec3f(frame.sun.x,.0001,frame.sun.z)))*.5+.5),3.);
 let low=mix(mix(frame.mood.horizon,frame.mood.glow,warm*.6),frame.mood.middle,smoothstep(.04,.42,h));
 return mix(low,frame.mood.zenith,smoothstep(.4,.95,h));
}
// The image in a level surface, broken by the brush into upright strips that end at different heights.
fn imageIn(pt:vec3f,ray:vec3f,d:f32,slope:vec2f)->vec3f{
 let across=vec2f(-ray.z,ray.x)/max(.01,length(ray.xz));
 // One strip beside the other, all round him: they stand still when he turns, and each has a slip of its own, which the
 // ground under it changes.
 let nth=floor(atan2(ray.x,ray.z)*58.+.35*sin(d*1.3));
 let strip=noise4(pt.xz*.7+nth*vec2f(7.3,3.1)).rg-.5;
 let face=normalize(vec3f(slope.x+.07*strip.x*across.x,1.,slope.y+.07*strip.x*across.y));
 var r=reflect(ray,face);
 r=normalize(vec3f(r.x,max(r.y,.015),r.z));
 let hit=mirrored(ray*d,r,strip.y);
 return mix(openSkyAt(r),hit.rgb,hit.a);
}
// Whether rain never comes there: a roof is over it, or snow lies on it, or it is a leaf or a body.
fn dryAt(m:f32,dye:vec4f)->bool{return figureOf(m)||m==SNOW||m==WHITE||plantOf(m)||(m<SHALLOWS&&m!=TURF&&dye.b>.9);}
// How much water stands on a place: pools with a torn edge in the hollows, of turf only where a path is worn, and a film
// on the rest. `broad` is the hand's own unrest there, `torn` how
// far a stroke of paint pulls the edge in or out: the pen asks without that, and rings for a little further in.
fn poolOn(m:f32,dye:vec4f,p:vec3f,n:vec3f,torn:f32,broad:vec4f)->vec2f{
 let film=smoothstep(.2,.8,n.y)*frame.wet;
 let bare=select(1.,smoothstep(.35,.8,dye.g),m==TURF)*smoothstep(.955,.985,n.y);
 if(bare<=0.||plantOf(m)){return vec2f(0.,film);}
 let hollow=noise4(p.xz*.23).r*.62+(broad.g+.5)*.38+.12*torn;
 let rises=mix(.72,.505,frame.wet);
 return vec2f(smoothstep(rises,rises+.03,hollow)*bare,film);
}

// The line of a pen that is pressed and lifted: heavy where one thing stands before the far, thin where two faces of one
// meet, and gone here and there. Read from metres, so that level ground never draws a line of its own. x the outline, y
// the crease.
fn penAt(xy:vec2i,a:vec3f,d:f32,m:f32,shade:f32,hand:vec4f)->vec2f{
 let soft=plantOf(m);
 // On bare paper the line carries the whole picture.
 let bare=1.-here;
 let size=frame.screen.y/982.*select(1.,1.25,frame.screen.y<800.)*(1.+.45*bare);
 let w=max(1.,size*(.95+1.9*hand.r)*mix(select(select(2.3,1.3,soft),select(1.9,2.7,here>.5||frame.screen.y>800.),figureOf(m)),.95,smoothstep(3.,46.,d)));
 let own=1./max(d,.05);
 let last=vec2i(frame.screen)-1;
 var jump=0.;
 var drop=0.;
 for(var k=0;k<2;k++){
  let o=vec2i(round(array<vec2f,2>(vec2f(.94,.34),vec2f(-.34,.94))[k]*w));
  let i=clamp(xy+o,vec2i(0),last);
  let j=clamp(xy-o,vec2i(0),last);
  let da=textureLoad(ranges,i,0).r;
  let db=textureLoad(ranges,j,0).r;
  // Over a flat face one over the distance runs straight, so this is nothing on it at any slant.
  jump=max(jump,smoothstep(.035,.11,abs(1./da+1./db-2.*own)*d));
  drop=max(drop,max(da,db)*own);
 }
 let ground=m==SNOW||m==TURF||m==DYED||m==SAND;
 let heavy=smoothstep(.2,.95,jump)*mix(select(.72,select(.34,.16,m==SNOW),ground),1.,smoothstep(1.06,1.7,drop));
 // One look aslant finds a crease whichever way it runs.
 var turn=0.;
 if(d<70.*(1.+bare)&&!soft&&m!=SNOW&&m!=TURF){turn=length(textureLoad(sheetNormals,clamp(xy+vec2i(round(vec2f(.60,1.10)*w)),vec2i(0),last),0).xyz-a);}
 // A crease is one thin stroke that lifts off in the sun and holds in the shade.
 let crease=smoothstep(.16,.44,turn)*(.56+.34*bare)*smoothstep(.30,.46,hand.g+.5+.30*shade)*(1.-smoothstep(18.,70.,d*(1.-.5*bare)));
 return vec2f(heavy*smoothstep(.10,.3,hand.b+.5*hand.g+select(.42,.75,figureOf(m)||drop>1.5)+.4*shade)*select(1.,.74,soft),crease);
}
// Ink takes some of the colour it lies on.
fn inkOn(c:vec3f)->vec3f{return mix(frame.mood.ink,c*.30,.34);}

// The picture at a quarter of its size or less, lit and without ink, and how far everything in it is: what the shade and the
// water look at.
@fragment fn glimpse(i:Horizon)->@location(0) vec4f{
 let xy=vec2i(i.uv*frame.screen);
 let info=textureLoad(details,xy,0);
 let m=round(info.g*64.)%KEPT;
 let dye=unpack4x8unorm(textureLoad(dyes,xy,0).x);
 let over=textureLoad(page,xy,0);
 if(m==0.||m==SKY){return vec4f(dye.rgb,1023.);}
 let d=textureLoad(ranges,xy,0).r;
 let n=normalize(textureLoad(sheetNormals,xy,0).xyz*2.-1.);
 let p=frame.eye+viewRay(i.uv)*d;
 let paint=pigmentOf(Dab(m,info.r,n.y,0.,vec4f(0.)),dye,p);
 var c=paint.rgb;
 if(m!=FLAME&&!figureOf(m)){c*=lightOn(n,stepsOf(paint.a),0.,vec3f(0.));}
 if(d<40.){c+=paint.rgb*lampsOn(p,n,0.);}
 return vec4f(c*(1.-over.a)+over.rgb,d);
}
const SPIRAL=array<vec2f,7>(vec2f(0.14,0.00),vec2f(-0.23,0.21),vec2f(0.04,-0.46),vec2f(0.36,0.47),vec2f(-0.71,-0.13),vec2f(0.70,-0.45),vec2f(-0.25,0.91));
// What shuts a place in, and what colour its neighbours throw at it.
@fragment fn gather(i:Horizon)->@location(0) vec4f{
 let d=textureLoad(ranges,vec2i(i.uv*frame.screen),0).r;
 if(d>32.){return vec4f(0.);}
 let n=normalize(textureLoad(sheetNormals,vec2i(i.uv*frame.screen),0).xyz*2.-1.);
 let p=viewRay(i.uv)*d;
 // Four turns of the spiral side by side: whoever reads this takes the four together.
 let cell=vec2i(i.pos.xy)&vec2i(1);
 let a=.5+f32(cell.x+2*cell.y)*.7854;
 let turn=mat2x2f(cos(a),sin(a),-sin(a),cos(a));
 let wide=min(1.7*frame.screen.y*.5/length(frame.reach[1].xyz)/max(d,.4),.26*frame.screen.y);
 let small=vec2f(textureDimensions(glimpsed));
 var held=0.;
 var tight=0.;
 var light=vec3f(0.);
 for(var k=0;k<7;k++){
  let at=i.uv+turn*SPIRAL[k]*max(wide,9.)/frame.screen;
  if(any(at<vec2f(0.))||any(at>=vec2f(1.))){continue;}
  // Close by from the full picture; further out the small one serves, colour and distance in one read.
  var seen=vec4f(0.);
  if(k<2){seen.a=textureLoad(ranges,vec2i(at*frame.screen),0).r;}else{seen=textureLoad(glimpsed,vec2i(at*small),0);}
  let v=viewRay(at)*seen.a-p;
  let l=max(length(v),.001);
  let c=max(0.,dot(n,v)/l-.1);
  let fall=1.-smoothstep(.5,2.3,l);
  held+=c*fall;
  tight+=c*(1.-smoothstep(.10,.55,l));
  light+=seen.rgb*c*fall;
 }
 return vec4f(light*.22,saturate(max(held*.37,tight*.60)));
}
// On grass and leaves the strokes hide what is left of the turns, and two reads do.
fn gatheredAt(uv:vec2f,green:bool)->vec4f{
 let half_=.5/vec2f(textureDimensions(gathered));
 let o=half_*vec2f(1.,-1.);
 let two=.5*(textureSampleLevel(gathered,edgeSampler,uv+half_,0.)+textureSampleLevel(gathered,edgeSampler,uv-half_,0.));
 if(green){return two;}
 return .5*two+.25*(textureSampleLevel(gathered,edgeSampler,uv+o,0.)+textureSampleLevel(gathered,edgeSampler,uv-o,0.));
}

// The plate of strokes, painted once when the game opens: flat daubs of a worn brush over one another, each with its own
// tone and its bristles. x tone, y marks of the pen, z and w which way the paint leans.
fn die(c:vec2i,side:i32,salt:f32)->vec4f{
 let w=vec2f((c%vec2i(side)+vec2i(side))%vec2i(side));
 return fract(sin(vec4f(dot(w,vec2f(127.1,311.7))+salt,dot(w,vec2f(269.5,183.3))+salt*1.7,dot(w,vec2f(419.2,371.9))+salt*2.3,dot(w,vec2f(73.7,157.3))+salt*3.1))*43758.5453);
}
fn daubAt(uv:vec2f)->vec2f{
 var tone=.5;
 var high=0.;
 for(var layer=0;layer<5;layer++){
  let side=array<i32,5>(5,7,9,11,16)[layer];
  let p=uv*f32(side)+f32(layer)*.37;
  let c=vec2i(floor(p));
  var top=-1.;
  for(var y=-1;y<=1;y++){
   for(var x=-1;x<=1;x++){
    let k=c+vec2i(x,y);
    let s=die(k,side,f32(layer)*17.+3.);
    if((s.w<.28&&layer>0)||s.z<top){continue;}
    let a=.62+(s.x-.5)*1.1;
    let o=p-vec2f(k)-.5-(s.xy-.5)*.8;
    let q=vec2f(o.x*cos(a)+o.y*sin(a),-o.x*sin(a)+o.y*cos(a));
    let hair=die(vec2i(i32(floor(q.y*34.+80.)),k.x+k.y*3),97,9.).x;
    let lock=die(vec2i(i32(floor(q.y*13.+40.)),k.x*5+k.y),97,4.).y;
    let ends=abs(q.x)-(.74+.34*(hair-.5)+.26*(lock-.5));
    let sides=abs(q.y+.16*q.x*q.x)-(.27+.07*lock);
    if(max(ends,sides)>0.){continue;}
    top=s.z;
    tone=.5+(s.z*s.w*2.-.72)*.62*select(1.,.66,layer>2)+(hair-.5)*.10;
    high=(.5+.5*lock)*smoothstep(0.,.1,-sides)*smoothstep(0.,.2,-ends)+.25*hair+.3*f32(layer);
   }
  }
 }
 return vec2f(tone,high);
}
fn marksAt(uv:vec2f)->f32{
 var ink=0.;
 for(var layer=0;layer<2;layer++){
  let side=array<i32,2>(7,15)[layer];
  let p=uv*f32(side);
  let c=vec2i(floor(p));
  for(var y=-1;y<=1;y++){
   for(var x=-1;x<=1;x++){
    let k=c+vec2i(x,y);
    let s=die(k,side,f32(layer)*5.+51.);
    let t=die(k,side,f32(layer)*5.+91.);
    if(s.w<.62){continue;}
    let a=s.z*6.283;
    let o=p-vec2f(k)-.5-(s.xy-.5)*.7;
    let q=vec2f(o.x*cos(a)+o.y*sin(a),-o.x*sin(a)+o.y*cos(a));
    if(t.x<.22){
     // A pebble: two thirds of an uneven ring, heavier below.
     let r=length(q*vec2f(1.,1.5));
     let want=.13+.12*t.y+.02*sin(atan2(q.y,q.x)*3.+t.z*6.);
     let arc=smoothstep(-.55,-.2,-q.y/max(r,.01)+.35);
     ink=max(ink,(1.-smoothstep(.008,.026,abs(r-want)-.012*arc))*arc);
    }else{
     // A crack or a scratch: it bends twice and runs thin.
     let run=abs(q.x)/(.26+.24*t.y);
     let bend=.05*sin(q.x*9.+t.z*6.)+.03*sin(q.x*23.+t.w*6.);
     ink=max(ink,(1.-smoothstep(.006,.022,abs(q.y-bend)-.016*(1.-run)))*step(run,1.));
    }
   }
  }
 }
 return ink;
}
@fragment fn daub(i:Horizon)->@location(0) vec4f{
 let e=1.4/1024.;
 let own=daubAt(i.uv);
 let dx=daubAt(fract(i.uv+vec2f(e,0.))).y-own.y;
 let dy=daubAt(fract(i.uv+vec2f(0.,e))).y-own.y;
 return vec4f(saturate(own.x),marksAt(i.uv),saturate(.5+dx*.42),saturate(.5+dy*.42));
}
@fragment fn shrunk(i:Horizon)->@location(0) vec4f{return textureSampleLevel(page,edgeSampler,i.uv,0.);}
