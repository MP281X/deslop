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
 @location(6) extra:vec2f
}

// Coherent traveling pressure wave synced at WIND.speed = 7.0 m/s with hero cloak, Lagoon foliage & water.
fn breeze(w:vec2f,delay:f32)->f32{
 let front=gust(w-frame.wind.xy*run.motion.w,delay);
 let phase=dot(w,frame.wind.xy)*.16-frame.eye.w*run.motion.x*1.12-delay*2.8;
 let cross=dot(w,vec2f(-frame.wind.y,frame.wind.x))*.055;
 let wave=.5+.5*sin(phase+sin(cross+frame.eye.w*run.motion.x*.34)*1.3);
 let rolling=wave*wave*(.62+.38*sin(phase*.45-cross*1.1));
 return saturate(front*.58+rolling*.84*frame.wind.w)*run.motion.x;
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
 let wind=frame.eye.w*frame.wind.z*frame.wind.w;
 let uv=vec2f(atan2(ray.x,-ray.z)/6.283185+.5,1.-h+.473*smoothstep(.24,.57,h)*max(0.,h-.386));
 let p=uv-vec2f(.00036*wind,0.);
 let pigment=textureSampleLevel(stratus,coreRepeat,p,0.).r;
 let billow=textureSampleLevel(stratus,coreRepeat,uv*vec2f(1.,.817)+vec2f(.00019*wind,.077),0.).r;
 let edge=textureSampleLevel(stratus,coreRepeat,p+vec2f(.000023,.0021),0.).r;
 let line=smoothstep(.055,.105,pigment-edge)*step(.43,pigment)*smoothstep(.07,.22,h);
 let dusk=smoothstep(.51,1.,frame.mode.z);
 let low=sin(frame.mode.z*3.14159265);
 let heat=low*low;
 let storm=frame.mode.y;
 let opening=exp(-4.8*length(ray-frame.sun.xyz));
 let f=min(1.,mix(pigment,max(pigment,billow),.25*smoothstep(.34,.72,h))+.47*opening);
 let zenith=mix(mix(vec3f(.072,.164,.292),vec3f(.242,.13,.255),heat),vec3f(.044,.075,.176),dusk);
 let middle=mix(mix(vec3f(.292,.562,.684),vec3f(.663,.321,.362),heat),vec3f(.206,.282,.471),dusk);
 let horizon=mix(mix(vec3f(.855,.916,.849),vec3f(1.,.667,.325),heat),vec3f(.433,.494,.671),dusk);
 let cloud=mix(mix(zenith,middle,smoothstep(.01,.43,f)),horizon,smoothstep(.4,.91,f));
 var c=mix(horizon,cloud,smoothstep(.03,.44,h));
 c=mix(c,c*vec3f(.42,.54,.67)+.025,storm*(1.-opening));
 c+=opening*mix(vec3f(.58,.47,.29),vec3f(.21,.17,.13),dusk);
 let r=distance(ray,frame.sun.xyz);
 let crescent=smoothstep(.032,.034,distance(ray,normalize(frame.sun.xyz+vec3f(.009,.013,0.))));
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
 return CountryVertex(frame.viewProj*vec4f(w,1.),w-frame.eye.xyz,n,vec4f(select(i.a.zw,vec2f(max(0.,i.cell.w),0.),isWater),water-bed,i.b.w),0.,max(0.,-i.cell.w*.5));
}
@vertex fn earth(i:Plot)->CountryVertex{return highPoint(i,false);}
@vertex fn river(i:Plot)->CountryVertex{return highPoint(i,true);}
@vertex fn hillShade(i:Plot)->@builtin(position) vec4f{return frame.lightVP*vec4f(i.p.xyz,1.);}

