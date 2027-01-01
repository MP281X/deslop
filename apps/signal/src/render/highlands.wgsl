struct Plot { @location(0) p:vec4f, @location(1) a:vec4f, @location(2) b:vec4f, @location(3) cell:vec4f }
struct PropInst { @location(4) posKind:vec4f, @location(5) scaleSeed:vec4f, @location(6) rotEnv:vec4f }

struct CountryVertex {
 @invariant @builtin(position) pos:vec4f,
 @location(0) w:vec3f,
 @location(1) n:vec3f,
 @location(2) climate:vec4f,
 @location(3) @interpolate(flat) kind:f32,
 @location(4) light:f32
}

struct PropVertex {
 @invariant @builtin(position) pos:vec4f,
 @location(0) w:vec3f,
 @location(1) n:vec3f,
 @location(2) uv:vec2f,
 @location(3) shade:f32,
 @location(4) snow:f32,
 @location(5) @interpolate(flat) kind:f32,
 @location(6) extra:vec2f,
 // Metres aside of the middle of a door, and how tall the piece is.
 @location(7) build:vec2f
}

// Coherent traveling pressure wave synced at WIND.speed = 7.0 m/s with hero cloak, Lagoon foliage & water.
fn breeze(w:vec2f,delay:f32)->f32{
 return smoothstep(.052,.89,gust(w,delay))*run.moves;
}

@group(1) @binding(2) var strokes:texture_2d<f32>;

// The botanical plate encodes shadow, ink and flowers separately.
fn cutout(tile:f32,uv:vec2f)->vec4f{
 let cell=vec2f(tile%4.,floor(tile*.25));
 return textureSampleBias(strokes,brush,(cell+clamp(uv,vec2f(.006),vec2f(.994)))*.25,-.33);
}
// The same azimuthal brush plate for the sky, pool and the pen's lifted edges.
@group(1) @binding(4) var stratus:texture_2d<f32>;
fn skyPaint(ray:vec3f)->vec4f{
 let h=max(0.,ray.y);
 let wind=frame.time*frame.moves*frame.gale;
 let uv=vec2f(atan2(ray.x,-ray.z)/6.283185+.5,1.-h+.473*smoothstep(.24,.57,h)*max(0.,h-.386));
 let p=uv-vec2f(.00036*wind,0.);
 let pigment=textureSampleLevel(stratus,coreRepeat,p,0.).r;
 let billow=textureSampleLevel(stratus,coreRepeat,uv*vec2f(1.,.817)+vec2f(.00019*wind,.077),0.).r;
 let edge=textureSampleLevel(stratus,coreRepeat,p+vec2f(.000023,.0021),0.).r;
 let line=smoothstep(.055,.105,pigment-edge)*step(.43,pigment)*smoothstep(.07,.22,h);
 let dusk=smoothstep(.51,1.,frame.night);
 let heat=sunsetAmount();
 let storm=frame.rain;
 let opening=exp(-4.8*length(ray-frame.sun));
 let f=min(1.,mix(pigment,max(pigment,billow),.25*smoothstep(.34,.72,h))+.47*opening);
 let zenith=mix(mix(vec3f(.072,.164,.292),vec3f(.242,.13,.255),heat),vec3f(.044,.075,.176),dusk);
 let middle=mix(mix(vec3f(.292,.562,.684),vec3f(.663,.321,.362),heat),vec3f(.206,.282,.471),dusk);
 let horizon=mix(mix(vec3f(.855,.916,.849),vec3f(1.,.667,.325),heat),vec3f(.433,.494,.671),dusk);
 let cloud=mix(mix(zenith,middle,smoothstep(.01,.43,f)),horizon,smoothstep(.4,.91,f));
 var c=mix(horizon,cloud,smoothstep(.03,.44,h));
 c=mix(c,c*vec3f(.42,.54,.67)+.025,storm*(1.-opening));
 c+=opening*mix(vec3f(.58,.47,.29),vec3f(.21,.17,.13),dusk);
 let r=distance(ray,frame.sun);
 let crescent=smoothstep(.032,.034,distance(ray,normalize(frame.sun+vec3f(.009,.013,0.))));
 c=mix(c,vec3f(1.,.975,.818),(1.-smoothstep(.031,.033,r))*mix(1.,crescent,dusk));
 return vec4f(c,line);
}

fn terrainMorph(i:Plot)->f32{
 let dist=abs(i.p.xz-frame.eye.xz);
 return smoothstep(2.65,3.3,max(dist.x,dist.y)/i.p.w)*smoothstep(20.,40.,max(abs(i.p.x),abs(i.p.z)));
}
fn highPoint(i:Plot,isWater:bool)->CountryVertex{
 let morph=terrainMorph(i);
 let bed=mix(i.p.y,i.b.x,morph);
 let water=mix(i.b.z,i.b.y,morph);
 let w=vec3f(i.p.x,select(bed,water,isWater),i.p.z);
 let n=normalize(vec3f(i.a.x,1.,i.a.y));
 return CountryVertex(frame.viewProj*vec4f(w,1.),w-frame.eye,n,vec4f(select(i.a.zw,vec2f(max(0.,i.cell.w),0.),isWater),water-bed,i.b.w),0.,max(0.,-i.cell.w*.5));
}
@vertex fn earth(i:Plot)->CountryVertex{return highPoint(i,false);}
@vertex fn river(i:Plot)->CountryVertex{return highPoint(i,true);}
// Seen from above, only for `rooted`.
struct Lying { @builtin(position) pos:vec4f, @location(0) cover:vec4f }
@vertex fn soil(i:Plot)->Lying{
 let h=highPoint(i,false);
 let at=(vec2f(i.p.x,i.p.z)-frame.soil.xz)/frame.soil.w;
 // A corner of the finest tiles lies in the middle of its texel.
 return Lying(vec4f(at.x,-at.y,.5,1.)+vec4f(1.,-1.,0.,0.)*(.4/frame.soil.w),vec4f(h.w.y+frame.eye.y-frame.soil.y,h.climate.xy,h.light));
}
@fragment fn soilCover(i:Lying)->@location(0) vec4f{return i.cover;}
@vertex fn hillShade(i:Plot)->@builtin(position) vec4f{return frame.lightVP*vec4f(i.p.xyz,1.);}

fn shadowAt(w:vec3f,n:vec3f)->f32{
 if(distance(w,frame.eye)>52.){return 0.;}
 // A wall the light only grazes lies in its own shade, instead of in rows of teeth where the shadow map gives out.
 return 1.-sunlight(w,n)*select(1.,smoothstep(.01,.13,dot(n,frame.sun)),abs(n.y)<.4);
}
fn daylightAt(w:vec3f,n:vec3f)->f32{
 // Ground the light only grazes lies in its own shade, instead of in rows of teeth.
 let toward=dot(n,frame.sun);
 return 1.-max(saturate(.49-toward*.72),max(shadowAt(w,n),1.-smoothstep(.01,.1,toward))*.72);
}
fn hewn(w:vec3f,n:vec3f,m:f32,shade:f32,width:f32)->Sheet{
 var sh=shade;
 var detail=0.;
 if(m==MOSSY||m==TIMBER||m==LATH){
  let f=abs(dot(n,normalize(frame.eye-w)));
  detail=.58*(1.-smoothstep(.04,.31,f));
 }
 if(m<=WETROCK){
  // Intermittent bedding planes meet ragged cross-joints. Reject
  // subpixel grooves before the strata can alias.
  var p=vec2f(w.x-.73*w.z+.31*w.y,w.y+.076*w.z-.09*w.x);
  if(abs(n.y)>.71){p=vec2f(w.x+.41*w.z,w.z-.38*w.x);}
  let rock=step(MOSSY,m);
  p*=mix(2.25,1.,rock);
  let rumple=smoothN(p*1.22)+.38*smoothN(p*4.3)+.117*paperNoise(p*14.);
  let bed=p.y+.33*rumple+.064*sin(p.x*2.7+.3*rumple);
  let seam=vec2f(.73*p.x+.38*rumple,bed*2.1);
  let a=abs(fract(seam.y+.13*smoothN(p*.62))-.5);
  let dx=length(fwidth(p));
  if(dx<.16){
   let b=abs(fract(seam.x+.31*smoothN(p*.74)+.056*sin(bed*4.))-.5);
   let groove=(1.-smoothstep(.007,.017+dx*1.42,a))*smoothstep(.38,.62,paperNoise(p*vec2f(.7,2.3)));
   let split=(1.-smoothstep(.002,.006+dx*.53,b))*smoothstep(.37,.63,smoothN(p*1.73));
   let chip=mix(.13+.45*smoothstep(.35,.76,smoothN(.57*p)),.82,rock);
   detail=max(detail,max(groove,split)*chip*(1.-smoothstep(.036,.16,dx)));
  }
  sh=saturate(sh+rock*(.11*(rumple-.7)+.094*(1.-smoothstep(.0,.16,a))));
 }
 return sketch(w,n,sh,m,detail,width);
}

