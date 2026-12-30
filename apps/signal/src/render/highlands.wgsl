// Specialise the same materials for intact paint and for a sheet with
// ink on it. Critical-hit wipes and their recovery need the latter too.
override hasInk:bool=true;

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

struct FallsHaze {
 @builtin(position) pos:vec4f,
 @location(0) uv:vec2f,
 @location(1) fade:f32,
 @location(2) w:vec3f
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

// 4x4 ordered Bayer threshold for smooth non-popping sightline dither fade on foreground trunks & leaves.
fn bayer4(pos:vec2f)->f32{
 let x=u32(pos.x)&3u;
 let y=u32(pos.y)&3u;
 let b=array<f32,16>(
  0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.
 );
 return (b[y*4u+x]+.5)/16.;
}

@group(1) @binding(2) var strokes:texture_2d<f32>;

fn paintedSky(direction:vec3f)->vec3f{
 let up=max(0.,direction.y);
 let drift=frame.eye.w*run.motion.x*.00027;
 let az=atan2(direction.x,-direction.z)/6.283185+.5-drift;
 let blue=mix(vec3f(.88,.89,.88),vec3f(.40,.59,.77),smoothstep(.0,.36,up));
 let wide=noise4(vec2f(az*256.,up*34.));
 let stroke=noise4(vec2f(az*1024.+up*43.,up*112.)+wide.gb*.54);
 let wisps=smoothstep(.55,.93,wide.r*.65+stroke.g*.35);
 var sky=mix(blue,vec3f(.92,.94,.98),wisps*.21*smoothstep(.04,.23,up));
 let uv=vec2f(az,.66-up*1.09)+(stroke.r-.5)*vec2f(.0014,.012);
 let cloud=textureSampleLevel(strokes,brush,vec2f(fract(uv.x),clamp(uv.y,.01,.72)),0.);
 let mask=smoothstep(.16,.91,cloud.a)*smoothstep(.0,.075,up);
 sky=mix(sky,mix(vec3f(.81,.84,.89),cloud.rgb/max(cloud.a,.89),.81)+.041*(stroke.g-.5),mask);
 let glow=pow(max(0.,dot(direction,frame.sun.xyz)),8.)*.095;
 let dayTint=mix(vec3f(1.),min(frame.key.rgb,vec3f(1.04,1.02,.96)),.42);
 return min(vec3f(.99,.98,.97),(sky+vec3f(.96,.90,.74)*glow)*dayTint+vec3f(.012,.024,.058)*(1.-frame.mode.z));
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
 return CountryVertex(frame.viewProj*vec4f(w,1.),w-frame.eye.xyz,n,vec4f(select(i.a.zw,vec2f(max(0.,i.cell.w),0.),isWater),water-bed,i.b.w),0.,0.);
}
@vertex fn earth(i:Plot)->CountryVertex{return highPoint(i,false);}
@vertex fn river(i:Plot)->CountryVertex{return highPoint(i,true);}
@vertex fn hillShade(i:Plot)->@builtin(position) vec4f{return frame.lightVP*vec4f(i.p.xyz,1.);}

// Layered cool atmospheric ridge steps: separates overlapping hills in cerulean-lavender valley air (A.png / B.png).
fn airTint(value:vec3f,w:vec3f)->vec3f{
 let d=distance(w,frame.eye.xyz);
 let valleyAir=mix(vec3f(.43,.58,.73),vec3f(.72,.79,.87),smoothstep(140.,640.,d));
 // Valley floors catch slightly cooler mist while upper ridge silhouettes stay legible and distinct.
 let altitudeRelief=1.-smoothstep(6.,76.,w.y-frame.eye.y*.30)*.36;
 let sky=mix(PAPER,valleyAir*mix(vec3f(1.),min(frame.key.rgb,vec3f(1.04,1.02,.96)),.38),frame.mode.x);
 let rawMist=saturate((.42*(1.-exp(-max(0.,d-26.)*.0048))+.44*smoothstep(160.,700.,d))*altitudeRelief);
 // Preserve crisp C.png graphite ridge shading & contours across distant hills instead of erasing to blank paper.
 let mist=mix(rawMist*.075,rawMist,frame.mode.x);
 return mix(value,sky,mist);
}

fn cloudLight(w:vec3f)->f32{
 let drift=(w.xz-frame.wind.xy*frame.eye.w*run.motion.x*1.15)*.014;
 let cloud=noise4(drift).g*.65+noise4(drift*2.4+vec2f(4.2,1.7)).r*.35;
 return .66+.34*smoothstep(.28,.68,cloud);
}

fn daylightAt(w:vec3f,n:vec3f,d:f32)->f32{
 var light=mix(.06,1.,smoothstep(-.12,.54,dot(n,frame.sun.xyz)))*cloudLight(w);
 if(d<50.){light*=mix(.18,1.,sunlight(w+frame.sun.xyz*.025,n));}
 let bounce=.34*(.14+.16*saturate(n.y));
 return saturate(bounce+(1.-bounce)*light);
}

// Shared gouache shading for procedural terrain, rivers, props & grass.
// Wet graphite keeps its full weight. In daylight the same nib lifts with distance.
fn glaze(w:vec3f,n:vec3f,pigment:vec3f,stain:f32,glowKind:f32,ao:f32,outlineWeight:f32,hatchCoord:vec2f)->Sheet{
 let d=distance(frame.eye.xyz,w);
 return litPaint(w,n,pigment,stain,glowKind,ao,outlineWeight,hatchCoord,daylightAt(w,n,d));
}

fn litPaint(w:vec3f,n:vec3f,pigment:vec3f,stain:f32,glowKind:f32,ao:f32,outlineWeight:f32,hatchCoord:vec2f,lit:f32)->Sheet{
 let d=distance(frame.eye.xyz,w);
 // Warm golden daylight key (A.png / B.png / four.jpg) contrasted against cool blue-teal atmospheric shadow fill.
 let goldenKey=frame.key.rgb*vec3f(1.04,1.01,.91);
 var colour=pigment*mix(frame.shade.rgb,goldenKey,lit)+vec3f(.018,.048,.086)*(1.-lit);
 colour*=mix(.64,1.04,ao);
 if(d<15. && glowKind!=3.){
  colour+=cageLight(w,n);
  if(glowKind!=2.){colour*=1.-.46*bootContact(w);}
 }

 let dark=clamp(.86-lit*.32+stain*.34+(1.-ao)*.34,.18,1.);
 var value=colour;
 if(hasInk){value=drawing(colour,w,hatchCoord,dark,0.);}
 var page=finishPaint(airTint(value,w),w,n);
 let contour=mix(.92,.56,smoothstep(8.,56.,d))*(1.-smoothstep(68.,265.,d));
 page.colour.a=outlineWeight*mix(.94,contour,here);
 return page;
}

// Brushwork: a continuous field of bent, overlapping colour bands.
// Evaluate it under the grass too, so shortening the last tier leaves
// a painted hillside rather than a smooth green plane.
fn meadowLight(p:vec2f,grove:f32,g:f32)->f32{
 let q=vec2f(p.x-.74*p.y,p.y);
 let big=noise4(p*.084);
 let r=noise4(q*.40+big.gb*.64);
 let fine=noise4(q*vec2f(1.,2.74)+r.gb*.41);
 return .48+.43*(r.r-.5)+.19*(fine.b-.5)+.34*(big.r-.5)+.25*(g-.4)-.21*grove;
}
fn straw(light:f32)->vec3f{
 let low=mix(vec3f(.15,.26,.26),vec3f(.44,.54,.32),smoothstep(.07,.49,light));
 let field=mix(low,vec3f(.68,.69,.36),smoothstep(.42,.70,light));
 return mix(field,vec3f(.89,.82,.51),smoothstep(.68,.95,light));
}
fn trackWear(p:vec2f)->f32{
 let track=abs(noise4(p*.11+vec2f(5.1,2.3)+.3*noise4(p*.25).gb).r-.5)+.12*(noise4(p*.38).g-.5);
 return 1.-smoothstep(.006,.036,track);
}
fn meadowPalette(w:vec3f,n:vec3f,grove:f32,snow:f32,depth:f32,windWave:f32)->vec3f{
 let windDir=frame.wind.xy;
 let windPerp=vec2f(-windDir.y,windDir.x);
 let aligned=vec2f(dot(w.xz,windDir),dot(w.xz,windPerp));
 let reach=distance(w,frame.eye.xyz);
 let distant=smoothstep(22.,132.,reach);
 let q=vec2f(w.x-.41*w.z,w.z*.91-w.y*.38);
 let under=noise4(q*vec2f(.107,.21));
 let marks=swatch(MEADOW,vec2f(q.x,-q.y)*.19+under.gb*.26);
 let crossed=swatch(MEADOW,vec2f(q.x-q.y*.7,q.y+q.x*.26)*.23+under.rg*.18);
 let broad=swatch(MEADOW,vec2f(q.x,-q.y)*.042+noise4(w.xz*.038).gb*.48);
 let daub=mix(marks.r,crossed.r,.5)-.68;
 let bank=under.r+.42*(broad.r-.68)+.17*daub;
 let wash=.46*smoothstep(.31,.39,bank)+.32*smoothstep(.56,.64,bank)+.22*smoothstep(.68,.77,bank);
 let sun=dot(n,frame.sun.xyz)-.65;
 let meadow=meadowLight(w.xz,grove,windWave)+.23*daub+.16*sun;
 let pasture=.30+.37*wash-.16*grove+.36*(broad.r-.62)+.19*sun+.17*(windWave-.4);
 var grass=straw(mix(meadow,pasture,distant))+.145*daub+.07*(broad.r-.6);
 let trail=trackWear(w.xz)*(1.-smoothstep(.019,.085,1.-n.y))*smoothstep(-.45,.16,-grove)*(1.-smoothstep(-.22,.06,depth));
 grass=mix(grass,vec3f(.79,.70,.53)+.22*daub,trail*(1.-snow)*.83);
 // Sculpted wind-carved alpine snowdrifts with crisp sastrugi ridges & luminous cerulean shadow hollows!
 if(snow>.01){
  let warp=noise4(w.xz*.12+vec2f(2.7,5.3)).rg*3.8;
  let driftA=noise4(aligned*vec2f(.22,.56)+warp).r;
  let driftB=noise4(aligned*vec2f(.52,1.25)+warp*.72).g;
  let crust=noise4(aligned*vec2f(1.6,3.8)+warp*.4).b;
  let driftRidge=smoothstep(.20,.80,driftA*.54+driftB*.32+crust*.14);
  let snowShadow=vec3f(.42,.61,.84);
  let snowMid=vec3f(.72,.80,.88);
  let snowCrest=vec3f(.90,.91,.89);
  let snowCol=mix(snowShadow,mix(snowMid,snowCrest,smoothstep(.42,.82,driftRidge)),smoothstep(.16,.54,driftRidge));
  // Steep high-altitude faces shed snow cleanly onto exposed alpine slate rock!
  let snowHold=snow*smoothstep(.46,.78,n.y+(driftA-.5)*.22);
  grass=mix(grass,snowCol,snowHold);
 }
 return grass;
}

@fragment fn hillside(i:CountryVertex)->Sheet{
 let w=i.w+frame.eye.xyz;
 // The same shared gradient lights both triangles and the adjoining tile.
 let n=normalize(i.n);
 let grove=i.climate.x;
 let snow=i.climate.y;
 let depth=i.climate.z;
 let strataWarp=noise4(w.xz*.16+vec2f(1.8,6.2)).rg*2.2;
 let slopeBreak=(strataWarp.r-1.1)*.05;
 // Transition steeper riverbanks & hillside walls to earthy rock strata early (ZERO stretched green grass on walls!).
 let bankLoam=smoothstep(.07,.22,1.-n.y+slopeBreak);
 let cliff=smoothstep(.14,.36,1.-n.y+slopeBreak);
 var grass=vec3f(0.);
 if(cliff<1.){grass=meadowPalette(w,n,grove,snow,depth,breeze(w.xz,.06));}
 let spill=smoothstep(.14,.81,i.climate.w)*(1.-smoothstep(.10,.86,-depth));
 let rockMix=max(spill,cliff);
 var base=grass;
 var q=w.xz*1.45;
 if(bankLoam>0. || rockMix>0. || depth>-.87){
  // Project wedges of granite onto the exposed face, not the horizontal
  // plane. Break the bedding at joints and catch light along ledge tops.
  let section=vec2f(w.x-.37*w.z,w.z+.56*w.x);
  let side=smoothstep(.32,.76,abs(n.x));
  let strata=vec2f(section.x,-w.y);
  let block=noise4(strata*vec2f(.71,.95)+strataWarp*.33);
  let rake=strata+vec2f(.48*w.y,.24*section.y)+block.rg*.32;
  let stone=mix(swatch(GRANITE,rake*.23),swatch(GRANITE,vec2f(section.y+.31*w.y,-w.y)*.25),side);
  let grain=swatch(GRANITE,rake*.67+strataWarp*.18);
  let ledge=smoothstep(.42,.53,block.g*.55+stone.r*.32+grain.b*.13);
  let planeFace=saturate(.42+dot(n,frame.sun.xyz)*.53+(block.r-.5)*.45);
  let seam=abs(block.b+.32*(grain.g-.55)-.45);
  let crack=1.-smoothstep(.0,.046,seam);
  // Inclined beds continue across triangles and break at vertical joints.
  // Feather subpixel seams instead of drawing a flashing contour at range.
  let weather=noise4(vec2f(section.x*.09,w.y*.18+section.y*.08));
  let fault=noise4(vec2f(section.y*.34,section.x*.15+.032*w.y));
  let split=smoothstep(.47,.54,fault.g);
  let plane=(w.y+.13*section.x+.06*section.y+.38*strataWarp.r+.28*block.r+.82*weather.b+.37*split)*.72;
  let footprint=max(.012,fwidth(plane));
  let seamHeight=fract(plane+.5)-.5;
  let stratum=(1.-smoothstep(.006,.021+footprint,abs(seamHeight)))*(1.-smoothstep(.04,.31,footprint));
  let rim=(1.-smoothstep(.02,.068+footprint,abs(seamHeight-.09)))*(1.-smoothstep(.07,.34,footprint));
  let slate=mix(stone,grain,.36)*mix(vec3f(.53,.61,.76),vec3f(1.13,1.04,.97),.55*planeFace+.45*ledge);
  let cleft=(1.-smoothstep(.01,.026+fwidth(fault.g),abs(fault.g-.51)))*smoothstep(.39,.66,block.r);
  let broken=smoothstep(.38,.67,.40*weather.g+.38*block.r+.32*grain.g+.23*(fault.r-.5));
  let joints=vec2f(mix(section.x,section.y,side)+w.y*.16,-w.y);
  let splitFace=noise4(joints*vec2f(.77,.14)+block.gb*.26).g;
  let jointGap=abs(splitFace-.48);
  let fracture=(1.-smoothstep(.003,.023+fwidth(splitFace),jointGap))*smoothstep(.30,.72,weather.r)*(1.-smoothstep(.03,.24,footprint));
  let slateRock=slate*(1.-.22*crack-.25*cleft-.26*fracture+(.21*rim-.38*stratum)*broken);
  let mossShelf=swatch(MOSS,rake*.34+block.gb*.19)*vec3f(.65,.82,.83);
  let damp=1.-smoothstep(.5,4.,-depth);
  let tuft=smoothstep(.48,.74,n.y+(block.b-.5)*.51);
  let mossEdge=smoothstep(.52,.67,.34*block.r+.36*grain.g+.3*block.b+.11*n.y);
  let cliffPaint=mix(slateRock,mossShelf,max(tuft,damp*mossEdge*.84)*(1.-snow));
  // Irregular pebbled, sandy & mossy shorelines with organic wet-bank transitions (NO hard straight edge!).
  let pebA=noise4(w.xz*1.8+vec2f(4.1,2.9));
  let pebB=noise4(w.xz*5.2+pebA.rg*1.4);
  let shoreSand=mix(vec3f(.62,.58,.45),vec3f(.78,.72,.54),smoothstep(.24,.78,pebA.r*.58+pebB.g*.42));
  let shoreStone=mix(vec3f(.40,.49,.48),vec3f(.58,.60,.52),smoothstep(.20,.80,pebB.b));
  let pebble=mix(shoreStone,shoreSand,smoothstep(.28,.72,pebA.b));
  let wetDark=mix(1.,.66,smoothstep(-.18,.26,depth));
  let irregularEdge=smoothstep(-.52,-.02,depth+(pebA.r-.5)*.46+(pebB.g-.5)*.24);
  let bank=mix(grass,pebble*wetDark,irregularEdge*.88);
  let earthWall=mix(vec3f(.44,.42,.34),vec3f(.58,.54,.44),ledge);
  let walled=mix(bank,earthWall,bankLoam*(1.-snow*.85)*.58);
  // Exposed dark slate crags break through snow on steep alpine walls!
  base=mix(walled,mix(cliffPaint,slateRock*.78,spill),rockMix);
  q=mix(w.xz,rake,rockMix)*1.45+.051*block.rb;
 }
 var nShaded=n;
 if(snow>.01){
  // Sculpted snowdrift normal perturbation so snow slopes catch genuine directional sunlight & cool cerulean shadows!
  let windDir=frame.wind.xy;
  let windPerp=vec2f(-windDir.y,windDir.x);
  let driftWarp=noise4(w.xz*.12).rg*3.2;
  let dA=noise4(vec2f(dot(w.xz,windDir)*.22,dot(w.xz,windPerp)*.56)+driftWarp);
  let dB=noise4(vec2f(dot(w.xz,windDir)*.54,dot(w.xz,windPerp)*1.28)+driftWarp*.7);
  let snowHold=snow*smoothstep(.46,.78,n.y);
  let driftX=(dA.r-.5)*.82+(dB.g-.5)*.48;
  let driftZ=(dA.g-.5)*.72+(dB.b-.5)*.42;
  nShaded=normalize(n+vec3f(windPerp.x*driftX+windDir.x*driftZ,0.,windPerp.y*driftX+windDir.y*driftZ)*snowHold*.82);
 }
 // Rich graphite slope/ridge tonal hierarchy in ink mode so hillsides & cliffs retain deliberate C.png shading & contours.
 let inkStain=mix(.52,.90,saturate(rockMix+.62*(1.-n.y)+(1.-i.climate.x)*.12));
 return glaze(w,nShaded,base,mix(mix(.22,.78,rockMix),inkStain,1.-frame.mode.x),0.,1.-rockMix*.16,mix(.37,.88,rockMix),q);
}

@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w+frame.eye.xyz;
 let depth=max(0.,i.climate.z);
 let waterSlope=i.climate.w;
 let t=frame.eye.w*run.motion.x;
 let reach=distance(w,frame.eye.xyz);
 let v=normalize(frame.eye.xyz-w);
 let axis=frame.wind.xy;

