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
 return saturate(front*.58+rolling*.84)*run.motion.x;
}

// Hand-painted sculptural cumulus sky shared by Lagoon, procedural horizon and water reflections.
fn paintedSky(direction:vec3f)->vec3f{
 let elev=max(0.,direction.y);
 let zenith=smoothstep(0.,.62,elev);
 let skyZenith=vec3f(.26,.58,.88);
 let skyMid=vec3f(.52,.78,.95);
 let skyHorizon=vec3f(.86,.93,.96);
 var sky=mix(skyHorizon,mix(skyMid,skyZenith,smoothstep(.16,.82,zenith)),smoothstep(0.,.25,elev));

 // Curved horizon cloud dome for towering sculptural A.png / B.png cumulus billows (not soft ceiling smears).
 let domeH=elev+.145;
 let drift=frame.wind.xy*frame.eye.w*run.motion.x*.004;
 let uv=direction.xz/domeH*1.02-drift;
 let n1=noise4(uv*1.35+vec2f(3.7,1.9));
 let n2=noise4(uv*3.25-vec2f(2.1,4.8)+n1.rg*.52);
 let n3=noise4(uv*7.4+n2.gb*.38);
 let puffs=n1.r*.56+n2.g*.30+n3.b*.14;
 let band=smoothstep(.015,.095,elev)*(1.-smoothstep(.42,.74,elev));
 // Crisp painterly cloud silhouette edges (gouache brush boundary).
 let cloudMask=smoothstep(.455,.515,puffs)*band;

 // Directional volumetric cumulus lighting: bright warm cream sunlit crowns vs cool periwinkle bellies.
 let sunStep=direction.xz-frame.sun.xz*.13;
 let uvSun=sunStep/domeH*1.02-drift;
 let s1=noise4(uvSun*1.35+vec2f(3.7,1.9)).r*.60+noise4(uvSun*3.25-vec2f(2.1,4.8)).g*.40;
 let lit=saturate(.46+(puffs-s1)*5.4+smoothstep(.05,.30,elev)*.34+max(0.,dot(direction,frame.sun.xyz))*.22);
 let cloudShadow=vec3f(.62,.75,.90);
 let cloudMid=vec3f(.90,.93,.96);
 let cloudTop=vec3f(1.,.988,.93);
 let cloudCol=mix(cloudShadow,mix(cloudMid,cloudTop,smoothstep(.42,.72,lit)),smoothstep(.18,.48,lit));

 // Delicate high cirrus brush wisps in upper cerulean sky.
 let cirrusUv=direction.xz/max(.22,elev+.12)*vec2f(.52,2.1)-drift*1.3;
 let cirrus=smoothstep(.66,.82,noise4(cirrusUv*2.4).r*.65+noise4(cirrusUv*6.8).g*.35)*smoothstep(.16,.44,elev)*(1.-smoothstep(.62,.90,elev))*.40;

 sky=mix(sky,cloudCol,cloudMask*.96);
 sky=mix(sky,vec3f(.96,.98,.99),cirrus*(1.-cloudMask*.65));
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

// Layered atmospheric perspective: keeps overlapping ridges crisp in cool valley air, and retains distant graphite strokes in ink mode.
fn airTint(value:vec3f,w:vec3f)->vec3f{
 let d=distance(w,frame.eye.xyz);
 let valleyAir=mix(vec3f(.42,.68,.84),vec3f(.70,.86,.95),smoothstep(160.,660.,d));
 let altitudeRelief=1.-smoothstep(8.,82.,w.y-frame.eye.y*.32)*.34;
 let sky=mix(PAPER,valleyAir*mix(vec3f(1.),frame.key.rgb,.46),frame.mode.x);
 let rawMist=saturate((.38*(1.-exp(-max(0.,d-22.)*.0044))+.46*smoothstep(170.,720.,d))*altitudeRelief);
 // In ink/graphite mode, keep distant ridges and groves sketched on paper rather than erasing them to blank white.
 let mist=mix(rawMist*.42,rawMist,frame.mode.x);
 return mix(value,sky,mist);
}

// Shared gouache shading for procedural terrain, rivers, props & grass.
// ZERO scenery outlines in paint mode (here == 1), rich C.png graphite hatching & contours in ink mode (here == 0).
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
 // Rich graphite value curve in ink mode so hillsides, canopies, rocks & bridges hold C.png pencil tone & hatching.
 let dark=clamp(.82-lit*.44+stain*.34+(1.-ao)*.36,0.,1.);
 var value=colour;
 if(!whole()){value=drawing(colour,w,q,dark,0.);}
 var page=finishPaint(airTint(value,w),w,n);
 page.colour.a=(1.-here)*outlineWeight*mix(.85,.22,smoothstep(10.,75.,d));
 return page;
}