fn trackWear(p:vec2f)->f32{
 let track=abs(noise4(p*.11+vec2f(5.1,2.3)+.3*noise4(p*.25).gb).r-.5)+.12*(noise4(p*.38).g-.5);
 return 1.-smoothstep(.006,.036,track);
}
struct Flagstone{joint:f32,tone:f32,worn:f32}
// Paving in broken rows. The pen thins out along the joints with distance, before they could turn into dots.
fn flagstones(p:vec2f,d:f32)->Flagstone{
 let row=floor(p.y/.86);
 let across=fract(p.y/.86);
 let dice=hash22(vec2f(row,3.1));
 let long=mix(.55,.88,dice.x);
 let x=p.x*long+9.*dice.y;
 let own=hash22(vec2f(floor(x),row));
 let rim=min(min(fract(x),1.-fract(x))/long,min(across,1.-across)*.86);
 let width=.016+.0011*d;
 return Flagstone(.62*(1.-smoothstep(width*.5,width*1.3,rim))*(1.-smoothstep(14.,46.,d)),own.x-.5,own.y);
}
struct Course{n:vec3f,shade:f32,ink:f32}
// Uncut banks break into courses of two thicknesses and along two upright sets of joints. Each block leans its own way,
// so light and pen find it without any extra triangle.
fn coursed(w:vec3f,n:vec3f,d:f32)->Course{
 let bend=noise4(w.xz*.021).rg-.5;
 let grain=noise4(vec2f(w.x+w.z,w.y*1.7)*.31).gb-.5;
 let rise=(w.y+9.*bend.x+.34*grain.x)/3.4;
 let upper=step(.61,fract(rise));
 let bed=2.*floor(rise)+upper;
 let h=(fract(rise)-.61*upper)/mix(.61,.39,upper);
 let tall=mix(2.07,1.33,upper);
 let a=vec3f(.83,.07,.55);
 let b=vec3f(-.49,.11,.87);
 let shift=hash22(vec2f(bed,7.3));
 let u=dot(w,a)*mix(.21,.34,shift.x)+shift.y*5.+.13*grain.y;
 let v=dot(w,b)*mix(.24,.37,shift.y)+shift.x*5.+.13*grain.x;
 let lean=hash22(vec2f(floor(u)+17.*floor(v),bed))-.5;
 let across=min(min(fract(u),1.-fract(u))/(.28*length(a-n*dot(a,n))+.02),min(fract(v),1.-fract(v))/(.3*length(b-n*dot(b,n))+.02));
 let along=min(h,1.-h)*tall;
 // Faint on a bank a foot can climb, deep where none can.
 let steep=.3*(1.-smoothstep(.78,.92,n.y))+.7*(1.-smoothstep(.69,.76,n.y));
 let sheer=1.-smoothstep(.66,.74,n.y);
 let width=.02+.0011*d;
 let cut=max(1.-smoothstep(width*.4,width,along),(1.-smoothstep(width*.3,width*.8,across))*step(.31,shift.x+.4*lean.x));
 let under=1.-smoothstep(.0,.34+.3*sheer,(1.-h)*tall);
 let lip=1.-smoothstep(.0,.26,h*tall);
 let tone=.34*lean.y+(.3+.3*sheer)*under-.2*lip+.16*(shift.y-.5);
 let turned=normalize(n+steep*.42*vec3f(lean.x,.5*lean.y+.1,-lean.y));
 return Course(turned,steep*tone,steep*cut*(1.-smoothstep(45.,130.,d)));
}
// What the wind leaves on open snow: broken ridges across its way, a sharp crest to each and one blue side behind it. The
// first is that side, the second the pen along the crest.
fn drifts(p:vec2f,d:f32)->vec2f{
 let bend=vec2f(6.,9.)*(noise4(p*.043).rg-.5)+vec2f(2.2,0.)*(noise4(p*.17).b-.5);
 let way=vec2f(dot(p,vec2f(.93,.37)),dot(p,vec2f(-.37,.93)))+bend;
 let row=way.x*.34;
 let nth=floor(row);
 let f=fract(row);
 let run=noise4(vec2f(nth*.37,way.y*.075+nth*.61));
 // Each ridge swells out of the flat and sinks into it again.
 let there=smoothstep(.41,.62,run.g);
 let width=.005+.0006*d;
 let side=smoothstep(.0,.01+width,f)*(1.-smoothstep(.04,.62*there+.05,f));
 let pen=(1.-smoothstep(width*.5,width,min(f,1.-f)))*smoothstep(.2,.5,there)*smoothstep(.3,.4,noise4(p*.31).a);
 return vec2f(side*smoothstep(.0,.3,there),pen*(1.-smoothstep(40.,95.,d)));
}
const SPLIT=mat3x3f(.36,.48,-.8,-.8,.6,0.,.48,.64,.6);
// Local metres for quarried faces, world metres for uncut banks. Let a
// stroke die before the next joint, not trace the perimeter of a noise cell.
fn outcrop(w:vec3f,face:vec3f,d:f32,climate:f32,bed:vec2f,family:f32,ao:f32)->Sheet{
 var course=Course(face,0.,0.);
 // The ground itself is darker than the splinters standing on it.
 let ground=family==5.5;
 let slate=family==5.||ground;
 if(family==0.&&d<170.){course=coursed(w,face,d);}
 if(ground&&d<170.){
  // Slate splits on edge: the same beds, stood up and closer together.
  course=coursed(SPLIT*w*1.7,SPLIT*face,d*1.7);
  let sheer=(1.-smoothstep(.7,.88,face.y))*(1.-climate);
  course=Course(normalize(mix(face,course.n*SPLIT,sheer)),course.shade*sheer,course.ink*sheer);
 }
 if(family==5.&&d<120.){
  // A splinter is a pile of thin sheets, and each has broken off at its own height.
  let q=SPLIT*w;
  let sheet=q.y*2.3+.5*(noise4(q.xz*.6).r-.5);
  let row=floor(sheet);
  let dice=hash22(vec2f(row,floor(q.x*.55+4.*hash22(vec2f(row,2.7)).x)));
  let f=fract(sheet);
  let torn=.5*(noise4(vec2f(q.x*1.9,row*3.7)+q.z*.7).g-.5);
  let lip=smoothstep(.09+.004*d,.03,f+torn*.2)*step(.25,dice.y);
  let show=1.-smoothstep(70.,120.,d);
  let tone=select(-.16,.2,dice.x+torn>.55);
  course=Course(normalize(face+.3*show*(dice.x-.5)*vec3f(.8,.5,-.6)),show*(tone-.22*lip),.8*show*step(.3,dice.y)*(1.-smoothstep(.3,1.,abs(f-.99)/(.025+.0016*d))));
 }
 let n=course.n;
 let near=1.-smoothstep(42.,105.,d);
 let mass=noise4(w.xz*.119+w.y*vec2f(.057,-.09));
 let exposure=saturate(.46-dot(n,normalize(vec3f(.94,.33,-.1)))*.82);
 var shade=max(mix(exposure,1.-daylightAt(w,n),near*.77),1.-ao);
 shade=saturate(shade+course.shade);
 if(d<15.){shade=max(shade,bootContact(w));}
 var ink=course.ink;
 // Where it lies level it has split into long plates, each a hand higher than the next.
 var plate=vec2f(0.);
 if((ground||family==0.)&&climate<.95&&d<110.){
  plate=drifts(mat2x2f(1.5,1.2,-1.2,1.5)*w.xz,1.6*d)*smoothstep(.72,.86,face.y)*(1.-climate);
  // Slate breaks off: its step is one torn shape of shade, not a soft fold.
  if(ground){plate.x=smoothstep(.27,.34,plate.x+.34*(paperNoise(w.xz*vec2f(1.3,1.9))-.5)+.2*(mass.g-.5));}
  shade=saturate(shade+select(.42,.22,ground)*plate.x*(1.-smoothstep(60.,110.,d)));
 }
 if(family!=0.&&d<40.){
  let q=select(bed,vec2f(bed.y,bed.x-.21*bed.y),slate);
  let tooth=noise4(q*vec2f(6.,12.))-.5;
  let stroke=noise4(q*vec2f(.83,2.7));
  let seam=q.y+.12*stroke.g+.02*tooth.b+.18*abs(fract(.26*q.x)-.5);
  let split=q.x+.16*q.y+.25*abs(fract(q.y*.69)-.4)+.04*stroke.r+.013*tooth.g;
  let a=abs(fract(seam*.93)-.54)/.93;
  let b=abs(fract(split*.62)-.29)/.62;
  let run=smoothstep(.43,.64,stroke.r+.32*tooth.r);
  let spur=smoothstep(.54,.75,stroke.a+.24*tooth.b)*select(1.,.28,slate);
  let width=.007+.00048*d;
  ink=max(ink,(1.-smoothstep(9.,40.,d))*select(1.,(1.-smoothstep(.62,.84,n.y))*(1.-climate),ground)*max(run*(1.-smoothstep(.002,width,a)),spur*(1.-smoothstep(.001,width,b))));
 }
 // Snow lies where a foot can stand and slides off what is steeper: its torn edge is where the climbing ends.
 let torn=.1*(mass.a-.5)+.05*(paperNoise(w.xz*1.3+w.y)-.5);
 let snow=climate*smoothstep(.705,.735,select(n.y,face.y,family==0.||ground)+torn);
 let blown=select(vec2f(0.),drifts(w.xz,d)*snow*smoothstep(.8,.93,face.y),snow>.05&&d<240.);
 let detail=max(max(ink,.8*plate.y)*(1.-snow),.7*blown.y);
 let dark=smoothstep(.28,.81,shade);
 var dye=mix(vec3f(.83,.757,.625),vec3f(.35,.44,.555),dark);
 if(slate){
  dye=mix(vec3f(.23,.32,.39),vec3f(.078,.112,.16),dark);
  dye+=vec3f(.19,.235,.261)*smoothstep(.18,.71,n.y)*select(1.,.1+.8*mass.g,ground)*(1.-.35*plate.x);
  // In the shade as well one sheet stands off from the next.
  if(!ground){dye*=1.12-1.3*course.shade;}
 }else if(family==0.){
  // High up the turf holds on in patches between the plates.
  let turf=smoothstep(.45,.62,mass.g+.3*(paperNoise(w.xz*1.7)-.5))*smoothstep(.84,.93,face.y);
  dye=mix(dye*(1.-.3*plate.x),mix(vec3f(.52,.5,.3),vec3f(.2,.3,.27),dark),.8*turf);
 }else if(family==6.){
  let moss=smoothstep(.29,.83,n.y)*smoothstep(.18,.59,mass.g);
  dye=mix(dye*.84,vec3f(.325,.415,.179),moss);
 }
 dye*=(.19+.81*ao)+.11*(mass.r-.5);
 return bootPrint(w,n,dyed(sketch(w,n,max(.43*shade,.98-ao)*(1.-.49*snow)+.12*blown.x,DYED,detail,1.),vec4f(mix(dye,mix(vec3f(.96,.969,.916),vec3f(.67,.775,.86),blown.x),snow),1.)),snow);
}
@fragment fn hillside(i:CountryVertex)->Sheet{
 let w=i.w+frame.eye;
 let d=length(i.w);
 var n=normalize(i.n);
 if(d>90.){
  let flat=flatFace(i.w);
  n=normalize(mix(n,flat,.51*smoothstep(90.,163.,d)));
 }
 let p=w.xz;
 // Broken paving survives in the crowns; bare ochre at the verges.
 if(i.light>.18&&i.climate.z< -.035&&n.y>.75){
  let ragged=i.light+.18*(paperNoise(p*2.1)-.5)+.22*(smoothN(p*.73)-.5);
  if(ragged>.39){
   let stone=flagstones(p+.09*noise4(p*1.73).gb,d);
   // Nobody lays stones on a bank: there the way is trodden earth.
   let flag=ragged>.54 && stone.worn>.3 && n.y+.05*(smoothN(p*.9)-.5)>.925;
   let shade=1.-daylightAt(w,n);
   // Trodden snow between the stones, not summer's dust.
   let cold=i.climate.y+.3*(smoothN(p*.23)-.5)>.2;
   if(cold||i.climate.x< -1.2){
    let bare=select(vec3f(.44,.47,.5),vec3f(.8,.84,.88),cold);
    return bootPrint(w,n,dyed(sketch(w,n,shade,DYED,select(0.,stone.joint,flag),.59),vec4f(select(bare,vec3f(.6,.62,.61)+.12*stone.tone,flag),1.)),0.);
   }
   return bootPrint(w,n,sketch(w,n,saturate(shade+select(0.,.2*stone.tone,flag)),select(SAND,TRIM+KEPT,flag),select(.0,stone.joint,flag),.59),0.);
  }
 }
 let alpine=w.y+18.*(smoothN(p*.047)-.5)+5.*(smoothN(p*.37)-.5);
 // Where nothing grows the ground is slate, and snow keeps a torn edge on it.
 if(i.climate.x+.6*(smoothN(p*.31)-.5)+.32*(smoothN(p*1.3)-.5)+.22*(paperNoise(p*4.3)-.5)< -1.2){
  let edge=.62*(smoothN(p*.23+w.y*.11)-.5)+.34*(smoothN(p*1.1)-.5)+.12*(paperNoise(p*5.)-.5);
  return outcrop(w,n,d,smoothstep(.4,.6,i.climate.y+edge),vec2f(w.x-.73*w.z,w.y+.24*w.x-.17*w.z),5.5,1.);
 }
 // Snow ends in a torn edge on grass, and so does grass on rock.
 let snowed=step(.5,i.climate.y+.42*(smoothN(p*.19)-.5)+.16*(smoothN(p*.9)-.5)+.07*(paperNoise(p*4.)-.5));
 if(n.y+.07*(smoothN(p*.7)-.5)<frame.look.crest.z||alpine>frame.look.crest.x||snowed>.5){
  return outcrop(w,n,d,max(snowed,smoothstep(frame.look.crest.x,frame.look.crest.y,alpine)),vec2f(w.x-.73*w.z,w.y+.24*w.x-.17*w.z),0.,1.);
 }
 let wash=smoothN(p*.72)+.46*smoothN(p*3.1)+.26*paperNoise(p*9.);
 var sh=1.-daylightAt(w,n);
 if(d<15.){sh=max(sh,bootContact(w));}
 let grain=wash-.84;
 let stone=smoothstep(-.106,.106,max(.765-n.y,i.climate.w-.36)+.11*grain);
 var wear=0.;
 if(i.climate.x<.45&&i.climate.z<.46){wear=trackWear(p)*smoothstep(-.45,.16,-i.climate.x);}
 let path=smoothstep(-.14,.14,max(wear-.36,i.climate.z+.18)+.27*grain);
 var det=0.;
 if(path>0.){
  let mark=paperNoise(p*vec2f(2.4,6.));
  det=.47*(1.-smoothstep(.0,.034,abs(mark-.51)))*smoothstep(.52,.81,paperNoise(p*vec2f(3.2,12.)));
 }
 // One material across the whole slope, including Ink's crease pass.
 sh=saturate(sh+(.12-.34*breeze(p,.065))*(1.-path)*(1.-stone)*smoothstep(-.31,.2,grain));
 var slope=sketch(w,n,sh,TURF,det*path,mix(.62,.9,stone));
 if(stone>0.){
  let rock=hewn(w,n,MOSSY,sh,.9);
  slope.detail.r=mix(sh,rock.detail.r,stone);
  slope.detail.b=mix(slope.detail.b,rock.detail.b,stone);
 }
 return bootPrint(w,n,dyed(slope,vec4f(stone,path,0.,0.)),0.);
}