fn shadowAt(w:vec3f,n:vec3f)->f32{
 if(distance(w,frame.eye.xyz)>52.){return 0.;}
 return 1.-sunlight(w,n);
}
fn daylightAt(w:vec3f,n:vec3f)->f32{
 return 1.-max(saturate(.49-dot(n,frame.sun.xyz)*.72),shadowAt(w,n)*.72);
}
fn hewn(w:vec3f,n:vec3f,m:f32,shade:f32,width:f32)->Sheet{
 var sh=shade;
 var detail=0.;
 if(m==4.||m==6.||m==7.){
  let f=abs(dot(n,normalize(frame.eye.xyz-w)));
  detail=.58*(1.-smoothstep(.04,.31,f));
 }
 if(m<=5.){
  // Intermittent bedding planes meet ragged cross-joints. Reject
  // subpixel grooves before the strata can alias.
  var p=vec2f(w.x-.73*w.z+.31*w.y,w.y+.076*w.z-.09*w.x);
  if(abs(n.y)>.71){p=vec2f(w.x+.41*w.z,w.z-.38*w.x);}
  let rock=step(3.5,m);
  p*=mix(2.25,1.,rock);
  let rumple=smoothN(p*1.22)+.38*smoothN(p*4.3)+.117*paperNoise(p*14.);
  let bed=p.y+.33*rumple+.064*sin(p.x*2.7+.3*rumple);
  let seam=vec2f(.73*p.x+.38*rumple,bed*2.1);
  let a=abs(fract(seam.y+.13*smoothN(p*.62))-.5);
  let dx=length(fwidth(p));
  if(dx<.16){
   let b=abs(fract(seam.x+.31*smoothN(p*.74)+.056*sin(bed*4.))-.5);
   let groove=(1.-smoothstep(.0,.015+dx*1.42,a))*smoothstep(.38,.72,paperNoise(p*vec2f(1.7,4.)));
   let split=(1.-smoothstep(.0,.006+dx*.53,b))*smoothstep(.37,.63,smoothN(p*1.73));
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
 let steep=1.-smoothstep(.55,.82,n.y);
 let width=.02+.0011*d;
 let cut=max(1.-smoothstep(width*.4,width,along),(1.-smoothstep(width*.3,width*.8,across))*step(.31,shift.x+.4*lean.x));
 let under=1.-smoothstep(.0,.34,(1.-h)*tall);
 let lip=1.-smoothstep(.0,.26,h*tall);
 let tone=.34*lean.y+.3*under-.2*lip+.16*(shift.y-.5);
 let turned=normalize(n+steep*.42*vec3f(lean.x,.5*lean.y+.1,-lean.y));
 return Course(turned,steep*tone,steep*cut*(1.-smoothstep(45.,130.,d)));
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
 let n=course.n;
 let near=1.-smoothstep(42.,105.,d);
 let mass=noise4(w.xz*.119+w.y*vec2f(.057,-.09));
 let exposure=saturate(.46-dot(n,normalize(vec3f(.94,.33,-.1)))*.82);
 var shade=max(mix(exposure,1.-daylightAt(w,n),near*.77),1.-ao);
 shade=saturate(shade+course.shade);
 if(d<15.){shade=max(shade,bootContact(w));}
 var ink=course.ink;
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
  ink=(1.-smoothstep(9.,40.,d))*select(1.,(1.-smoothstep(.62,.84,n.y))*(1.-climate),ground)*max(run*(1.-smoothstep(.002,width,a)),spur*(1.-smoothstep(.001,width,b)));
 }
 let snow=climate*smoothstep(.49,.74,n.y)*smoothstep(.58,.93,n.y+.49*(mass.a-.5));
 let detail=ink*(1.-.84*snow);
 let dark=smoothstep(.28,.81,shade);
 var dye=mix(vec3f(.83,.757,.625),vec3f(.35,.44,.555),dark);
 if(slate){
  dye=mix(vec3f(.18,.263,.335),vec3f(.054,.078,.115),dark);
  dye+=vec3f(.19,.235,.261)*smoothstep(.18,.71,n.y)*select(1.,.3+.34*mass.g,ground);
 }else if(family==6.){
  let moss=smoothstep(.29,.83,n.y)*smoothstep(.18,.59,mass.g);
  dye=mix(dye*.84,vec3f(.325,.415,.179),moss);
 }
 dye*=(.19+.81*ao)+.11*(mass.r-.5);
 var sheet=sketch(w,n,max(.43*shade,.98-ao)*(1.-.49*snow),25.,detail,1.);
 sheet.dye=pack4x8unorm(vec4f(mix(dye,vec3f(.96,.969,.916),snow),1.));
 return sheet;
}
@fragment fn hillside(i:CountryVertex)->Sheet{
 let w=i.w+frame.eye.xyz;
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
   let joint=p*vec2f(1.19,1.54)+.13*noise4(p*1.73).gb;
   let bond=vec2f(joint.x+.5*floor(joint.y),joint.y);
   let lip=abs(fract(bond)-.5);
   let gap=smoothstep(.423,.49,max(lip.x,lip.y));
   let flag=ragged>.54 && smoothN(floor(bond)*1.57)>.38;
   return sketch(w,n,1.-daylightAt(w,n),select(18.,35.,flag),select(.0,.56*gap,flag),.59);
  }
 }
 let alpine=w.y+18.*(smoothN(p*.047)-.5)+5.*(smoothN(p*.37)-.5);
 // Where nothing grows the ground is slate, and snow keeps a torn edge on it.
 if(i.climate.x+.5*(smoothN(p*.31)-.5)< -1.2){
  let edge=.62*(smoothN(p*.23+w.y*.11)-.5)+.34*(smoothN(p*1.1)-.5)+.12*(paperNoise(p*5.)-.5);
  return outcrop(w,n,d,smoothstep(.4,.6,i.climate.y+edge),vec2f(w.x-.73*w.z,w.y+.24*w.x-.17*w.z),5.5,1.);
 }
 if(n.y<.85||alpine>43.||i.climate.y>.5){
  return outcrop(w,n,d,max(i.climate.y,smoothstep(43.,62.,alpine)),vec2f(w.x-.73*w.z,w.y+.24*w.x-.17*w.z),0.,1.);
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
 var slope=sketch(w,n,sh,17.,det*path,mix(.62,.9,stone));
 if(stone>0.){
  let rock=hewn(w,n,4.,sh,.9);
  slope.detail.r=mix(sh,rock.detail.r,stone);
  slope.detail.b=mix(slope.detail.b,rock.detail.b,stone);
 }
 slope.dye=pack4x8unorm(vec4f(stone,path,0.,0.));
 return slope;
}

