struct Plot { @location(0) p:vec4f, @location(1) a:vec4f, @location(2) b:vec4f }
struct PropInst { @location(4) posKind:vec4f, @location(5) scaleSeed:vec4f, @location(6) rotEnv:vec4f }

struct CountryVertex {
 @invariant @builtin(position) pos:vec4f,
 @location(0) w:vec3f,
 @location(1) n:vec3f,
 @location(2) climate:vec4f,
 @location(3) @interpolate(flat) kind:f32
}

struct PropVertex {
 @invariant @builtin(position) pos:vec4f,
 @location(0) w:vec3f,
 @location(1) n:vec3f,
 @location(2) uv:vec2f,
 @location(3) shade:f32,
 @location(4) snow:f32,
 @location(5) @interpolate(flat) kind:f32,
 @location(6) @interpolate(flat) extra:vec2f
}

struct FallsHaze {
 @builtin(position) pos:vec4f,
 @location(0) uv:vec2f,
 @location(1) fade:f32,
 @location(2) w:vec3f
}

// Coherent traveling pressure wave shared with the hero's cloak, branches and water.
fn breeze(w:vec2f,delay:f32)->f32{
 let front=gust(w-frame.wind.xy*run.motion.w,delay);
 // Broad diagonal traveling meadow wave (like gust.mp4) layered onto the pressure strip.
 let phase=dot(w,frame.wind.xy)*.145-frame.eye.w*run.motion.x*2.05-delay*3.6;
 let cross=dot(w,vec2f(-frame.wind.y,frame.wind.x))*.055;
 let wave=.5+.5*sin(phase+sin(cross+frame.eye.w*run.motion.x*.42)*1.35);
 let rolling=wave*wave*(.65+.35*sin(phase*.47-cross*1.2));
 return saturate(front*.62+rolling*.78)*run.motion.x;
}

// Hand-painted cumulus sky shared by Lagoon, procedural horizon and water reflections.
fn paintedSky(direction:vec3f)->vec3f{
 let elev=max(0.,direction.y);
 let zenith=smoothstep(0.,.62,elev);
 let skyZenith=vec3f(.27,.59,.88);
 let skyMid=vec3f(.53,.79,.95);
 let skyHorizon=vec3f(.86,.93,.96);
 var sky=mix(skyHorizon,mix(skyMid,skyZenith,smoothstep(.16,.82,zenith)),smoothstep(0.,.26,elev));

 // Project onto a gently curved cloud dome so cumulus billows near the horizon without stretching.
 let domeH=elev+.165;
 let drift=frame.wind.xy*frame.eye.w*run.motion.x*.0045;
 let uv=direction.xz/domeH*1.15-drift;
 let n1=noise4(uv*1.55+vec2f(3.7,1.9));
 let n2=noise4(uv*3.65-vec2f(2.1,4.8)+n1.rg*.45);
 let n3=noise4(uv*8.4+n2.gb*.35);
 // Sculptural cumulus massing (A.png / B.png big bright billowing cloud towers + wispy cirrus).
 let bank=n1.r*.62+n2.g*.28+n3.b*.10;
 let band=smoothstep(.02,.12,elev)*(1.-smoothstep(.46,.80,elev));
 let cloudMask=smoothstep(.44,.57,bank)*band;

 // Sunlit warm cream tops vs cool periwinkle-blue shadow bellies.
 let sunStep=direction.xz-frame.sun.xz*.11;
 let uvSun=sunStep/domeH*1.15-drift;
 let s1=noise4(uvSun*1.55+vec2f(3.7,1.9)).r*.64+noise4(uvSun*3.65-vec2f(2.1,4.8)).g*.36;
 let lit=saturate(.50+(bank-s1)*4.8+smoothstep(.06,.32,elev)*.30+max(0.,dot(direction,frame.sun.xyz))*.24);
 let cloudShadow=vec3f(.64,.78,.91);
 let cloudMid=vec3f(.91,.94,.96);
 let cloudTop=vec3f(1.,.985,.92);
 let cloudCol=mix(cloudShadow,mix(cloudMid,cloudTop,smoothstep(.44,.76,lit)),smoothstep(.16,.52,lit));

 // Soft high cirrus streaks across upper cerulean sky.
 let cirrusUv=direction.xz/max(.22,elev+.12)*vec2f(.55,2.2)-drift*1.4;
 let cirrus=smoothstep(.64,.84,noise4(cirrusUv*2.6).r*.65+noise4(cirrusUv*7.1).g*.35)*smoothstep(.14,.42,elev)*(1.-smoothstep(.62,.92,elev))*.45;

 sky=mix(sky,cloudCol,cloudMask*.94);
 sky=mix(sky,vec3f(.96,.98,.99),cirrus*(1.-cloudMask*.6));
 // Warm atmospheric bloom around the sun side of the horizon.
 let sunGlow=pow(max(0.,dot(normalize(direction),frame.sun.xyz)),7.)*.18;
 return (sky+vec3f(1.,.93,.76)*sunGlow)*mix(vec3f(1.),frame.key.rgb,.55)+vec3f(.012,.024,.058)*(1.-frame.mode.z);
}