fn falling(w:vec3f,x:f32,froth:f32,time:f32)->Sheet{
 let lane=x+.034*sin(w.y*1.44+x*7.)+.013*sin(w.y*2.8+time)+.038*(paperNoise(vec2f(x*3.,w.y*1.7+time))-.5);
 let a=paperNoise(vec2f(lane*13.,w.y*.52+time*2.7));
 let b=paperNoise(vec2f(lane*6.,w.y*.33+time));
 let q=abs(fract(lane*6.3+.44*b)-.5);
 let lines=(1.-smoothstep(.0,.028+fwidth(lane)*3.,q))*smoothstep(.29,.72,paperNoise(vec2f(floor(lane*6.3)*.74,w.y*1.23+time*3.)));
 let threads=.85*lines+.23*smoothstep(.64,.89,a)+.23*smoothstep(.77,.96,paperNoise(vec2f(lane*29.,w.y*1.42+time*3.)));
 return sketch(w,vec3f(0.,0.,.09),froth,FALLS,threads*(1.-froth),.08);
}
// A river going over an edge: ropes of white water that part, join again and burst on the ledges, the rock dark between
// them. What stands still across the sheet comes from the plan of the ground, so it hangs straight down any face.
fn cataract(w:vec3f,depth:f32,froth:f32,time:f32)->Sheet{
 let sway=.21*sin(w.y*.83+smoothN(w.xz*.7)*9.)+.09*sin(w.y*2.3-time*1.9);
 let p=w.xz+sway*vec2f(.71,-.7);
 let ropes=smoothN(p*1.37);
 let strands=paperNoise(p*3.9);
 // Water gathers in clots that fall faster than the eye can hold, and stretches as it goes.
 let clots=smoothN(vec2f(ropes*7.+strands*1.3,w.y*.55+time*3.4));
 let fine=paperNoise(vec2f(strands*6.+p.x*2.1+p.y*1.7,w.y*.9+time*4.6));
 // Ledges of the bed bearing it out white, each at its own height along the sheet.
 let ledge=fract(w.y*.29+.9*smoothN(w.xz*.31));
 let burst=smoothstep(.58,.8,ledge)*(1.-smoothstep(.9,1.,ledge));
 let thin=smoothstep(.62,.2,ropes+.34*strands)*smoothstep(.34,.12,ledge);
 if(depth<.07+.5*(1.-ropes)*strands || thin*(1.-froth)>.68+.3*fine){discard;}
 let mass=.62*ropes+.36*clots+.3*fine+.3*burst+.75*froth;
 let white=smoothstep(.76,.84,mass);
 let hollow=smoothstep(.62,.48,mass);
 let edge=(1.-smoothstep(.0,.045,abs(mass-.76)))*smoothstep(.3,.5,fine);
 let strokes=smoothstep(.72,.6,mass)*(1.-smoothstep(.05,.16,abs(fract(dot(p,vec2f(2.9,2.3))+.8*strands)-.5)))*smoothstep(.3,.6,clots);
 return sketch(w,vec3f(0.,0.,.09),1.1*white-.42*hollow,FALLS,max(edge,.9*strokes)*(1.-froth),.08);
}
@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w+frame.eye;
 let t=frame.time*run.moves;
 let reach=length(i.w);
 let flow=w.xz-frame.wind*(.28*t+.04*breeze(w.xz,.16));
 let ripple=noise4(flow*vec2f(1.35,2.45)+t*.3)-.5;
 let falls=smoothstep(.18,.84,i.climate.w)*smoothstep(.03,.14,i.climate.z);
 var froth=smoothstep(.56,.94,i.climate.x*.88+ripple.b*.39);
 if(falls>.24){return cataract(w,i.climate.z,froth,t);}
 // The water and bed use the same morphed triangles. Keep their colours
 // and normals together at the contact, then glaze over the submerged sand.
 let depth=max(0.,i.climate.z);
 let p=w.xz;
 let pool=noise4(p*.94+ripple.rg*.26);
 let broken=noise4(mat2x2f(2.7,-1.9,1.9,2.7)*p+pool.gb*.76+t*vec2f(.19,-.37));
 let light=ripple.g+.43*(broken.r-.5);
 let close=1.-smoothstep(18.,68.,reach);
 let glint=(1.-smoothstep(.012,.076,abs(light-.13)))*smoothstep(.53,.82,broken.b)*close;
 let curl=(1.-smoothstep(.008,.045,abs(light+.08)))*smoothstep(.42,.75,pool.a)*close;
 let margin=depth+.076*(pool.r-.5)+.043*(broken.g-.5)+.022*ripple.b;
 let shore=(1.-smoothstep(.008,.044,abs(margin-.081)))*smoothstep(.16,.76,broken.a);
 var wake=bows(w,ripple.r*.07).x;
 var wakeEdge=0.;
 if(reach<18. && run.moves>0.){
  for(var bits=heelsAt(w.xz);bits!=0u;bits&=bits-1u){
   let k=firstTrailingBit(bits);
   let heel=run.heels[k].at;
   let age=frame.time-heel.w;
   if(heel.w>0. && age>=0. && age<1.3 && heel.z<w.y+.025 && run.heels[k].push.w>0.){
    let delta=w.xz-heel.xy;
    let r=length(delta);
    let push=run.heels[k].push;
    let facing=dot(delta,push.xy)/max(r,.001);
    let bent=noise4(delta/max(r,.001)*1.9+heel.xy*3.1);
    let front=r-.09-age*(.93+.32*push.z+.28*facing)*(.62+.76*bent.r)+ripple.g*.11+(broken.g-.5)*.07;
    let ring=1.-smoothstep(.016,.061,abs(front));
    let ring2=(1.-smoothstep(.006,.036,abs(r-.04-age*.62+ripple.r*.06)))*.55;
    let fade=(1.-smoothstep(.15,1.3,age))*saturate(.64+.46*run.heels[k].push.z);
    let brokenArc=smoothstep(.36,.6,.7*bent.g+.3*broken.b+.28*ripple.r);
    let splash=(1.-smoothstep(.03,.31,age))*(1.-smoothstep(.06,.32,r))*broken.g;
    wake=max(wake,max(max(ring,ring2)*brokenArc,splash)*fade);
    wakeEdge=max(wakeEdge,(1.-smoothstep(.003,.019,abs(front+.048)))*brokenArc*fade);
   }
  }
 }
 let wet=smoothstep(0.,.16,depth*(.72+.65*pool.g));
 froth=max(max(froth,glint*.81),max(shore,wake))*smoothstep(.0,.034,depth);
 // On paper what he stirs up is drawn itself, not only its edge.
 let ink=select(max(curl*.42*wet,max(shore*.19,wakeEdge*.72))*(1.-wake),max(wake,wakeEdge),frame.style==0.);
 let n=mix(normalize(i.n),vec3f(0.,.6,0.),wet);
 return dyed(sketch(w,n,froth,RIVER,ink,.06),vec4f(wet,smoothstep(.06,1.08,depth),pool.r,1.-daylightAt(w,n)));
}

// What stands at the horizon sinks away instead of vanishing.
fn horizonFade(inst:PropInst)->f32{return 1.-smoothstep(240.,282.,distance(frame.eye.xz,inst.posKind.xz));}
fn propTransform(v:Vertex,inst:PropInst,isLeaf:bool)->vec3f{
 let local=vec3f(v.p.xyz)/1024.;
 let kind=inst.posKind.w;
 let isArch=kind>RING;
 let horizonScale=select(horizonFade(inst),1.,isArch);
 var s=local*inst.scaleSeed.xyz*horizonScale;
 // The hoop and the pier recede about one common pivot.
 if(kind==RING){s.y+=inst.rotEnv.w*horizonScale;}

 let isTree=kind>=OAK && kind<=BIRCH;
 if(isTree && !isLeaf && inst.rotEnv.w>.01){
  let trunkFit=clamp(inst.rotEnv.w/max(.04,inst.scaleSeed.x*.095),.22,1.18);
  let nearBase=1.-smoothstep(.16,.36,local.y);
  let root=select(0.,1.-smoothstep(.01,.14,local.y),kind==OAK);
  let boost=mix(1.,trunkFit,nearBase)*(1.+root*.48);
  s.x*=boost;
  s.z*=boost;
 }

 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 var rot=vec3f(c*s.x-sn*s.z,s.y,sn*s.x+c*s.z);

 if(kind==VIGIL&&v.p.w>=25){
  let tip=saturate(local.y*4.-1.1);
  let t=frame.time*run.moves;
  rot.x+=tip*(.08*sin(t*6.+local.y*18.)+.11*frame.gale)*run.moves;
  rot.y+=tip*.079*sin(t*8.+local.y*7.)*run.moves;
 }
 // Subtle organic trunk lean variation per tree instance so silhouettes never look stamped!
 if(isTree){
  let leanAmt=(inst.scaleSeed.w-.5)*.10*max(0.,local.y)*inst.scaleSeed.y;
  rot.x+=c*leanAmt;
  rot.z+=sn*leanAmt;
 }

 // Coherent wind sway on reaching tree branches, foliage sprays and architectural cloth ribbons!
 let swayWeight=max(0.,v.n.w);
 if(isTree && swayWeight>.001 && run.moves>0.){
  let g=breeze(inst.posKind.xz+rot.xz*.35,.18+.16*swayWeight);
  let flutter=sin(frame.time*3.1+inst.scaleSeed.w*19.+rot.x*1.7+rot.z*1.3)*.035*frame.gale;
  let bendAmt=(.055*frame.gale+g*.25+flutter)*swayWeight*inst.scaleSeed.y*.31;
  rot.x+=frame.wind.x*bendAmt;
  rot.z+=frame.wind.y*bendAmt;
  rot.y+=abs(flutter)*swayWeight*.12;
 }else if(isArch && swayWeight>.001 && run.moves>0.){
  let g=breeze(inst.posKind.xz+rot.xz*.35,.10+.12*swayWeight);
  let wave=sin(frame.time*4.2+inst.scaleSeed.w*17.+rot.y*2.4+rot.x*1.9);
  let ripple=sin(frame.time*7.1+inst.scaleSeed.w*9.-rot.z*2.7)*.4;
  let lift=(.05+.15*frame.gale+.20*g)*(wave+ripple)*swayWeight;
  var swayXZ=vec2f(
   frame.wind.x*(.04+.12*g)*swayWeight+frame.wind.y*lift*.42,
   frame.wind.y*(.04+.12*g)*swayWeight-frame.wind.x*lift*.42
  );
  // Keep architectural cloth from blowing inward into its supporting masonry wall.
  let outLocal=select(vec2f(0.,sign(local.z)),vec2f(sign(local.x),0.),abs(local.x)>=abs(local.z));
  let outW=vec2f(c*outLocal.x-sn*outLocal.y,sn*outLocal.x+c*outLocal.y);
  swayXZ-=outW*min(0.,dot(swayXZ,outW));
  rot.x+=swayXZ.x;
  rot.z+=swayXZ.y;
  rot.y+=lift*.24;
 }
 return inst.posKind.xyz+rot;
}