fn falling(w:vec3f,x:f32,froth:f32,time:f32)->Sheet{
 let lane=x+.034*sin(w.y*1.44+x*7.)+.013*sin(w.y*2.8+time)+.038*(paperNoise(vec2f(x*3.,w.y*1.7+time))-.5);
 let a=paperNoise(vec2f(lane*13.,w.y*.52+time*2.7));
 let b=paperNoise(vec2f(lane*6.,w.y*.33+time));
 let q=abs(fract(lane*6.3+.44*b)-.5);
 let lines=(1.-smoothstep(.0,.028+fwidth(lane)*3.,q))*smoothstep(.29,.72,paperNoise(vec2f(floor(lane*6.3)*.74,w.y*1.23+time*3.)));
 let threads=.85*lines+.23*smoothstep(.64,.89,a)+.23*smoothstep(.77,.96,paperNoise(vec2f(lane*29.,w.y*1.42+time*3.)));
 return sketch(w,vec3f(0.,0.,.09),froth,23.,threads*(1.-froth),.08);
}
@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w+frame.eye.xyz;
 let t=frame.eye.w*run.motion.x;
 let reach=length(i.w);
 let flow=w.xz-frame.wind.xy*(.28*t+.04*breeze(w.xz,.16));
 let ripple=noise4(flow*vec2f(1.35,2.45)+t*.3)-.5;
 let falls=smoothstep(.18,.84,i.climate.w)*smoothstep(.03,.14,i.climate.z);
 var froth=smoothstep(.56,.94,i.climate.x*.88+ripple.b*.39);
 if(falls>.24){return falling(w,w.x*.8+w.z*.6,froth,t);}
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
 var wake=0.;
 var wakeEdge=0.;
 if(reach<18. && run.motion.x>0.){
  for(var j=0;j<2;j++){
   let head=frame.brush[j];
   let tail=frame.brush[j+6];
   let delta=head.xz-tail.xz;
   let span=dot(delta,delta);
   if(head.w>0. && tail.w>0. && span>.0015 && abs(head.y-w.y)<.45){
    let boot=bootSegment(w.xz-tail.xz,delta,span);
    let a=boot.y;
    let lip=abs(boot.x-(.24-.14*a)+ripple.r*.07);
    let bow=(1.-smoothstep(.015,.065,lip))*smoothstep(.0015,.035,span)*(.3+.7*a);
    wake=max(wake,bow);
   }
  }
  for(var bits=heelsAt(w.xz);bits!=0u;bits&=bits-1u){
   let k=firstTrailingBit(bits);
   let heel=run.heels[k].at;
   let age=frame.eye.w-heel.w;
   if(heel.w>0. && age>=0. && age<1.3 && heel.z<w.y+.025 && run.heels[k].push.w>0.){
    let delta=w.xz-heel.xy;
    let r=length(delta);
    let push=run.heels[k].push;
    let facing=dot(delta,push.xy)/max(r,.001);
    let front=r-.09-age*(.93+.32*push.z+.28*facing)+ripple.g*.072+(broken.g-.5)*.043;
    let ring=1.-smoothstep(.016,.061,abs(front));
    let ring2=(1.-smoothstep(.006,.036,abs(r-.04-age*.62+ripple.r*.06)))*.55;
    let fade=(1.-smoothstep(.15,1.3,age))*saturate(.64+.46*run.heels[k].push.z);
    let brokenArc=.42+.58*smoothstep(.04,.59,broken.b+.28*ripple.r);
    let splash=(1.-smoothstep(.03,.31,age))*(1.-smoothstep(.06,.32,r))*broken.g;
    wake=max(wake,max(max(ring,ring2)*brokenArc,splash)*fade);
    wakeEdge=max(wakeEdge,(1.-smoothstep(.003,.019,abs(front+.048)))*brokenArc*fade);
   }
  }
 }
 let wet=smoothstep(0.,.16,depth*(.72+.65*pool.g));
 froth=max(max(froth,glint*.81),max(shore,wake))*smoothstep(.0,.034,depth);
 let ink=max(curl*.42*wet,max(shore*.19,wakeEdge*.72))*(1.-wake);
 let n=mix(normalize(i.n),vec3f(0.,.6,0.),wet);
 var sheet=sketch(w,n,froth,27.,ink,.06);
 sheet.dye=pack4x8unorm(vec4f(wet,smoothstep(.06,1.08,depth),pool.r,1.-daylightAt(w,n)));
 return sheet;
}