// Aperiodic multi-scale painterly gouache meadow palette matching A.png / B.png / four.jpg (zero swirls!).
fn meadowPalette(w:vec3f,grove:f32,snow:f32,depth:f32,windWave:f32)->vec3f{
 let windDir=frame.wind.xy;
 let windPerp=vec2f(-windDir.y,windDir.x);
 let aligned=vec2f(dot(w.xz,windDir),dot(w.xz,windPerp));
 let broad=noise4(w.xz*.14+vec2f(1.3,7.1));
 let midNoise=noise4(w.xz*.48+broad.rg*2.2);
 let stroke=noise4(aligned*vec2f(.85,3.2)+midNoise.gb*1.4);
 let fine=noise4(aligned*vec2f(2.4,8.6)+stroke.rg*1.1);

 // Rich olive-sage-gold swells vs deep cool emerald-teal grass root shadows (cohesive with 3D blades).
 let sunMeadow=vec3f(.46,.65,.26);
 let warmTip=vec3f(.84,.85,.46);
 let coolHollow=vec3f(.18,.43,.33);
 let groveMoss=vec3f(.18,.41,.31);

 let warmth=saturate(.48+(broad.r-.5)*.72+(midNoise.g-.5)*.46-grove*.52);
 var grass=mix(coolHollow,sunMeadow,smoothstep(.16,.84,warmth));
 grass=mix(grass,groveMoss,smoothstep(.12,.72,grove));

 // Coherent traveling gust sunlight wave continuous across near 3D grass and distant slopes (gust.mp4!).
 let brushBand=smoothstep(.24,.78,stroke.r*.60+fine.g*.40);
 grass=mix(grass,warmTip,brushBand*(.24+.42*windWave)*(1.-grove*.58));

 // Textured dusty-ochre footpath clearings with crisp grassy verge edges (no blurry brown ovals).
 let trailField=abs(noise4(w.xz*.11+vec2f(5.1,2.3)).r-.5)+.22*(noise4(w.xz*.38).g-.5);
 let trailEdge=smoothstep(.040,.014,trailField)*smoothstep(-.48,.16,-grove)*(1.-smoothstep(-.18,.08,depth));
 let trailTex=mix(vec3f(.72,.61,.44),vec3f(.86,.78,.60),smoothstep(.25,.78,fine.b*.6+midNoise.r*.4));
 grass=mix(grass,trailTex,trailEdge*(1.-snow*.85)*.80);

 // Soft sheltered wind-carved alpine snowdrifts (organic broad swells, never corduroy zebra stripes!).
 if(snow>.01){
  let warp=noise4(w.xz*.12+vec2f(2.7,5.3)).rg*3.5;
  let driftA=noise4(aligned*vec2f(.18,.48)+warp).r;
  let driftB=noise4(aligned*vec2f(.42,.95)+warp*.6).g;
  let hollow=smoothstep(.22,.78,driftA*.68+driftB*.32);
  let snowShadow=vec3f(.50,.66,.84);
  let snowMid=vec3f(.76,.83,.90);
  let snowCrest=vec3f(.88,.89,.87);
  let snowCol=mix(snowShadow,mix(snowMid,snowCrest,smoothstep(.42,.82,hollow)),smoothstep(.15,.55,hollow));
  grass=mix(grass,snowCol,snow);
 }
 return grass;
}