fn highPoint(i:Plot,isWater:bool)->CountryVertex{
 let dist=abs(i.p.xz-frame.eye.xz);
 let morph=smoothstep(2.65,3.3,max(dist.x,dist.y)/i.p.w)*smoothstep(20.,40.,max(abs(i.p.x),abs(i.p.z)));
 let bed=mix(i.p.y,i.b.x,morph);
 let water=mix(i.b.z,i.b.y,morph);
 let w=vec3f(i.p.x,select(bed,water,isWater),i.p.z);
 let n=normalize(vec3f(i.a.x,1.,i.a.y));
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,n,vec4f(i.a.zw,water-bed,i.b.w),0.);
}
@vertex fn earth(i:Plot)->CountryVertex{return highPoint(i,false);}
@vertex fn river(i:Plot)->CountryVertex{return highPoint(i,true);}
@vertex fn hillShade(i:Plot)->@builtin(position) vec4f{return frame.lightVP*vec4f(i.p.xyz,1.);}

// Layered atmospheric perspective: keeps overlapping mountain ridges crisp in cool valley air (no flat fog wall).
fn airTint(value:vec3f,w:vec3f)->vec3f{
 let d=distance(w,frame.eye.xyz);
 let valleyAir=mix(vec3f(.42,.68,.84),vec3f(.70,.86,.95),smoothstep(160.,660.,d));
 // Slight cool lift in lower valleys so overlapping ridge crests step back cleanly like A.png/B.png.
 let altitudeRelief=1.-smoothstep(8.,82.,w.y-frame.eye.y*.32)*.34;
 let sky=mix(PAPER,valleyAir*mix(vec3f(1.),frame.key.rgb,.46),frame.mode.x);
 let mist=saturate((.38*(1.-exp(-max(0.,d-22.)*.0044))+.46*smoothstep(170.,720.,d))*altitudeRelief);
 return mix(value,sky,mist);
}

// Shared gouache shading for procedural terrain, rivers, props & grass.
// ZERO scenery outlines in paint mode (here == 1), crisp graphite contours in ink mode (here == 0).
fn glaze(w:vec3f,n:vec3f,pigment:vec3f,stain:f32,glowKind:f32,ao:f32,outlineWeight:f32)->Sheet{
 let d=distance(frame.eye.xyz,w);
 let cloudDrift=(w.xz-frame.wind.xy*frame.eye.w*run.motion.x*1.15)*.016;
 let cloud=noise4(cloudDrift).g*.68+noise4(cloudDrift*2.7+vec2f(4.2,1.7)).r*.32;
 let nl=dot(n,frame.sun.xyz);
 let direct=mix(.06,1.,smoothstep(-.12,.52,nl));
 var light=direct*(.78+.22*smoothstep(.26,.68,cloud));
 if(d<50.){
  let sh=sunlight(w+frame.sun.xyz*.025,n);
  light*=mix(.16,1.,sh);
 }
 let bounce=.12+.14*saturate(n.y);
 let lit=saturate(bounce*.35+(1.-bounce*.35)*light);
 var colour=pigment*mix(frame.shade.rgb,frame.key.rgb,lit)+vec3f(.016,.042,.076)*(1.-lit);
 colour*=mix(.62,1.06,ao);
 if(d<15.){
  colour+=cageLight(w,n);
  colour*=1.-.46*bootContact(w);
 }
 if(glowKind==6.){colour=vec3f(1.,.88,.50);}
 let q=(w.xz+w.y*vec2f(.36,.84))*1.45;
 let dark=clamp(.66-lit*.48+stain*.30+(1.-ao)*.28,0.,1.);
 var value=colour;
 if(!whole()){value=drawing(colour,w,q,dark,0.);}
 var page=finishPaint(airTint(value,w),w,n);
 page.colour.a=(1.-here)*outlineWeight*mix(.85,.18,smoothstep(8.,58.,d));
 return page;
}