fn propTransform(v:Vertex,inst:PropInst,isLeaf:bool)->vec4f{
 let local=vec3f(v.p.xyz)/1024.;
 let d=distance(frame.eye.xz,inst.posKind.xz);
 let kind=inst.posKind.w;
 let isArch=kind>=8.;
 let horizonScale=select(1.-smoothstep(240.,282.,d),1.,isArch);
 var s=local*inst.scaleSeed.xyz*horizonScale;
 // The hoop and the pier recede about one common pivot.
 if(kind==7.){s.y+=inst.rotEnv.w*horizonScale;}

 let isTree=kind>=3. && kind<=6.;
 if(isTree && !isLeaf && inst.rotEnv.w>.01){
  let trunkFit=clamp(inst.rotEnv.w/max(.04,inst.scaleSeed.x*.095),.22,1.18);
  let nearBase=1.-smoothstep(.16,.36,local.y);
  let root=select(0.,1.-smoothstep(.01,.14,local.y),kind==3.);
  let boost=mix(1.,trunkFit,nearBase)*(1.+root*.48);
  s.x*=boost;
  s.z*=boost;
 }

 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 var rot=vec3f(c*s.x-sn*s.z,s.y,sn*s.x+c*s.z);

 if(kind==16.&&v.p.w>=25){
  let tip=saturate(local.y*4.-1.1);
  let t=frame.eye.w*run.motion.x;
  rot.x+=tip*(.08*sin(t*6.+local.y*18.)+.11*frame.wind.w)*run.motion.x;
  rot.y+=tip*.079*sin(t*8.+local.y*7.)*run.motion.x;
 }
 // Subtle organic trunk lean variation per tree instance so silhouettes never look stamped!
 if(isTree){
  let leanAmt=(inst.scaleSeed.w-.5)*.10*max(0.,local.y)*inst.scaleSeed.y;
  rot.x+=c*leanAmt;
  rot.z+=sn*leanAmt;
 }

 // Coherent wind sway on reaching tree branches, foliage sprays and architectural cloth ribbons!
 let swayWeight=max(0.,v.n.w);
 if(isTree && swayWeight>.001 && run.motion.x>0.){
  let g=breeze(inst.posKind.xz+rot.xz*.35,.18+.16*swayWeight);
  let flutter=sin(frame.eye.w*3.1+inst.scaleSeed.w*19.+rot.x*1.7+rot.z*1.3)*.035*frame.wind.w;
  let bendAmt=(.055*frame.wind.w+g*.16+flutter)*swayWeight*inst.scaleSeed.y*.22;
  rot.x+=frame.wind.x*bendAmt;
  rot.z+=frame.wind.y*bendAmt;
  rot.y+=abs(flutter)*swayWeight*.12;
 }else if(isArch && swayWeight>.001 && run.motion.x>0.){
  let g=breeze(inst.posKind.xz+rot.xz*.35,.10+.12*swayWeight);
  let wave=sin(frame.eye.w*4.2+inst.scaleSeed.w*17.+rot.y*2.4+rot.x*1.9);
  let ripple=sin(frame.eye.w*7.1+inst.scaleSeed.w*9.-rot.z*2.7)*.4;
  let lift=(.05+.15*frame.wind.w+.20*g)*(wave+ripple)*swayWeight;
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
 return vec4f(inst.posKind.xyz+rot,horizonScale);
}

fn propNormal(v:Vertex,inst:PropInst)->vec3f{
 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 let n=normalize(v.n.xyz/inst.scaleSeed.xyz);
 return normalize(vec3f(c*n.x-sn*n.z,n.y,sn*n.x+c*n.z));
}

@vertex fn propDepth(v:Vertex,inst:PropInst)->@invariant @builtin(position) vec4f{
 return frame.viewProj*vec4f(propTransform(v,inst,false).xyz,1.);
}

@vertex fn propSolid(v:Vertex,inst:PropInst)->PropVertex{
 let tr=propTransform(v,inst,false);
 let w=tr.xyz;
 let kind=inst.posKind.w;
 let env=select(inst.rotEnv.z,floor(saturate(inst.rotEnv.w)*255.+.5)*4.+1.+saturate(inst.rotEnv.z),kind>=8.);
 var uv=v.uv;
 if(kind>=17.){
  // The quarry packs the dip in UV. Undo the tilt before scaling to metres.
  let p=vec3f(v.p.xyz)/1024.;
  let s=p*inst.scaleSeed.xyz;
  uv=vec2f(s.x-.72*s.z,(p.y-dot(p.xz,v.uv-.5))*inst.scaleSeed.y)+inst.scaleSeed.w*7.;
 }
 return PropVertex(frame.viewProj*vec4f(w,1.),w,propNormal(v,inst),uv,v.colour.r*1.25,env,select(kind,0.,kind==2.&&inst.rotEnv.w==1.),vec2f(inst.scaleSeed.w,f32(v.p.w)));
}

@vertex fn propLeaf(v:Vertex,inst:PropInst)->PropVertex{
 let tr=propTransform(v,inst,true);
 let w=tr.xyz;
 return PropVertex(frame.viewProj*vec4f(w,1.),w,propNormal(v,inst),v.uv,v.colour.r*1.25,inst.rotEnv.z,inst.posKind.w,vec2f(inst.scaleSeed.w,f32(v.p.w)));
}

@vertex fn propSolidShade(v:Vertex,inst:PropInst)->@builtin(position) vec4f{
 let tr=propTransform(v,inst,false);
 return frame.lightVP*vec4f(tr.xyz,1.);
}

@vertex fn propLeafShade(v:Vertex,inst:PropInst)->Shade{
 let tr=propTransform(v,inst,true);
 return Shade(frame.lightVP*vec4f(tr.xyz,1.),v.uv);
}

// The extra bit belongs to stone, not a screen-space radius: no grass,
// travelling leaves, cloth, heroes or water can ever catch the reclaim fire.
@fragment fn propPaint(i:PropVertex)->Sheet{
 var sheet=propSurface(i);
 let tag=round(i.extra.y);
 if((i.kind==9.||(i.kind>=12.&&i.kind<=16.))&&(tag<=4.||tag==24.)){
  sheet.detail.g+=.5;
 }
 return sheet;
}
fn emissive(base:Sheet,dye:vec3f,glow:vec3f)->Sheet{
 var sheet=base;
 sheet.dye=pack4x8unorm(vec4f(dye,1.));
 sheet.colour=vec4f(glow,0.);
 return sheet;
}
fn propSurface(i:PropVertex)->Sheet{
 let w=i.w;
 let n=normalize(i.n)*sign(dot(i.n,frame.eye.xyz-w));
 if(i.kind>=8.){
  if(i.kind>=17.){
   let d=distance(frame.eye.xyz,w);
   return outcrop(w,n,d,saturate(i.snow-1.),i.uv,round(i.extra.y),saturate(i.shade));
  }
  let tag=round(i.extra.y);
  let litBucket=floor(i.snow*.25);
  let lit=litBucket/255.;
  let snow=saturate(i.snow-litBucket*4.-1.);
  let seed=i.extra.x;
  let ao=saturate(i.shade);
  let dusk=smoothstep(.22,.95,frame.mode.z);
  let sunset=sunsetAmount();
  let here=saturate(frame.mode.x);
  let baseShade=max(saturate(.429-.57*dot(n,frame.sun.xyz)-.16*n.y),shadowAt(w,n)*.69);
  let shade=saturate(max(baseShade,(1.-ao)*.62));
  let frost=snow*smoothstep(.42,.74,n.y+.18*(paperNoise(w.xz*1.9)-.5));

  if(tag==25.||tag==26.){
   let core=tag==26.;
   let hot=smoothstep(.19,.62,dot(n,normalize(frame.eye.xyz-w)));
   let fire=select(mix(vec3f(.94,.104,.01),vec3f(1.,.468,.012),hot),vec3f(1.,.897,.361),core);
   var flame=sketch(w,n,0.,28.,0.,.39);
   flame.dye=pack4x8unorm(vec4f(fire,1.));
   flame.colour=vec4f(fire*here*(.08+.07*lit),0.);
   return flame;
  }
  // Lantern brazier ember & flame core (charcoal unlit -> glowing amber + dusk bloom on lit).
  if(tag==23.){
   if(lit>.05){
    let flicker=.92+.08*sin(frame.eye.w*7.3+seed*29.+w.y*5.)*run.motion.x;
    let glowBoost=(.72+1.25*max(dusk,sunset*.75))*lit*flicker*here;
    return emissive(sketch(w,n,.02,28.,0.,.48),mix(vec3f(1.,.74,.22),vec3f(1.,.88,.44),dusk),vec3f(1.08,.66,.16)*glowBoost);
   }
   return sketch(w,n,max(shade,.74),16.,0.,.85);
  }

  // Carved shrine rune diamonds & spirals (deep stone groove unlit -> radiant sacred rune on lit).
  if(tag==24.){
   if(lit>.05){
    let pulse=.52+.26*sin(frame.eye.w*2.6+w.y*1.4+seed*11.)*run.motion.x;
    let runeCol=mix(vec3f(.98,.48,.10),vec3f(1.,.84,.30),pulse);
    let glowBoost=(.58+1.05*max(dusk,sunset*.7))*lit*here;
    return wall(emissive(sketch(w,n,.05,28.,.18,.82),runeCol,vec3f(1.04,.60,.14)*glowBoost),n);
   }
   var sheet=sketch(w,n,max(shade,.58),25.,.52,.92);
   sheet.dye=pack4x8unorm(vec4f(.31,.29,.28,1.));
   return wall(sheet,n);
  }

  // Chalet & watchtower windows (dark twilight slate unlit -> cozy glowing amber on lit).
  if(tag==22.){
   if(lit>.05){
    let glowBoost=(.48+.92*max(dusk,sunset*.65))*lit*here;
    return wall(emissive(sketch(w,n,.06,25.,0.,.72),mix(vec3f(.98,.74,.28),vec3f(1.,.86,.46),dusk),vec3f(1.02,.64,.18)*glowBoost),n);
   }
   var sheet=sketch(w,n,max(shade,.44),25.,.18,.88);
   sheet.dye=pack4x8unorm(vec4f(.19,.24,.31,1.));
   return wall(sheet,n);
  }

  // Steep muted alpine shingled roofs (per-instance tone + world-registered shingle ink + snow).
  if(tag==20.){
   if(frost>.48){return sketch(w,n,shade*.52,15.,0.,.74);}
   let v=fract(seed*3.71);
   var roofCol=mix(vec3f(.34,.39,.46),vec3f(.48,.36,.28),smoothstep(.15,.55,v));
   roofCol=mix(roofCol,vec3f(.41,.35,.38),smoothstep(.55,.80,v));
   roofCol=mix(roofCol,vec3f(.52,.35,.28),smoothstep(.80,1.,v));
   let rp=vec2f(w.x+w.z,w.y*2.4);
   let dx=length(fwidth(rp));
   let row=fract(rp.y+.06*paperNoise(rp*1.4));
   let col=fract(rp.x*1.55+.5*floor(rp.y));
   let course=(1.-smoothstep(.0,.035+dx*1.4,min(row,1.-row)))*.62;
   let tab=(1.-smoothstep(.0,.028+dx*1.1,min(col,1.-col)))*.38;
   let ink=max(course,tab)*(1.-smoothstep(.08,.28,dx));
   var sheet=sketch(w,n,shade,25.,ink,.92);
   sheet.dye=pack4x8unorm(vec4f(roofCol,1.));
   return sheet;
  }

  // Weathered warm lime plaster infill panels (chalet half-timber).
  if(tag==21.){
   let plaster=mix(vec3f(.88,.81,.69),vec3f(.81,.73,.60),fract(seed*4.13));
   let stain=paperNoise(w.xz*2.1+w.y*1.7);
   var sheet=sketch(w,n,saturate(shade*.88+.08*(stain-.5)),25.,0.,.86);
   sheet.dye=pack4x8unorm(vec4f(plaster,1.));
   return wall(sheet,n);
  }

  // Bright vermilion cloth wraps, banners & fluttering ribbons.
  if(tag==12.||tag==11.){return sketch(w,n,baseShade*.85,tag,0.,.92);}

  // 3D folded ivy leaves.
  if(tag==9.){return sketch(w,n,shade*.82,9.,0.,.78);}

  // Dark weathered timber & lighter cedar trim.
  if(tag==6.||tag==7.){
   var sheet=hewn(w,n,tag,shade,.92);
   sheet.detail.r=select(.34+.66*shade,.24+.76*shade,tag==7.);
   return wall(sheet,n);
  }

  // Hammered bronze/iron fittings or deep shadow recesses.
  if(tag==14.||tag==16.){return wall(sketch(w,n,select(shade,max(shade,.68),tag==16.),tag,0.,.88),n);}

  if(i.kind==16.){
   // Carved folds and chisel ridges, not masonry bond lines across a face.
   return wall(sketch(w,n,saturate(shade+.27*(1.-ao)),select(2.,3.,tag==1.),0.,1.),n);
  }
  // Varied weathered limestone ashlar (tags 1, 2, 3) & mossy stone base (tag 4).
  let m=select(clamp(tag,1.,4.),15.,frost>.54);
  var sheet=hewn(w,n,m,select(shade,shade*.52,m==15.),1.);
  if(m==4.){sheet.detail.r*=.91;}
  // Subtle warm local lantern firelight bounce on the stone brazier & hood when lit!
  if(i.kind==15. && lit>.05){
   let bounce=(.16+.52*max(dusk,sunset*.6))*lit*here*(.35+.65*saturate(.5-n.y*.5));
   sheet.colour=vec4f(vec3f(.85,.48,.12)*bounce,0.);
  }
  return wall(sheet,n);
 }

 let tree=i.kind>=3.&&i.kind<=6.;
 var m=select(max(1.,round(i.extra.y)),6.,tree);
 if(i.kind==3.){m=select(7.,9.,i.extra.y==9.);}
 if(i.kind==6.){m=13.;}
 if(i.kind==7.){m=14.;}
 let shade=max(formShade(n),shadowAt(w,n)*.74);
 var sheet=hewn(w,n,m,shade,1.);
 if(m==4.){sheet.detail.r*=.91;}
 if(m==6.){sheet.detail.r=.37+.63*shade;}
 if(m==9.){sheet.detail.r*=.67;sheet.detail.a=.61;}
 if(m==7.){
  let st=i.uv*vec2f(1.,10.);
  var p=vec2f(st.x*40.+1.02*sin(st.y*2.+st.x*43.)+.35*sin(st.y*5.7+st.x*84.)+.11*sin(st.y*11.),st.y);
  p.x+=.145*(paperNoise(vec2f(p.x*1.5,p.y*4.))-.5);
  let mark=abs(fract(p.x)-.5);
  let width=min(.17,fwidth(p.x));
  sheet.detail.b=(1.-smoothstep(.007,.042+width,mark))*smoothstep(.28,.65,smoothN(vec2f(floor(p.x),p.y*2.7)))*.74;
  sheet.detail.r=.11+.77*shade+.18*sin(p.x*1.77);
 }
 if(i.kind==1.||i.kind==2.){return wall(sheet,n);}
 return sheet;
}
fn foliage(w:vec3f,n:vec3f,species:f32,snow:f32)->Sheet{
 // Chip the silhouette with clusters of leaves cut into the volume.
 let q=vec2f(w.x+.51*w.z,w.y-.36*w.x-.63*w.z);
 let leaf=noise4(q*5.7);
 let sprays=noise4(q*16.1+leaf.xy*.74);
 let brushUV=fract(q*vec2f(1.05,1.56)+.18*leaf.rg);
 let dab=textureSampleLevel(strokes,brush,(vec2f(2.,0.)+brushUV)*.25,clamp(log2(distance(w,frame.eye.xyz)*.14),0.,5.));
 let pressure=leaf.g+.73*sprays.r+.39*sprays.b+.49*dab.a;
 let edge=abs(dot(n,normalize(frame.eye.xyz-w)));
 let range=distance(w,frame.eye.xyz);
 if(range<.64||pressure+.92*edge<1.465){discard;}
 let plane=normalize(mix(n,flatFace(w),.24));
 let marks=floor(5.*(leaf.r+.69*sprays.g-.38*dab.a))/5.-.54;
 let shade=saturate(.21+.71*(1.-daylightAt(w,plane))+.74*marks-.14*plane.y);
 return sketch(w,plane,shade,select(species,15.,snow>.55&&plane.y>.45),.36*smoothstep(1.75,2.,pressure),.64);
}
@fragment fn propFoliage(i:PropVertex)->Sheet{
 return foliage(i.w,normalize(i.n),select(9.,8.,i.kind==4.),i.snow);
}

fn heelTrail(root:vec3f)->vec2f{
 var push=vec2f(0.);
 if(distance(root.xz,frame.me.xz)>11.){return push;}
 for(var j=0;j<8;j++){
  let step=run.heels[j].at;
  let age=frame.eye.w-step.w;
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
 let isReed=aboveWater>-.14 && aboveWater<.33 && slope<.84 && i.b.w<.14 && patchNoise.b>.49;
 let camDist=distance(root,frame.eye.xyz);

 let onTrail=trackWear(root.xz)*smoothstep(-.45,.16,-i.a.z)*(1.-smoothstep(.19,.42,slope));
 let meadow=smoothstep(.10,.38,aboveWater)*(1.-smoothstep(.56,1.01,slope))*(1.-onTrail*.84);
 // Short, broad ferns in the rock joints beside fast water. Use the
 // actual supporting triangle, not just the averaged bank gradient.
 let riseAlong=select(vec2f(i.cell.z-i.cell.y,i.cell.y),vec2f(i.cell.x,i.cell.z-i.cell.x),offset.x>offset.y);
 let shelf=smoothstep(.34,.72,slope)*(1.-smoothstep(1.63,2.78,length(riseAlong)));
 let damp=1.-smoothstep(1.8,5.,aboveWater);
 let fern=(1.-smoothstep(.12,.62,i.b.w))*shelf*damp*smoothstep(.02,.25,aboveWater)*smoothstep(.26,.55,clump)*(1.12+.56*patchNoise.b);
 let allow=select(max(fern,meadow),1.,isReed)*(1.-smoothstep(.08,.42,i.a.w))*bandFade;
 if(allow<.08){return blankBlade;}
 let isFlower=!isReed && fern<.22 && bladeIdx==0u && patchNoise.g>.61 && tileDist<20. && tuftHash.x>.57;
 let mass=.28+.35*smoothstep(.09,.87,clump);
 // Fold near stems along the boot sightline instead of triggering
 // the solid-colour occlusion silhouette on the lower legs.
 let ray=frame.eye.xyz-frame.me.xyz;
 let along=saturate(dot(root.xz-frame.me.xz,ray.xz)/max(.01,dot(ray.xz,ray.xz)));
 let toBoot=distance(root,frame.me.xyz+along*ray);
 let clear=mix(.09,1.,smoothstep(.30,1.04,toBoot));
 let H=clear*select(mass*(.62+.54*bladeHash.y),.52+.37*bladeHash.y,isReed)*allow*select(1.,1.16,isFlower);
 let windDir=frame.wind.xy;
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
 let windLean=gustLean*(.29*frame.wind.w+g*.98)*select(1.-.43*fern,.51,isReed)+bladeSide*(fan+.86*(patchNoise.b-.41))+bootPush;
 let hillNorm=normalize(vec3f(i.a.x,1.,i.a.y));
 let tipNorm=normalize(vec3f(i.a.x+windDir.x*g*.19,1.23,i.a.y+windDir.y*g*.19));
 let shrub=step2&&thinning>.74&&clump>.37&&meadow>.24&&!isReed;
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
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,mix(hillNorm,tipNorm,t),vec4f(signX,floor(bladeHash.y*16.),0.,t),kind,daylightAt(w,mix(hillNorm,tipNorm,t)));
}

// Closed rings of uneven boughs, from a buried skirt to one shared tip.
// The same crown turns with the wind, never with the eye.
@vertex fn treeCrown(inst:PropInst,@builtin(vertex_index) id:u32)->CountryVertex{
 let row=id/12u;
 let side=id%12u;
 let t=f32(row)/12.;
 let root=inst.posKind.xyz;
 let spire=inst.posKind.w==8.;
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
 let sway=frame.wind.xy*breeze(root.xz,.17)*.055;
 let shift=skirt+(sway+vec2f(sin(seed),cos(seed))*.045)*t*t*size.y;
 let y=(t-.085+shake.x*.144*radius)*size.y-dot(inst.rotEnv.xy,skirt)*(1.-t);
 let w=root+vec3f(shift.x,y,shift.y);
 let n=normalize(vec3f(axis.x*(1.-t),.17+.59*t*t+.28*shake.x,axis.y*(1.-t)));
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,n,vec4f(t,seed,0.,0.),inst.posKind.w,1.);
}
@fragment fn canopy(i:CountryVertex)->Sheet{
 let n=normalize(i.n);
 let trunk=select(.34,.17,i.kind==8.);
 if(i.climate.x<trunk){
  let groove=noise4(i.w.xz*12.+i.w.y*vec2f(-.54,.7));
  return sketch(i.w,n,.32+.43*groove.r,7.,.21*groove.g,.88);
 }
 return foliage(i.w,n,i.kind,0.);
}