fn propNormal(v:Vertex,inst:PropInst)->vec3f{
 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 let n=normalize(v.n.xyz/inst.scaleSeed.xyz);
 return normalize(vec3f(c*n.x-sn*n.z,n.y,sn*n.x+c*n.z));
}

// Leaves right before the lens bend out of the line from it to him. Their shadows stay.
fn parted(w:vec3f)->vec3f{
 let d=frame.hero+vec3f(0.,1.05,0.)-frame.eye;let far=max(length(d),.1);
 let t=dot(w-frame.eye,d)/far;let off=w-frame.eye-d*t/far;let l=length(off);
 if(l>=1.45 || t>far || t<-2.){return w;}
 return w+off*((1.45-l)/max(l,.05))*.9*(1.-smoothstep(.45*far,.9*far,t))*smoothstep(-2.,-.6,t);
}

@vertex fn propDepth(v:Vertex,inst:PropInst)->@invariant @builtin(position) vec4f{
 return frame.viewProj*vec4f(propTransform(v,inst,false),1.);
}

fn propVertex(v:Vertex,inst:PropInst,isLeaf:bool,env:f32,kind:f32)->PropVertex{
 var w=propTransform(v,inst,isLeaf);
 if(isLeaf){w=parted(w);}
 return PropVertex(frame.viewProj*vec4f(w,1.),w,propNormal(v,inst),v.uv,v.colour.r*1.25,env,kind,vec2f(inst.scaleSeed.w,f32(v.p.w)),vec2f(9.));
}

@vertex fn trunk(v:Vertex,inst:PropInst)->PropVertex{return standing(v,inst);}
@vertex fn propSolid(v:Vertex,inst:PropInst)->PropVertex{
 var vertex=standing(v,inst);
 if(blocks(inst.posKind,inst.scaleSeed.x)){vertex.pos=vec4f(0.,0.,-1.,1.);}
 return vertex;
}
fn standing(v:Vertex,inst:PropInst)->PropVertex{
 let kind=inst.posKind.w;
 // The back of a wall is a room. Walls alone are one storey high and this thin, and wider than a post.
 let inside=kind==BUILT&&v.n.z<-.5&&abs(inst.scaleSeed.y-3.4)<.01&&inst.scaleSeed.z<.65&&inst.scaleSeed.x>1.;
 let weather=select(clamp(inst.rotEnv.z,-1.,1.),0.,inside);
 let env=select(inst.rotEnv.z,floor(saturate(inst.rotEnv.w)*255.+.5)*4.+2.+weather,kind>RING);
 var uv=v.uv;
 if(kind>=BUTTRESS){
  // The quarry packs the dip in UV. Undo the tilt before scaling to metres.
  let p=vec3f(v.p.xyz)/1024.;
  let s=p*inst.scaleSeed.xyz;
  uv=vec2f(s.x-.72*s.z,(p.y-dot(p.xz,v.uv-.5))*inst.scaleSeed.y)+inst.scaleSeed.w*7.;
 }
 var vertex=propVertex(v,inst,false,env,select(kind,0.,kind==BLOCK&&inst.rotEnv.w==1.));
 if(kind==BUILT){
  vertex.build=vec2f(select(9.,f32(v.p.x)/1024.*inst.scaleSeed.x,inst.rotEnv.w<.95),inst.scaleSeed.y);
  // Along and across the street, whichever way round the tile was laid.
  let way=inst.rotEnv.xy*select(-1.,1.,inst.rotEnv.x+.01*inst.rotEnv.y>0.);
  uv=vec2f(way.x*vertex.w.x+way.y*vertex.w.z,way.x*vertex.w.z-way.y*vertex.w.x);
 }
 vertex.uv=uv;
 return vertex;
}

@vertex fn propLeaf(v:Vertex,inst:PropInst)->PropVertex{
 return propVertex(v,inst,true,inst.rotEnv.z,inst.posKind.w);
}

@vertex fn propSolidShade(v:Vertex,inst:PropInst)->@builtin(position) vec4f{
 return frame.lightVP*vec4f(propTransform(v,inst,false),1.);
}

@vertex fn propLeafShade(v:Vertex,inst:PropInst)->Shade{
 return Shade(frame.lightVP*vec4f(propTransform(v,inst,true),1.),v.uv);
}