// Aperiodic multi-scale painterly gouache meadow palette matching A.png / B.png / four.jpg (zero swirls!).
// Note: noise4(p) samples 1 texel per 1.0 unit of p (p / 256.), so frequencies are calibrated in world metres.
fn meadowPalette(w:vec3f,grove:f32,snow:f32,depth:f32,windWave:f32)->vec3f{
 let windDir=frame.wind.xy;
 let windPerp=vec2f(-windDir.y,windDir.x);
 let aligned=vec2f(dot(w.xz,windDir),dot(w.xz,windPerp));
 let broad=noise4(w.xz*.14+vec2f(1.3,7.1));
 let midNoise=noise4(w.xz*.48+broad.rg*2.2);
 let stroke=noise4(aligned*vec2f(.85,3.2)+midNoise.gb*1.4);
 let fine=noise4(aligned*vec2f(2.4,8.6)+stroke.rg*1.1);

 // Warm painterly olive-sage-gold swells vs cool emerald-teal shadow hollows (never neon lime!).
 let sunMeadow=vec3f(.48,.66,.27);
 let warmTip=vec3f(.82,.83,.46);
 let coolHollow=vec3f(.21,.46,.36);
 let groveMoss=vec3f(.20,.43,.33);

 let warmth=saturate(.50+(broad.r-.5)*.72+(midNoise.g-.5)*.46-grove*.50);
 var grass=mix(coolHollow,sunMeadow,smoothstep(.14,.86,warmth));
 grass=mix(grass,groveMoss,smoothstep(.12,.72,grove));

 // Broad painterly brushstroke bands & traveling gust sunlight shimmer continuous with near 3D grass!
 let brushBand=smoothstep(.24,.78,stroke.r*.60+fine.g*.40);
 grass=mix(grass*.87,mix(grass,warmTip,.44),brushBand);
 grass=mix(grass,warmTip*1.03,windWave*.30*(1.-snow));

 // Narrow winding dusty-ochre footpath (~2.5m wide, like A.png/B.png's sunlit trail!).
 let trailField=abs(noise4(w.xz*.11+vec2f(5.1,2.3)).r-.5)+.22*(noise4(w.xz*.38).g-.5);
 let trail=(1.-smoothstep(.012,.042,trailField))*smoothstep(-.5,.16,-grove)*(1.-smoothstep(-.4,.2,depth))*(1.-snow);
 let dust=noise4(w.xz*5.5+midNoise.rg*1.8);
 let earthPath=mix(vec3f(.56,.49,.37),vec3f(.76,.67,.52),smoothstep(.18,.82,fine.b*.5+dust.r*.5));
 grass=mix(grass,earthPath,trail*.78);

 // Wind-sculpted snowdrifts (sastrugi) with sheltered cool cerulean-violet hollows & warm cream sunlit crests!
 if(snow>.01){
  let sastrugi=noise4(aligned*vec2f(.28,1.15)+vec2f(2.4,6.1));
  let ripple=noise4(aligned*vec2f(.92,3.6)+sastrugi.rg*1.6);
  let fineDrift=noise4(aligned*vec2f(2.6,9.2)+ripple.gb*1.2);
  let driftRidge=smoothstep(.16,.84,sastrugi.r*.50+ripple.g*.34+fineDrift.b*.16);
  let snowShadow=vec3f(.42,.60,.82);
  let snowMid=vec3f(.70,.79,.89);
  let snowCrest=vec3f(.86,.86,.82);
  let snowPaint=mix(snowShadow,mix(snowMid,snowCrest,smoothstep(.42,.84,driftRidge)),smoothstep(.10,.56,driftRidge));
  return mix(grass,snowPaint,snow);
 }
 return grass;
}

@fragment fn hillside(i:CountryVertex)->Sheet{
 let w=i.w;
 let n=normalize(i.n);
 let cliff=1.-smoothstep(.54,.84,n.y);
 let wash=noise4(w.xz*.42);
 let detail=noise4(w.xz*1.6+w.y*.85);
 let windWave=breeze(w.xz,.05);
 let snow=smoothstep(.04,.86,i.climate.y+.28*(wash.g-.5)-cliff*.42);
 let depth=i.climate.z;

 var grass=meadowPalette(w,i.climate.x+.18*(wash.b-.5),snow,depth,windWave);

 // Aperiodic hand-painted chiseled cliff planes (ZERO mirror-tile diamonds, crisp gouache rock strata!).
 let rockCoord=vec2f(w.x*.85+w.z*.68,-w.y*1.05);
 let rockRot=vec2f(w.x*1.45-w.z*1.25,-w.y*1.85);
 let nA=noise4(rockCoord+vec2f(3.2,1.7));
 let nB=noise4(rockRot*1.2+nA.rg*1.8);
 let nC=noise4(rockCoord*3.6+nB.gb*1.5);
 let ledge=smoothstep(.28,.64,fract(-w.y*.34+nA.r*.95+.32*nB.g));
 let facet=smoothstep(.22,.76,abs(nB.r-.5)*1.9+nC.g*.45);
 let rockDark=vec3f(.32,.44,.57);
 let rockMid=vec3f(.52,.60,.66);
 let rockLit=vec3f(.73,.74,.69);
 let slateRock=mix(rockDark,mix(rockMid,rockLit,smoothstep(.32,.76,facet)),smoothstep(.14,.70,ledge*.55+nA.b*.45));
 let mossShelf=mix(vec3f(.25,.49,.33),vec3f(.52,.64,.30),detail.r);
 let cliffPaint=mix(slateRock,mossShelf,smoothstep(.50,.78,n.y+wash.r*.22)*(1.-snow*.82));

 // Aperiodic pebbled & mossy riverbanks (no mirror tiling, no flat smooth mud!).
 let pebA=noise4(w.xz*2.8+vec2f(4.1,2.9));
 let pebB=noise4(w.xz*7.4+pebA.rg*1.4);
 let pebble=mix(vec3f(.43,.50,.47),vec3f(.69,.64,.52),smoothstep(.22,.78,pebA.r*.55+pebB.g*.45));
 let wetDark=mix(1.,.72,smoothstep(-.14,.22,depth));
 let bank=mix(grass,pebble*wetDark,smoothstep(-.26,.16,depth+(wash.g-.5)*.22)*.82);
 let base=mix(bank,cliffPaint,cliff);

 // Perturb snow normals so wind-carved sastrugi drifts catch crisp directional sun & cool shadows!
 let windDir=frame.wind.xy;
 let windPerp=vec2f(-windDir.y,windDir.x);
 let sastrugiN=(noise4(vec2f(dot(w.xz,windDir)*.36,dot(w.xz,windPerp)*1.45)).r-.5)*2.;
 let rippleN=(noise4(vec2f(dot(w.xz,windDir)*1.15,dot(w.xz,windPerp)*4.2)).g-.5)*2.;
 let driftSlope=(sastrugiN*.52+rippleN*.28)*snow;
 let nShaded=normalize(n+vec3f(windPerp.x*driftSlope,0.,windPerp.y*driftSlope));
 return glaze(w,nShaded,base,cliff*.72,0.,1.-cliff*.12,1.);
}

