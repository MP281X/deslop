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

// 4x4 ordered Bayer threshold for smooth non-popping sightline dither fade on foreground trunks & leaves.
fn bayer4(pos:vec2f)->f32{
 let x=u32(pos.x)&3u;
 let y=u32(pos.y)&3u;
 let b=array<f32,16>(
  0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.
 );
 return (b[y*4u+x]+.5)/16.;
}

// Sculptural unclipped billowing cumulus sky matching A.png / B.png (100% seamless 360° dome, zero atan2 seam, zero clipped white bands!).
fn paintedSky(direction:vec3f)->vec3f{
 let elev=max(0.,direction.y);
 let skyZenith=vec3f(.24,.55,.86);
 let skyMid=vec3f(.47,.74,.93);
 let skyHorizon=vec3f(.79,.89,.95);
 var sky=mix(skyHorizon,mix(skyMid,skyZenith,smoothstep(.15,.72,elev)),smoothstep(0.,.24,elev));

 // Seamless unit-circle XZ projection eliminates any azimuth wrap seam while building vertical cumulus towers!
 let dirXZ=normalize(direction.xz+vec2f(1e-5,0.));
 let drift=frame.wind.xy*frame.eye.w*run.motion.x*.006;
 let ringUV=dirXZ*2.15-drift;
 let towerUV=dirXZ*(2.65-elev*2.35)-drift*1.1;
 let basePuff=noise4(ringUV+vec2f(3.7,1.9));
 let crownPuff=noise4(towerUV*1.95+vec2f(elev*2.8,-elev*1.4)+basePuff.rg*1.1);
 let detailPuff=noise4(towerUV*4.4+vec2f(elev*5.2,elev*3.1)-crownPuff.gb*.85);

 // Tall billowing cumulus envelope: flat periwinkle base at elev=0.05, rounded stacked cauliflower crowns up to elev=0.34.
 let peakHeight=.095+.23*smoothstep(.26,.82,basePuff.r*.60+crownPuff.g*.40);
 let flatBase=smoothstep(.036,.070,elev);
 let underTop=1.-smoothstep(peakHeight-.062,peakHeight+.012,elev-(detailPuff.b-.5)*.052);
 let mass=smoothstep(.34,.58,basePuff.r*.52+crownPuff.r*.34+detailPuff.g*.14);
 let cloudMask=saturate(flatBase*underTop*smoothstep(.18,.44,mass));

 // Volumetric sunlit cream tops vs soft lavender-periwinkle shadow undersides (strictly unclipped <= 0.96).
 let sunSide=dot(dirXZ,normalize(frame.sun.xz+vec2f(1e-5,0.)));
 let heightLit=smoothstep(.045,peakHeight,elev);
 let lit=saturate(.28+heightLit*.52+sunSide*.22+(crownPuff.r-detailPuff.r)*.34);
 let cloudShadow=vec3f(.50,.66,.84);
 let cloudMid=vec3f(.79,.85,.91);
 let cloudTop=vec3f(.93,.92,.88);
 let cloudCol=mix(cloudShadow,mix(cloudMid,cloudTop,smoothstep(.44,.78,lit)),smoothstep(.16,.50,lit));

 // Delicate soft high cirrus wisps in upper cerulean sky.
 let cirrusUv=direction.xz/max(.26,elev+.18)*vec2f(.55,1.9)-drift*2.4;
 let cirrus=smoothstep(.64,.82,noise4(cirrusUv*2.3).r*.65+noise4(cirrusUv*6.2).g*.35)*smoothstep(.18,.45,elev)*(1.-smoothstep(.62,.90,elev))*.32;

 sky=mix(sky,cloudCol,cloudMask*.94);
 sky=mix(sky,vec3f(.89,.93,.96),cirrus*(1.-cloudMask*.7));
 let sunGlow=pow(max(0.,dot(normalize(direction),frame.sun.xyz)),8.)*.13;
 let dayTint=mix(vec3f(1.),min(frame.key.rgb,vec3f(1.04,1.02,.96)),.42);
 return min(vec3f(.96,.96,.95),(sky+vec3f(.96,.90,.74)*sunGlow)*dayTint+vec3f(.012,.024,.058)*(1.-frame.mode.z));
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

// Layered cool atmospheric ridge steps: separates overlapping hills in cerulean-lavender valley air (A.png / B.png).
fn airTint(value:vec3f,w:vec3f)->vec3f{
 let d=distance(w,frame.eye.xyz);
 let valleyAir=mix(vec3f(.38,.64,.82),vec3f(.66,.81,.92),smoothstep(140.,640.,d));
 // Valley floors catch slightly cooler mist while upper ridge silhouettes stay legible and distinct.
 let altitudeRelief=1.-smoothstep(6.,76.,w.y-frame.eye.y*.30)*.36;
 let sky=mix(PAPER,valleyAir*mix(vec3f(1.),min(frame.key.rgb,vec3f(1.04,1.02,.96)),.38),frame.mode.x);
 let rawMist=saturate((.42*(1.-exp(-max(0.,d-26.)*.0048))+.44*smoothstep(160.,700.,d))*altitudeRelief);
 // Preserve crisp C.png graphite ridge shading & contours across distant hills instead of erasing to blank paper.
 let mist=mix(rawMist*.14,rawMist,frame.mode.x);
 return mix(value,sky,mist);
}

// Shared gouache shading for procedural terrain, rivers, props & grass.
// ZERO scenery outlines in paint mode (here == 1), rich C.png graphite hatching & contours in ink mode (here == 0).
fn glaze(w:vec3f,n:vec3f,pigment:vec3f,stain:f32,glowKind:f32,ao:f32,outlineWeight:f32,hatchCoord:vec2f)->Sheet{
 let d=distance(frame.eye.xyz,w);
 // Broad sweeping cloud-shadow swells across rolling hillsides (matches four.jpg & A.png broad blue-green shadow bands!).
 let cloudDrift=(w.xz-frame.wind.xy*frame.eye.w*run.motion.x*1.15)*.014;
 let cloud=noise4(cloudDrift).g*.65+noise4(cloudDrift*2.4+vec2f(4.2,1.7)).r*.35;
 let nl=dot(n,frame.sun.xyz);
 let direct=mix(.06,1.,smoothstep(-.12,.54,nl));
 var light=direct*(.66+.34*smoothstep(.28,.68,cloud));
 if(d<50.){
  let sh=sunlight(w+frame.sun.xyz*.025,n);
  light*=mix(.18,1.,sh);
 }
 let bounce=.14+.16*saturate(n.y);
 let lit=saturate(bounce*.34+(1.-bounce*.34)*light);
 // Warm golden daylight key (A.png / B.png / four.jpg) contrasted against cool blue-teal atmospheric shadow fill.
 let goldenKey=frame.key.rgb*vec3f(1.04,1.01,.91);
 var colour=pigment*mix(frame.shade.rgb,goldenKey,lit)+vec3f(.018,.048,.086)*(1.-lit);
 colour*=mix(.64,1.04,ao);
 if(d<15.){
  colour+=cageLight(w,n);
  colour*=1.-.46*bootContact(w);
 }
 if(glowKind==7.){colour=vec3f(.98,.86,.48);}
 let dark=clamp(.86-lit*.32+stain*.34+(1.-ao)*.34,.18,1.);
 var value=colour;
 if(!whole()){value=drawing(colour,w,hatchCoord,dark,0.);}
 var page=finishPaint(airTint(value,w),w,n);
 page.colour.a=(1.-here)*outlineWeight*mix(.85,.28,smoothstep(10.,85.,d));
 return page;
}

// Luminous golden-sage gouache meadow palette matching A.png / B.png / four.jpg (quiet ground washes + broad blue-green shadows!).
fn meadowPalette(w:vec3f,n:vec3f,grove:f32,snow:f32,depth:f32,windWave:f32)->vec3f{
 let windDir=frame.wind.xy;
 let windPerp=vec2f(-windDir.y,windDir.x);
 let aligned=vec2f(dot(w.xz,windDir),dot(w.xz,windPerp));
 let broad=noise4(w.xz*.11+vec2f(1.3,7.1));
 let midNoise=noise4(w.xz*.34+broad.rg*2.4);
 let sweep=noise4(aligned*vec2f(.24,.68)+midNoise.gb*1.5);

 // Warm sunlit golden-sage meadow contrasted with quiet cool blue-green hollows (four.jpg & A.png).
 let sunMeadow=vec3f(.50,.68,.30);
 let warmStraw=vec3f(.82,.87,.49);
 let coolHollow=vec3f(.20,.44,.36);
 let groveMoss=vec3f(.19,.41,.34);

 let warmth=saturate(.52+(broad.r-.5)*.76+(midNoise.g-.5)*.44-grove*.56);
 var grass=mix(coolHollow,sunMeadow,smoothstep(.16,.82,warmth));
 grass=mix(grass,groveMoss,smoothstep(.14,.74,grove));

 // Broad quiet sweeping gust washes continuous with 3D grouped brush fans (no fine ground scratches!).
 let brushBand=smoothstep(.26,.78,sweep.r*.65+midNoise.b*.35);
 grass=mix(grass,warmStraw,brushBand*(.24+.42*windWave)*(1.-grove*.58));

 // Footpaths strictly gated to gentle walkable meadow valleys (< ~20°, NEVER climbing hillside cliffs!).
 let walkable=smoothstep(.12,.03,1.-n.y);
 let trailField=abs(noise4(w.xz*.11+vec2f(5.1,2.3)).r-.5)+.22*(noise4(w.xz*.38).g-.5);
 let trailEdge=smoothstep(.038,.014,trailField)*smoothstep(-.45,.16,-grove)*(1.-smoothstep(-.22,.06,depth))*walkable;
 let trailTex=mix(vec3f(.72,.62,.46),vec3f(.86,.78,.60),smoothstep(.25,.78,midNoise.r*.6+sweep.g*.4));
 grass=mix(grass,trailTex,trailEdge*(1.-snow*.85)*.80);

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
 let w=i.w;
 let n=normalize(i.n);
 let grove=i.climate.x;
 let snow=i.climate.y;
 let depth=i.climate.z;
 let strataWarp=noise4(w.xz*.16+vec2f(1.8,6.2)).rg*2.2;
 let slopeBreak=(strataWarp.r-1.1)*.05;
 // Transition steeper riverbanks & hillside walls to earthy rock strata early (ZERO stretched green grass on walls!).
 let bankLoam=smoothstep(.07,.22,1.-n.y+slopeBreak);
 let cliff=smoothstep(.14,.36,1.-n.y+slopeBreak);
 let windWave=breeze(w.xz,.06);

 let grass=meadowPalette(w,n,grove,snow,depth,windWave);

 // Chiseled painterly slate rock planes with sunlit warm-limestone faces vs deep cerulean-slate shadow facets (A.png / B.png).
 let blockA=noise4(vec2f(w.x*.24+w.z*.21,w.y*.19)+strataWarp*.55);
 let blockB=noise4(vec2f(w.x*.52-w.z*.48,w.y*.65)+blockA.rg*1.4);
 let rockGrain=noise4(vec2f(w.x*1.6+w.z*1.3,w.y*1.9)+blockB.gb*1.2).r;
 let ledge=smoothstep(.22,.78,blockA.r*.52+blockB.g*.34+rockGrain*.14);
 let planeFace=saturate(.48+dot(normalize(vec3f(n.x,0.,n.z)+vec3f(1e-4)),normalize(vec3f(frame.sun.x,0.,frame.sun.z)))*.62+(blockB.r-.5)*.38);

 let rockDark=vec3f(.26,.39,.56);
 let rockMid=vec3f(.47,.57,.66);
 let rockLit=vec3f(.72,.74,.68);
 let slateRock=mix(rockDark,mix(rockMid,rockLit,smoothstep(.38,.78,planeFace)),smoothstep(.16,.84,ledge*.48+planeFace*.52));
 let mossShelf=mix(vec3f(.24,.47,.32),vec3f(.48,.61,.29),ledge);
 let cliffPaint=mix(slateRock,mossShelf,smoothstep(.64,.88,n.y+(blockA.b-.5)*.22)*(1.-snow*.85));

 // Irregular pebbled, sandy & mossy shorelines with organic wet-bank transitions (NO hard straight edge!).
 let pebA=noise4(w.xz*1.8+vec2f(4.1,2.9));
 let pebB=noise4(w.xz*5.2+pebA.rg*1.4);
 let shoreSand=mix(vec3f(.62,.58,.45),vec3f(.78,.72,.54),smoothstep(.24,.78,pebA.r*.58+pebB.g*.42));
 let shoreStone=mix(vec3f(.40,.49,.48),vec3f(.58,.60,.52),smoothstep(.20,.80,pebB.b));
 let pebble=mix(shoreStone,shoreSand,smoothstep(.28,.72,pebA.b));
 let wetDark=mix(1.,.66,smoothstep(-.18,.26,depth));
 let irregularEdge=smoothstep(-.42,.18,depth+(pebA.r-.5)*.46+(pebB.g-.5)*.24);
 let bank=mix(grass,pebble*wetDark,irregularEdge*.88);
 let earthWall=mix(vec3f(.44,.42,.34),vec3f(.58,.54,.44),ledge);
 let walled=mix(bank,earthWall,bankLoam*(1.-snow*.85)*.58);
 // Exposed dark slate crags break through snow on steep alpine walls!
 let rockMix=saturate(cliff+snow*smoothstep(.58,.30,n.y)*.82);
 let base=mix(walled,cliffPaint,rockMix);

 // Sculpted snowdrift normal perturbation so snow slopes catch genuine directional sunlight & cool cerulean shadows!
 let windDir=frame.wind.xy;
 let windPerp=vec2f(-windDir.y,windDir.x);
 let driftWarp=noise4(w.xz*.12).rg*3.2;
 let dA=noise4(vec2f(dot(w.xz,windDir)*.22,dot(w.xz,windPerp)*.56)+driftWarp);
 let dB=noise4(vec2f(dot(w.xz,windDir)*.54,dot(w.xz,windPerp)*1.28)+driftWarp*.7);
 let snowHold=snow*smoothstep(.46,.78,n.y);
 let driftX=(dA.r-.5)*.82+(dB.g-.5)*.48;
 let driftZ=(dA.g-.5)*.72+(dB.b-.5)*.42;
 let nShaded=normalize(n+vec3f(windPerp.x*driftX+windDir.x*driftZ,0.,windPerp.y*driftX+windDir.y*driftZ)*snowHold*.82);
 let q=(w.xz+w.y*vec2f(.36,.84))*1.45;
 // Rich graphite slope/ridge tonal hierarchy in ink mode so hillsides & cliffs retain deliberate C.png shading & contours.
 let inkStain=mix(.52,.90,saturate(rockMix+.62*(1.-n.y)+(1.-i.climate.x)*.12));
 return glaze(w,nShaded,base,mix(mix(.22,.78,rockMix),inkStain,1.-frame.mode.x),0.,1.-rockMix*.16,1.,q);
}

@fragment fn rapids(i:CountryVertex)->Sheet{
 let w=i.w;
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
 let falls=smoothstep(.16,.56,waterSlope+swell.r*.04)*smoothstep(.03,.14,depth);
 let ripple=noise4(vec2f(flow.x*1.35+.30*t,flow.y*2.45-.40*t)+swell.rg*.45)-.5;
 let glintN=noise4(vec2f(flow.x*3.4-.5*t,flow.y*5.8+.7*t))-.5;

 // Irregular translucent shallows warming toward pebbled sandy bed near banks (A.png / B.png, NO uniform white border!).
 let shallowBed=mix(vec3f(.48,.66,.54),vec3f(.24,.70,.66),smoothstep(.02,.32,depth+swell.g*.14));
 let deepCol=vec3f(.10,.44,.56);
 let waterBase=mix(shallowBed,deepCol,smoothstep(.18,1.35,depth));

 // Smooth painted sky & valley Fresnel reflection (A.png / B.png luminous turquoise-emerald pools).
 let waveN=normalize(vec3f((swell.r*.11+ripple.g*.08*nearDetail),1.,(swell.g*.11+ripple.r*.08*nearDetail)));
 let reflDir=reflect(-v,waveN);
 let skyRefl=paintedSky(vec3f(reflDir.x,max(.04,reflDir.y),reflDir.z));
 let fresnel=.18+.50*pow(1.-saturate(dot(v,waveN)),3.2);
 var water=mix(waterBase,skyRefl,fresnel*.72);

 // Subtle painted sunlight ripples (faded out at distance).
 let flatWater=1.-smoothstep(.04,.28,falls);
 let glint=smoothstep(.30,.48,ripple.r+glintN.g*.48+swell.b*.35)*smoothstep(.15,.7,dot(waveN,frame.sun.xyz))*flatWater*nearDetail;
 water+=vec3f(.38,.36,.22)*glint;

 // Localized patchy eddy foam ONLY in broken shallow ripples & rapid pockets (never a continuous white outline!).
 let eddyPatch=smoothstep(.58,.86,noise4(w.xz*.68+vec2f(3.2,7.4)).r+swell.b*.32);
 let localFoam=(1.-smoothstep(.01,.14,depth))*eddyPatch*smoothstep(.08,.34,ripple.g+.20)*flatWater;
 water=mix(water,vec3f(.92,.96,.93),localFoam*.48);

 // Connected, crisp multi-ribbon waterfall curtain (clear turquoise drop channels + whitewater ribbons + impact foot foam!).
 var fallRibbon=0.;
 if(falls>.02){
  let u1=(w.x*.71+w.z*.70)*.72;
  let u2=(w.x*-.70+w.z*.71)*.72;
  let streamA=noise4(vec2f(u1+swell.r*.12,w.y*.16+t*1.45)).r;
  let streamB=noise4(vec2f(u2*1.75-swell.g*.10,w.y*.28+t*2.15)).g;
  let fineStreak=noise4(vec2f((u1+u2)*2.6,w.y*.42+t*2.8)).b;
  let channel=smoothstep(.24,.78,streamA*.55+streamB*.45);
  fallRibbon=smoothstep(.48,.82,streamB*.50+fineStreak*.38+streamA*.24);
  // Churning whitewater impact band where the steep drop transitions back into the pool below!
  let impactFoot=smoothstep(.05,.32,falls)*(1.-smoothstep(.34,.72,falls));
  let aquaSheet=mix(vec3f(.20,.64,.79),vec3f(.50,.83,.91),channel);
  let cascadeCol=mix(aquaSheet,vec3f(.91,.95,.95),saturate(fallRibbon*.76+impactFoot*.62));
  water=mix(water,cascadeCol,smoothstep(.04,.38,falls));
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
 let smoothFallN=normalize(mix(normalize(i.n),waveN,.25));
 var page=glaze(w,select(waveN,smoothFallN,falls>.3),water,.26,0.,1.,.44,q);
 // In graphite mode (C.png): pools show clean horizontal pencil ripples, waterfalls stay paper-white with crisp vertical lines!
 if(!whole()){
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
 let kind=select(inst.posKind.w,7.,tag==6.);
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
 let isStone=i.kind==2.;
 let n=select(normalize(mix(face,normalize(i.n),.66)),normalize(mix(face,normalize(i.n),.28)),isStone);
 let seed=i.extra.x;
 let q=vec2f(w.x*.52+w.z*.41,-w.y*.48+w.z*.29);
 var pigment=vec3f(.5);
 var hatchCoord=(w.xz+w.y*vec2f(.36,.84))*1.45;

 if(i.kind==7.){
  return glaze(w,n,vec3f(.98,.88,.54),0.,7.,1.,.75,hatchCoord);
 }else if(isStone){
  let rock=swatch(GRANITE,q*.58+vec2f(seed*3.1,seed*1.7));
  let moss=swatch(MOSS,w.xz*1.15+vec2f(seed*2.3,0.));
  let mossMask=smoothstep(.64,.88,n.y+(noise4(w.xz*.95).r-.5)*.22)*(1.-i.snow*.85);
  pigment=mix(rock*vec3f(.96,.95,.92),moss*vec3f(.72,.88,.62),mossMask*.44);
  pigment=mix(pigment,vec3f(.91,.94,.96),i.snow*smoothstep(.25,.76,n.y));
 }else if(i.kind==1.){
  let plankUv=select(vec2f(w.x*.42+w.z*.35,w.y*.65),vec2f(w.y*.45,(w.x+w.z)*1.15),i.extra.y>.5);
  let wood=swatch(CEDAR,plankUv+vec2f(seed*2.3,0.));
  pigment=mix(wood*vec3f(.96,.88,.76),vec3f(.95,.84,.66),.18);
  pigment=mix(pigment,vec3f(.91,.94,.96),i.snow*smoothstep(.45,.82,n.y)*.85);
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
 let mossTex=swatch(MOSS,uv*.85+p*.18);

 var base=mix(mossTex,leafTex,.58)*(.86+.24*leafSample.g);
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
 base*=mix(vec3f(.86,.95,.96),vec3f(1.08,1.02,.86),seed);
 let snowCap=i.snow*smoothstep(.24,.74,n.y+(leafSample.g-.5)*.35);
 base=mix(base,vec3f(.91,.94,.96),snowCap);

 let backSun=pow(max(0.,dot(normalize(w-frame.eye.xyz),frame.sun.xyz)),4.)*.20;
 let pigment=base+vec3f(.38,.44,.14)*backSun*(1.-snowCap);
 let q=(w.xz+w.y*vec2f(.36,.84))*1.45;
 let leafStain=mix(.74,.46,frame.mode.x);
 return glaze(w,n,pigment,leafStain,0.,saturate(.38+.62*i.shade),.68,q);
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

// Quiet broad painterly grouped brush fans (four.jpg + gust.mp4), wet shoreline reeds & 3D wildflower rosettes.
// 8 / 5 / 2 blades per 0.8m cell grouped into cohesive 4-blade splayed brush fans with wide aperiodic jitter & smooth distance fade!
@vertex fn blade(i:Plot,@builtin(vertex_index) id:u32,@builtin(instance_index) index:u32)->CountryVertex{
 if(index%26u==25u||index>=650u){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}
 let bladeIdx=id/9u;
 let vIdx=id%9u;
 let fanIdx=bladeIdx/4u;
 let fanPos=(f32(bladeIdx%4u)-1.5)/1.5;
 let k=f32(bladeIdx);

 let tileDist=distance(frame.eye.xz,i.p.xz);
 if(tileDist>42.){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}

 // Smooth per-blade distance fade inside LOD bands eliminates abrupt tile-edge density pops!
 let bandMax=select(select(42.,28.,bladeIdx>=2u),16.,bladeIdx>=5u);
 let bandFade=1.-smoothstep(bandMax-4.5,bandMax,tileDist);
 if(bandFade<.04){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}

 // Wide +/-1.15m aperiodic tuft placement + tight +/-0.16m intra-fan cluster overlap -> broad grouped painterly fans (four.jpg!).
 let cellId=floor(i.p.xz*1.25+.5);
 let tuftHash=hash22(cellId+vec2f(f32(fanIdx)*17.3,f32(fanIdx)*31.7));
 let bladeHash=hash22(cellId+vec2f(k*11.13,k*23.47));
 let ox=(tuftHash.x-.5)*2.25+(bladeHash.x-.5)*.22+fanPos*.09;
 let oz=(tuftHash.y-.5)*2.25+(bladeHash.y-.5)*.22+fanPos*.07;
 let root=i.p.xyz+vec3f(ox,-dot(i.a.xy,vec2f(ox,oz))-.03,oz);

 let patchNoise=noise4(root.xz*.24+vec2f(2.1,5.7));
 let tuftNoise=noise4(root.xz*.95+patchNoise.rg*1.4);
 let clump=patchNoise.r*.62+tuftNoise.g*.38;

 // Ground vegetation strictly by wetness & slope: reeds along gentle wet banks, meadow fans on dry hills, ZERO on steep rocky walls!
 let slope=length(i.a.xy);
 let aboveWater=root.y-i.b.z;
 let reedPatch=noise4(root.xz*.38+vec2f(6.4,1.9)).b;
 let isReed=aboveWater>-.05 && aboveWater<.50 && slope<.32 && reedPatch>.48;
 let dry=smoothstep(.16,.44,aboveWater);
 let snowFree=1.-smoothstep(.08,.42,i.a.w);
 let camDist=distance(root,frame.eye.xyz);
 let camClear=smoothstep(.32,.78,camDist);

 // Footpath clearing gated strictly to gentle walkable meadow slopes (matches meadowPalette).
 let walkable=1.-smoothstep(.16,.34,slope);
 let trailField=abs(noise4(root.xz*.11+vec2f(5.1,2.3)).r-.5)+.22*(noise4(root.xz*.38).g-.5);
 let onTrail=(1.-smoothstep(.014,.038,trailField))*smoothstep(-.45,.16,-i.a.z)*walkable;
 let trailClear=1.-onTrail*.92;

 // Quiet low-turf clearings between lush grouped meadow banks (matches four.jpg quiet patches of varying height!).
 let bankMask=smoothstep(.26,.54,clump);
 let meadowAllow=dry*(1.-smoothstep(.28,.48,slope))*bankMask*trailClear;
 let reedAllow=select(0.,1.-smoothstep(.22,.34,slope),isReed);
 let allow=max(meadowAllow,reedAllow)*snowFree*bandFade*camClear;
 if(allow<.06){return CountryVertex(vec4f(0.),vec3f(0.),vec3f(0.),vec4f(0.),7.);}

 // Real 3D wildflower rosettes perched among dry meadow banks (never in reeds/water).
 let flowerPatch=noise4(root.xz*.44+vec2f(9.2,4.1)).b;
 let isFlower=!isReed && bladeIdx==0u && flowerPatch>.56 && tileDist<20. && tuftHash.x>.32;

 // Lush varied bank heights (0.24..0.58m) + taller graceful shoreline reeds (0.58..0.92m).
 let meadowH=.24+.32*smoothstep(.24,.84,clump)+.08*bladeHash.y;
 let reedH=.56+.34*bladeHash.y;
 let lodBoost=1.+.38*smoothstep(12.,30.,tileDist);
 let H=select(meadowH,reedH,isReed)*allow*select(1.,1.04,isFlower);

 let windDir=frame.wind.xy;
 // Fan blades splay gently outward from shared tuft center and curve together with the wind (four.jpg grouped brush fans!).
 let swayAng=atan2(windDir.y,windDir.x)+fanPos*.52+(tuftHash.x-.5)*.78+(noise4(root.xz*.14).b-.5)*.55;
 let bladeDir=vec2f(cos(swayAng),sin(swayAng));
 let bladeSide=vec2f(-bladeDir.y,bladeDir.x);

 let g=breeze(root.xz,.035+.085*H);
 let bootPush=bend(root,H)+heelTrail(root);
 // Graceful sweeping directional arc (sweet spot: soft brush fans without flat hairlines or stubby upright teeth!).
 let rawLean=windDir*(.54+g*.98)+bladeDir*.32+bootPush*1.12;
 let leanLen=length(rawLean);
 let windLean=rawLean*min(1.38,leanLen)/max(.001,leanLen);
 let hillNorm=normalize(vec3f(i.a.x,1.,i.a.y));
 let tipNorm=normalize(vec3f(i.a.x+windDir.x*g*.32,1.35,i.a.y+windDir.y*g*.32));

 if(isFlower){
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
  return CountryVertex(frame.viewProj*vec4f(posW,1.),posW,mix(hillNorm,tipNorm,petalT),vec4f(i.a.z,g,bladeHash.y,petalT),kind);
 }

 let level=select(select(0.,1.,vIdx==2u||vIdx>=4u),2.,vIdx==8u);
 let t=select(select(0.,.52,level==1.),1.,level==2.);
 let sideSign=select(select(-1.,1.,vIdx==1u||vIdx==3u||vIdx==4u||vIdx==7u),0.,vIdx==8u);

 // Graceful sweeping curved fan strokes tapering smoothly to fine tips (eliminates stubby close-up teeth & flat hairlines!).
 let curve=pow(t,1.58);
 let horiz=windLean*(H*.68*curve);
 let archLift=H*(t-.22*t*t*saturate(length(windLean)*.70));

 let perspCap=max(.015,camDist*.016);
 let baseW=select(.044,.030,isReed);
 let width=min(baseW*lodBoost,perspCap)*(1.-t*.90)*allow;
 let w=root+vec3f(horiz.x+bladeSide.x*sideSign*width,archLift,horiz.y+bladeSide.y*sideSign*width);
 let kind=select(7.,10.,isReed);
 return CountryVertex(frame.viewProj*vec4f(w,1.),w,mix(hillNorm,tipNorm,t),vec4f(i.a.z,g,bladeHash.y,t),kind);
}

@fragment fn tuft(i:CountryVertex)->Sheet{
 let t=i.climate.w;
 let gustAmt=i.climate.y;
 let seed=i.climate.z;
 let grove=i.climate.x;

 // Ground-matched root palette & normal: t=0 matches hillside exactly so fans melt smoothly out of golden meadow washes!
 let groundCol=meadowPalette(i.w,i.n,grove,0.,-1.,gustAmt);
 let midCol=mix(groundCol*vec3f(1.00,1.03,.96),vec3f(.48,.66,.31),.34);
 let rawTip=mix(vec3f(.68,.76,.40),vec3f(.82,.86,.50),saturate(seed*.38+gustAmt*.62));
 // Keep shaded grove grass tips cool & harmonious with tree shade (no glowing yellow tips inside dark shadows!).
 let tipCol=mix(rawTip,groundCol*vec3f(1.12,1.16,.96),smoothstep(.08,.65,grove)*.65);

 var c=mix(groundCol,midCol,smoothstep(.12,.58,t));
 c=mix(c,tipCol,smoothstep(.46,.98,t));
 c=mix(c,c*vec3f(.78,.92,.96),smoothstep(.14,.80,grove));
 // Luminous sunlit golden-sage wave crests when gusts pass (four.jpg + gust.mp4!).
 c+=vec3f(.06,.06,.02)*gustAmt*smoothstep(.30,1.,t)*(1.-grove*.60);

 // Shoreline reeds: deep cool emerald-teal stems tipping into warm olive-ochre plumes (A.png / B.png).
 if(i.kind>9.5){
  let reedBase=vec3f(.16,.38,.32);
  let reedMid=vec3f(.26,.49,.32);
  let reedTip=mix(vec3f(.58,.62,.36),vec3f(.74,.68,.40),seed);
  c=mix(reedBase,mix(reedMid,reedTip,smoothstep(.45,1.,t)),smoothstep(.08,.55,t));
 }

 // Real sakura-pink, buttercup-gold & warm cream blossom rosettes at flower heads (t > 0.7)!
 if(i.kind>=8. && i.kind<9.5 && t>.70){
  let petal=select(vec3f(.95,.60,.72),mix(vec3f(.95,.82,.38),vec3f(.97,.94,.85),seed),i.kind>8.5);
  c=petal;
 }

 // Match ground AO at base (0.97 -> 1.0) and lift shadow lookup slightly so bases never self-shadow dark!
 let rootAO=.97+.03*smoothstep(0.,.50,t);
 let q=(i.w.xz+i.w.y*vec2f(.36,.84))*1.45;
 return glaze(i.w+vec3f(0.,.06*(1.-t),0.),i.n,c,.26,0.,rootAO,.05,q);
}

// Delicate airy splash mist strictly at the impact foot of procedural waterfalls (never obscures the falling water curtain!).
@vertex fn fallsMist(@location(0) emitter:vec4f,@builtin(vertex_index) j:u32,@builtin(instance_index) idx:u32)->FallsHaze{
 let uv=vec2f(f32(j%2u),f32(j/2u))*2.-1.;
 let seed=emitter.w;
 let t=frame.eye.w*run.motion.x;
 let age=fract(t*(.38+.14*seed)+seed*3.7+f32(idx)*.23);
 let spread=vec2f(sin(seed*41.+f32(idx)*2.1),cos(seed*29.-f32(idx)*1.7));
 let wind=frame.wind.xy*breeze(emitter.xz,.12)*1.1;
 let centre=emitter.xyz+vec3f(spread.x*age*1.1+wind.x*age*age,.14+1.05*age,spread.y*age*1.1+wind.y*age*age);
 let size=vec2f(.92,.68)*(1.+.52*age);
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
 return vec4f(col,density*i.fade*.44*mix(.50,1.,pigment));
}