@fragment fn tuft(i:CountryVertex)->Sheet{
 let t=i.climate.w;
 if(i.kind==13.){return sketch(i.w,i.n,.24+.46*(1.-i.light),select(20.,6.,t>.81),0.,.78);}
 if(i.kind==8.||i.kind==9.){
  return sketch(i.w,i.n,.08,select(20.,22.,t>.7),.12,.56);
 }
 let tile=select(4.+i.climate.y%4.,6.,i.kind>9.5);
 let tex=cutout(tile,vec2f(.5+.5*i.climate.x,1.-t));
 if(tex.a<.27){discard;}
 let sh=saturate(.47*tex.r+(1.-i.light)*.63+.14*(1.-t));
 return sketch(i.w,i.n,sh,select(20.,22.,tex.b>.54),max(tex.g,.95*(1.-tex.a))*(1.-.56*smoothstep(6.,24.,distance(i.w,frame.eye.xyz))),.56);
}

// One short ballistic fan per wet contact, shared by rivers and the pool.
@vertex fn droplets(@builtin(vertex_index) j:u32,@builtin(instance_index) index:u32)->Haze{
 let k=index/32u;
 let hit=run.heels[k];
 let water=run.surface[k/4u][k%4u];
 let age=frame.eye.w-hit.at.w;
 let inactive=Haze(vec4f(0.),vec2f(0.),0.,vec3f(0.));
 if(hit.at.w<=0.||water<=hit.at.z||age<0.||age>1.||run.motion.x==0.){return inactive;}
 let seed=hash22(vec2f(f32(index%32u),fract(hit.at.w)*7.));
 let power=hit.push.z;
 let up=(1.5+power*1.5)*(.48+.52*seed.x);
 let y=age*(up-7.5*age);
 if(y<=0.){return inactive;}
 let angle=(seed.y-.5)*4.8;
 let dir=hit.push.xy;
 let side=vec2f(dir.y,-dir.x);
 let fan=dir*cos(angle)+side*sin(angle);
 let p=hit.at.xy+fan*(.08+age*(.77+power*.69))+.46*age*dir;
 let centre=vec3f(p.x,water+y,p.y);
 let uv=quadUV(j);
 let right=billboardRight(centre);
 let size=(.018+.013*power)*(.54+.83*seed.y);
 let axis=vec3f(fan.x,up-15.*age,fan.y);
 let w=centre+(right*uv.x+axis*uv.y*1.12)*size;
 return Haze(frame.viewProj*vec4f(w,1.),uv,smoothstep(.0,.052,y),w);
}
@fragment fn droplet(i:Haze)->@location(0) vec4f{
 let r=dot(i.uv,i.uv);
 let rim=smoothstep(.43,.88,r);
 return vec4f(mix(PAPER,vec3f(.17,.31,.34),rim*.76),i.opacity*(1.-smoothstep(.72,1.,r)));
}