@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w;
 let depth=max(0.,i.climate.z);
 let faceN=normalize(cross(dpdy(w),dpdx(w)));
 let falls=1.-smoothstep(.68,.95,abs(faceN.y));
 let t=frame.eye.w*run.motion.x;
 let v=normalize(frame.eye.xyz-w);
 let axis=frame.wind.xy;

 // Turquoise-jade painterly gouache water matching the Lagoon and A.png/B.png.
 let flow=w.xz-axis*(.28*t+.04*breeze(w.xz,.16));
 let swell=noise4(flow*.42)-.5;
 let ripple=noise4(vec2f(flow.x*1.55+.35*t,flow.y*2.85-.45*t)+swell.rg*.45)-.5;
 let glintN=noise4(vec2f(flow.x*4.2-.6*t,flow.y*7.4+.9*t))-.5;

 let shallowCol=vec3f(.31,.76,.70);
 let deepCol=vec3f(.11,.47,.57);
 let waterBase=mix(shallowCol,deepCol,smoothstep(.08,1.35,depth));

 // Sky & hillside Fresnel reflection so rivers & lakes glow like A.png/B.png!
 let waveN=normalize(vec3f((swell.r*.14+ripple.g*.10),1.,(swell.g*.14+ripple.r*.10)));
 let reflDir=reflect(-v,waveN);
 let skyRefl=paintedSky(vec3f(reflDir.x,max(.04,reflDir.y),reflDir.z));
 let fresnel=.18+.52*pow(1.-saturate(dot(v,waveN)),3.2);
 var water=mix(waterBase,skyRefl,fresnel*.72);

 // Crisp painted sunlight ripple highlights (suppressed on vertical waterfall faces to prevent aliasing).
 let flatWater=1.-smoothstep(.04,.28,falls);
 let glint=smoothstep(.26,.44,ripple.r+glintN.g*.55+swell.b*.35)*smoothstep(.15,.7,dot(waveN,frame.sun.xyz))*flatWater;
 water+=vec3f(.44,.42,.26)*glint;

 // Natural lacy shoreline foam & rapids whitewater foam.
 let shoreFoam=(1.-smoothstep(.02,.28,depth+swell.r*.14))*smoothstep(-.18,.28,ripple.g+swell.b*.6)*flatWater;
 water=mix(water,vec3f(.95,.98,.94),shoreFoam*.78);

 // Steep waterfall cascade tongues with painterly vertical aqua & cream-white silk ribbons (matches A/B, zero speckles!).
 // Avoid dot(w.xz, faceN) which amplifies dpdx/dpdy quad jitter at large procedural world coordinates.
 if(falls>.02){
  let u1=(w.x*.71+w.z*.70)*.62;
  let u2=(w.x*-.70+w.z*.71)*.62;
  let ribbonA=noise4(vec2f(u1+swell.r*.16,w.y*.18+t*1.25)).r;
  let ribbonB=noise4(vec2f(u2*1.45-swell.g*.12,w.y*.30+t*1.85)).g;
  let channel=smoothstep(.20,.80,ribbonA*.60+ribbonB*.40);
  let foamRibbon=smoothstep(.52,.84,ribbonB*.62+ribbonA*.48);
  let aquaSheet=mix(vec3f(.28,.69,.82),vec3f(.62,.87,.93),channel);
  let cascadeCol=mix(aquaSheet,vec3f(.92,.96,.96),foamRibbon*.82);
  water=mix(water,cascadeCol,smoothstep(.04,.42,falls));
 }

 // Player wakes & expanding boot ripples in streams and shallows!
 let reach=distance(w,frame.eye.xyz);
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
    water=mix(water,vec3f(.96,.98,.95),wake*.82);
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
    water=mix(water,vec3f(.97,.99,.95),max(ring,ring2)*fade*.85);
   }
  }
 }

 return glaze(w,select(waveN,faceN,falls>.3),water,.06,0.,1.,.35);
}

