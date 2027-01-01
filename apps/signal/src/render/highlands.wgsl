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
 @location(7) build:vec2f,
 // The dice of this one stone of a wall, by the corner its face begins at.
 @location(8) @interpolate(flat) own:f32
}

// Coherent traveling pressure wave synced at WIND.speed = 7.0 m/s with hero cloak, Lagoon foliage & water.
fn breeze(w:vec2f,delay:f32)->f32{
 let front=gust(w-frame.wind*run.origin,delay);
 let phase=dot(w,frame.wind)*.16-frame.time*run.moves*1.12-delay*2.8;
 let cross=dot(w,vec2f(-frame.wind.y,frame.wind.x))*.055;
 let wave=.5+.5*sin(phase+sin(cross+frame.time*run.moves*.34)*1.3);
 let rolling=wave*wave*(.62+.38*sin(phase*.45-cross*1.1));
 return saturate(front*.58+rolling*.84*frame.gale)*run.moves;
}

@group(1) @binding(2) var strokes:texture_2d<f32>;

// The botanical plate encodes shadow, ink and flowers separately.
fn cutout(tile:f32,uv:vec2f)->vec4f{
 let cell=vec2f(tile%4.,floor(tile*.25));
 return textureSampleBias(strokes,brush,(cell+clamp(uv,vec2f(.006),vec2f(.994)))*.25,-.33);
}
// The same azimuthal brush plate for the sky, pool and the pen's lifted edges.
@group(1) @binding(4) var stratus:texture_2d<f32>;
// White heaps with a flat foot, each piled up from five lumps: how much of one covers this place, how lit it is, and its
// edge. Eleven places go round the sky, so none ever meets a seam.
fn heapsAt(round_:f32,h:f32,side:f32,brush:f32)->vec3f{
 var found=vec3f(0.);
 let x=round_*11.;
 for(var k=-2;k<=2;k++){
  let cell=floor(x)+f32(k);
  let id=cell-11.*floor(cell/11.);
  let dice=hash22(vec2f(id,5.3));
  let more=hash22(vec2f(id,19.7));
  if(more.x>frame.mood.heaps){continue;}
  let wide=.38+.66*dice.x*dice.x;
  // In halves of its own width, upright as well.
  let q=vec2f(x-cell-.5-.5*(dice.y-.5),(h-.045-.17*more.y*more.y)/.571)/wide;
  if(abs(q.x)>1.4||q.y<-.12||q.y>1.05){continue;}
  let torn=noise4(vec2f(q.x*4.1+id*31.,q.y*4.7+id*3.)).rg-.5;
  let chips=noise4(vec2f(q.x*15.+id*7.,q.y*17.)).rg-.5;
  var near=9.;
  var lit=0.;
  for(var j=0;j<5;j++){
   let roll=fract(vec2f(.618,.383)*f32(j)+dice.yx*vec2f(7.,5.));
   let at=-.62+.31*f32(j)+.16*(roll.x-.5);
   let r=(.20+.27*roll.y)*(1.15-.85*abs(at));
   let away=q-vec2f(at,r*(.55+.5*roll.x));
   let gap=length(away)-r+.30*torn.r+.12*chips.r+.34*brush;
   // One lies before the other, so that they meet in arcs.
   if(gap<max(near,0.)){lit=dot(away/r,vec2f(.45*side,.89))+.85*torn.g+.35*chips.g;}
   near=min(near,gap);
  }
  // Under its middle it is filled down to the foot.
  near=max(min(near,max(abs(q.x)-1.02+2.1*q.y+.5*torn.g+.12*chips.g,q.y-.3)),-q.y+.13*torn.g+.05*chips.g+.10*brush);
  let cover=1.-smoothstep(-.012,.004,near);
  if(cover<=found.x){continue;}
  found=vec3f(cover,.55*smoothstep(-.42,-.37,lit-.35*(1.-smoothstep(.05,.3,q.y))+.1*chips.r)+.45*smoothstep(-.14,-.09,lit-.35*(1.-smoothstep(.05,.3,q.y))),(1.-smoothstep(.0,.012,abs(near+.008)))*smoothstep(-.34,-.26,torn.g));
 }
 return found;
}
fn skyPaint(ray:vec3f)->vec4f{
 let h=max(0.,ray.y);
 let drift=frame.time*frame.moves*frame.gale;
 let round_=atan2(ray.x,-ray.z)/6.283185+.5;
 let uv=vec2f(round_,1.-h+.473*smoothstep(.24,.57,h)*max(0.,h-.386));
 let pigment=textureSampleLevel(stratus,coreRepeat,uv-vec2f(.00036*drift,0.),0.).r;
 let opening=exp(-4.8*length(ray-frame.sun));
 // The brush goes round the sky: every band of it keeps its strokes.
 let high=h+.16*(pigment-.5)*smoothstep(.02,.2,h);
 var c=mix(frame.mood.horizon,frame.mood.middle,smoothstep(.01,.34,high));
 c=mix(c,frame.mood.zenith,smoothstep(.3,.86,high));
 c*=1.+.34*(pigment-.5)*smoothstep(.0,.12,h);
 var line=0.;
 if(frame.mood.lid<1.){
  // Thin strokes of cloud, and the heaps before them.
  let swept=min(1.,pigment+.4*opening);
  let wisp=(.45*smoothstep(.3,.42,swept)+.55*smoothstep(.55,.66,swept))*smoothstep(.04,.2,h)*frame.mood.sweep;
  c=mix(c,mix(frame.mood.horizon,frame.mood.cloud,.6),wisp);
  let heap=heapsAt(round_-.0011*drift*.1,h,select(-1.,1.,ray.x*frame.sun.z>ray.z*frame.sun.x),pigment-.5);
  // Flat strokes of the same brush cross its crown and its foot.
  c=mix(c,mix(frame.mood.shadow,frame.mood.cloud,saturate(heap.y+1.3*(pigment-.5)))*(1.+.10*(pigment-.5)),heap.x);
  // Without colour its foot is hatched.
  line=max(heap.z,heap.x*(1.-smoothstep(.2,.6,heap.y))*(1.-smoothstep(.07,.14,abs(fract(round_*148.+h*62.+1.4*pigment)-.5))*step(.4,pigment)));
 }
 if(frame.mood.lid>0.&&ray.y>-.02){
  // A lid seen from below: it runs away to the horizon and is torn open along it.
  let p=ray.xz/(h+.11)+frame.wind*drift*.011;
  let along=vec2f(.45*(.8*p.x+.6*p.y),1.5*(.8*p.y-.6*p.x));
  // One dark mass overhead, lighter and more torn towards its edge.
  let mass=noise4(along*.62).r*.58+noise4(along*1.9+7.).g*.28+noise4(along*5.3).b*.16+.44*(pigment-.5)+.04-.12*smoothstep(.10,.55,h);
  // Two flat tones and the strokes of a third between them, along the sky.
  let tones=mix(mix(frame.mood.zenith,frame.mood.middle,.65*smoothstep(.435,.445,mass)+.35*smoothstep(.50,.51,mass-.3*(pigment-.5))),frame.mood.cloud,smoothstep(.585,.595,mass))*(1.+.22*(pigment-.5));
  let edge=h+.05*(mass-.5)+.03*(pigment-.5);
  let cover=frame.mood.lid*smoothstep(.055,.085,edge);
  c=mix(c,tones,cover);
  line=max(line*(1.-cover),cover*(1.-smoothstep(.0,.012,abs(mass-.45)))*.7);
 }
 c+=opening*frame.mood.glow*mix(.56,.16,frame.mood.lid)*(1.-.6*smoothstep(.5,1.,frame.night));
 let r=distance(ray,frame.sun);
 let dusk=smoothstep(.51,1.,frame.night);
 let crescent=smoothstep(.032,.034,distance(ray,normalize(frame.sun+vec3f(.009,.013,0.))));
 c=mix(c,vec3f(1.,.975,.86),(1.-smoothstep(.031,.033,r))*mix(1.,crescent,dusk)*(1.-.75*frame.mood.lid));
 return vec4f(c,line);
}