@fragment fn hillside(i:CountryVertex)->Sheet{
 let w=i.w;
 let n=normalize(i.n);
 let grove=i.climate.x;
 let snow=i.climate.y;
 let depth=i.climate.z;
 let cliff=smoothstep(.26,.72,1.-n.y);
 let windWave=breeze(w.xz,.06);

 let grass=meadowPalette(w,grove,snow,depth,windWave);

 // Chiseled aperiodic slate cliff facets & blocky rock planes matching A.png / B.png (no periodic stripes, no camo spots!).
 let strataWarp=noise4(w.xz*.16+vec2f(1.8,6.2)).rg*2.2;
 let blockA=noise4(vec2f(w.x*.24+w.z*.21,w.y*.19)+strataWarp*.55);
 let blockB=noise4(vec2f(w.x*.19-w.z*.26,w.y*.29)+blockA.rg*1.1);
 let ledge=smoothstep(.26,.74,blockA.r*.58+blockB.g*.42);
 let planeFace=saturate(.50+dot(normalize(vec3f(n.x,0.,n.z)+vec3f(1e-4)),normalize(vec3f(frame.sun.x,0.,frame.sun.z)))*.52+(blockB.r-.5)*.45);
 let crevice=smoothstep(.04,.16,abs(blockA.g-.5)*2.0);

 let rockDark=vec3f(.30,.43,.58);
 let rockMid=vec3f(.48,.58,.67);
 let rockLit=vec3f(.72,.74,.69);
 var slateRock=mix(rockDark,mix(rockMid,rockLit,smoothstep(.38,.78,planeFace)),smoothstep(.20,.78,ledge*.55+planeFace*.45));
 slateRock*=mix(.78,1.04,crevice);
 let mossShelf=mix(vec3f(.24,.48,.32),vec3f(.50,.63,.29),ledge);
 let cliffPaint=mix(slateRock,mossShelf,smoothstep(.54,.80,n.y+(blockA.b-.5)*.22)*(1.-snow*.82));

 // Pebbled & mossy riverbanks with smooth wet-edge darkening.
 let pebA=noise4(w.xz*2.6+vec2f(4.1,2.9));
 let pebB=noise4(w.xz*6.8+pebA.rg*1.2);
 let pebble=mix(vec3f(.42,.49,.46),vec3f(.68,.63,.51),smoothstep(.24,.78,pebA.r*.58+pebB.g*.42));
 let wetDark=mix(1.,.70,smoothstep(-.16,.24,depth));
 let bank=mix(grass,pebble*wetDark,smoothstep(-.28,.16,depth+(pebA.b-.5)*.20)*.82);
 let base=mix(bank,cliffPaint,cliff);

 // Gentle broad drift-slope normal modulation on snow (organic sheltered snowdrifts, no fine stripes).
 let windDir=frame.wind.xy;
 let windPerp=vec2f(-windDir.y,windDir.x);
 let driftWarp=noise4(w.xz*.14).rg*2.2;
 let driftN=(noise4(vec2f(dot(w.xz,windDir)*.18,dot(w.xz,windPerp)*.46)+driftWarp).r-.5)*2.;
 let driftSlope=driftN*.38*snow;
 let nShaded=normalize(n+vec3f(windPerp.x*driftSlope,0.,windPerp.y*driftSlope));
 return glaze(w,nShaded,base,mix(.22,.78,cliff),0.,1.-cliff*.14,1.);
}

