// Shared surface record; independent dip pen and painted-light resolves.
@group(1) @binding(4) var details:texture_2d<f32>;
@group(1) @binding(5) var ranges:texture_2d<f32>;
@group(1) @binding(6) var nib:texture_2d<f32>;
@group(1) @binding(7) var dyes:texture_2d<u32>;

fn edge(a:vec4f,uv:vec2f)->vec2f{
 let b=textureSampleLevel(sheetNormals,edgeSampler,uv,0.);
 let dd=select(b.w,1.,b.w<.001)-a.w;
 return vec2f(smoothstep(.003,.017,dd),smoothstep(.12,.48,length(a.xyz-b.xyz)));
}
// Keep the small ray and the large translation separate. Multiplying
// world-space inverse VP by device depth loses nib-scale precision a few
// kilometres from the Lagoon. The range target is in metres, not log Z.
fn viewRay(uv:vec2f)->vec3f{
 let front=transpose(frame.viewProj)[3].xyz;
 let offset=dot(transpose(frame.viewProj)[1].xyz,front);
 let ndc=uv*vec2f(2.,-2.)+vec2f(-1.,1.-offset);
 return normalize(front+frame.invVP[0].xyz*ndc.x+frame.invVP[1].xyz*ndc.y);
}
// A falling sheet in angular coordinates. Shear the grid as well as the
// stroke so each drop follows one continuous path across cell boundaries.
fn drops(uv:vec2f,t:f32,lean:f32,density:f32)->f32{
 let x=(uv.x-lean*uv.y)*53.;
 let q=vec2f(x,uv.y*8.-t*(6.+2.*fract(floor(x)*.618)));
 let seed=textureLoad(coreNoise,vec2i(floor(q))&vec2i(511),0);
 let delta=abs(fract(q)-(.25+.5*seed.xy));
 let stroke=(1.-smoothstep(.007,.057,delta.x))*(1.-smoothstep(.01,.12+.12*seed.z,delta.y));
 return stroke*smoothstep(seed.w,seed.w+.14,density*1.14);
}

// Impacts belong to a patch of ground, not the glass. One cycle per
// cell with a quiet interval between the fading ring and the next drop.
fn impacts(xz:vec2f,t:f32,rain:f32,soft:bool)->f32{
 let q=xz*2.1;
 let seed=textureLoad(coreNoise,vec2i(floor(q))&vec2i(511),0);
 let age=fract(t*1.52+seed.x);
 let away=fract(q)-(.28+seed.yz*.44);
 let r=length(away);
 let falls=smoothstep(seed.w,seed.w+.1,rain*1.1);
 // Grass and earth swallow it: a fleck and no more.
 if(soft){return (1.-smoothstep(.012,.05,r))*step(age,.14)*falls*.7;}
 // Two or three strokes that never close, and none of them round.
 let turn=noise4(away/max(.001,r)*1.7+seed.xy*40.);
 return (1.-smoothstep(.008,.034,abs(r-.02-age*.24*(.7+.7*turn.r))))*
  smoothstep(.44,.58,turn.g)*(1.-smoothstep(.08,.5,age))*falls;
}