fn terrainMorph(i:Plot)->f32{
 let dist=abs(i.p.xz-frame.eye.xz);
 return smoothstep(2.65,3.3,max(dist.x,dist.y)/i.p.w)*smoothstep(20.,40.,max(abs(i.p.x),abs(i.p.z)));
}
// How steeply its water falls, and which way it runs: both lie in one number.
fn fallOf(i:Plot)->f32{return i.b.w%32.;}
fn runOf(i:Plot)->vec2f{let code=floor(i.b.w/32.);return (vec2f(code%64.,floor(code/64.))-32.)/31.;}
fn highPoint(i:Plot,isWater:bool)->CountryVertex{
 let morph=terrainMorph(i);
 let bed=mix(i.p.y,i.b.x,morph);
 var water=mix(i.b.z,i.b.y,morph);
 if(isWater){
  // Deep water heaves a little, and only near by.
  let t=frame.time*frame.moves;
  let swell=sin(dot(i.p.xz,vec2f(1.51,.78))-t*1.94+.7*sin(i.p.z*.72+t*.45))+.44*sin(dot(i.p.xz,vec2f(-1.3,1.92))-t*1.62);
  water+=.05*smoothstep(.35,2.4,water-bed)*swell*(1.-smoothstep(25.,70.,distance(frame.eye.xz,i.p.xz)));
 }
 let w=vec3f(i.p.x,select(bed,water,isWater),i.p.z);
 let n=normalize(vec3f(i.a.x,1.,i.a.y));
 let way=runOf(i);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w-frame.eye,n,vec4f(select(i.a.zw,vec2f(max(0.,i.cell.w),way.x),isWater),water-bed,fallOf(i)),0.,select(max(0.,-i.cell.w*.5),way.y,isWater));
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