// Delicate airy splash mist strictly at the impact foot of procedural waterfalls (never obscures the falling water curtain!).
@vertex fn fallsMist(@location(0) emitter:vec4f,@builtin(vertex_index) j:u32,@builtin(instance_index) idx:u32)->Haze{
 let uv=quadUV(j);
 let seed=emitter.w;
 let t=frame.eye.w*run.motion.x;
 let age=fract(t*(.38+.14*seed)+seed*3.7+f32(idx)*.23);
 let spread=vec2f(sin(seed*41.+f32(idx)*2.1),cos(seed*29.-f32(idx)*1.7));
 let wind=frame.wind.xy*breeze(emitter.xz,.12)*1.1;
 let centre=emitter.xyz+vec3f(spread.x*age*.73+wind.x*age*age*.4,.04+age*(1.-age)*1.8,spread.y*age*.73+wind.y*age*age*.4);
 let size=vec2f(.83,.42)*(1.+.35*age);
 let right=billboardRight(centre);
 let w=centre+right*(uv.x*size.x)+vec3f(0.,uv.y*size.y,0.);
 let fade=smoothstep(0.,.22,age)*(1.-smoothstep(.52,1.,age))*smoothstep(2.5,7.,distance(frame.eye.xyz,centre));
 return Haze(frame.viewProj*vec4f(w,1.),uv,fade,w);
}