// Transform Blender-authored prop vertex (quantized 1/1024 m) by per-instance transform & wind gust sway.
fn propTransform(v:Vertex,inst:PropInst,isLeaf:bool)->vec4f{
 let local=vec3f(v.p.xyz)/1024.;
 let d=distance(frame.eye.xz,inst.posKind.xz);
 // Smooth horizon taper only at very far valley edge (zero sudden tree popping!).
 let horizonScale=1.-smoothstep(240.,282.,d);
 let kind=inst.posKind.w;
 var s=local*inst.scaleSeed.xyz*horizonScale;

 // Match collision trunk girth cleanly on broadleaf/pine trunks while keeping natural root flare & crown spread.
 let isTree=kind>=3. && kind<=5.;
 if(isTree && !isLeaf && inst.rotEnv.w>.01){
  let trunkFit=clamp(inst.rotEnv.w/(max(.05,inst.scaleSeed.x*.06)),.75,1.45);
  let nearBase=1.-smoothstep(.15,.55,local.y);
  let boost=mix(1.,trunkFit,nearBase);
  s.x*=boost;
  s.z*=boost;
 }

 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 var rot=vec3f(c*s.x-sn*s.z,s.y,sn*s.x+c*s.z);

 // Coherent wind sway on reaching tree branches and layered foliage sprays!
 let swayWeight=max(0.,v.n.w);
 if(isTree && swayWeight>.001 && run.motion.x>0.){
  let g=breeze(inst.posKind.xz+rot.xz*.35,.18+.16*swayWeight);
  let flutter=sin(frame.eye.w*3.1+inst.scaleSeed.w*19.+rot.x*1.7+rot.z*1.3)*.035;
  let bendAmt=(.055+g*.16+flutter)*swayWeight*inst.scaleSeed.y*.22;
  rot.x+=frame.wind.x*bendAmt;
  rot.z+=frame.wind.y*bendAmt;
  rot.y+=abs(flutter)*swayWeight*.12;
 }
 return vec4f(inst.posKind.xyz+rot,horizonScale);
}

fn propNormal(v:Vertex,inst:PropInst)->vec3f{
 let c=inst.rotEnv.x;
 let sn=inst.rotEnv.y;
 let n=v.n.xyz;
 return normalize(vec3f(c*n.x-sn*n.z,n.y,sn*n.x+c*n.z));
}

@vertex fn propSolid(v:Vertex,inst:PropInst)->PropVertex{
 let tr=propTransform(v,inst,false);
 let w=tr.xyz;
 let tag=f32(v.p.w);
 let kind=select(inst.posKind.w,6.,tag==6.);
 return PropVertex(frame.viewProj*vec4f(w,1.),w,propNormal(v,inst),v.uv,v.colour.r*1.25,inst.rotEnv.z,kind,vec2f(inst.scaleSeed.w,inst.rotEnv.w));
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
 // Soft camera sightline cut only if a trunk or branch sits right between camera and hero.
 let sight=frame.me.xyz+vec3f(0.,.86,0.)-frame.eye.xyz;
 let delta=w-frame.eye.xyz;
 let along=dot(delta,sight)/max(.001,dot(sight,sight));
 let radius=length(delta-sight*along);
 if(along>.05 && along<.94 && radius<.26+.95*along && w.y>frame.me.y+.2 && i.kind>=3. && i.kind<=5.){discard;}

 let flat=normalize(cross(dpdy(w),dpdx(w)));
 let face=flat*sign(dot(flat,frame.eye.xyz-w));
 let isStone=i.kind==2.;
 let n=select(normalize(mix(face,normalize(i.n),.55)),normalize(mix(face,normalize(i.n),.28)),isStone);
 let seed=i.extra.x;
 let q=vec2f(w.x*.52+w.z*.41,-w.y*.48+w.z*.29);
 var pigment=vec3f(.5);

 if(i.kind==6.){
  // Warm glowing hanging lantern pane (matches A/B/Lagoon lanterns).
  return glaze(w,n,vec3f(1.,.90,.55),0.,6.,1.,.75);
 }else if(isStone){
  // Chiseled warm-grey limestone boulder / weathered ruin (matches A/B foreground rocks — never blue tombstones!).
  let rock=swatch(GRANITE,q*.48+vec2f(seed*3.1,seed*1.7));
  let moss=swatch(MOSS,w.xz*.38+vec2f(seed,0.));
  let mossMask=smoothstep(.52,.82,n.y+(noise4(w.xz*.65).r-.5)*.28)*(1.-i.snow*.8);
  pigment=mix(rock*vec3f(.99,.97,.92),moss*vec3f(.82,.96,.70),mossMask*.75);
  pigment=mix(pigment,vec3f(.94,.96,.98),i.snow*smoothstep(.25,.76,n.y));
 }else if(i.kind==1.){
  // Crafted cedar bridge planks, piers & rails (matches A/B warm sunlit timber!).
  let plankUv=select(vec2f(w.x*.42+w.z*.35,w.y*.65),vec2f(w.y*.45,(w.x+w.z)*1.15),i.extra.y>.5);
  let wood=swatch(CEDAR,plankUv+vec2f(seed*2.3,0.));
  pigment=mix(wood*vec3f(.96,.88,.76),vec3f(.95,.84,.66),.18);
  pigment=mix(pigment,vec3f(.94,.96,.98),i.snow*smoothstep(.45,.82,n.y)*.85);
 }else{
  // Living tree bark (warm sepia-umber in sun, deep cool plum-brown in shadow, like B.png trunk!).
  let bark=swatch(CEDAR,vec2f(w.y*.52,(w.x+w.z)*1.35)+vec2f(seed*4.1,0.));
  let tone=select(vec3f(.56,.47,.42),vec3f(.46,.42,.40),i.kind==4.);
  let mossBase=smoothstep(.35,.82,n.y)*smoothstep(2.4,.2,w.y-frame.me.y+1.2)*.35*(1.-i.snow);
  pigment=mix(bark*tone,vec3f(.34,.56,.34),mossBase);
 }

 return glaze(w,n,pigment*(.86+.22*seed),select(.35,.48,isStone),0.,saturate(i.shade),.85);
}