@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w;
 let depth=max(0.,i.climate.z);
 let faceN=normalize(cross(dpdy(w),dpdx(w)));
 let falls=1.-smoothstep(.68,.95,abs(faceN.y));
 let t=frame.eye.w*run.motion.x;
 let reach=distance(w,frame.eye.xyz);
 let v=normalize(frame.eye.xyz-w);
 let axis=frame.wind.xy;

 // Attenuate high-frequency ripple & specular glint smoothly with distance so far lakes stay painterly (zero white stipple!).
 let nearDetail=1.-smoothstep(14.,54.,reach);
 let flow=w.xz-axis*(.28*t+.04*breeze(w.xz,.16));
 let swell=noise4(flow*.38)-.5;
 let ripple=noise4(vec2f(flow.x*1.35+.30*t,flow.y*2.45-.40*t)+swell.rg*.45)-.5;
 let glintN=noise4(vec2f(flow.x*3.4-.5*t,flow.y*5.8+.7*t))-.5;

 let shallowCol=vec3f(.30,.75,.69);
 let deepCol=vec3f(.11,.46,.57);
 let waterBase=mix(shallowCol,deepCol,smoothstep(.08,1.35,depth));

 // Smooth painted sky & valley Fresnel reflection (A.png / B.png luminous turquoise-emerald pools).
 let waveN=normalize(vec3f((swell.r*.11+ripple.g*.08*nearDetail),1.,(swell.g*.11+ripple.r*.08*nearDetail)));
 let reflDir=reflect(-v,waveN);
 let skyRefl=paintedSky(vec3f(reflDir.x,max(.04,reflDir.y),reflDir.z));
 let fresnel=.18+.52*pow(1.-saturate(dot(v,waveN)),3.2);
 var water=mix(waterBase,skyRefl,fresnel*.74);

 // Subtle painted sunlight ripples (faded out at distance to avoid salt-and-pepper noise).
 let flatWater=1.-smoothstep(.04,.28,falls);
 let glint=smoothstep(.30,.48,ripple.r+glintN.g*.48+swell.b*.35)*smoothstep(.15,.7,dot(waveN,frame.sun.xyz))*flatWater*nearDetail;
 water+=vec3f(.42,.40,.25)*glint;

 // Soft lacy shoreline foam + shallow submerged-boulder collar froth.
 let shoreFoam=(1.-smoothstep(.02,.32,depth+swell.r*.16))*smoothstep(-.16,.28,ripple.g+swell.b*.65)*flatWater;
 water=mix(water,vec3f(.95,.98,.94),shoreFoam*.74);

 // Steep waterfall cascade tongues with painterly vertical aqua & cream-white silk ribbons (zero coordinate-jitter speckles!).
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

 // In graphite/ink mode, render delicate horizontal reflection ripples & shaded bank water (matching C.png, never blank white!).
 var page=glaze(w,select(waveN,faceN,falls>.3),water,.32+.28*falls,0.,1.,.48);
 if(!whole()){
  let streak=smoothstep(.42,.74,noise4(vec2f(w.x*.45+w.z*.35,w.z*2.6-w.x*1.8)).g+swell.r*.45);
  let bankShade=1.-smoothstep(.06,1.1,depth);
  let inkWater=mix(PAPER,GRAPHITE,saturate(.10+.22*streak+.26*bankShade+.34*falls));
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
 // Store world-anchored height above prop root for trees (extra.y) so trunk moss never tracks player elevation.
 let isTree=kind>=3. && kind<=5.;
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
 let sight=frame.me.xyz+vec3f(0.,.86,0.)-frame.eye.xyz;
 let delta=w-frame.eye.xyz;
 let along=dot(delta,sight)/max(.001,dot(sight,sight));
 let radius=length(delta-sight*along);
 if(along>.05 && along<.94 && radius<.26+.95*along && w.y>frame.me.y+.2 && i.kind>=3. && i.kind<=5.){discard;}

 let flat=normalize(cross(dpdy(w),dpdx(w)));
 let face=flat*sign(dot(flat,frame.eye.xyz-w));
 let isStone=i.kind==2.;
 let n=select(normalize(mix(face,normalize(i.n),.62)),normalize(mix(face,normalize(i.n),.28)),isStone);
 let seed=i.extra.x;
 let q=vec2f(w.x*.52+w.z*.41,-w.y*.48+w.z*.29);
 var pigment=vec3f(.5);

 if(i.kind==6.){
  return glaze(w,n,vec3f(1.,.90,.55),0.,6.,1.,.75);
 }else if(isStone){
  let rock=swatch(GRANITE,q*.48+vec2f(seed*3.1,seed*1.7));
  let moss=swatch(MOSS,w.xz*.38+vec2f(seed,0.));
  let mossMask=smoothstep(.52,.82,n.y+(noise4(w.xz*.65).r-.5)*.28)*(1.-i.snow*.8);
  pigment=mix(rock*vec3f(.99,.97,.92),moss*vec3f(.82,.96,.70),mossMask*.75);
  pigment=mix(pigment,vec3f(.94,.96,.98),i.snow*smoothstep(.25,.76,n.y));
 }else if(i.kind==1.){
  let plankUv=select(vec2f(w.x*.42+w.z*.35,w.y*.65),vec2f(w.y*.45,(w.x+w.z)*1.15),i.extra.y>.5);
  let wood=swatch(CEDAR,plankUv+vec2f(seed*2.3,0.));
  pigment=mix(wood*vec3f(.96,.88,.76),vec3f(.95,.84,.66),.18);
  pigment=mix(pigment,vec3f(.94,.96,.98),i.snow*smoothstep(.45,.82,n.y)*.85);
 }else{
  let bark=swatch(CEDAR,vec2f(w.y*.52,(w.x+w.z)*1.35)+vec2f(seed*4.1,0.));
  let tone=select(vec3f(.56,.47,.42),vec3f(.46,.42,.40),i.kind==4.);
  // Anchored to tree root height (i.extra.y), never player elevation.
  let mossBase=smoothstep(.30,.82,n.y)*smoothstep(2.1,0.,i.extra.y)*.38*(1.-i.snow);
  pigment=mix(bark*tone,vec3f(.34,.56,.34),mossBase);
 }

 return glaze(w,n,pigment*(.86+.22*seed),select(.46,.56,isStone),0.,saturate(i.shade),.85);
}