 // Attenuate high-frequency ripple & specular glint smoothly with distance so far lakes stay painterly (zero stipple!).
 let nearDetail=1.-smoothstep(14.,52.,reach);
 let flow=w.xz-axis*(.28*t+.04*breeze(w.xz,.16));
 let swell=noise4(flow*.38)-.5;
 // True smooth vertex-interpolated WATER-SURFACE slope: ZERO white U-outlines on flat rivers, ZERO sawtooth triangles!
 let falls=smoothstep(.18,.84,waterSlope)*smoothstep(.03,.14,depth);
 let ripple=noise4(vec2f(flow.x*1.35+.30*t,flow.y*2.45-.40*t)+swell.rg*.45)-.5;
 let glintN=noise4(vec2f(flow.x*3.4-.5*t,flow.y*5.8+.7*t))-.5;

 // Irregular translucent shallows warming toward pebbled sandy bed near banks (A.png / B.png, NO uniform white border!).
 let shallowBed=mix(vec3f(.48,.66,.54),vec3f(.24,.70,.66),smoothstep(.02,.32,depth+swell.g*.14));
 let deepCol=vec3f(.10,.44,.56);
 let pool=swatch(LAGOON,flow*vec2f(.19,.28)+swell.rg*.12);
 let shoal=noise4(w.xz*1.8+vec2f(4.1,2.9));
 let gravel=noise4(w.xz*5.2+shoal.rg*1.4);
 let pebbles=mix(vec3f(.28,.37,.35),vec3f(.55,.53,.36),smoothstep(.34,.62,shoal.b+.5*(gravel.g-.5)));
 let waterPaint=mix(mix(shallowBed,deepCol,smoothstep(.18,1.35,depth)),pool*vec3f(.80,.89,1.),.52);
 let waterBase=mix(pebbles,waterPaint,smoothstep(-.04,.36,depth+.19*(shoal.r-.5)+.07*(gravel.g-.5)));