// Project across the dominant plane. Oblique axes keep each family of
// cuts attached to masonry, bark and sloping ground through an orbit.
fn planeAt(p:vec3f,n:vec3f)->vec2f{
 let side=select(vec2f(p.x+.673*p.z,p.y+.131*p.x-.47*p.z),vec2f(p.z,p.y+.218*p.x),abs(n.x)>.77);
 return select(side,vec2f(p.x,p.z*.896+.277*p.y),abs(n.y)>.8);
}
fn cutLine(x:f32,width:f32)->f32{
 let dx=fwidth(x);
 let aa=clamp(.42*dx,.012,.09);
 return (1.-smoothstep(width-aa,width+aa,abs(fract(x)-.5)))*(1.-smoothstep(.26,.65,dx));
}
fn hatch(uv:vec2f,shade:f32,grain:f32)->f32{
 // One hand, pulled one way: it bends with the ground, lifts off and starts again, and goes over the dark twice.
 let sway=noise4(uv*1.9);
 let drag=.62*(sway.r-.5)+.31*sin(dot(uv,vec2f(1.7,3.9)))+.12*grain;
 let once=dot(uv,vec2f(.927,.673))*21.+drag*2.4;
 let again=dot(uv,vec2f(.80,.86))*17.+drag*1.7+.4;
 let along=dot(uv,vec2f(-.673,.927));
 let lifts=smoothstep(.34,.52,noise4(vec2f(along*3.1,floor(once)*7.37)).g+.34*(shade-.42));
 let halts=smoothstep(.36,.54,noise4(vec2f(along*2.3+9.,floor(again)*5.91)).b+.3*(shade-.61));
 let first=cutLine(once,.05+.12*shade*(.55+.9*sway.g));
 let second=cutLine(again,.06+.09*sway.b);
 return max(first*lifts*smoothstep(.42,.51,shade),second*halts*smoothstep(.61,.69,shade));
}
fn engraving(q:vec2f,m:f32,d:f32,shade:f32,grit:vec4f,point:vec3f,up:f32)->f32{
 let level=log2(clamp(d*.43,.125,1.))+log2(clamp(d*.168,1.,32.));
 let uv=q*exp2(-floor(level));
 // Leave pockets of paper between the leaves, and separate the dark
 // underside of the timber bridge from the cliff behind it.
 let leaf=m==8.||m==9.;
 let lift=select(select(0.,.109,m==5.||m==6.),.19,leaf);
 let tone=shade+.13*grit.b+.08*grit.r-lift;
 // Crossfade marks instead of rescaling their phase as the eye moves.
 var density=hatch(uv,tone,grit.g);
 if(fract(level)>.56){density=mix(density,hatch(uv*.5,tone,grit.g),smoothstep(.56,1.,fract(level)));}
 let core=select(.919,.784,leaf);
 density=max(density,smoothstep(core-.018,core+.018,tone+.063*grit.a));
 if(m==17.||m==18.||m==19.||m==20.){
  density*=smoothstep(-.02,.16,grit.r);
  // Strata break sloped banks, never a horizontal meadow or court.
  let terrace=cutLine(point.y*1.27+.056*grit.g,.037)*step(.15,grit.g)*(1.-smoothstep(.72,.93,abs(up)));
  density=max(density,terrace);
 }
 if(m==16.||m==12.||m==11.){density=1.;}
 return density*(1.-smoothstep(80.,231.,d));
}
fn rippleInk(p:vec2f,t:f32,d:f32)->f32{
 let band=(p.y+.19*p.x)*4.8+.23*t;
 let drop=noise4(vec2f(p.x*1.72,floor(band)*7.91));
 let dash=cutLine(band+.034*sin(3.*p.x)+.095*(drop.b-.5),.059+.05*drop.r);
 return dash*smoothstep(.51,.62,drop.g)*(1.-smoothstep(32.,63.,d));
}