@fragment fn propFoliage(i:PropVertex)->Sheet{
 let leafSample=textureSampleBias(paint,brush,i.uv,.22);
 if(leafSample.a<.40){discard;}
 let w=i.w;
 if(distance(w,frame.eye.xyz)<2.2){discard;}

 let n=normalize(i.n);
 let seed=i.extra.x;
 let crownTip=i.extra.y;
 let uv=fract(i.uv*4.);
 let p=vec2f(.72*w.x-.64*w.z,-w.y+.36*w.x+.42*w.z);
 let leafTex=swatch(CROWN,uv*.78+p*.14+vec2f(seed*2.1,seed*1.3));
 let mossTex=swatch(MOSS,uv*.85+p*.18);

 var base=mix(mossTex,leafTex,.58)*(.86+.24*leafSample.g);
 if(i.kind==4.){
  base=mix(base*vec3f(.50,.76,.74),base*vec3f(.72,.94,.72),smoothstep(.25,.85,n.y));
 }else if(i.kind==5.){
  base=mix(base*vec3f(.96,1.08,.76),vec3f(.96,.95,.62),smoothstep(.55,.95,n.y+crownTip*.22)*.38);
 }else{
  let rimSun=smoothstep(.35,.88,dot(n,frame.sun.xyz)+n.y*.32);
  base=mix(base*vec3f(.62,.84,.82),base*vec3f(1.12,1.12,.72),rimSun);
 }
 base*=mix(vec3f(.88,.96,.96),vec3f(1.08,1.02,.88),seed);
 let snowCap=i.snow*smoothstep(.24,.74,n.y+(leafSample.g-.5)*.35);
 base=mix(base,vec3f(.95,.97,.99),snowCap);

 let backSun=pow(max(0.,dot(normalize(w-frame.eye.xyz),frame.sun.xyz)),4.)*.24;
 let pigment=base+vec3f(.42,.48,.14)*backSun*(1.-snowCap);
 return glaze(w,n,pigment,.46,0.,saturate(.46+.54*i.shade),.55);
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

// Layered directional banks of curved, tapered 3-segment grass blades & clustered wildflowers (four.jpg + gust.mp4).
// Tile distance bands in highlands.ts draw 162 / 99 / 45 verts (18 / 11 / 5 blades per 0.8m cell) for fast GPU throughput.
@vertex fn blade(i:Plot,@builtin(vertex_index) id:u32,@builtin(instance_index) index:u32)->CountryVertex{
 if(index%26u==25u||index>=650u){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}
 let bladeIdx=id/9u;
 let vIdx=id%9u;
 let k=f32(bladeIdx);

 let tileDist=distance(frame.eye.xz,i.p.xz);
 if(tileDist>44.){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}

 let h1=fract(sin(i.b.w*91.7+k*12.9898)*43758.5453);
 let h2=fract(sin(i.b.w*53.3+k*78.233)*29341.1234);
 let ox=(h1-.5)*.88;
 let oz=(h2-.5)*.88;
 let root=i.p.xyz+vec3f(ox,-dot(i.a.xy,vec2f(ox,oz))-.04,oz);

 // Lush directional meadow banks with organic irregular gaps & footpath clearings (four.jpg).
 let clump=noise4(root.xz*.62+vec2f(2.1,5.7)).r*.62+noise4(root.xz*1.9).g*.38;
 let trailField=abs(noise4(root.xz*.11+vec2f(5.1,2.3)).r-.5)+.22*(noise4(root.xz*.38).g-.5);
 let onTrail=(1.-smoothstep(.014,.040,trailField))*smoothstep(-.48,.16,-i.a.z);
 let gapMask=smoothstep(.12,.44,clump-onTrail*.58);

 let slope=length(i.a.xy);
 let dry=smoothstep(.03,.36,root.y-i.b.z);
 let snowFree=1.-smoothstep(.12,.52,i.a.w);
 let distFade=1.-smoothstep(28.,44.,tileDist);
 let camClear=smoothstep(.45,1.15,distance(root,frame.eye.xyz));
 let allow=gapMask*dry*snowFree*(1.-smoothstep(.45,.90,slope))*distFade*camClear;
 if(allow<.04){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}

 // Dainty clustered wildflower drifts (sakura-pink, buttercup-gold, cream — sized like A.png & B.png!).
 let flowerPatch=noise4(root.xz*.52+vec2f(9.2,4.1)).b;
 let isFlower=bladeIdx<2u && flowerPatch>.60 && tileDist<22. && h1>.44;

 // Cohesive layered directional grass banks (0.38m - 0.78m, sweeping & painterly like four.jpg).
 let bankHeight=.38+.36*smoothstep(.20,.86,clump)+.20*h2;
 let lodBoost=1.+.46*smoothstep(14.,32.,tileDist);
 let H=bankHeight*allow*select(1.,1.18,isFlower);

 let level=select(select(0.,1.,vIdx==2u||vIdx>=4u),2.,vIdx==8u);
 let t=select(select(0.,.52,level==1.),1.,level==2.);
 let sideSign=select(select(-1.,1.,vIdx==1u||vIdx==3u||vIdx==4u||vIdx==7u),0.,vIdx==8u);

 // Directional bank flow coherently swept with prevailing wind + gentle local drift.
 let windDir=frame.wind.xy;
 let swayAng=atan2(windDir.y,windDir.x)+(h1-.5)*1.05+(noise4(root.xz*.18).b-.5)*.75;
 let bladeDir=vec2f(cos(swayAng),sin(swayAng));
 let bladeSide=vec2f(-bladeDir.y,bladeDir.x);

 // Strong coherent traveling gust wave (gust.mp4) + boot bend + critically damped recovery!
 let g=breeze(root.xz,.035+.085*H);
 let bootPush=bend(root,H)+heelTrail(root);
 let rawLean=windDir*(.38+g*1.12)+bladeDir*.28+bootPush*1.12;
 let leanLen=length(rawLean);
 let windLean=rawLean*min(1.38,leanLen)/max(.001,leanLen);

 let curve=t*t;
 let horiz=windLean*(H*.66*curve);
 let archLift=H*(t-.18*curve*saturate(length(windLean)*.60));

 // Sleek tapered grass blades + dainty wildflower blossom tips (~5cm, never oversized pyramids!).
 let baseW=select(.034*lodBoost,select(.020,.052,t>.58),isFlower)*allow;
 let width=baseW*(1.-t*.80)*select(1.,select(.72,1.38,t>.58),isFlower);
 let w=root+vec3f(horiz.x+bladeSide.x*sideSign*width,archLift,horiz.y+bladeSide.y*sideSign*width);

 // Blend normal smoothly with terrain + wind face so gusts catch dramatic golden wave crests without harsh per-blade creases!
 let gNorm=normalize(vec3f(i.a.x+windDir.x*g*.34,1.65,i.a.y+windDir.y*g*.34));
 let kind=select(7.,select(8.,9.,h2>.52),isFlower);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,gNorm,vec4f(i.a.z,g,h2,t),kind);
}