 // Smooth painted sky & valley Fresnel reflection (A.png / B.png luminous turquoise-emerald pools).
 let waveN=normalize(vec3f((swell.r*.11+ripple.g*.08*nearDetail),1.,(swell.g*.11+ripple.r*.08*nearDetail)));
 let reflDir=reflect(-v,waveN);
 let skyRefl=paintedSky(vec3f(reflDir.x,max(.04,reflDir.y),reflDir.z));
 let fresnel=.18+.50*pow(1.-saturate(dot(v,waveN)),3.2);
 var water=mix(waterBase,skyRefl,fresnel*.48);

 // Subtle painted sunlight ripples (faded out at distance).
 let flatWater=1.-smoothstep(.04,.28,falls);
 let glint=smoothstep(.30,.48,ripple.r+glintN.g*.48+swell.b*.35)*smoothstep(.15,.7,dot(waveN,frame.sun.xyz))*flatWater*nearDetail;
 water+=vec3f(.27,.26,.18)*glint;

 // Localized patchy eddy foam ONLY in broken shallow ripples & rapid pockets (never a continuous white outline!).
 let eddyPatch=smoothstep(.58,.86,noise4(w.xz*.68+vec2f(3.2,7.4)).r+swell.b*.32);
 let localFoam=(1.-smoothstep(.06,.32,depth))*eddyPatch*smoothstep(.08,.34,ripple.g+.20)*flatWater;
 water=mix(water,vec3f(.92,.96,.93),localFoam*.48);