// -1 keeps both plates for torn paper, local reclaim and weather.
override plate:i32=-1;
const EMBER=vec3f(201.,56.,34.)/255.;
@fragment fn impression(i:Horizon)->@location(0) vec4f{
 let xy=vec2i(i.pos.xy);
 let p=i.uv;
 let pixel=1./frame.screen.xy;
 let a=textureLoad(sheetNormals,xy,0);
 let info=textureLoad(details,xy,0);
 let overlay=textureLoad(page,xy,0);
 let colour=unpack4x8unorm(textureLoad(dyes,xy,0).x);
 let id=round(info.g*64.);
 let m=id%32.;
 let sh=info.r;
 let ray=viewRay(p);
 let d=textureLoad(ranges,xy,0).r;
 let pt=frame.eye.xyz+ray*d;
 let normal=a.rgb*2.-1.;
 let sky=m==0.||m==21.;
 let river=m==27.;
 let water=river||m==24.||m==29.;
 let time=frame.eye.w*frame.wind.z;
 let solar=frame.sun.xyz;
 let sunset=sunsetAmount();
 let dusk=saturate(frame.mode.z*2.-1.);
 // Keep the same world-point calculation on all three plates. Let rip's
 // whole() fast path return before the cut; folding it away moves fine grain.
 if(plate<0&&sky){dome=smoothstep(.02,.67,ray.y);}
 rip(pt);
 let hidden=abs(info.a-HIDDEN)<.001;
 let reclaims=id>=32.&&frame.shrine.w>.5&&frame.shrine.z<19.;
 var drawing=PAPER;
 var wash=colour.rgb;
 if(sky){
  drawing=mix(PAPER,GRAPHITE,info.b*.76);
 }else{
  let q=planeAt(pt,normal);
  let broad=noise4(q*1.62)-.5;
  let dry=noise4(q*17.+broad.rg*.58)-.5;
  let press=saturate(.55+.79*broad.g+.49*dry.b);
  let far=1.-smoothstep(25.,169.,d);
  let width=(.54+.77*press+.52*sh)*(.61+.39*far);
  let u=vec2f(pixel.x*width,0.);
  let b=vec2f(0.,pixel.y*width);
  let e=max(max(edge(a,p+u),edge(a,p-u)),max(edge(a,p+b),edge(a,p-b)));
  let plant=m==8.||m==9.||m==20.||m==22.;
  let fold=smoothstep(.44,.89,e.y)*smoothstep(.09,.34,press);
  let outline=max(e.x,fold*(.52+.41*far))*info.a;
  var pen=max(outline,info.b*(.61+.84*press));
  if(plant){pen*=select(.87,.64,m==20.);}
  if(plate!=1&&(here<1.||reclaims)){
   var amount=pen;
   if(water){
    amount=max(rippleInk(pt.xz,time,d),select(0.,.72,m==29.));
   }else if(m==23.){
    amount=smoothstep(.37,.68,info.b);
   }else{
    amount=max(amount,engraving(q,m,d,sh,dry,pt,normal.y));
   }
   let black=smoothstep(.22,.62,amount);
   drawing=mix(PAPER,GRAPHITE,black);
   if(m==28.){drawing=EMBER;}
   if(m==26.&&colour.a>.5){drawing=mix(colour.rgb,GRAPHITE,black);}
   // Overlaid graphite is premultiplied; keep spray and light off the ink plate.
   drawing=mix(drawing,GRAPHITE,overlay.a*step(overlay.r,.12*overlay.a));
  }
  // Keep the same quad control flow through the derivative-based engraving.
  // In uniform Ink, rip sets here to zero and the whole wash is skipped.
  if(here>0.){
   let brushUV=vec2f(q.x+.34*q.y,q.y-.24*q.x);
   let plaster=noise4(brushUV*vec2f(2.4,8.2)+broad.gb*.78)-.5;
   let fibre=textureSampleLevel(nib,coreRepeat,brushUV*.32,clamp(log2(max(.001,d*280.*pixel.y)),0.,6.));
   let tone=.53*broad.r+.31*plaster.r+.16*dry.g;
   let tip=smoothstep(.12,.23,tone+.14*dry.a);
   var base=mix(vec3f(.483,.515,.536),vec3f(.857,.802,.674),saturate(.51+.91*tone+.21*normal.y));
   var shade=sh;
   let moss=smoothstep(.21,.41,.26*normal.y+tone+.14*plaster.b);
   let slate=mix(vec3f(.295,.356,.41),vec3f(.65,.687,.666),saturate(.49+tone+.28*normal.y));
   let rock=mix(slate,vec3f(.414,.475,.264),moss*.69);
   var field=0.;
   if(m==8.||m==9.||m==17.||m==20.){field=noise4(pt.xz*.119).r;}
   let yellow=smoothstep(.25,.78,field+.54*tone+.14*sin(.37*pt.x-.23*pt.z));
   let grass=mix(vec3f(.245,.353,.234),vec3f(.739,.601,.309),.87*yellow);
   let sand=mix(vec3f(.456,.325,.215),vec3f(.866,.735,.477),saturate(.63+tone));
   if(m<=3.){
    base+=select(select(0.,.065,m==3.),-.077,m==2.);
   }else if(m==4.||m==5.){
    base=mix(rock,vec3f(.156,.29,.278),select(0.,1.-smoothstep(.02,.84,pt.y+tone*.41),m==5.));
   }else if(m==6.||m==7.){
    base=mix(vec3f(.217,.147,.13),vec3f(.652,.413,.225),saturate(.45+1.26*tone+.18*normal.y));
    if(m==6.){base*=.74;}
   }else if(m==8.||m==9.){
    let gleam=smoothstep(.31,.63,.36*field+.42*normal.y+.78*tone+.24*plaster.g);
    base=mix(vec3f(.103,.273,.225),mix(vec3f(.354,.502,.284),vec3f(.732,.677,.291),gleam),saturate(.53+tone+.38*normal.y));
    if(m==8.){base*=vec3f(.66,.83,.94);}
   }else if(m==11.||m==12.){base=select(vec3f(.899,.115,.042),vec3f(.967,.57,.046),m==11.);}
   else if(m==13.){base=vec3f(.789,.779,.707)+.23*tone;}
   else if(m==14.){base=mix(vec3f(.42,.239,.102),vec3f(1.,.762,.356),saturate(.52+tone+.32*normal.y));}
   else if(m==15.||m==22.){base=vec3f(.974,.965,.846);}
   else if(m==16.){base=vec3f(.144,.102,.083);}
   else if(m==17.){base=mix(mix(grass,sand,colour.g),rock,colour.r);}
   else if(m==18.){base=sand;}
   else if(m==19.){base=mix(rock+vec3f(.13,.1,.07)*(colour.g-.4),vec3f(.96,.969,.916),colour.r);}
   else if(m==20.){base=grass+vec3f(.107,.079,.023)*tip;}
   else if(m==23.){base=mix(vec3f(.358,.628,.689),vec3f(.96,.976,.936),saturate(.54+tone+sh));shade=.09;}
   else if(m==24.||m==29.){base=colour.rgb;shade=0.;}
   else if(river){
    let pool=mix(vec3f(.267,.511,.467),vec3f(.103,.269,.347),colour.g)+.17*(colour.b-.5);
    base=mix(mix(sand,pool,colour.r),vec3f(.96,.983,.903),sh);
    shade=colour.a*(1.-.84*colour.r)*(1.-sh);
   }else if(m==25.||m==26.||m==28.){base=colour.rgb;}
   if(plant&&m!=22.){
    let fleck=noise4(brushUV*vec2f(21.,31.)+broad.rg).b;
    base+=vec3f(.112,.103,.057)*smoothstep(.59,.71,fleck+plaster.g*.32);
   }
   let value=shade+.18*tone+.09*plaster.a;
   let plane=.31*smoothstep(.116,.195,value)+.42*smoothstep(.412,.486,value)+.27*smoothstep(.657,.721,value);
   let light=mix(vec3f(1.075,1.015,.925),vec3f(1.34,.903,.493),sunset);
   let bounce=vec3f(.116,.059,.022)*saturate(-normal.y+.24);
   let cool=mix(vec3f(.042,.111,.167),vec3f(.115,.087,.211),sunset);
   let shadow=base*mix(vec3f(.303,.357,.453),vec3f(.277,.222,.382),sunset)+cool*.51+bounce;
   let rim=pow(1.-saturate(dot(normal,-ray)),3.)*smoothstep(-.22,.64,dot(normal,solar));
   let grain=.107*tone+.046*plaster.g+.039*(fibre.g-.5)+.043*tip;
   wash=mix(base*light,shadow,plane)+grain+rim*vec3f(.34,.273,.168);
   if(m==25.||m==26.){wash=mix(wash,base,.48);}
   wash*=mix(vec3f(1.),vec3f(.48,.602,.856),dusk);
   if(m==28.){wash=base;}
   if(plate!=0&&frame.shrine.w>.5&&m!=28.){
    let flame=vec3f(frame.shrine.x+.925,frame.flameY,frame.shrine.y-4.77);
    let r=distance(pt,flame);
    wash+=vec3f(.64,.213,.042)*max(.21,-normal.y+.46)/(1.+1.72*r*r);
   }
   wash=mix(wash,vec3f(.042,.056,.076),saturate(pen*.61+fibre.r*.119*shade)*(.48+.52*far));
   if(reclaims){
    let radius=distance(pt.xz,frame.shrine.xy)+.21*broad.g+.07*dry.b;
    let front=radius-frame.shrine.z;
    let share=smoothstep(-.26,.32,front)*(1.-smoothstep(13.,18.,radius));
    wash=mix(wash,drawing,share);
    if(frame.shrine.z>=0.){
     wash+=vec3f(1.,.66,.14)*(1.-smoothstep(.025,.39,abs(front)))*(1.-smoothstep(13.,18.,radius));
    }
   }
  }
 }
 // Rain falls in both looks: pale over the wash, dark on the paper.
 var wetness=0.;
 if(frame.mode.y>0.&&frame.wind.z>0.){
  let lean=.13+.30*frame.wind.w*dot(frame.wind.xy,normalize(transpose(frame.viewProj)[0].xz));
  let at=i.pos.xy/frame.screen.y;
  let streak=drops(at,time,lean,frame.mode.y)+.62*drops(at*1.65+9.,time*1.27,lean,frame.mode.y);
  var splash=0.;
  if(!sky&&d<19.&&normal.y>.54){
   splash=impacts(pt.xz,time,frame.mode.y,m==17.||m==18.||m==20.||m==8.||m==9.||m==22.)*(1.-smoothstep(8.,19.,d));
  }
  wetness=saturate(.64*streak+.94*splash);
  drawing=mix(drawing,GRAPHITE,.72*wetness);
 }
 if(hidden){
  let cloak=select(vec3f(.92,.19,.075),ownerColour(u32(frame.me.w)),frame.me.w>0.);
  wash=cloak*.86+vec3f(.055,.032,.018);
  drawing=wash;
 }
 if(here<=0.&&tear.x==0.&&tear.y==0.){return vec4f(drawing,1.);}
 var picture=wash*(1.-overlay.a)+overlay.rgb;
 let bloom=textureSampleLevel(glow,edgeSampler,p,0.);
 let warmth=mix(vec3f(1.,.936,.638),vec3f(1.,.579,.227),sunset);
 let fog=frame.fog.w;
 let rain=frame.mode.y;
 let light=min(frame.key.rgb,vec3f(1.));
 if(!sky){
  let bank=noise4(pt.xz*.053).r;
  let low=1.-smoothstep(-2.,23.,pt.y-frame.me.y+bank*5.);
  let depth=max(0.,d-4.)*(.0047+.004*low+(.018+.046*low)*fog+.009*rain);
  let veil=1.-exp(-depth);
  let mist=mix(mix(vec3f(.535,.688,.725),vec3f(.818,.49,.359),sunset),vec3f(.253,.326,.521),dusk);
  picture=mix(picture,mix(mist,PAPER*light,fog*.64),veil*(.68+.21*low));
  picture+=warmth*bloom.a*(.41+.34*sunset+.22*rain)*smoothstep(1.,14.,d)*(1.-.81*dusk);
 }
 picture+=bloom.rgb*.17;
 if(rain>0.){
  picture*=mix(vec3f(1.),vec3f(.72,.80,.88),rain);
  picture=mix(picture,light*vec3f(.86,.92,.95),.8*wetness);
 }
 if(plate==1){return vec4f(picture,1.);}
 return vec4f(stitchAt(picture,drawing),1.);
}