@fragment fn fallsSpray(i:Haze)->@location(0) vec4f{
 let r=dot(i.uv,i.uv);
 if(r>1.){discard;}
 let p=noise4(i.uv*3.2+i.w.xz*.65).rgb-.5;
 let density=smoothstep(.16,.84,1.-r+p.r*.95+p.g*.6)*(1.-smoothstep(.68,1.,r));
 let pigment=coreWipe(i.w);
 let col=stitchAt(vec3f(.93,.96,.97)+p.b*.08,PAPER*(.96+.10*p.b));
 return vec4f(col,density*i.opacity*.83*mix(.50,1.,pigment));
}

// Two frayed ties around the grapple plinth. Their anchor and hoop
// share the exact same instance transform, even at the horizon.
@vertex fn streamer(inst:PropInst,@builtin(vertex_index) vertex:u32)->CountryVertex{
 let corner=corners[vertex%6u];
 let cell=vertex/6u;
 let f=f32(cell/140u);
 let t=(f32(cell%28u)+corner.x)/28.;
 let a=(f32(cell/28u%5u)+corner.y)/5.;
 let time=frame.eye.w*run.motion.x;
 let gust0=breeze(inst.posKind.xz,.08);
 let across=frame.wind.xy;
 let side=vec2f(-across.y,across.x);
 let span=.24+t*(mix(1.074,.99,f)-.112*sin(3.14159*a)*pow(t,8.));
 let flap=gust0*t*(.118*sin(t*9.-time*3.8+1.1+inst.posKind.x)+.041*sin(t*13.-time*6.));
 let y=inst.rotEnv.w-.69-.11*t+.084*sin(7.*t)+.035*t*t+(a-.5)*mix(.174,.106,f)*(1.-.66*pow(t,4.))-f*t*.22+flap;
 let shift=span*across+side*(.143+.086*sin(3.14159*a)+.074*sin(8.*t+a)-f*.04+gust0*t*.16*sin(11.*t-time*4.));
 let w=inst.posKind.xyz+vec3f(shift.x,y,shift.y)*(1.-smoothstep(240.,282.,distance(frame.eye.xz,inst.posKind.xz)));
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,vec3f(0.),vec4f(0.),0.,0.);
}
@fragment fn vermilion(i:CountryVertex)->Sheet{
 let n=flatFace(i.w);
 return sketch(i.w,n,formShade(n),12.,0.,1.);
}