 // A falling reach uses the same painted ribbons as Lagoon. Project on
 // both upright planes so even a stream running along X has fine threads.
 let normal=normalize(cross(dpdy(i.w),dpdx(i.w)));
 let across=smoothstep(.24,.80,abs(normal.x));
 let crash=i.climate.x;
 var fallRibbon=0.;
 if(falls>.01){
  let track=-w.y*.24-t*.92;
  let fold=noise4(w.xz*.78+vec2f(.04*track,.0));
  let shift=.25*fold.g+.035*noise4(w.xz*1.6+track).r;
  let first=swatch(FALL,vec2f(w.x*.29+shift,track+fold.b));
  let second=swatch(FALL,vec2f(w.z*.37+shift,.72*track+fold.g));
  let stream=mix(first,second,.24+.52*across);
  let split=noise4(vec2f((w.x*.51+w.z*.69)*5.+shift,-w.y*.54-t*2.7)).g;
  fallRibbon=smoothstep(.43,.88,stream.r+.24*(split-.5)+.22*(fold.b-.5));
  let bright=mix(vec3f(.28,.54,.67),vec3f(.88,.95,.97),fallRibbon);
  let rush=mix(stream*vec3f(.76,.88,1.),bright,.58);
  water=mix(water,rush,smoothstep(.02,.46,falls));
 }
 let surge=crash*.88+ripple.b*.45+swell.r*.23;
 let froth=smoothstep(.35,.64,surge+.12*glintN.g)*smoothstep(.04,.19,depth);
 water=mix(water,vec3f(.87,.94,.94)+.09*ripple.r,froth);
 // Player wakes & expanding boot ripples in streams and shallows!
 if(reach<18. && run.motion.x>0.){
  for(var j=0;j<2;j++){
   let head=frame.brush[j];
   let tail=frame.brush[j+6];
   let delta=head.xz-tail.xz;
   let span=dot(delta,delta);
   if(head.w>0. && tail.w>0. && span>.0015 && abs(head.y-w.y)<.45){
    let a=saturate(dot(w.xz-tail.xz,delta)/span);
    let rel=w.xz-tail.xz-delta*a;
    let lip=abs(length(rel)-(.24-.14*a)+ripple.r*.07);
    let wake=(1.-smoothstep(.015,.065,lip))*smoothstep(.0015,.035,span)*(.3+.7*a);
    water=mix(water,vec3f(.95,.97,.94),wake*.82);
   }
  }
  for(var k=0;k<8;k++){
   let heel=run.heels[k].at;
   let age=frame.eye.w-heel.w;
   if(heel.w>0. && age>=0. && age<1.3 && abs(heel.z-w.y)<.65){
    let r=length(w.xz-heel.xy);
    let ring=1.-smoothstep(.018,.085,abs(r-.09-age*.92+ripple.g*.06));
    let ring2=(1.-smoothstep(.015,.06,abs(r-.04-age*.62+ripple.r*.04)))*.55;
    let fade=1.-smoothstep(.15,1.3,age);
    water=mix(water,vec3f(.96,.98,.94),max(ring,ring2)*fade*.85);
   }
  }
 }