// The extra bit belongs to stone, not a screen-space radius: no grass,
// travelling leaves, cloth, heroes or water can ever catch the reclaim fire.
// What the kit's masks ask for that is no plain material.
const SHINGLE=20.;const PLASTER=21.;const WINDOW=22.;const BRAZIER=23.;const RUNE=24.;const FIRE=25.;const CORE=26.;const FLAGS=27.;
// Wood between the lens and the fight is torn open along the strokes of a dry brush.
fn opens(w:vec3f)->bool{
 let way=max(between(w),1.-smoothstep(.5,1.3,distance(w,frame.eye)));
 let q=vec2f(w.x+.51*w.z,w.y-.36*w.x-.63*w.z);
 return way>.01&&.7*noise4(q*vec2f(2.1,5.3)).r+.3*noise4(q*11.).g<1.25*way-.12;
}
// Trunks alone may open: a program that can bearing a point away draws all that is hidden as well.
@fragment fn trunkPaint(i:PropVertex)->Sheet{
 if(opens(i.w)){discard;}
 return rooted(propSurface(i),i);
}
@fragment fn propPaint(i:PropVertex)->Sheet{
 var sheet=rooted(propSurface(i),i);
 if(i.kind==BUILT){sheet=bootPrint(i.w,normalize(i.n),sheet,0.);}
 let tag=round(i.extra.y);
 if(i.kind>=ARCADE&&i.kind<=VIGIL&&(tag<=MOSSY||tag==RUNE)){
  sheet.detail.g+=KEPT/64.;
 }
 return sheet;
}
@group(1) @binding(5) var soilMap:texture_2d<f32>;
// What the ground leaves on the foot of whatever stands there: dust of the paving, earth, moss or drifted snow. By the
// same numbers and the same noise as the ground itself, so the two always agree.
fn soilDye(p:vec2f,cover:vec3f,moss:f32)->vec3f{
 let broad=noise4(p*.21);
 let fine=noise4(p*1.3);
 let paved=cover.z>.18;
 if(cover.y+.3*(broad.r-.5)+.12*(fine.g-.5)>.36){return vec3f(.76,.82,.89);}
 if(cover.x+.6*(broad.g-.5)< -1.2&&!paved){return vec3f(.14,.19,.24);}
 let earth=mix(vec3f(.42,.31,.17),frame.look.sand[0].rgb*vec3f(1.2,1.1,.8),fine.b);
 let green=mix(frame.look.moss[0].rgb*vec3f(1.,.93,.6),frame.look.grass[0].rgb*vec3f(1.1,1.,.7),fine.r);
 return mix(earth,green,smoothstep(.36,.62,select(.62+.5*(broad.b-.5),.28+.3*moss+.7*(broad.b-.3),paved)+.3*(fine.g-.5)));
}
// Everything grows out of what it stands on: its lowest part is darker and stained by the ground, up to a torn edge.
fn rooted(base:Sheet,i:PropVertex)->Sheet{
 let d=base.metres;
 var weather=i.snow;
 if(i.kind>RING){weather-=floor(i.snow*.25)*4.+2.;}
 if(d>94.||(i.kind==BUILT&&abs(weather)<.01)||round(i.extra.y)==FLAGS||any(base.colour.rgb>vec3f(0.))){return base;}
 let n=base.marks.xyz*2.-1.;
 // The ground before it, not the one inside it.
 let p=i.w.xz+.4*n.xz;
 let at=(p-frame.soil.xz)/(2.*frame.soil.w)+.5+.5*.8/(2.*frame.soil.w);
 let cover=textureSampleLevel(soilMap,edgeSampler,at,0.);
 let h=i.w.y-frame.soil.y-cover.x;
 if(h>1.5){return base;}
 let broad=noise4(p*.47+3.1);
 let level=smoothstep(.35,.8,n.y);
 // Along a wall by its height, whichever way it runs, and over a top by the ground plan.
 let face=select(vec2f(p.x+select(p.y,-p.y,n.x*n.z>.2),i.w.y),p,n.y>.6);
 let fine=noise4(face*vec2f(2.9,3.8)+broad.rg);
 let trodden=max(smoothstep(.72,.95,cover.w),1.-smoothstep(1.,1.7,abs(i.build.x)));
 var reach=.17+min(.24+1.3*broad.g*broad.g+.42*(1.-smoothstep(.3,.66,i.shade)),.72)*(1.-.7*trodden)*(1.-.8*level);
 // A kerb is not all moss.
 reach=min(reach,.42*i.build.y)*(1.-smoothstep(66.,94.,d));
 let grit=noise4(face*vec2f(9.,5.)+fine.rg);
 let flake=noise4(face*vec2f(31.,19.));
 let up=h+min(1.,2.4*reach)*(.3*(fine.r-.5)+.28*(grit.r-.5)+.16*(flake.g-.5));
 let soft=.012+.0012*d;
 let low=1.-smoothstep(-soft,soft,up-reach*.52);
 let high=1.-smoothstep(-soft,soft,up-reach);
 let amount=.5*high+.34*low;
 if(amount<=0.){return base;}
 var sheet=base;
 // More strokes of the pen, never a black patch.
 sheet.detail.r=max(base.detail.r,min(base.detail.r+.16*high+.14*low,.72));
 let dye=soilDye(p,cover.yzw,saturate(-weather));
 let m=round(base.detail.g*64.);
 if(m>SHALLOWS){
  let own=unpack4x8unorm(base.dye);
  sheet.dye=pack4x8unorm(vec4f(mix(own.rgb,dye,amount),own.a));
 }else{sheet.dye=pack4x8unorm(vec4f(dye,amount));}
 return sheet;
}
fn emissive(base:Sheet,dye:vec3f,glow:vec3f)->Sheet{
 var sheet=dyed(base,vec4f(dye,1.));
 sheet.colour=vec4f(glow,0.);
 return sheet;
}
fn propSurface(i:PropVertex)->Sheet{
 let w=i.w;
 let n=normalize(i.n)*sign(dot(i.n,frame.eye-w));
 if(i.kind>RING){
  if(i.kind>=BUTTRESS){
   let d=distance(frame.eye,w);
   return outcrop(w,n,d,saturate(i.snow-2.),i.uv,round(i.extra.y),saturate(i.shade));
  }
  let tag=round(i.extra.y);
  let litBucket=floor(i.snow*.25);
  let lit=litBucket/255.;
  // Over 0 the snow on it, under 0 the moss.
  let weather=i.snow-litBucket*4.-2.;
  let snow=saturate(weather);
  let seed=i.extra.x;
  let ao=saturate(i.shade);
  let dusk=smoothstep(.22,.95,frame.night);
  let sunset=sunsetAmount();
  let here=saturate(frame.style);
  let baseShade=max(saturate(.429-.57*dot(n,frame.sun)-.16*n.y),shadowAt(w,n)*.69);
  let shade=saturate(max(baseShade,(1.-ao)*.62));
  let frost=snow*smoothstep(.42,.74,n.y+.18*(paperNoise(w.xz*1.9)-.5));

  if(tag==FIRE||tag==CORE){
   let core=tag==CORE;
   let hot=smoothstep(.19,.62,dot(n,normalize(frame.eye-w)));
   let fire=select(mix(vec3f(.94,.104,.01),vec3f(1.,.468,.012),hot),vec3f(1.,.897,.361),core);
   return emissive(sketch(w,n,0.,FLAME,0.,.39),fire,fire*here*(.08+.07*lit));
  }
  // Lantern brazier ember & flame core (charcoal unlit -> glowing amber + dusk bloom on lit).
  if(tag==BRAZIER){
   if(lit>.05){
    let flicker=.92+.08*sin(frame.time*7.3+seed*29.+w.y*5.)*run.moves;
    let glowBoost=(.72+1.25*max(dusk,sunset*.75))*lit*flicker*here;
    return emissive(sketch(w,n,.02,FLAME,0.,.48),mix(vec3f(1.,.74,.22),vec3f(1.,.88,.44),dusk),vec3f(1.08,.66,.16)*glowBoost);
   }
   return sketch(w,n,max(shade,.74),IRON,0.,.85);
  }

  // Carved shrine rune diamonds & spirals (deep stone groove unlit -> radiant sacred rune on lit).
  if(tag==RUNE){
   if(lit>.05){
    let pulse=.52+.26*sin(frame.time*2.6+w.y*1.4+seed*11.)*run.moves;
    let runeCol=mix(vec3f(.98,.48,.10),vec3f(1.,.84,.30),pulse);
    let glowBoost=(.58+1.05*max(dusk,sunset*.7))*lit*here;
    return wall(emissive(sketch(w,n,.05,FLAME,.18,.82),runeCol,vec3f(1.04,.60,.14)*glowBoost),n);
   }
   return wall(dyed(sketch(w,n,max(shade,.58),DYED,.52,.92),vec4f(.31,.29,.28,1.)),n);
  }

  // Chalet & watchtower windows (dark twilight slate unlit -> cozy glowing amber on lit).
  if(tag==WINDOW){
   if(lit>.05){
    let glowBoost=(.48+.92*max(dusk,sunset*.65))*lit*here;
    return wall(emissive(sketch(w,n,.06,DYED,0.,.72),mix(vec3f(.98,.74,.28),vec3f(1.,.86,.46),dusk),vec3f(1.02,.64,.18)*glowBoost),n);
   }
   return wall(dyed(sketch(w,n,max(shade,.44),DYED,.18,.88),vec4f(.19,.24,.31,1.)),n);
  }

  // Steep muted alpine shingled roofs (per-instance tone + world-registered shingle ink + snow).
  if(tag==SHINGLE){
   // A steep roof sheds its snow; on the others it lies whole but for where a warm chimney or the wind has bared it.
   let laid=n.y+.34*(smoothN(vec2f(w.x-w.z,w.y*.6)*.31)-.5)+.1*(smoothN(w.xz*1.7)-.5);
   if(snow>.3&&laid>.57){return sketch(w,n,shade*.52,WHITE,0.,.74);}
   let v=fract(seed*3.71);
   var roofCol=mix(vec3f(.34,.39,.46),vec3f(.48,.36,.28),smoothstep(.15,.55,v));
   roofCol=mix(roofCol,vec3f(.41,.35,.38),smoothstep(.55,.80,v));
   roofCol=mix(roofCol,vec3f(.52,.35,.28),smoothstep(.80,1.,v));
   roofCol=mix(roofCol,vec3f(.23,.31,.13),smoothstep(.38,.52,smoothN(w.xz*.9+w.y*.4)+.2*paperNoise(w.xz*3.)-.2+.3*saturate(-weather))*saturate(-weather));
   let rp=vec2f(w.x+w.z,w.y*2.4);
   let dx=length(fwidth(rp));
   let row=fract(rp.y+.06*paperNoise(rp*1.4));
   let col=fract(rp.x*1.55+.5*floor(rp.y));
   let course=(1.-smoothstep(.0,.035+dx*1.4,min(row,1.-row)))*.62;
   let tab=(1.-smoothstep(.0,.028+dx*1.1,min(col,1.-col)))*.38;
   let ink=max(course,tab)*(1.-smoothstep(.08,.28,dx));
   return dyed(sketch(w,n,shade,DYED,ink,.92),vec4f(roofCol,1.));
  }

  // Weathered warm lime plaster infill panels (chalet half-timber).
  if(i.kind==BUILT && tag==30.){return dyed(sketch(w,n,shade,DYED,.1,.86),vec4f(.74,.32,.16,1.));}
  if(tag==PLASTER){
   let plaster=mix(vec3f(.88,.81,.69),vec3f(.81,.73,.60),fract(seed*4.13));
   let stain=paperNoise(w.xz*2.1+w.y*1.7);
   return wall(dyed(sketch(w,n,saturate(shade*.88+.08*(stain-.5)),DYED,0.,.86),vec4f(plaster,1.)),n);
  }

  // Bright vermilion cloth wraps, banners & fluttering ribbons.
  // What people wove for a house comes out of other vats as well.
  if(tag==VERMILION&&i.kind==BUILT){
   let vat=fract(seed*7.31);
   if(vat>.5){
    let dye=select(select(vec3f(.2,.3,.44),vec3f(.29,.38,.22),vat>.68),vec3f(.68,.5,.2),vat>.86);
    return dyed(sketch(w,n,baseShade*.85,DYED,0.,.92),vec4f(dye*(1.-.45*shade),1.));
   }
  }
  if(tag==VERMILION||tag==AMBER){return sketch(w,n,baseShade*.85,tag,0.,.92);}

  if(tag==FLAGS){
   let stone=flagstones(i.uv,distance(frame.eye,w));
   let drift=smoothN(w.xz*.37)+.16*paperNoise(w.xz*1.7);
   if(snow>.3&&drift>.66){return sketch(w,n,shade*.52,WHITE,0.,.74);}
   let moss=saturate(-weather)*smoothstep(.55,.62,drift);
   let wear=saturate(shade+.24*stone.tone+.1*(drift-.5));
   if(moss>.5){return sketch(w,n,wear,MOSSY,stone.joint,1.);}
   if(snow>.3){return dyed(sketch(w,n,wear,DYED,stone.joint,1.),vec4f(vec3f(.6,.62,.61)+.12*stone.tone,1.));}
   return sketch(w,n,wear,select(ASHLAR,TRIM,stone.worn>.6),stone.joint,1.);
  }

  // 3D folded ivy leaves.
  if(tag==LEAF){return sketch(w,n,shade*.82,LEAF,0.,.78);}

  // Dark weathered timber & lighter cedar trim.
  if(tag==TIMBER||tag==LATH){
   var sheet=hewn(w,n,tag,shade,.92);
   sheet.detail.r=select(.34+.66*shade,.24+.76*shade,tag==LATH);
   return wall(sheet,n);
  }

  // Hammered bronze/iron fittings or deep shadow recesses.
  if(tag==BRONZE||tag==IRON){return wall(sketch(w,n,select(shade,max(shade,.68),tag==IRON),tag,0.,.88),n);}

  if(i.kind==VIGIL){
   // Carved folds and chisel ridges, not masonry bond lines across a face.
   return wall(sketch(w,n,saturate(shade+.27*(1.-ao)),select(RECESS,TRIM,tag==ASHLAR),0.,1.),n);
  }
  // Varied weathered limestone ashlar (tags 1, 2, 3) & mossy stone base (tag 4).
  let m=select(clamp(tag,ASHLAR,MOSSY),WHITE,frost>.54);
  var sheet=hewn(w,n,m,select(shade,shade*.52,m==WHITE),1.);
  if(m==MOSSY){sheet.detail.r*=.91;}
  // Subtle warm local lantern firelight bounce on the stone brazier & hood when lit!
  if(i.kind==LANTERN && lit>.05){
   let bounce=(.16+.52*max(dusk,sunset*.6))*lit*here*(.35+.65*saturate(.5-n.y*.5));
   sheet.colour=vec4f(vec3f(.85,.48,.12)*bounce,0.);
  }
  return wall(sheet,n);
 }

 let tree=i.kind>=OAK&&i.kind<=BIRCH;
 var m=select(max(ASHLAR,round(i.extra.y)),TIMBER,tree);
 if(i.kind==OAK){m=select(LATH,LEAF,i.extra.y==LEAF);}
 if(i.kind==BIRCH){m=SILVER;}
 if(i.kind==RING){m=BRONZE;}
 let shade=max(formShade(n),shadowAt(w,n)*.74);
 var sheet=hewn(w,n,m,shade,1.);
 if(m==MOSSY){sheet.detail.r*=.91;}
 if(m==TIMBER){sheet.detail.r=.37+.63*shade;}
 if(m==LEAF){sheet.detail.r*=.67;sheet.detail.a=.61;}
 if(m==LATH){
  let st=i.uv*vec2f(1.,10.);
  var p=vec2f(st.x*40.+1.02*sin(st.y*2.+st.x*43.)+.35*sin(st.y*5.7+st.x*84.)+.11*sin(st.y*11.),st.y);
  p.x+=.145*(paperNoise(vec2f(p.x*1.5,p.y*4.))-.5);
  let mark=abs(fract(p.x)-.5);
  let width=min(.17,fwidth(p.x));
  sheet.detail.b=(1.-smoothstep(.007,.042+width,mark))*smoothstep(.28,.65,smoothN(vec2f(floor(p.x),p.y*2.7)))*.74;
  sheet.detail.r=.11+.77*shade+.18*sin(p.x*1.77);
 }
 if(i.kind==ARCH||i.kind==BLOCK){return wall(sheet,n);}
 return sheet;
}
fn foliage(w:vec3f,n:vec3f,species:f32,snow:f32)->Sheet{
 // Chip the silhouette with clusters of leaves cut into the volume, each facet in its own plane: seen through one for
 // all, those edge-on to it smear.
 let face=flatFace(w);
 let lean=abs(face);
 let flat=select(select(w.xy,w.zy,lean.x>lean.z),w.xz,lean.y>max(lean.x,lean.z)*1.3);
 let q=vec2f(flat.x+.21*flat.y,flat.y-.36*flat.x);
 let leaf=noise4(q*5.7);
 let sprays=noise4(q*16.1+leaf.xy*.74);
 let brushUV=fract(q*vec2f(1.05,1.56)+.18*leaf.rg);
 let dab=textureSampleLevel(strokes,brush,(vec2f(2.,0.)+brushUV)*.25,clamp(log2(distance(w,frame.eye)*.14),0.,5.));
 let pressure=leaf.g+.73*sprays.r+.39*sprays.b+.49*dab.a;
 let edge=abs(dot(n,normalize(frame.eye-w)));
 let range=distance(w,frame.eye);
 if(range<.9||pressure+.92*edge<1.465+1.9*between(w)){discard;}
 let plane=normalize(mix(n,face,.24));
 let marks=floor(5.*(leaf.r+.69*sprays.g-.38*dab.a))/5.-.54;
 let shade=saturate(.21+.71*(1.-daylightAt(w,plane))+.74*marks-.14*plane.y);
 return sketch(w,plane,shade,select(species,WHITE,snow>.55&&plane.y>.45),.36*smoothstep(1.75,2.,pressure),.64);
}
@fragment fn propFoliage(i:PropVertex)->Sheet{
 return foliage(i.w,normalize(i.n),select(LEAF,NEEDLE,i.kind==PINE),i.snow);
}