@fragment fn propFoliage(i:PropVertex)->Sheet{
 let leafSample=textureSampleBias(paint,brush,i.uv,.22);
 if(leafSample.a<.40){discard;}
 let w=i.w;
 // Soft camera clearance so leaves right on the lens don't obscure combat.
 if(distance(w,frame.eye.xyz)<2.2){discard;}

 let n=normalize(i.n);
 let seed=i.extra.x;
 let crownTip=i.extra.y;
 let uv=fract(i.uv*4.);
 let p=vec2f(.72*w.x-.64*w.z,-w.y+.36*w.x+.42*w.z);
 let leafTex=swatch(CROWN,uv*.78+p*.14+vec2f(seed*2.1,seed*1.3));
 let mossTex=swatch(MOSS,uv*.85+p*.18);

 // Distinct lush Miyazaki-style grove palettes (NEVER meat-pink polygons!).
 var base=mix(mossTex,leafTex,.58)*(.86+.24*leafSample.g);
 if(i.kind==4.){
  // Alpine pine: deep emerald-blue-spruce needles with sunlit sage tips.
  base=mix(base*vec3f(.50,.76,.74),base*vec3f(.72,.94,.72),smoothstep(.25,.85,n.y));
 }else if(i.kind==5.){
  // Graceful valley grove: bright sunlit warm chartreuse-gold canopy with airy cream-gold crown highlights.
  base=mix(base*vec3f(.96,1.08,.76),vec3f(.96,.95,.62),smoothstep(.55,.95,n.y+crownTip*.22)*.38);
 }else{
  // Heroic meadow oak: rich emerald body, deep cool blue-teal underside, luminous golden-lime sunlit rim!
  let rimSun=smoothstep(.35,.88,dot(n,frame.sun.xyz)+n.y*.32);
  base=mix(base*vec3f(.62,.84,.82),base*vec3f(1.12,1.12,.72),rimSun);
 }
 // Subtle per-tree hue & value variety across every grove.
 base*=mix(vec3f(.88,.96,.96),vec3f(1.08,1.02,.88),seed);
 // Sheltered snow resting on upper alpine conifer & tree boughs!
 let snowCap=i.snow*smoothstep(.24,.74,n.y+(leafSample.g-.5)*.35);
 base=mix(base,vec3f(.95,.97,.99),snowCap);

 // Translucent backlit leaf glow when sun shines through open canopy gaps.
 let backSun=pow(max(0.,dot(normalize(w-frame.eye.xyz),frame.sun.xyz)),4.)*.24;
 let pigment=base+vec3f(.42,.48,.14)*backSun*(1.-snowCap);
 return glaze(w,n,pigment,.22,0.,saturate(.46+.54*i.shade),.55);
}

// Elastic damped recovery trail behind recent footsteps in tall meadow grass.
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
  let env=(1.-smoothstep(.02,.72,r2))*exp(-age*2.15)*cos(age*6.2);
  push+=(delta/dist)*max(0.,env)*.85;
 }
 return push;
}