 let q=(w.xz+w.y*vec2f(.36,.84))*1.45;
 let smoothFallN=normalize(mix(normal*sign(normal.y),vec3f(0.,1.,0.),.21));
 var page=glaze(w,normalize(mix(waveN,smoothFallN,falls)),water,.26,0.,1.,.31+.64*falls,q);
 // Diffuse sky fill on aerated water, without blowing out the highlights.
 page.colour=vec4f(mix(page.colour.rgb,airTint(water,w),.74*max(falls,froth)*frame.mode.x),page.colour.a);
 // In graphite mode (C.png): pools show clean horizontal pencil ripples, waterfalls stay paper-white with crisp vertical lines!
 if(hasInk){
  let streak=smoothstep(.46,.76,noise4(vec2f(w.x*.40+w.z*.32,w.z*2.4-w.x*1.6)).g+swell.r*.40);
  let bankShade=1.-smoothstep(.08,1.2,depth);
  let poolInk=mix(PAPER,GRAPHITE,saturate(.06+.18*streak+.20*bankShade));
  let fallLines=smoothstep(.56,.84,fallRibbon)*.38;
  let fallInk=mix(PAPER,GRAPHITE,fallLines);
  let inkWater=mix(poolInk,fallInk,smoothstep(.16,.52,falls));
  page.colour=vec4f(mix(inkWater,page.colour.rgb,here),page.colour.a);
 }
 return page;
}

// Transform Blender-authored prop vertex (quantized 1/1024 m) by per-instance transform & wind gust sway.
fn propTransform(v:Vertex,inst:PropInst,isLeaf:bool)->vec4f{
 let local=vec3f(v.p.xyz)/1024.;
 let d=distance(frame.eye.xz,inst.posKind.xz);
 let horizonScale=1.-smoothstep(240.,282.,d);
 let kind=inst.posKind.w;
 var s=local*inst.scaleSeed.xyz*horizonScale;
 // The hoop and the pier recede about one common pivot.
 if(kind==7.){s.y+=inst.rotEnv.w*horizonScale;}

 let isTree=kind>=3. && kind<=6.;
 if(isTree && !isLeaf && inst.rotEnv.w>.01){
  let trunkFit=clamp(inst.rotEnv.w/max(.04,inst.scaleSeed.x*.095),.22,1.18);
  let nearBase=1.-smoothstep(.32,.68,local.y);
  let boost=mix(1.,trunkFit,nearBase);
  s.x*=boost;
  s.z*=boost;
 }

 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 var rot=vec3f(c*s.x-sn*s.z,s.y,sn*s.x+c*s.z);

 // Subtle organic trunk lean variation per tree instance so silhouettes never look stamped!
 if(isTree){
  let leanAmt=(inst.scaleSeed.w-.5)*.10*max(0.,local.y)*inst.scaleSeed.y;
  rot.x+=c*leanAmt;
  rot.z+=sn*leanAmt;
 }

 // Coherent wind sway on reaching tree branches and layered foliage sprays!
 let swayWeight=max(0.,v.n.w);
 if(isTree && swayWeight>.001 && run.motion.x>0.){
  let g=breeze(inst.posKind.xz+rot.xz*.35,.18+.16*swayWeight);
  let flutter=sin(frame.eye.w*3.1+inst.scaleSeed.w*19.+rot.x*1.7+rot.z*1.3)*.035*frame.wind.w;
  let bendAmt=(.055*frame.wind.w+g*.16+flutter)*swayWeight*inst.scaleSeed.y*.22;
  rot.x+=frame.wind.x*bendAmt;
  rot.z+=frame.wind.y*bendAmt;
  rot.y+=abs(flutter)*swayWeight*.12;
 }
 return vec4f(inst.posKind.xyz+rot,horizonScale);
}

fn propNormal(v:Vertex,inst:PropInst)->vec3f{
 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 let n=normalize(v.n.xyz/inst.scaleSeed.xyz);
 return normalize(vec3f(c*n.x-sn*n.z,n.y,sn*n.x+c*n.z));
}