fn heelTrail(root:vec3f)->vec2f{
 var push=vec2f(0.);
 if(distance(root.xz,frame.hero.xz)>11.){return push;}
 for(var bits=heelsAt(root.xz);bits!=0u;bits&=bits-1u){
  let j=firstTrailingBit(bits);
  let step=run.heels[j].at;
  let age=frame.time-step.w;
  if(step.w<=0. || age<0. || age>6. || abs(step.z-root.y)>.65){continue;}
  let delta=root.xz-step.xy;
  let r2=dot(delta,delta);
  if(r2>.72){continue;}
  let dist=max(.06,sqrt(r2));
  let env=(1.-smoothstep(.02,.72,r2))*(1.-smoothstep(.15,6.,age));
  let side=vec2f(-run.heels[j].push.y,run.heels[j].push.x);
  push+=(side*sign(dot(delta,side))*.78+delta/dist*.32)*env;
 }
 return push;
}

// World-space 2D hash free of regular lattice row periodicity (eliminates striped tilled rows!).
fn hash22(p:vec2f)->vec2f{
 let h=vec2f(dot(p,vec2f(127.1,311.7)),dot(p,vec2f(269.5,183.3)));
 return fract(sin(h)*43758.5453);
}

// Each patch owns two jittered fans. Interpolate the actual two bed
// triangles rather than extending a tangent plane across the riverbank.
@group(2) @binding(0) var<storage, read> plots:array<Plot>;
@vertex fn blade(@location(0) index:u32,@builtin(vertex_index) id:u32)->CountryVertex{
 let i=plots[index];
 let blankBlade=CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.,0.);

 let bladeIdx=id/12u;
 let vIdx=id%12u;
 let fanIdx=bladeIdx/3u;
 let fanPos=f32(bladeIdx%3u)-1.;
 let clip=frame.viewProj*vec4f(i.p.xyz,1.);
 if(clip.w< -4. || abs(clip.x)>clip.w+4.*(1.+abs(frame.viewProj[0].x)+abs(frame.viewProj[2].x)) || abs(clip.y)>clip.w+12.){return blankBlade;}
 let tileDist=distance(frame.eye.xz,i.p.xz);
 // A persistent root sublattice survives both tessellation changes.
 // Stagger the other fans by world key, not camera angle or tile.
 let cellId=floor(i.p.xz*1.25+.5);
 let tier=abs(cellId)%vec2f(4.);
 let step2=all(tier%vec2f(2.)==vec2f(0.));
 let step4=all(tier==vec2f(0.));
 let farReach=select(select(54.,114.,step2),268.,step4);
 let bandMax=select(select(select(farReach,52.,bladeIdx>=1u),28.,bladeIdx>=2u),16.,bladeIdx>=4u);
 if(tileDist>=bandMax){return blankBlade;}
 let thinning=hash22(cellId+.89).x;
 let bandFade=1.-smoothstep(bandMax*(.62+.19*thinning),bandMax,tileDist);
 let tuftHash=hash22(cellId+vec2f(8.7,3.8)*f32(fanIdx)+.5);
 let bladeHash=hash22(cellId+vec2f(11.13,23.47)*f32(bladeIdx)+2.4);
 let centre=vec2f(.24+.52*f32(fanIdx),.5)+(tuftHash-.5)*vec2f(.51,.81);
 let offset=clamp(centre+(bladeHash-.5)*.49+vec2f(fanPos*.17,0.),vec2f(.01),vec2f(.99));
 let dy=dot(i.cell.xyz,vec3f(max(0.,offset.x-offset.y),max(0.,offset.y-offset.x),min(offset.x,offset.y)));
 // Persistent grove roots are the actual shared vertices. Neither the
 // placement nor the choice of species moves when a finer patch arrives.
 let anchor=step4&&bladeIdx==0u;
 let broad=smoothstep(30.,59.,tileDist);
 let root=i.p.xyz+vec3f(offset.x*.8,dy,offset.y*.8)*select(1.-broad,0.,anchor)+vec3f(0.,(i.b.x-i.p.y)*terrainMorph(i)-.044,0.);
 let patchNoise=noise4(root.xz*.42+vec2f(2.1,5.7));
 let clump=patchNoise.r*.72+tuftHash.y*.28;
 let slope=length(i.a.xy);
 let aboveWater=root.y-i.b.z;
 let isReed=aboveWater>-.14 && aboveWater<.33 && slope<.84 && i.b.w<.14 && patchNoise.b>frame.look.luck.x;
 let camDist=distance(root,frame.eye);

 let onTrail=trackWear(root.xz)*smoothstep(-.45,.16,-i.a.z)*(1.-smoothstep(.19,.42,slope));
 let meadow=smoothstep(.10,.38,aboveWater)*(1.-smoothstep(.56,1.01,slope))*(1.-onTrail*.84)*frame.look.growth.x;
 // Short, broad ferns in the rock joints beside fast water. Use the
 // actual supporting triangle, not just the averaged bank gradient.
 let riseAlong=select(vec2f(i.cell.z-i.cell.y,i.cell.y),vec2f(i.cell.x,i.cell.z-i.cell.x),offset.x>offset.y);
 let shelf=smoothstep(.34,.72,slope)*(1.-smoothstep(1.63,2.78,length(riseAlong)));
 let damp=1.-smoothstep(1.8,5.,aboveWater);
 let fern=(1.-smoothstep(.12,.62,i.b.w))*shelf*damp*smoothstep(.02,.25,aboveWater)*smoothstep(.26,.55,clump)*(1.12+.56*patchNoise.b)*frame.look.growth.y;
 let allow=select(max(fern,meadow),1.,isReed)*(1.-smoothstep(.08,.42,i.a.w))*bandFade;
 if(allow<.08){return blankBlade;}
 let isFlower=!isReed && fern<.22 && bladeIdx==0u && patchNoise.g>frame.look.luck.y && tileDist<20. && tuftHash.x>.57;
 let mass=.28+.35*smoothstep(.09,.87,clump);
 // Fold near stems along the boot sightline instead of triggering
 // the solid-colour occlusion silhouette on the lower legs.
 let ray=frame.eye-frame.hero;
 let along=saturate(dot(root.xz-frame.hero.xz,ray.xz)/max(.01,dot(ray.xz,ray.xz)));
 let toBoot=distance(root,frame.hero+along*ray);
 let clear=mix(.09,1.,smoothstep(.30,1.04,toBoot));
 let H=clear*select(mass*(.62+.54*bladeHash.y),.52+.37*bladeHash.y,isReed)*allow*select(1.,1.16,isFlower);
 let windDir=frame.wind;
 let yaw=sin(47.91*i.p.x+i.p.z*32.44)*1.28+f32(bladeIdx%2u)*1.57;
 let bladeSide=vec2f(cos(yaw),-sin(yaw));
 let g=breeze(root.xz,.035+.085*H);
 var bootPush=vec2f(0.);
 if(tileDist<14.){bootPush=bend(root,H)+heelTrail(root);}
 let fan=fanPos*.23+(tuftHash.x-.5)*.37;
 // Fan the gust across the page, keeping the tips above the fold
 // when the approaching wave bends straight into the lens.
 let across=bladeSide*dot(bladeSide,windDir);
 let gustLean=across+(windDir-across)*.53;
 let windLean=gustLean*(.19*frame.gale+g*1.38)*select(1.-.43*fern,.51,isReed)+bladeSide*(fan+.86*(patchNoise.b-.41))+bootPush;
 let hillNorm=normalize(vec3f(i.a.x,1.,i.a.y));
 let tipNorm=normalize(vec3f(i.a.x+windDir.x*g*.19,1.23,i.a.y+windDir.y*g*.19));
 let shrub=step2&&thinning>frame.look.luck.z&&clump>.37&&meadow>.24&&!isReed;
 let t=array<f32,12>(0.,0.,.49,0.,.49,.49,.49,.49,1.,.49,1.,1.)[vIdx];
 let signX=array<f32,6>(-1.,1.,-1.,1.,1.,-1.)[vIdx%6u];
 if(shrub){
  // Separate low bushes into uneven masses on the supporting slope.
  // The other five fans surround the first; no camera-facing X.
  let angle=47.91*i.p.x+i.p.z*32.44+f32(bladeIdx)*2.4;
  let heading=sin(angle)*.71;
  let normal=vec3f(sin(heading),0.,cos(heading));
  let scale=select(.73+.16*cos(angle),1.,bladeIdx==0u);
  let height=(.63+tuftHash.x*.59)*scale*bandFade;
  let span=select(.51,.68,bladeIdx==0u);
  // Bow across the crown, not along its height. Stagger each outer
  // spray and tilt it toward the light to give the clump depth side-on.
  let u=t-.5;
  let lift=signX*.5+.5;
  let arc=2.*span*(.092-.45*pow(abs(u),1.75));
  let shrug=.32*sin(angle*1.7);
  let shift=(vec2f(normal.z,-normal.x)*2.*u*span+normal.xz*(arc+shrug*lift)+windDir*g*.06*lift)*height;
  let base=.405;
  let slopeDrop=dot(i.a.xy,shift)*(1.-lift);
  let at=root+vec3f(shift.x,(lift-base)*height-slopeDrop,shift.y);
  let tile=floor(4.*bladeHash.x);
  return CountryVertex(frame.viewProj*vec4f(at,1.),at,normal,vec4f(u*2.,tile,base,lift),11.,1.);
 }
 if(isReed&&bladeIdx%3u==0u){
  // The head is a russet spindle above a long reed, not a cutout.
  let height=select(t*.81/.49,.81+.19*(t-.49)/.51,t>.49);
  let girth=select(.009,select(.026,.01,t>.95),t>.45);
  let offset=bladeSide*signX*girth+windLean*H*.46*height*height;
  let tip=root+vec3f(offset.x,height*H*1.52,offset.y);
  return CountryVertex(frame.viewProj*vec4f(tip,1.),tip,hillNorm,vec4f(0.,0.,0.,height),13.,daylightAt(tip,hillNorm));
 }
 if(isFlower){
  if(vIdx>=9u){return blankBlade;}
  let tip=root+vec3f(windLean.x*H*.56,H*.92,windLean.y*H*.56);
  let petalR=min(.044,max(.016,camDist*.013))*allow;
  var posW=root;
  var petalT=0.;
  if(vIdx<3u){
   let st=select(0.,1.,vIdx==2u);
   let sSign=select(select(-1.,1.,vIdx==1u),0.,vIdx==2u);
   posW=mix(root,tip,st)+vec3f(bladeSide.x*sSign*.008,0.,bladeSide.y*sSign*.008);
   petalT=st*.45;
  }else{
   let tri=select(0.,1.,vIdx>=6u);
   let corner=f32((vIdx-3u)%3u);
   let ang=corner*2.094395+tri*1.047198+tuftHash.x*6.283;
   let lift=select(.008,.018,tri>.5)+sin(ang*2.)*.006;
   posW=tip+vec3f(cos(ang)*petalR,lift,sin(ang)*petalR);
   petalT=1.;
  }
  let kind=select(8.,9.,tuftHash.y>.52);
  return CountryVertex(frame.viewProj*vec4f(posW,1.),posW,mix(hillNorm,tipNorm,petalT),vec4f(i.a.z,g,bladeHash.y,petalT),kind,daylightAt(posW,hillNorm));
 }

 let lod=smoothstep(9.,27.,tileDist);
 let side=select(.26+.21*bladeHash.x+.32*lod+.28*fern,.29,isReed);
 let spread=.69+.31*smoothstep(0.,.49,t);
 let width=H*side*signX*spread*(1.+.93*broad+.85*smoothstep(75.,132.,tileDist));
 let lean=windLean*(H*t*(.69+.31*t));
 let rise=H*t*(1.-t*(.3*g+.59*saturate(length(bootPush)))+.19*min(fern,1.)*signX*(tuftHash.y-.5));
 let point=root.xz+lean+bladeSide*width;
 let heel=abs(width)*.05*(1.-smoothstep(0.,.49,t));
 let w=vec3f(point.x,root.y+rise-dot(i.a.xy,bladeSide*width)*(1.-t)*(1.-saturate(fern))-heel,point.y);

 let kind=select(select(i.a.z,3.,fern>meadow),10.,isReed);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,mix(hillNorm,tipNorm,t),vec4f(signX,floor(bladeHash.y*16.),g,t),kind,daylightAt(w,mix(hillNorm,tipNorm,t)));
}