// Two tapered nib strokes and seven turning leaves travel down the same
// wind line. Sample the bed along it so it can climb out of a hollow.
@vertex fn guidingWind(@builtin(vertex_index) vertex:u32,@builtin(instance_index) index:u32)->CountryVertex{
 let corner=corners[vertex%6u]*vec2f(1.,2.)-vec2f(0.,1.);
 let u=(f32(vertex/6u)+corner.x)/36.;
 let lane=f32(index);
 let leaf=index>=2u;
 let time=frame.eye.w*frame.guide.w;
 let pulse=fract(.21*time+.46);
 let phase=select(.47,pulse,frame.guide.w>.5);
 let front=phase*1.52-.26;
 let t=clamp(front+select((u-.5)*.49-lane*.09,(u-.5)*.021+.29*sin(lane*13.),leaf),0.,1.);
 let dist=t*frame.guide.z;
 let dir=frame.guide.xy;
 let side=vec2f(-dir.y,dir.x);
 let tilt=lane*5.2+time*3.;
 let turn=t*6.1+lane*.64-time*1.24;
 let curve=sin(turn)*(.37+t*.72)+select(.84+.35*lane,1.21*sin(lane*3.94),leaf);
 let edge=sin(3.14159*u)*corner.y*smoothstep(0.,.09,t)*(1.-smoothstep(.85,1.,t));
 let width=edge*select(.019+.008*sin(u*15.+lane),.071,leaf);
 let p=frame.me.xz+dist*dir+side*(curve+width*sin(tilt));
 let level=dist/4.25;
 let k=min(3u,u32(level));
 let ground=array<f32,5>(0.,frame.windBed.x,frame.windBed.y,frame.windBed.z,frame.windBed.w);
 let bed=mix(ground[k],ground[k+1u],level-f32(k));
 let y=frame.me.y+bed+1.09+.32*sin(turn*1.51)+select(.22*lane,.42*cos(lane*2.9),leaf)+width*select(1.,cos(tilt),leaf);
 let w=vec3f(p.x,y,p.y);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,vec3f(0.),vec4f(u,corner.y,0.,0.),lane,0.);
}
@fragment fn windStroke(i:CountryVertex)->Sheet{
 if(distance(i.w,frame.eye.xyz)<1.9){discard;}
 let leaf=i.kind>1.;
 let n=flatFace(i.w);
 let edge=smoothstep(.57,.98,abs(i.climate.y));
 let vein=1.-smoothstep(.04,.19,abs(i.climate.y));
 return sketch(i.w,n,select(.03,.24+.25*vein,leaf),select(15.,select(9.,18.,i.kind>5.),leaf),edge*.32,select(.25,.65,leaf));
}