// Boughs over the land that nobody sees: x their shade on open ground, y the gaps where the sun comes through them. Both
// fall along the light, so that a wall and the ground before it agree, and in torn shapes the size of a bough. z and w
// are how they are torn there, for the edge of any other shadow.
fn boughs(w:vec3f)->vec4f{
 let q=w.xz-frame.sun.xz*(w.y/max(.6,frame.sun.y));
 let p=vec2f(.78*q.x+.62*q.y,1.9*(.78*q.y-.62*q.x));
 // What is torn finer than a pixel would only flicker.
 let reach=distance(w,frame.eye);
 let torn=mix(noise4(p*2.3).ba,vec2f(.5),smoothstep(8.,40.,reach));
 var mass=noise4(p*vec2f(.34,.23)).rg*vec2f(.7,.62)+torn*vec2f(.24,.34)+vec2f(.03,.0);
 // Close by its edge is single leaves.
 if(reach<11.){mass+=.17*(noise4(p*vec2f(5.3,7.1)+torn*3.).rg-.5)*(1.-smoothstep(6.,11.,reach));}
 // A soft step: the strokes of whoever paints it tear it.
 return vec4f(smoothstep(vec2f(.53,.435),vec2f(.575,.48),mass),torn);
}
fn shadowAt(w:vec3f,n:vec3f)->f32{
 if(distance(w,frame.eye)>52.){return 0.;}
 // A wall the light only grazes lies in its own shade, instead of in rows of teeth where the shadow map gives out.
 return 1.-sunlight(w,n,vec3f(0.),0.)*select(1.,smoothstep(.01,.13,dot(n,frame.sun)),abs(n.y)<.4);
}
// Of the ground and what grows on it.
fn daylightAt(w:vec3f,n:vec3f)->f32{
 let toward=dot(n,frame.sun);
 // A steep face that the light runs along would drag every leaf into a bar: there it thins out to a half shade.
 var bough=boughs(w);
 if(n.y<.86){bough=mix(vec4f(.45,0.,bough.zw),bough,smoothstep(.15,.5,toward+smoothstep(.62,.86,n.y)));}
 let open=bough.y*smoothstep(-.62,-.3,toward);
 var shade=bough.x;
 let reach=distance(w,frame.eye);
 if(shade<.7&&reach<26.){shade=max(shade,(1.-sunlight(w,n,.24*(bough.zwz-.5),open))*(1.-smoothstep(17.,26.,reach)));}
 // What the light only grazes lies in its own shade, instead of in rows of teeth.
 return 1.-max(saturate(.49-toward*.72)*(1.-.5*open),max(shade,(1.-smoothstep(.01,.1,toward))*(1.-open))*.72);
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
 if(family==0.&&d<170.){
  course=coursed(w,face,d);
  // Snow fills the joints wherever it can lie.
  let bare=1.-climate*smoothstep(.70,.80,face.y);
  course=Course(mix(face,course.n,bare),course.shade*bare,course.ink*bare);
 }
 if(ground&&d<170.){
  // Slate splits on edge: the same beds, stood up and closer together.
  // No joint runs straight for more than a step.
  course=coursed(SPLIT*(w+1.3*(noise4(w.xz*.6).rgb-.5))*1.7,SPLIT*face,d*1.7);
  let sheer=(1.-smoothstep(.62,.8,face.y))*(1.-climate);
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
 let exposure=saturate(.46-dot(n,frame.sun)*.82);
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
 // Snow lies where a foot can stand and slides off what is steeper: its torn edge, never a blur, is where the climbing ends.
 let torn=.1*(mass.a-.5)+.05*(paperNoise(w.xz*1.3+w.y)-.5);
 let snow=smoothstep(.46,.54,climate+4.*torn)*smoothstep(.716,.724,select(n.y,face.y,family==0.||ground)+torn);
 let blown=select(vec2f(0.),drifts(w.xz,d)*snow*smoothstep(.8,.93,face.y),snow>.05&&d<240.);
 let detail=max(max(ink,.8*plate.y)*(1.-snow),.6*blown.y);
 let dark=smoothstep(.28,.81,shade);
 var dye=mix(vec3f(.83,.757,.625),vec3f(.60,.59,.57),dark);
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
 // Only what the sun does not reach is told of snow: the light finds its own colours for it.
 return dyed(sketch(w,n,max(mix(.43,.94,snow)*shade,.98-ao)+.06*blown.x,select(DYED,SNOW,snow>.5),detail,1.),vec4f(mix(dye,mix(vec3f(.945,.945,.945),vec3f(.90,.915,.935),blown.x),snow),1.));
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
    return splashed(dyed(sketch(w,n,shade,select(DYED,SNOW,cold&&!flag),select(0.,stone.joint,flag),.59),vec4f(select(bare,vec3f(.6,.62,.61)+.12*stone.tone,flag),1.)),w,n);
   }
   return splashed(sketch(w,n,saturate(shade+select(0.,.2*stone.tone,flag)),select(SAND,TRIM+KEPT,flag),select(.0,stone.joint,flag),.59),w,n);
  }
 }
 let alpine=w.y+18.*(smoothN(p*.047)-.5)+5.*(smoothN(p*.37)-.5);
 // Where nothing grows the ground is slate, and snow keeps a torn edge on it.
 if(i.climate.x+.6*(smoothN(p*.31)-.5)+.32*(smoothN(p*1.3)-.5)+.22*(paperNoise(p*4.3)-.5)< -1.2){
  let edge=.62*(smoothN(p*.23+w.y*.11)-.5)+.34*(smoothN(p*1.1)-.5)+.12*(paperNoise(p*5.)-.5);
  return splashed(outcrop(w,n,d,smoothstep(.4,.6,i.climate.y+edge),vec2f(w.x-.73*w.z,w.y+.24*w.x-.17*w.z),5.5,1.),w,n);
 }
 // Snow ends in a torn edge on grass, and so does grass on rock.
 let snowed=step(.5,i.climate.y+.42*(smoothN(p*.19)-.5)+.16*(smoothN(p*.9)-.5)+.07*(paperNoise(p*4.)-.5));
 if(n.y+.10*(smoothN(p*.7)-.5)+.12*(smoothN(vec2f(p.x+p.y,w.y)*2.3)-.5)<frame.look.crest.z||alpine>frame.look.crest.x||snowed>.5){
  return splashed(outcrop(w,n,d,max(snowed,smoothstep(frame.look.crest.x,frame.look.crest.y,alpine)),vec2f(w.x-.73*w.z,w.y+.24*w.x-.17*w.z),0.,1.),w,n);
 }
 let wash=smoothN(p*.72)+.46*smoothN(p*3.1)+.26*paperNoise(p*9.);
 var sh=1.-daylightAt(w,n);
 if(d<15.){sh=max(sh,bootContact(w));}
 let grain=wash-.84;
 let stone=smoothstep(-.106,.106,max(.765-n.y,i.climate.w-.36)+.11*grain);
 var wear=0.;
 if(i.climate.x<.45&&i.climate.z<.46){wear=trackWear(p)*smoothstep(-.45,.16,-i.climate.x);}
 let path=smoothstep(-.14,.14,max(wear-.36,i.climate.z+.18)+.5*grain);
 var det=0.;
 if(path>0.){
  let mark=paperNoise(p*vec2f(2.4,6.));
  det=.47*(1.-smoothstep(.0,.034,abs(mark-.51)))*smoothstep(.52,.81,paperNoise(p*vec2f(3.2,12.)));
 }
 // One material across the whole slope, including Ink's crease pass.
 var slope=sketch(w,n,sh,TURF,det*path,mix(.62,.9,stone));
 if(stone>0.){
  let rock=hewn(w,n,MOSSY,sh,.9);
  slope.detail.r=mix(sh,rock.detail.r,stone);
  slope.detail.b=mix(slope.detail.b,rock.detail.b,stone);
 }
 return splashed(dyed(slope,vec4f(stone,path,0.,0.)),w,n);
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
// A river going over an edge: a few heavy sheets of white, no two as wide, that start slowly at the lip, stretch and tear
// as they fall, with the deep colour of the water between them and a line of the pen along each.
fn cataract(w:vec3f,froth:f32,time:f32)->Sheet{
 // Seconds since the lip, for whatever falls through ten metres at a time.
 let h=clamp(10.4-(w.y-10.2*floor(w.y/10.2)),.1,10.6);
 let flight=sqrt(.2*h+.032)-time;
 let across=dot(w.xz,vec2f(.972,-.24));
 let lane=across+.078*sin(2.4*across+1.6*flight)+.03*sin(w.y*1.6+time*3.);
 let sheets=noise4(vec2f(lane*.62,.07*lane+3.));
 let rush=noise4(vec2f(lane*1.45,flight*2.6));
 let torn=noise4(vec2f(lane*6.3,flight*7.));
 let mass=.46*sheets.r+.34*rush.g+.20*torn.b+froth*.14+.12*smoothstep(7.4,10.4,h);
 let line=(1.-smoothstep(.006,.02,abs(mass-.475)))*smoothstep(.34,.5,torn.r);
 return sketch(w,vec3f(0.,0.,.09),.06+.40*smoothstep(.475,.485,mass)+.54*smoothstep(.56,.575,mass),FALLS,line*(1.-froth),.31);
}
// What feet, blades and hooks stir up in the water at a place: how white it is, and the line beside that. `level` says
// between which heights beside it they touched, x to z, and in y whether they had to be wet; `way` is where a stream goes.
fn stirred(w:vec3f,level:vec3f,way:vec2f,grit:vec4f)->vec2f{
 var found=vec2f(0.);
 let reach=distance(w,frame.eye);
 if(reach>18.||run.moves<=0.){return found;}
 for(var bits=heelsAt(w.xz);bits!=0u;bits&=bits-1u){
  let heel=run.heels[firstTrailingBit(bits)];
  let push=heel.push;
  let age=frame.time-heel.at.w;
  if(heel.at.w<=0.||age<0.||age>=1.3||heel.at.z>w.y+level.z||heel.at.z<w.y+level.x||push.w<level.y){continue;}
  // A ring runs out and the stream takes it along: two thin strokes, each broken somewhere else, neither of them round.
  let delta=w.xz-heel.at.xy-way*age*.3;
  let r=length(delta);
  let bent=noise4(delta/max(r,.001)*1.9+heel.at.xy*3.1);
  let far=.09+age*(.93+.32*push.z+.28*dot(delta,push.xy)/max(r,.001))*(.84+.32*bent.r)+.05*(grit.g-.5);
  let wide=mix(.026,.010,smoothstep(0.,1.,age))*(.4+1.2*bent.b);
  let ring=(1.-smoothstep(wide,wide+.012+.0012*reach,abs(r-far)))*smoothstep(.42,.54,bent.g+.25*(grit.b-.5));
  let second=(1.-smoothstep(.6*wide,wide+.008,abs(r-.62*far)))*smoothstep(.48,.58,bent.a+.25*(grit.b-.5));
  let splash=(1.-smoothstep(.03,.31,age))*(1.-smoothstep(.06,.32,r))*step(.45,grit.g);
  let fade=(1.-smoothstep(.5,1.3,age))*saturate(.64+.46*push.z);
  found=max(found,vec2f(max(max(ring,.8*second),splash),(1.-smoothstep(.008,.022,abs(r-far+wide+.02)))*smoothstep(.46,.58,bent.g))*fade);
 }
 return found;
}
// The same in what the rain left on the ground.
fn splashed(base:Sheet,w:vec3f,n:vec3f)->Sheet{
 if(frame.wet<=.01||n.y<.955||base.metres>18.||heelsAt(w.xz)==0u||dryAt(round(base.detail.g*64.)%KEPT,unpack4x8unorm(base.dye))){return base;}
 let pool=poolOn(round(base.detail.g*64.)%KEPT,unpack4x8unorm(base.dye),w,n,-.3,noise4(planeAt(w,n)*1.62)-.5).x;
 if(pool<=.02){return base;}
 let rings=stirred(w,vec3f(-.25,0.,.25),vec2f(0.),noise4(w.xz*3.1))*pool;
 var sheet=base;
 sheet.colour=max(sheet.colour,vec4f(frame.mood.cloud*min(1.,luminance(frame.mood.sun)),1.)*.8*rings.x);
 sheet.detail.b=max(sheet.detail.b,max(rings.x,rings.y));
 return sheet;
}
// What the water is made of at a place: how deep, which way it runs, and the white on it. Its strokes, its light and what
// stands in it are painted by `waterPaint`.
@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w+frame.eye;
 let t=frame.time*run.moves;
 let reach=length(i.w);
 let p=w.xz;
 let depth=max(0.,i.climate.z);
 let face=flatFace(i.w);
 let pool=noise4(p*.76);
 let broken=noise4(p*vec2f(3.1,4.7)+pool.gb*.54);
 var froth=smoothstep(.34,.80,1.5*i.climate.x+(broken.b-.5)*.6+.3*(pool.r-.5));
 let edge=depth+.05*(broken.g-.5)+.03*(pool.g-.5);
 let pixel=fwidth(edge);
 let across=length(fwidth(p));
 // Where it only leans towards the edge it is still a river.
 if(i.climate.w>.31&&depth>.04&&abs(face.y)<.8){return cataract(w,froth,t);}
 let way=vec2f(i.climate.y,i.light);
 // It comes up the shore and draws back: one line that breaks, and a thinner one where it was before.
 let thin=max(.001,.9*pixel);
 // As wide as a hand on any bed, never a pool of white on a flat one.
 let steep=pixel/max(.0001,across);
 let palm=clamp(.09*steep,.0005,.022);
 let lap=.065+.030*sin(t*1.7+pool.g*7.+p.x*.6)+.03*pool.b;
 let shore=max((1.-smoothstep(thin,thin+palm,abs(edge-lap)))*smoothstep(.44,.60,broken.a+.3*(pool.b-.5)),
  .7*(1.-smoothstep(.5*thin,thin+.3*palm,abs(edge-lap-.075)))*smoothstep(.45,.66,pool.a))*(1.-smoothstep(40.,90.,reach))*smoothstep(.03,.09,steep);
 let rings=stirred(w,vec3f(-9.,1.,.025),way,broken);
 let wake=max(bows(w,.05*(broken.r-.5)).x,rings.x);
 let wet=smoothstep(0.,.26,depth*(.86+.25*pool.g));
 froth=max(froth,max(shore*.9,wake))*smoothstep(.0,.034,depth);
 let ink=max(max(wake,rings.y),shore);
 // Level, and the way it runs: nobody lights it by this.
 let n=vec3f(.24*way.x,.6,.24*way.y);
 return dyed(sketch(w,n,froth,RIVER,ink,.06),vec4f(wet,smoothstep(.10,1.9,depth),pool.r,1.-daylightAt(w,vec3f(0.,1.,0.))));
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
  let bendAmt=(.055*frame.gale+g*.16+flutter)*swayWeight*inst.scaleSeed.y*.22;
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
 return PropVertex(frame.viewProj*vec4f(w,1.),w,propNormal(v,inst),v.uv,v.colour.r*1.25,env,kind,vec2f(inst.scaleSeed.w,f32(v.p.w)),vec2f(9.),
  hash22(vec2f(f32(v.p.x)*.37+f32(v.p.z)*.11,f32(v.p.y)*.53)+inst.scaleSeed.w*91.+inst.posKind.xz*.013).x);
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
// Trunks alone may open: a program that can throw a point away draws all that is hidden as well.
@fragment fn trunkPaint(i:PropVertex)->Sheet{
 if(opens(i.w)){discard;}
 return rooted(propSurface(i),i);
}
@fragment fn propPaint(i:PropVertex)->Sheet{
 let base=rooted(propSurface(i),i);
 var sheet=splashed(base,i.w,base.marks.xyz*2.-1.);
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
 if(i.kind==BUILT&&abs(weather)<.01){
  // Under a roof it stays dry: `dryAt` reads it back.
  var inside=base;
  if(round(base.detail.g*64.)<SHALLOWS){inside.dye|=0xff0000u;}
  return inside;
 }
 if(d>94.||round(i.extra.y)==FLAGS||any(base.colour.rgb>vec3f(0.))){return base;}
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
    return wall(emissive(sketch(w,n,.06,DYED,0.,.72),mix(vec3f(.92,.56,.17),vec3f(1.,.72,.30),dusk),vec3f(.62,.34,.08)*glowBoost),n);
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
  if(m<=MOSSY){sheet.dye=pack4x8unorm(vec4f(i.own,1.,0.,0.));}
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
 if(!tree&&m<=MOSSY){sheet.dye=pack4x8unorm(vec4f(i.own,1.,0.,0.));}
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
 for(var j=0;j<8;j++){
  let step=run.heels[j].at;
  let age=frame.time-step.w;
  if(step.w<=0. || age<0. || age>1.65 || abs(step.z-root.y)>.65){continue;}
  let delta=root.xz-step.xy;
  let r2=dot(delta,delta);
  if(r2>.72){continue;}
  let dist=max(.06,sqrt(r2));
  let env=(1.-smoothstep(.02,.72,r2))*exp(-age*2.55)*(1.+age*1.9);
  push+=(delta/dist)*env*.82;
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
 let isReed=aboveWater>-.14 && aboveWater<.33 && slope<.84 && fallOf(i)<.14 && patchNoise.b>frame.look.luck.x;
 let camDist=distance(root,frame.eye);

 let onTrail=trackWear(root.xz)*smoothstep(-.45,.16,-i.a.z)*(1.-smoothstep(.19,.42,slope));
 let meadow=smoothstep(.10,.38,aboveWater)*(1.-smoothstep(.56,1.01,slope))*(1.-onTrail*.84)*frame.look.growth.x;
 // Short, broad ferns in the rock joints beside fast water. Use the
 // actual supporting triangle, not just the averaged bank gradient.
 let riseAlong=select(vec2f(i.cell.z-i.cell.y,i.cell.y),vec2f(i.cell.x,i.cell.z-i.cell.x),offset.x>offset.y);
 let shelf=smoothstep(.34,.72,slope)*(1.-smoothstep(1.63,2.78,length(riseAlong)));
 let damp=1.-smoothstep(1.8,5.,aboveWater);
 let fern=(1.-smoothstep(.12,.62,fallOf(i)))*shelf*damp*smoothstep(.02,.25,aboveWater)*smoothstep(.26,.55,clump)*(1.12+.56*patchNoise.b)*frame.look.growth.y;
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
 let windLean=gustLean*(.29*frame.gale+g*.98)*select(1.-.43*fern,.51,isReed)+bladeSide*(fan+.86*(patchNoise.b-.41))+bootPush;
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
 let rise=H*t*(1.-t*(.24*g+.36*saturate(length(bootPush)))+.19*min(fern,1.)*signX*(tuftHash.y-.5));
 let point=root.xz+lean+bladeSide*width;
 let heel=abs(width)*.05*(1.-smoothstep(0.,.49,t));
 let w=vec3f(point.x,root.y+rise-dot(i.a.xy,bladeSide*width)*(1.-t)*(1.-saturate(fern))-heel,point.y);

 let kind=select(select(i.a.z,3.,fern>meadow),10.,isReed);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,mix(hillNorm,tipNorm,t),vec4f(signX,floor(bladeHash.y*16.),0.,t),kind,daylightAt(root,hillNorm));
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
 // Far off a blade is a hair wide: there it has the light of the ground it stands on, or it would glitter.
 let far=smoothstep(6.,24.,distance(i.w,frame.eye));
 let sh=saturate((.30*tex.r+.12*(1.-t))*(1.-.8*far)+(1.-i.light)*.63);
 return sketch(i.w,i.n,sh,select(GRASS,PETAL,tex.b>.54),max(tex.g,.95*(1.-tex.a))*(1.-.8*far),.56);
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