// Closed rings of uneven boughs, from a buried skirt to one shared tip.
// The same crown turns with the wind, never with the eye.
@vertex fn treeCrown(inst:PropInst,@builtin(vertex_index) id:u32)->CountryVertex{
 let row=id/12u;
 let side=id%12u;
 let t=f32(row)/12.;
 let root=inst.posKind.xyz;
 let spire=inst.posKind.w==NEEDLE;
 let seed=inst.rotEnv.z;
 let fade=1.-smoothstep(222.,268.,distance(root.xz,frame.eye.xz));
 let size=inst.scaleSeed.xyz*fade;
 let shake=hash22(vec2f(f32(side)+seed,f32(row)+.5))-.5;
 let turn=f32(side)*.52359878+seed+t*.84+.19*shake.x;
 let axis=vec2f(cos(turn),sin(turn));
 let taper=array<f32,13>(.12,.11,.11,.83,.68,1.,.71,.86,.54,.59,.32,.28,0.)[row];
 let roundTop=array<f32,13>(.085,.08,.07,.07,.095,.64,.92,.78,1.,.82,.74,.48,0.)[row];
 let radius=select(roundTop,taper,spire)*(1.+.53*shake.y);
 let skirt=axis*size.xz*radius;
 let sway=frame.wind*breeze(root.xz,.17)*.055;
 let shift=skirt+(sway+vec2f(sin(seed),cos(seed))*.045)*t*t*size.y;
 let y=(t-.085+shake.x*.144*radius)*size.y-dot(inst.rotEnv.xy,skirt)*(1.-t);
 let w=root+vec3f(shift.x,y,shift.y);
 let n=normalize(vec3f(axis.x*(1.-t),.17+.59*t*t+.28*shake.x,axis.y*(1.-t)));
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,n,vec4f(t,seed,0.,0.),inst.posKind.w,1.);
}
@fragment fn canopy(i:CountryVertex)->Sheet{
 let n=normalize(i.n);
 let trunk=select(.34,.17,i.kind==NEEDLE);
 if(i.climate.x<trunk){
  let groove=noise4(i.w.xz*12.+i.w.y*vec2f(-.54,.7));
  return sketch(i.w,n,.32+.43*groove.r,LATH,.21*groove.g,.88);
 }
 return foliage(i.w,n,i.kind,0.);
}

@fragment fn tuft(i:CountryVertex)->Sheet{
 let t=i.climate.w;
 if(i.kind==13.){return sketch(i.w,i.n,.24+.46*(1.-i.light),select(GRASS,TIMBER,t>.81),0.,.78);}
 if(i.kind==8.||i.kind==9.){
  return sketch(i.w,i.n,.08,select(GRASS,PETAL,t>.7),.12,.56);
 }
 let tile=select(4.+i.climate.y%4.,6.,i.kind>9.5);
 let tex=cutout(tile,vec2f(.5+.5*i.climate.x,1.-t));
 if(tex.a<.27){discard;}
 let sh=saturate(.47*tex.r+(1.-i.light)*.63+.14*(1.-t)-.3*i.climate.z*t);
 return sketch(i.w,i.n,sh,select(GRASS,PETAL,tex.b>.54),max(tex.g,.95*(1.-tex.a))*(1.-.56*smoothstep(6.,24.,distance(i.w,frame.eye))),.56);
}

// Two frayed ties around the grapple plinth. Their anchor and hoop
// share the exact same instance transform, even at the horizon.
@vertex fn streamer(inst:PropInst,@builtin(vertex_index) vertex:u32)->CountryVertex{
 let corner=corners[vertex%6u];
 let cell=vertex/6u;
 let f=f32(cell/140u);
 let t=(f32(cell%28u)+corner.x)/28.;
 let a=(f32(cell/28u%5u)+corner.y)/5.;
 let time=frame.time*run.moves;
 let gust0=breeze(inst.posKind.xz,.08);
 let across=frame.wind;
 let side=vec2f(-across.y,across.x);
 let span=.24+t*(mix(1.074,.99,f)-.112*sin(3.14159*a)*pow(t,8.));
 let flap=gust0*t*(.118*sin(t*9.-time*3.8+1.1+inst.posKind.x)+.041*sin(t*13.-time*6.));
 let y=inst.rotEnv.w-.69-.11*t+.084*sin(7.*t)+.035*t*t+(a-.5)*mix(.174,.106,f)*(1.-.66*pow(t,4.))-f*t*.22+flap;
 let shift=span*across+side*(.143+.086*sin(3.14159*a)+.074*sin(8.*t+a)-f*.04+gust0*t*.16*sin(11.*t-time*4.));
 let w=inst.posKind.xyz+vec3f(shift.x,y,shift.y)*horizonFade(inst);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,vec3f(0.),vec4f(0.),0.,0.);
}
@fragment fn vermilion(i:CountryVertex)->Sheet{
 let n=flatFace(i.w);
 return sketch(i.w,n,formShade(n),VERMILION,0.,1.);
}

// Two tapered nib strokes and seven turning leaves travel down the same
// wind line. Sample the bed along it so it can climb out of a hollow.
@vertex fn guidingWind(@builtin(vertex_index) vertex:u32,@builtin(instance_index) index:u32)->CountryVertex{
 let corner=corners[vertex%6u]*vec2f(1.,2.)-vec2f(0.,1.);
 let u=(f32(vertex/6u)+corner.x)/36.;
 let lane=f32(index);
 let leaf=index>=2u;
 let time=frame.time*frame.guide.w;
 let pulse=fract(.21*time+.46);
 let phase=select(.47,pulse,frame.guide.w>.5);
 // The strands set out ahead of him: none crosses him or comes from where he stands.
 let front=phase*1.52-.26;
 let t=clamp(front+select((u-.5)*.49-lane*.09,(u-.5)*.021+.29*sin(lane*13.),leaf),0.,1.);
 let dist=select(3.4+t*(frame.guide.z-3.4),t*frame.guide.z,leaf);
 let dir=frame.guide.xy;
 let side=vec2f(-dir.y,dir.x);
 let tilt=lane*5.2+time*3.;
 let turn=t*6.1+lane*.64-time*1.24;
 let curve=sin(turn)*(.37+t*.72)+select(.84+.35*lane,1.21*sin(lane*3.94),leaf);
 let edge=sin(3.14159*u)*corner.y*smoothstep(0.,.09,t)*(1.-smoothstep(.85,1.,t));
 let width=edge*select((.013+.009*sin(u*15.+lane))*smoothstep(.3,.52,noise4(vec2f(u*23.+lane*7.,time*.05)).r),.071,leaf);
 let p=frame.hero.xz+dist*dir+side*(curve+width*sin(tilt));
 let level=dist/4.25;
 let k=min(3u,u32(level));
 let ground=array<f32,5>(0.,frame.windBed.x,frame.windBed.y,frame.windBed.z,frame.windBed.w);
 let bed=mix(ground[k],ground[k+1u],level-f32(k));
 let y=frame.hero.y+bed+1.09+.32*sin(turn*1.51)+select(.22*lane,.42*cos(lane*2.9),leaf)+width*select(1.,cos(tilt),leaf);
 let w=vec3f(p.x,y,p.y);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,vec3f(0.),vec4f(u,corner.y,0.,0.),lane,0.);
}
@fragment fn windStroke(i:CountryVertex)->Sheet{
 if(distance(i.w,frame.eye)<1.9){discard;}
 let leaf=i.kind>1.;
 let n=flatFace(i.w);
 let edge=smoothstep(.57,.98,abs(i.climate.y));
 let vein=1.-smoothstep(.04,.19,abs(i.climate.y));
 return sketch(i.w,n,select(.03,.24+.25*vein,leaf),select(WHITE,select(LEAF,SAND,i.kind>5.),leaf),edge*.32,select(.25,.65,leaf));
}

// The same timber can be cut at the same tick in two villages. Mix the
// saved position and piece number as integers, never the frame clock.
fn offcut(inst:PropInst,piece:u32)->vec4f{
 let site=(bitcast<u32>(inst.posKind.x)*73856093u) ^ (bitcast<u32>(inst.posKind.z)*19349663u);
 var h=site+u32(inst.rotEnv.z)*83492791u+piece*2654435761u;
 h=(h^(h>>16u))*2246822519u;
 h=(h^(h>>13u))*3266489917u;
 h=h^(h>>16u);
 return vec4f((vec4u(h)>>vec4u(0,8,16,24))&vec4u(255))/255.;
}

// A heel drags two broken lines, an edge ploughs a single furrow and a
// landing chips the paving outwards. The pale lip is wider in loose soil.
fn groundStroke(inst:PropInst,piece:u32,uv:vec2f,dice:vec4f)->CountryVertex{
 let skid=inst.scaleSeed.z== -3.;
 let impact=inst.scaleSeed.z== -4.;
 let soft=inst.posKind.w>=6.;
 let lip=piece%2u==1u;
 let band=f32(piece/2u);
 let a=inst.scaleSeed.y+select((dice.y-.5)*.16,band*2.09+dice.y,impact);
 let dir=vec2f(sin(a),cos(a));
 let width=select(.025,.045,soft)*select(1.,.6,lip);
 let across=select((band-1.)*.039,select(-.12,.12,band>0.),skid);
 let dx=select(across,0.,impact)+width*uv.y+select(0.,width*1.7,lip);
 let dz=select((band-1.)*.14,.16,impact)+uv.x*(.12+dice.x*.18);
 let d=(dir*dz+vec2f(-dir.y,dir.x)*dx)*inst.rotEnv.w;
 let height=select(.012,.024,lip)+.004*band;
 let w=inst.posKind.xyz+vec3f(d.x,height,d.y);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,vec3f(0.,1.,0.),vec4f(uv,dice.z,0.),6.+select(0.,2.,soft)+select(0.,1.,lip),0.);
}