// Layered directional banks of curved, tapered 3-segment grass blades & clustered wildflowers (four.jpg + gust.mp4).
// 18 blades per 0.8m cell x 9 verts (3 tris per curved arching blade) = 162 verts/instance, GPU LOD-culled by distance.
@vertex fn blade(i:Plot,@builtin(vertex_index) id:u32,@builtin(instance_index) index:u32)->CountryVertex{
 if(index%26u==25u||index>=650u){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}
 let bladeIdx=id/9u;
 let vIdx=id%9u;
 let k=f32(bladeIdx);

 // Distance LOD culling inside the vertex shader: dense four.jpg banks near, smooth tuft taper to 46m, zero pop!
 let tileDist=distance(frame.eye.xz,i.p.xz);
 if(tileDist>46.){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}
 if(tileDist>28. && bladeIdx>=5u){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}
 if(tileDist>16. && bladeIdx>=11u){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}

 let h1=fract(sin(i.b.w*91.7+k*12.9898)*43758.5453);
 let h2=fract(sin(i.b.w*53.3+k*78.233)*29341.1234);
 let ox=(h1-.5)*.86;
 let oz=(h2-.5)*.86;
 let root=i.p.xyz+vec3f(ox,-dot(i.a.xy,vec2f(ox,oz))-.04,oz);

 // Natural clump bank mask + irregular gaps & narrow footpath clearings (never bare smooth expanses!).
 let clump=noise4(root.xz*.72+vec2f(2.1,5.7)).r*.65+noise4(root.xz*2.1).g*.35;
 let trailField=abs(noise4(root.xz*.11+vec2f(5.1,2.3)).r-.5)+.22*(noise4(root.xz*.38).g-.5);
 let onTrail=(1.-smoothstep(.012,.042,trailField))*smoothstep(-.5,.16,-i.a.z);
 let gapMask=smoothstep(.16,.50,clump-onTrail*.54);

 let slope=length(i.a.xy);
 let dry=smoothstep(.03,.38,root.y-i.b.z);
 let snowFree=1.-smoothstep(.12,.52,i.a.w);
 let distFade=1.-smoothstep(30.,46.,tileDist);
 // Smooth near-camera lens clearance right at the near clip plane without clearing foreground grass!
 let camClear=smoothstep(.45,1.15,distance(root,frame.eye.xyz));
 let allow=gapMask*dry*snowFree*(1.-smoothstep(.45,.90,slope))*distFade*camClear;
 if(allow<.04){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}

 // Identify clustered wildflower stems (natural drifts of pink/gold/cream blossoms like A.png & B.png!).
 let flowerPatch=noise4(root.xz*.55+vec2f(9.2,4.1)).b;
 let isFlower=bladeIdx<3u && flowerPatch>.56 && tileDist<24. && h1>.32;

 // Tall graceful directional grass banks (0.34m - 0.72m, sleek & painterly like four.jpg & A.png).
 let bankHeight=.34+.34*smoothstep(.24,.88,clump)+.20*h2;
 let lodBoost=1.+.42*smoothstep(14.,32.,tileDist);
 let H=bankHeight*allow*select(1.,1.16,isFlower);

 // 3-triangle curved blade geometry:
 let level=select(select(0.,1.,vIdx==2u||vIdx>=4u),2.,vIdx==8u);
 let t=select(select(0.,.52,level==1.),1.,level==2.);
 let sideSign=select(select(-1.,1.,vIdx==1u||vIdx==3u||vIdx==4u||vIdx==7u),0.,vIdx==8u);

 // Directional bank flow aligned loosely with the prevailing wind + organic local swirl.
 let windDir=frame.wind.xy;
 let swayAng=atan2(windDir.y,windDir.x)+(h1-.5)*1.25+(noise4(root.xz*.19).b-.5)*.9;
 let bladeDir=vec2f(cos(swayAng),sin(swayAng));
 let bladeSide=vec2f(-bladeDir.y,bladeDir.x);

 // Coherent traveling gust wave + boot bend + elastic heel recovery!
 let g=breeze(root.xz,.035+.09*H);
 let bootPush=bend(root,H)+heelTrail(root);
 let rawLean=windDir*(.32+g*.95)+bladeDir*.30+bootPush*1.10;
 let leanLen=length(rawLean);
 let windLean=rawLean*min(1.25,leanLen)/max(.001,leanLen);

 // Quadratic arc curvature: upright at root, gracefully sweeping horizontally toward the tip!
 let curve=t*t;
 let horiz=windLean*(H*.62*curve);
 let archLift=H*(t-.16*curve*saturate(length(windLean)*.60));

 // Sleek tapered blade width (wider blossom head on flower tips!).
 let baseW=select(.031*lodBoost,select(.024,.105,t>.65),isFlower)*allow;
 let width=baseW*(1.-t*.82)*select(1.,select(.72,2.8,t>.65),isFlower);
 let w=root+vec3f(horiz.x+bladeSide.x*sideSign*width,archLift,horiz.y+bladeSide.y*sideSign*width);

 // Blend surface normal slightly toward upward + wind face so gusts catch warm golden sunlight!
 let gNorm=normalize(vec3f(i.a.x+windDir.x*g*.26,1.4,i.a.y+windDir.y*g*.26));
 let kind=select(7.,select(8.,9.,h2>.58),isFlower);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,gNorm,vec4f(i.a.z,g,h2,t),kind);
}