@fragment fn tuft(i:CountryVertex)->Sheet{
 let t=i.climate.w;
 let gustAmt=i.climate.y;
 let seed=i.climate.z;
 let grove=i.climate.x;

 // Cohesive four.jpg / A.png / gust.mp4 palette: deep cool emerald-teal shadow trough -> sage mid -> luminous pale-gold wave crest!
 let baseCol=mix(vec3f(.15,.38,.31),vec3f(.21,.45,.29),seed);
 let midCol=mix(vec3f(.38,.60,.26),vec3f(.52,.69,.28),seed);
 let tipCol=mix(vec3f(.80,.84,.45),vec3f(.97,.95,.60),saturate(seed*.45+gustAmt*.72));

 var c=mix(baseCol,midCol,smoothstep(.02,.48,t));
 c=mix(c,tipCol,smoothstep(.38,.96,t));
 c=mix(c,c*vec3f(.75,.92,.96),smoothstep(.08,.75,grove));
 // Unmistakable sweeping sunlit gust crest across waving grass tips (gust.mp4!).
 c+=vec3f(.18,.17,.05)*gustAmt*t*t;

 // Readable sakura-pink, buttercup-gold & cream wildflowers at upper blossom heads (A.png / B.png!).
 if(i.kind>=8. && t>.48){
  let petal=select(vec3f(.98,.62,.74),mix(vec3f(.99,.84,.34),vec3f(1.,.96,.84),seed),i.kind>8.5);
  c=mix(c,petal,smoothstep(.48,.66,t));
 }

 let rootAO=.54+.46*smoothstep(0.,.60,t);
 return glaze(i.w,i.n,c,.30,0.,rootAO,.05);
}

// Animated billowing whitewater spray & mist plumes at the base of procedural waterfalls (composited AFTER sky & cast!).
@vertex fn fallsMist(@location(0) emitter:vec4f,@builtin(vertex_index) j:u32,@builtin(instance_index) idx:u32)->FallsHaze{
 let uv=vec2f(f32(j%2u),f32(j/2u))*2.-1.;
 let seed=emitter.w;
 let t=frame.eye.w*run.motion.x;
 let age=fract(t*(.32+.14*seed)+seed*3.7+f32(idx)*.19);
 let spread=vec2f(sin(seed*41.+f32(idx)*2.1),cos(seed*29.-f32(idx)*1.7));
 let wind=frame.wind.xy*breeze(emitter.xz,.12)*1.6;
 let centre=emitter.xyz+vec3f(spread.x*age*1.5+wind.x*age*age,.24+2.15*age,spread.y*age*1.5+wind.y*age*age);
 let size=vec2f(1.55,1.15)*(1.+.70*age);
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
 return vec4f(col,density*i.fade*.74*mix(.55,1.,pigment));
}