@vertex fn propSolid(v:Vertex,inst:PropInst)->PropVertex{
 let tr=propTransform(v,inst,false);
 let w=tr.xyz;
 let kind=inst.posKind.w;
 let isTree=kind>=3. && kind<=6.;
 let localH=(f32(v.p.y)/1024.)*inst.scaleSeed.y;
 return PropVertex(frame.viewProj*vec4f(w,1.),w,propNormal(v,inst),v.uv,v.colour.r*1.25,inst.rotEnv.z,kind,vec2f(inst.scaleSeed.w,select(inst.rotEnv.w,localH,isTree)));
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

@fragment fn propPaint(i:PropVertex)->Sheet{
 let w=i.w;
 // Smooth screen-door Bayer dither fade when a tree trunk crosses right in front of the hero (ZERO hard-cut pop!).
 let isTree=i.kind>=3. && i.kind<=6.;
 if(isTree){
  let sight=frame.me.xyz+vec3f(0.,.90,0.)-frame.eye.xyz;
  let delta=w-frame.eye.xyz;
  let along=dot(delta,sight)/max(.001,dot(sight,sight));
  let radius=length(delta-sight*along);
  let inTube=smoothstep(.04,.16,along)*(1.-smoothstep(.84,.96,along));
  let nearEye=1.-smoothstep(.9,2.1,distance(w,frame.eye.xyz));
  let sightFade=inTube*(1.-smoothstep(.16+.24*along,.58+.48*along,radius));
  let fadeAmt=max(nearEye,sightFade*.82);
  if(fadeAmt>bayer4(i.pos.xy)){discard;}
 }

 let flat=normalize(cross(dpdy(w),dpdx(w)));
 let face=flat*sign(dot(flat,frame.eye.xyz-w));
 let isStone=i.kind==2. || i.kind==8.;
 let n=select(normalize(mix(face,normalize(i.n),.66)),normalize(mix(face,normalize(i.n),.28)),isStone);
 let seed=i.extra.x;
 let q=vec2f(w.x*.52+w.z*.41,-w.y*.48+w.z*.29);
 var pigment=vec3f(.5);
 var hatchCoord=(w.xz+w.y*vec2f(.36,.84))*1.45;

 if(i.kind==7.){
  let gleam=pow(saturate(dot(n,normalize(frame.sun.xyz+normalize(frame.eye.xyz-w)))),8.);
  let brass=mix(vec3f(.49,.22,.075),vec3f(1.,.84,.39),smoothstep(-.65,.42,n.y)+.24*gleam);
  return litPaint(w,n,brass,.58,0.,1.,1.,hatchCoord,.7+.3*gleam);
 }else if(isStone){
  let shift=noise4(q*2.7+seed*3.7).gb-.5;
  let section=q*.58+vec2f(seed*3.1,seed*1.7)+shift*.12;
  let rock=mix(swatch(GRANITE,section),swatch(GRANITE,vec2f(q.y-.6*q.x,q.x+.45*q.y)+shift*.15),.47);
  hatchCoord=vec2f((w.x*.77-w.z*.64)+.22*w.y,-w.y*.71+.31*w.z)+.074*shift;
  let moss=swatch(MOSS,w.xz*1.15+vec2f(seed*2.3,0.));
  let mossMask=smoothstep(.64,.88,n.y+(noise4(w.xz*.95).r-.5)*.22)*(1.-i.snow*.85);
  let lichen=smoothstep(.35,.68,noise4(q*2.7).g+.18*n.y+.13*shift.x);
  let cover=select(mossMask*.44,max(.71*mossMask,.82*lichen),i.kind==8.);
  pigment=mix(rock*vec3f(.96,.95,.92),moss*vec3f(.72,.88,.62),cover);
  pigment=mix(pigment,vec3f(.91,.94,.96),i.snow*smoothstep(.25,.76,n.y));
 }else if(i.kind==6.){
  // Pale silver-cream birch bark with subtle dark horizontal lenticels (distinct contrast in groves!).
  let bark=swatch(CEDAR,vec2f(w.y*.42,(w.x+w.z)*1.4)+vec2f(seed*4.1,0.));
  let lenticel=smoothstep(.68,.84,noise4(vec2f((w.x+w.z)*2.4,w.y*6.2+seed*9.)).r);
  pigment=mix(vec3f(.84,.82,.77)*(.88+.18*bark.r),vec3f(.34,.32,.31),lenticel*.58);
  let mossBase=smoothstep(.30,.82,n.y)*smoothstep(1.6,0.,i.extra.y)*.32*(1.-i.snow);
  pigment=mix(pigment,vec3f(.30,.52,.32),mossBase);
  hatchCoord=vec2f((w.x+w.z)*1.55,w.y*.55);
 }else{
  let bark=swatch(CEDAR,vec2f(w.y*.52,(w.x+w.z)*1.35)+vec2f(seed*4.1,0.));
  let tone=select(vec3f(.54,.45,.40),vec3f(.44,.40,.38),i.kind==4.);
  let mossBase=smoothstep(.30,.82,n.y)*smoothstep(2.1,0.,i.extra.y)*.38*(1.-i.snow);
  pigment=mix(bark*tone,vec3f(.32,.52,.32),mossBase);
  // Align trunk graphite hatching vertically with bark grain instead of diagonal zebra rings.
  hatchCoord=vec2f((w.x+w.z)*1.55,w.y*.55);
 }

 return glaze(w,n,pigment*(.86+.22*seed),select(.46,.56,isStone),0.,saturate(i.shade),.82,hatchCoord);
}

@fragment fn propFoliage(i:PropVertex)->Sheet{
 let leafSample=textureSampleBias(paint,brush,i.uv,.22);
 if(leafSample.a<.40){discard;}
 let w=i.w;
 // Smooth screen-door dither near camera lens AND along narrow hero sightline tube so hero stays legible under canopy!
 let sight=frame.me.xyz+vec3f(0.,.90,0.)-frame.eye.xyz;
 let delta=w-frame.eye.xyz;
 let along=dot(delta,sight)/max(.001,dot(sight,sight));
 let radius=length(delta-sight*along);
 let inTube=smoothstep(.04,.16,along)*(1.-smoothstep(.82,.95,along));
 let sightFade=inTube*(1.-smoothstep(.24+.28*along,.68+.52*along,radius))*.82;
 let lensFade=1.-smoothstep(1.1,2.6,distance(w,frame.eye.xyz));
 if(max(lensFade,sightFade)>bayer4(i.pos.xy)){discard;}

 let n=normalize(i.n);
 let seed=i.extra.x;
 let crownTip=i.extra.y;
 let uv=fract(i.uv*4.);
 let p=vec2f(.72*w.x-.64*w.z,-w.y+.36*w.x+.42*w.z);
 let leafTex=swatch(CROWN,uv*.78+p*.14+vec2f(seed*2.1,seed*1.3));


 var base=mix(leafSample.rgb,leafTex,.66)*(.86+.24*leafSample.g);
 if(i.kind==4.){
  // Alpine spruce/pine: deep blue-emerald needles with cool sage sunlit tips.
  base=mix(base*vec3f(.46,.72,.72),base*vec3f(.68,.90,.68),smoothstep(.25,.85,n.y));
 }else if(i.kind==5.){
  // Tall airy woodland orchard: warm sunlit olive-chartreuse crowns.
  base=mix(base*vec3f(.86,1.00,.72),vec3f(.90,.89,.56),smoothstep(.55,.95,n.y+crownTip*.22)*.36);
 }else if(i.kind==6.){
  // Feathery birch/alder: luminous warm golden-sage and sunlit honey-green plumes.
  base=mix(base*vec3f(.92,.98,.66),vec3f(.95,.86,.48),smoothstep(.45,.92,n.y+seed*.25)*.40);
 }else{
  // Ancient pasture oak: rich deep blue-teal shadow interior, lush emerald body, sunlit golden-olive rim.
  let rimSun=smoothstep(.35,.88,dot(n,frame.sun.xyz)+n.y*.32);
  base=mix(base*vec3f(.56,.78,.78),base*vec3f(1.04,1.04,.68),rimSun);
 }
 // Unify fine sprays into shadow masses and lighter outer boughs as
 // their projected size falls. Keep the actual layered silhouette.
 let far=smoothstep(44.,158.,length(delta));
 let canopy=mix(vec3f(.19,.28,.235),vec3f(.56,.62,.34),smoothstep(-.28,.93,n.y+.18*seed));
 base=mix(base,canopy,.24+.46*far);
 base*=mix(vec3f(.86,.95,.96),vec3f(1.08,1.02,.86),seed);
 let snowCap=i.snow*smoothstep(.24,.74,n.y+(leafSample.g-.5)*.35);
 base=mix(base,vec3f(.91,.94,.96),snowCap);

 let backSun=pow(max(0.,dot(normalize(w-frame.eye.xyz),frame.sun.xyz)),4.)*.20;
 let pigment=base+vec3f(.38,.44,.14)*backSun*(1.-snowCap);
 let q=(w.xz+w.y*vec2f(.36,.84))*1.45;
 let leafStain=mix(.74,.46,frame.mode.x);
 // Shade a spray as a volume: individual paper-thin leaves cast onto
 // the world but must not stripe themselves with their own depth map.
 let facing=smoothstep(-.25,.62,dot(n,frame.sun.xyz)+.36*(leafSample.g-.5));
 let lit=.14+.86*facing*cloudLight(w);
 return litPaint(w,n,pigment,leafStain,3.,saturate(.38+.62*i.shade),.68,q,lit);
}

// Smooth critically damped footstep recovery trail in tall grass (bends cleanly under boots, recovers once with no bounce).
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
@vertex fn blade(i:Plot,@builtin(vertex_index) id:u32,@builtin(instance_index) index:u32)->CountryVertex{
 let blankBlade=CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.,0.);
 if(index%26u==25u||i.cell.w<0.){return blankBlade;}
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
 let farReach=select(select(54.,114.,step2),188.,step4);
 let bandMax=select(select(select(farReach,52.,bladeIdx>=1u),28.,bladeIdx>=2u),16.,bladeIdx>=4u);
 if(tileDist>=bandMax){return blankBlade;}
 let thinning=hash22(cellId+.89).x;
 let bandFade=1.-smoothstep(bandMax*(.62+.19*thinning),bandMax,tileDist);
 let tuftHash=hash22(cellId+vec2f(8.7,3.8)*f32(fanIdx)+.5);
 let bladeHash=hash22(cellId+vec2f(11.13,23.47)*f32(bladeIdx)+2.4);
 let centre=vec2f(.24+.52*f32(fanIdx),.5)+(tuftHash-.5)*vec2f(.51,.81);
 let offset=clamp(centre+(bladeHash-.5)*.49+vec2f(fanPos*.17,0.),vec2f(.01),vec2f(.99));
 let dy=dot(i.cell.xyz,vec3f(max(0.,offset.x-offset.y),max(0.,offset.y-offset.x),min(offset.x,offset.y)));
 let broad=smoothstep(30.,59.,tileDist);
 let root=i.p.xyz+vec3f(offset.x*.8,dy,offset.y*.8)*(1.-broad)+vec3f(0.,(i.b.x-i.p.y)*terrainMorph(i)-.044,0.);
 let patchNoise=noise4(root.xz*.42+vec2f(2.1,5.7));
 let clump=patchNoise.r*.72+tuftHash.y*.28;
 let slope=length(i.a.xy);
 let aboveWater=root.y-i.b.z;
 let isReed=aboveWater>-.14 && aboveWater<.33 && slope<.84 && i.b.w<.14 && patchNoise.b>.49;
 let camDist=distance(root,frame.eye.xyz);
 let camClear=smoothstep(.46,1.35,camDist);
 let onTrail=trackWear(root.xz)*smoothstep(-.45,.16,-i.a.z)*(1.-smoothstep(.19,.42,slope));
 let meadow=smoothstep(.10,.38,aboveWater)*(1.-smoothstep(.34,.62,slope))*(1.-onTrail*.84);
 // Short, broad ferns in the rock joints beside fast water. Use the
 // actual supporting triangle, not just the averaged bank gradient.
 let riseAlong=select(vec2f(i.cell.z-i.cell.y,i.cell.y),vec2f(i.cell.x,i.cell.z-i.cell.x),offset.x>offset.y);
 let shelf=smoothstep(.34,.72,slope)*(1.-smoothstep(1.63,2.78,length(riseAlong)));
 let damp=1.-smoothstep(1.8,5.,aboveWater);
 let fern=(1.-smoothstep(.12,.62,i.b.w))*shelf*damp*smoothstep(.02,.25,aboveWater)*smoothstep(.26,.55,clump)*(1.12+.56*patchNoise.b);
 let allow=select(max(fern,meadow),1.,isReed)*(1.-smoothstep(.08,.42,i.a.w))*bandFade*camClear;
 if(allow<.08){return blankBlade;}
 let isFlower=!isReed && fern<.22 && bladeIdx==0u && patchNoise.g>.61 && tileDist<20. && tuftHash.x>.57;
 let mass=.38+.49*smoothstep(.09,.87,clump);
 // Fold near stems along the boot sightline instead of triggering
 // the solid-colour occlusion silhouette on the lower legs.
 let ray=frame.eye.xyz-frame.me.xyz;
 let along=saturate(dot(root.xz-frame.me.xz,ray.xz)/max(.01,dot(ray.xz,ray.xz)));
 let toBoot=distance(root,frame.me.xyz+along*ray);
 let clear=mix(.09,1.,smoothstep(.30,1.04,toBoot));
 let H=clear*select(mass*(.62+.54*bladeHash.y),.52+.37*bladeHash.y,isReed)*allow*select(1.,1.16,isFlower);
 let windDir=frame.wind.xy;
 let bladeSide=normalize(vec2f(frame.viewProj[0].x,frame.viewProj[2].x));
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
  return CountryVertex(frame.viewProj*vec4f(posW,1.),posW,mix(hillNorm,tipNorm,petalT),vec4f(i.a.z,g,bladeHash.y,petalT),kind,daylightAt(posW,hillNorm,camDist));
 }

 let t=array<f32,12>(0.,0.,.49,0.,.49,.49,.49,.49,1.,.49,1.,1.)[vIdx];
 let signX=array<f32,6>(-1.,1.,-1.,1.,1.,-1.)[vIdx%6u];
 let lod=smoothstep(9.,27.,tileDist);
 let side=select(.26+.21*bladeHash.x+.32*lod+.28*fern,.29,isReed);
 let spread=.69+.31*smoothstep(0.,.49,t);
 let width=H*side*signX*spread*(1.+.93*broad+.85*smoothstep(75.,132.,tileDist));
 let lean=windLean*(H*t*(.69+.31*t));
 let rise=H*t*(1.-t*(.24*g+.36*saturate(length(bootPush)))+.19*min(fern,1.)*signX*(tuftHash.y-.5));
 let point=root.xz+lean+bladeSide*width;
 let heel=abs(width)*.05*(1.-smoothstep(0.,.49,t));
 let w=vec3f(point.x,root.y+rise-dot(i.a.xy,bladeSide*width)*(1.-t)*(1.-saturate(fern))-heel,point.y);
 let light=meadowLight(root.xz,i.a.z,g)-.14*fern+.105*(bladeHash.x-.5)+.076*(tuftHash.y-.5);
 let kind=select(select(i.a.z,3.,fern>meadow),10.,isReed);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,mix(hillNorm,tipNorm,t),vec4f(signX,floor(bladeHash.y*16.),light,t),kind,daylightAt(w,mix(hillNorm,tipNorm,t),camDist));
}