@fragment fn tuft(i:CountryVertex)->Sheet{
 let t=i.climate.w;
 let gustAmt=i.climate.y;
 let seed=i.climate.z;
 let grove=i.climate.x;

 // Painterly Miyazaki / four.jpg / A.png grass harmony: cool teal-pine base -> warm sage-olive mid -> sunlit cream-gold tip!
 let baseCol=mix(vec3f(.15,.37,.31),vec3f(.21,.44,.29),seed);
 let midCol=mix(vec3f(.38,.59,.26),vec3f(.50,.67,.28),seed);
 let tipCol=mix(vec3f(.78,.81,.44),vec3f(.95,.93,.58),saturate(seed*.5+gustAmt*.65));

 var c=mix(baseCol,midCol,smoothstep(.02,.52,t));
 c=mix(c,tipCol,smoothstep(.42,.98,t));
 c=mix(c,c*vec3f(.76,.93,.96),smoothstep(.08,.75,grove));
 // Gust wave sheen: bent tips flash warm sunlit gold as each wave travels across the field (gust.mp4!).
 c+=vec3f(.14,.13,.04)*gustAmt*t*t;

 // Wildflower blossoms at tips (sakura-pink like A/B, buttercup gold, or warm cream).
 if(i.kind>=8. && t>.58){
  let petal=select(vec3f(.98,.64,.75),mix(vec3f(.99,.84,.36),vec3f(1.,.96,.85),seed),i.kind>8.5);
  c=mix(c,petal,smoothstep(.58,.78,t));
 }

 let rootAO=.50+.50*smoothstep(0.,.65,t);
 return glaze(i.w,i.n,c,.10,0.,rootAO,.22);
}

// Animated billowing whitewater spray & mist plumes at the base of procedural waterfalls!
@vertex fn fallsMist(@location(0) emitter:vec4f,@builtin(vertex_index) j:u32,@builtin(instance_index) idx:u32)->FallsHaze{
 let uv=vec2f(f32(j%2u),f32(j/2u))*2.-1.;
 let seed=emitter.w;
 let t=frame.eye.w*run.motion.x;
 let age=fract(t*(.32+.14*seed)+seed*3.7+f32(idx)*.19);
 let spread=vec2f(sin(seed*41.+f32(idx)*2.1),cos(seed*29.-f32(idx)*1.7));
 let wind=frame.wind.xy*breeze(emitter.xz,.12)*1.6;
 let centre=emitter.xyz+vec3f(spread.x*age*1.4+wind.x*age*age,.22+1.95*age,spread.y*age*1.4+wind.y*age*age);
 let size=vec2f(1.35,1.05)*(1.+.65*age);
 let right=normalize(cross(vec3f(0.,1.,0.),frame.eye.xyz-centre));
 let w=centre+right*(uv.x*size.x)+vec3f(0.,uv.y*size.y,0.);
 let fade=smoothstep(0.,.20,age)*(1.-smoothstep(.58,1.,age))*smoothstep(2.5,8.,distance(frame.eye.xyz,centre));
 return FallsHaze(frame.viewProj*vec4f(w,1.),uv,fade,w);
}

@fragment fn fallsSpray(i:FallsHaze)->@location(0) vec4f{
 let r=dot(i.uv,i.uv);
 if(r>1.){discard;}
 let p=noise4(i.uv*3.4+i.w.xz*.65).rgb-.5;
 let density=smoothstep(.08,.82,1.-r+p.r*1.15+p.g*.7)*(1.-smoothstep(.72,1.,r));
 let pigment=coreWipe(i.w);
 let col=stitchAt(vec3f(.96,.99,1.0)+p.b*.12,PAPER*(.96+.15*p.b));
 return vec4f(col,density*i.fade*.68*mix(.55,1.,pigment));
}

// Seamless painted cumulus horizon sky for both Lagoon and the procedural world.
@fragment fn skyline(i:Horizon)->Sheet{
 let r=frame.invVP*vec4f(i.uv*vec2f(2.,-2.)+vec2f(-1.,1.),.5,1.);
 let direction=normalize(r.xyz-frame.eye.xyz*r.w);
 let w=frame.eye.xyz+direction*63.;
 dome=smoothstep(.02,.67,direction.y);
 if(direction.y>.32){discard;}
 return finishPaint(stitch(paintedSky(direction),PAPER,w),w,vec3f(0.));
}