// Six separate pieces, each two fans sharing a broken rim. The long tooth on
// timber follows the grain; a sherd keeps the curve of the pot it came from.
@vertex fn fragmentPiece(inst:PropInst,@builtin(vertex_index) id:u32)->CountryVertex{
 let piece=id/36u;
 let side=id%36u;
 let j=(side/3u+side%3u)%6u;
 let face=select(-1.,1.,side<18u);
 let middle=side%3u==2u;
 let rim=array<vec2f,6>(vec2f(-1.,-.84),vec2f(.85,-1.),vec2f(.49,-.28),vec2f(1.,-.39),vec2f(.56,.98),vec2f(-.92,1.))[j];
 let dice=offcut(inst,piece);
 let seed=dice.w*6.283;
 let r=dice.x;
 let uv=select(rim,vec2f(-.17,.06),middle);
 if(inst.scaleSeed.z< -2.){return groundStroke(inst,piece,uv,dice);}
 let split=inst.scaleSeed.z;
 let fabric=split== -1.&&piece>=3u;
 let kind=select(inst.posKind.w,3.,fabric);
 let chip=split== -2.;
 let scale=inst.rotEnv.w;
 let age=inst.scaleSeed.w;
 let time=select(age,max(0.,age-.45),kind==4.);
 let q=saturate(time/(.53+.31*r));
 let bump=saturate((time-.54-.31*r)*4.7);
 let lift=q*(1.-q)*3.3+bump*(1.-bump)*.44;
 // The heavy pair collapse together. Narrow laths travel further downrange.
 let timber=kind==1.&&!chip&&split<=0.;
 let heap=piece<2u;
 let lean=select(.08*(dice.y-.5),.32+.25*dice.y,timber&&piece==1u);
 let spin=(1.-q)*(3.+r*5.)+lean;
 let bearing=inst.scaleSeed.y;
 let yaw=bearing+select((dice.z-.5)*1.93,1.22+dice.z*.84,heap&&piece==0u)+spin;
 let dir=vec2f(sin(yaw),cos(yaw));
 let axis=vec2f(-dir.y,dir.x);
 let blow=vec2f(sin(bearing),cos(bearing));
 let range=select(.53+1.18*dice.y,.22+.17*r,heap);
 let drift=(dice.w-.5)*select(1.75,.39,heap);
 let lay=(blow*range+vec2f(-blow.y,blow.x)*drift)*(.16+.84*q);
 var base=vec3f(inst.posKind.x,inst.scaleSeed.x,inst.posKind.z);
 let high=max(.22,inst.posKind.y-base.y+select(.84,.15,chip));
 let fall=1.-q*q;
 let sway=sin(seed+q*7.)*(1.-q);
 let span=select(.18+r*.39,.51+r*.35,heap);
 let breadth=select(.039+.086*dice.z,.115+.08*dice.y,heap);
 let brokenEnd=uv.x+select(0.,.38*(dice.w-.5),uv.x>.35);
 var p=vec3f(brokenEnd*span,select(0.,select(.044,.094,heap)*face,middle),uv.y*breadth);
 if(chip&&kind==1.){
  // The blade took a sliver of the grain, not a handful of brown pebbles.
  p=vec3f(brokenEnd*(.068+r*.19),select(0.,.031*face,middle),uv.y*(.018+dice.y*.025));
 }else if(kind==0.){
  let a=(f32(j)+r*.45)*1.0472;
  p=select(vec3f(cos(a)*(.13+r*.12),.03*uv.y,sin(a)*.117),vec3f(-.03,.095*face,0.),middle);
 }else if(kind==2.){
  p=vec3f(.22*uv.x,.081*uv.x*uv.x+select(0.,face*.013,middle),.14*uv.y);
 }else if(kind==3.){
  p=vec3f(uv.x*.54,.043*sin(uv.y*4.+seed)+sway*uv.x*.26,.33*uv.y);
 }else if(kind==4.){
  p=vec3f(.18*uv.x,.045*uv.x*uv.x,.027*uv.y);
 }
 let rotated=vec2f(cos(spin)*p.x-sin(spin)*p.y,sin(spin)*p.x+cos(spin)*p.y);
 let offset=lay*select(1.,.61,chip)+dir*rotated.x+axis*p.z;
 let rest=select(select(.052+.032*dice.z,.03,chip&&kind==1.),.048+span*sin(lean)+select(0.,.046,piece==0u),timber);
 var w=base+vec3f(offset.x,rest+rotated.y+lift+high*fall,offset.y)*scale;
 if(kind==4. && inst.rotEnv.x<1.){
  let a=f32(piece)*1.0472;
  let band=vec2f(cos(a),sin(a));
  let cage=band*.13+vec2f(band.y,-band.x)*uv.y*.075;
  w=base+vec3f(cage.x,(inst.posKind.y-base.y+.22)*(1.-inst.rotEnv.x*inst.rotEnv.x)+.16+uv.x*.18,cage.y);
 }
 if(split>0.){
  // A rooted hinge accelerates into the ground. Thinner limbs splay on impact.
  let t=saturate(inst.rotEnv.x);
  let angle=t*t*1.536;
  let d=vec2f(sin(bearing),cos(bearing));
  let normal=vec2f(-d.y,d.x);
  let limb=piece>=2u;
  let extent=select(.5,.34,limb);
  let start=select(f32(piece)*.48,.41+.09*f32(piece),limb);
  let along=(start+(uv.x+1.)*extent*.5)*split;
  let crosswise=uv.y*select(.2,.08,limb)+select(0.,sign(sin(seed))*(uv.x+1.)*.39,limb);
  let radius=select(0.,.16*face,middle);
  let turn=d*(along*sin(angle)+radius*cos(angle))+normal*crosswise;
  w=base+vec3f(turn.x,.14+along*cos(angle)-radius*sin(angle),turn.y);
 }
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,vec3f(0.,1.,0.),vec4f(uv,r,inst.rotEnv.y),kind,0.);
}
@fragment fn fragmentPaint(i:CountryVertex)->Sheet{
 let n=flatFace(i.w);
 let fibre=paperNoise(vec2f(i.climate.x*1.4,i.climate.y*16.)+i.climate.z);
 if(i.kind>=6.){
  let tone=array<vec3f,4>(vec3f(.22,.205,.19),vec3f(.72,.67,.56),vec3f(.26,.17,.10),vec3f(.59,.43,.25))[u32(i.kind)-6u];
  return dyed(sketch(i.w,n,.31,DYED,.04,.41),vec4f(tone*(.76+.31*fibre),1.));
 }
 var colour=array<vec3f,6>(vec3f(.51,.48,.41),vec3f(.53,.32,.16),vec3f(.72,.31,.16),
  vec3f(.76,.11,.042),vec3f(.28,.18,.11),vec3f(.34,.26,.15))[u32(i.kind)];
 if(i.kind==3.&&i.climate.z>.5){colour=vec3f(.94,.57,.13);}
 if(i.kind==2.&&abs(i.climate.y-.28)<.13){colour=vec3f(.91,.73,.47);}
 let shade=.19+.56*(1.-daylightAt(i.w,n))+.13*fibre;
 return dyed(sketch(i.w,n,shade,DYED,.1,.79),vec4f(colour*(.72+.35*fibre+.18*i.climate.z)*(1.-.56*i.climate.w),1.));
}

// A narrow waist divides the boot's squared heel from its broad toe. Press
// a dark well into turf, with a bright lip on the sunward edge of snow.
fn bootPrint(w:vec3f,n:vec3f,base:Sheet,snow:f32)->Sheet{
 if(distance(w,frame.hero)>15. || n.y<.57){return base;}
 var depth=0.;
 var ridge=0.;
 for(var mask=heelsAt(w.xz);mask!=0u;mask&=mask-1u){
  let j=firstTrailingBit(mask);
  let foot=run.heels[j];
  let age=frame.time-foot.at.w;
  let p=w.xz-foot.at.xy;
  if(age<0. || age>13. || foot.at.z<run.surface[j/4u][j%4u]-.015 || dot(p,p)>.14){continue;}
  if(abs(dot(n,vec3f(p.x,w.y-foot.at.z,p.y)))>.2){continue;}
  let side=dot(p,vec2f(-foot.push.y,foot.push.x));
  let toe=dot(p,foot.push.xy)+.053;
  let width=.104+.11*toe-.022*(1.-smoothstep(0.,.068,abs(toe+.061)));
  let sole=length(vec2f(side,max(0.,abs(toe)-.134)))-width;
  let edge=max(sole+.034*(paperNoise(w.xz*48.)-.5),.016-abs(toe+.085));
  let weight=1.-smoothstep(4.,13.,age);
  depth=max(depth,(1.-smoothstep(-.021,.013,edge))*weight);
  ridge=max(ridge,(1.-smoothstep(.003,.026,abs(edge-.021)))*weight);
 }
 var sheet=base;
 sheet.detail.b=max(sheet.detail.b,depth*(.35-.17*snow));
 sheet.detail.r=mix(sheet.detail.r,.91,.67*depth);
 if(snow>.3 && depth+ridge>.001){
  let dye=unpack4x8unorm(sheet.dye);
  sheet.dye=pack4x8unorm(vec4f(mix(mix(dye.rgb,vec3f(1.),ridge),vec3f(.49,.61,.72),depth),dye.a));
 }
 return sheet;
}

// A staggered flush. The elbow leads the wrist; the outer feathers trail the
// downstroke and tuck back to the tail while gleaning.
@vertex fn rook(@builtin(vertex_index) v:u32,@builtin(instance_index) index:u32)->CountryVertex{
 let nest=2u*(index/3u);
 let home=run.rooks[nest];
 let flight=run.rooks[nest+1u];
 let lane=f32(index%3u)-1.;
 let age=max(0.,flight.y-(lane+1.)*.105);
 let seed=home.x*2.7+home.z*3.1+lane*1.9;
 let lift=smoothstep(0.,.18,age);
 let beat=age*(22.+lane)+seed;
 let neckDip=pow(.5+.5*sin(seed+frame.time*3.6),6.)*(1.-lift);
 let yaw=flight.x+.46*lane+.18*sin(age*1.52);
 let dir=mix(seed, yaw,lift);
 let up=vec3f(0.,1.,0.);
 let path=vec3f(sin(yaw),0.,cos(yaw))*age*4.6+up*(1.55*(1.-exp(-age*3.2))+age*2.15-.063*cos(beat)*lift);
 let base=home.xyz+vec3f(.57*lane,.154,.31*sin(seed))+path;
 let side=select(-1.,1.,v>=21u);
 let a=.39+sin(beat)*.94;
 let b=.26+sin(beat-.74)*1.;
 let shoulder=vec3f(side*.1,.041,.092);
 let flank=vec3f(side*.116,0.,-.077);
 let tail=vec3f(side*.094,-.046,-.39);
 let breast=vec3f(0.,-.136,.065);
 let neck=vec3f(0.,.184-.19*neckDip-.094*lift,.207);
 let bill=neck+vec3f(0.,-.071,.141);
 let elbow=mix(flank,vec3f(side*.34*cos(a),.31*sin(a),.104),lift);
 let wrist=mix(tail,elbow+vec3f(0.,-.02,-.25),lift);
 let tip=mix(tail,wrist+vec3f(side*.33*cos(b),.31*sin(b),-.058),lift);
 let local=array<vec3f,21>(neck,shoulder,bill,neck,breast,shoulder,shoulder,breast,flank,
  breast,flank,tail,shoulder,flank,elbow,flank,elbow,wrist,elbow,wrist,tip)[v%21u];
 let size=home.w*(1.-smoothstep(3.,4.5,age))*(1.-smoothstep(15.,20.,distance(frame.hero,home.xyz)));
 let forward=vec3f(sin(dir),0.,cos(dir));
 let w=base+size*(forward*local.z+up*local.y+vec3f(forward.z,0.,-forward.x)*local.x);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,up,vec4f(0.),f32((v%21u)/3u),0.);
}
@fragment fn plumage(i:CountryVertex)->Sheet{
 let n=flatFace(i.w);
 let c=select(vec3f(.058,.063,.078),vec3f(.18,.22,.29),i.kind>=4.&&n.y>.34);
 return dyed(sketch(i.w,n,.25,DYED,.1,.61),vec4f(c,1.));
}