@fragment fn tuft(i:CountryVertex)->Sheet{
 let t=i.climate.w;
 let light=i.climate.z;
 var c=straw(light+.26*(t-.44));
 if(i.kind<=3. || i.kind>9.5){
  // In graphite leave the paper between the pencil strokes open.
  // Never lay a broad paper-coloured rectangle across the hillside.
  if(hasInk && coreWipe(i.w)<.5){
   let d=distance(i.w,frame.eye.xyz);
   let seed=i.climate.y*.271;
   let bend=i.climate.x+.25*sin(seed*24.)*t*t;
   let line=bend*1.68+.5;
   let across=(fract(line)-.5)/max(.001,fwidth(line));
   let lengthMix=fract(seed+.61*floor(line));
   let taper=smoothstep(.04,.24,t)*(1.-smoothstep(.48+.21*lengthMix,.89,t));
   let weight=pencil(t*68.,across,d,seed+floor(line),taper*.81);
   if(weight<.13 || lengthMix<.18){discard;}
   var ink=finishPaint(mix(PAPER,GRAPHITE,weight*.77),i.w,i.n);
   ink.colour.a=1.;
   return ink;
  }
  if(i.kind==3.){
   let leaf=textureSample(paint,brush,vec2f(.125+.12*i.climate.x,.495-.24*t));
   if(leaf.a<.42){discard;}
   let spray=fract(i.climate.y*.38197);
   let flush=smoothstep(.32,1.08,t+.39*light+.76*(leaf.g-.48)+.18*(spray-.5));
   let tip=mix(vec3f(.32,.61,.41),vec3f(.78,.81,.35),spray);
   c=mix(vec3f(.09,.26,.24),tip,flush)+.22*(leaf.g-.5);
  }else if(i.kind>9.5){
   let reed=textureSample(paint,brush,vec2f(.375+.12*i.climate.x,.747-.244*t));
   if(reed.a<.42){discard;}
   c=mix(vec3f(.16,.36,.32),vec3f(.62,.67,.34),smoothstep(.14,.94,t+light*.21));
  }else{
   let uv=vec2f((i.climate.y+.5+.45*i.climate.x)/16.,.989-.236*t);
   let stamp=textureSample(strokes,brush,uv);
   if(stamp.a<.47+.4*(1.-smoothstep(.0,.21,t))){discard;}
   c+=(stamp.r-.55)*.16;
  }
 }else if(t>.70){
  c=select(vec3f(.95,.60,.72),mix(vec3f(.95,.82,.38),vec3f(.97,.94,.85),light),i.kind>8.5);
 }
 let q=(i.w.xz+i.w.y*vec2f(.36,.84))*1.45;
 // Blend into the actual painted receiver rather than reconstructing
 // the hillside (and its shadow and wind phase) on every lower bristle.
 var sheet=litPaint(i.w,i.n,c,.26,2.,.97+.03*t,.05,q,i.light);
 sheet.colour.a=select(1.,smoothstep(.12,.46,t),i.kind<=3.);
 return sheet;
}

// Delicate airy splash mist strictly at the impact foot of procedural waterfalls (never obscures the falling water curtain!).
@vertex fn fallsMist(@location(0) emitter:vec4f,@builtin(vertex_index) j:u32,@builtin(instance_index) idx:u32)->FallsHaze{
 let uv=vec2f(f32(j%2u),f32(j/2u))*2.-1.;
 let seed=emitter.w;
 let t=frame.eye.w*run.motion.x;
 let age=fract(t*(.38+.14*seed)+seed*3.7+f32(idx)*.23);
 let spread=vec2f(sin(seed*41.+f32(idx)*2.1),cos(seed*29.-f32(idx)*1.7));
 let wind=frame.wind.xy*breeze(emitter.xz,.12)*1.1;
 let centre=emitter.xyz+vec3f(spread.x*age*.73+wind.x*age*age*.4,.04+age*(1.-age)*1.8,spread.y*age*.73+wind.y*age*age*.4);
 let size=vec2f(.83,.42)*(1.+.35*age);
 let right=normalize(cross(vec3f(0.,1.,0.),frame.eye.xyz-centre));
 let w=centre+right*(uv.x*size.x)+vec3f(0.,uv.y*size.y,0.);
 let fade=smoothstep(0.,.22,age)*(1.-smoothstep(.52,1.,age))*smoothstep(2.5,7.,distance(frame.eye.xyz,centre));
 return FallsHaze(frame.viewProj*vec4f(w,1.),uv,fade,w);
}

@fragment fn fallsSpray(i:FallsHaze)->@location(0) vec4f{
 let r=dot(i.uv,i.uv);
 if(r>1.){discard;}
 let p=noise4(i.uv*3.2+i.w.xz*.65).rgb-.5;
 let density=smoothstep(.16,.84,1.-r+p.r*.95+p.g*.6)*(1.-smoothstep(.68,1.,r));
 let pigment=coreWipe(i.w);
 let col=stitchAt(vec3f(.93,.96,.97)+p.b*.08,PAPER*(.96+.10*p.b));
 return vec4f(col,density*i.fade*.83*mix(.50,1.,pigment));
}
