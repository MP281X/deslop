// Shared surface record; independent dip pen and painted-light resolves.
@group(1) @binding(3) var details:texture_2d<f32>;
@group(1) @binding(4) var ranges:texture_2d<f32>;
@group(1) @binding(5) var nib:texture_2d<f32>;
@group(1) @binding(6) var dyes:texture_2d<u32>;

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
 return normalize(front+frame.reach[0].xyz*ndc.x+frame.reach[1].xyz*ndc.y);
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
// What the wind draws on snow: long strokes that lift off and start again, close together in the lee of a drift. They lie
// still in the world, so that a distance can be judged on an empty field.
fn windInk(p:vec2f)->f32{
 let along=dot(p,vec2f(.84,.54));let across=dot(p,vec2f(-.54,.84));
 let bend=noise4(p*.19)-.5;
 let row=across*.83+1.7*bend.r+.34*(noise4(p*.83).b-.5)+.13*(noise4(p*2.9).a-.5);let lee=across*2.9+3.1*bend.r;
 let long=noise4(vec2f(along*2.3,floor(row)*7.91)).g;
 let short=noise4(vec2f(along*.74,floor(lee)*5.37)).r;
 let drift=smoothstep(.55,.67,noise4(p*.16+31.).b);
 return max(cutLine(row,.008*smoothstep(.56,.76,long))*smoothstep(.58,.62,long),cutLine(lee,.026*smoothstep(.45,.75,short))*smoothstep(.47,.54,short)*drift);
}
fn engraving(q:vec2f,m:f32,d:f32,shade:f32,grit:vec4f,broad:vec4f,point:vec3f,up:f32)->f32{
 let level=log2(clamp(d*.43,.125,1.))+log2(clamp(d*.168,1.,32.));
 let uv=q*exp2(-floor(level));
 // Leave pockets of paper between the leaves, and separate the dark
 // underside of the timber bridge from the cliff behind it.
 let leaf=m==NEEDLE||m==LEAF;
 let lift=select(select(0.,.109,m==WETROCK||m==TIMBER),.19,leaf);
 // Stone is a few rough lines and whole shapes of shade: its tone changes by the hand, never by the grain.
 let rock=(m>=ASHLAR&&m<=WETROCK)||m==CRAG;
 let tone=select(shade+.13*grit.b+.08*grit.r,shade+.19*broad.b+.03*grit.r,rock)-lift;
 // Crossfade marks instead of rescaling their phase as the eye moves.
 var density=hatch(uv,tone,grit.g);
 if(fract(level)>.56){density=mix(density,hatch(uv*.5,tone,grit.g),smoothstep(.56,1.,fract(level)));}
 let core=select(.919,.784,leaf);
 density=max(density,select(smoothstep(core-.018,core+.018,tone+.063*grit.a),smoothstep(.99,1.03,tone+.34*broad.a+.035*grit.a),rock));
 if(m>=TURF&&m<=GRASS){
  density*=select(smoothstep(-.02,.16,grit.r),1.,rock);
  // Strata break sloped banks, never a horizontal meadow or court.
  let terrace=cutLine(point.y*1.27+.056*grit.g,.037)*step(.15,grit.g)*(1.-smoothstep(.72,.93,abs(up)));
  density=max(density,terrace);
 }
 if(m==IRON||m==VERMILION||m==AMBER){density=1.;}
 return density*(1.-smoothstep(80.,231.,d));
}
fn rippleInk(p:vec2f,t:f32,d:f32)->f32{
 let band=(p.y+.19*p.x)*4.8+.23*t;
 let drop=noise4(vec2f(p.x*1.72,floor(band)*7.91));
 let dash=cutLine(band+.034*sin(3.*p.x)+.095*(drop.b-.5),.059+.05*drop.r);
 return dash*smoothstep(.51,.62,drop.g)*(1.-smoothstep(32.,63.,d));
}

// What a surface is mixed from, and how much of its shade it keeps.
struct Dab { m:f32, shade:f32, up:f32, tone:f32, grain:vec4f }
fn pigmentOf(i:Dab,dye:vec4f,at:vec3f)->vec4f{
 let look=frame.look;
 let m=i.m;
 let tone=i.tone;
 let slate=mix(look.slate[0].rgb,look.slate[1].rgb,saturate(.49+tone+.28*i.up));
 let rock=mix(slate,look.moss[0].rgb,.69*smoothstep(.21,.41,.26*i.up+tone+.14*i.grain.b));
 let sand=mix(look.sand[0].rgb,look.sand[1].rgb,saturate(.63+tone));
 if(m==MOSSY){return vec4f(rock,i.shade);}
 if(m==WETROCK){return vec4f(mix(rock,look.algae[0].rgb,1.-smoothstep(.02,.84,at.y+tone*.41)),i.shade);}
 if(m==CRAG){return vec4f(mix(rock+look.vein[0].rgb*(dye.g-.4),look.snow[0].rgb,dye.r),i.shade);}
 if(m==SAND){return vec4f(sand,i.shade);}
 if(m==NEEDLE||m==LEAF||m==TURF||m==GRASS){
  let field=noise4(at.xz*.119).r;
  if(m==NEEDLE||m==LEAF){
   let gleam=smoothstep(.31,.63,.36*field+.42*i.up+.78*tone+.24*i.grain.g);
   let leaf=mix(look.leaf[0].rgb,mix(look.leaf[1].rgb,look.leaf[2].rgb,gleam),saturate(.53+tone+.38*i.up));
   return vec4f(leaf*select(vec3f(1.),look.needle[0].rgb,m==NEEDLE),i.shade);
  }
  let yellow=smoothstep(.25,.78,field+.54*tone+.14*sin(.37*at.x-.23*at.z));
  let grass=mix(look.grass[0].rgb,look.grass[1].rgb,.87*yellow);
  if(m==GRASS){return vec4f(grass+look.tip[0].rgb*smoothstep(.12,.23,tone+.14*i.grain.a),i.shade);}
  return vec4f(mix(mix(grass,sand,dye.g),rock,dye.r),i.shade);
 }
 if(m==RIVER){
  let pool=mix(look.pool[0].rgb,look.pool[1].rgb,dye.g)+.17*(dye.b-.5);
  return vec4f(mix(mix(sand,pool,dye.r),vec3f(.96,.983,.903),i.shade),dye.a*(1.-.84*dye.r)*(1.-i.shade));
 }
 if(m==SHALLOWS||m==KOI){return vec4f(dye.rgb,0.);}
 if(m>SHALLOWS){return vec4f(dye.rgb,i.shade);}
 let own=PIGMENTS[u32(m)];
 let falls=m==FALLS;
 return vec4f(mix(own.low,own.high,saturate(own.tone.x+own.tone.y*tone+own.tone.z*i.up+select(0.,i.shade,falls))),select(i.shade,.09,falls));
}
// The same surface at a glance, for what is only seen in the water.
fn glance(sheet:Sheet,w:vec3f)->vec3f{
 let n=sheet.marks.xyz*2.-1.;
 let grain=noise4(planeAt(w,n)*1.62)-.5;
 let m=round(sheet.detail.g*64.)%KEPT;
 let paint=pigmentOf(Dab(m,sheet.detail.r,n.y,.8*grain.r,grain),unpack4x8unorm(sheet.dye),w);
 return gouache(paint.rgb,1.-paint.a,w)+sheet.colour.rgb;
}
// No red: that is only ever a blow to get out of.
const EMBER=vec3f(217.,154.,58.)/255.;
@fragment fn impression(i:Horizon)->@location(0) vec4f{
 let xy=vec2i(i.pos.xy);
 let p=i.uv;
 let pixel=1./frame.screen;
 let a=textureLoad(sheetNormals,xy,0);
 let info=textureLoad(details,xy,0);
 let overlay=textureLoad(page,xy,0);
 let colour=unpack4x8unorm(textureLoad(dyes,xy,0).x);
 let id=round(info.g*64.);
 let m=id%KEPT;
 let sh=info.r;
 let ray=viewRay(p);
 let d=textureLoad(ranges,xy,0).r;
 let pt=frame.eye+ray*d;
 let normal=a.rgb*2.-1.;
 let sky=m==0.||m==SKY;
 let river=m==RIVER;
 let water=river||m==SHALLOWS||m==KOI;
 let time=frame.time*frame.moves;
 let solar=frame.sun;
 let sunset=sunsetAmount();
 let dusk=saturate(frame.night*2.-1.);
 // Let rip's whole() fast path return before the cut; folding it away moves fine grain.
 if(sky){dome=smoothstep(.02,.67,ray.y);}
 rip(pt);
 let hidden=abs(info.a-HIDDEN)<.001;
 let reclaims=id>=KEPT&&frame.shrine.w>.5&&frame.shrine.z<19.;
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
  let plant=m==NEEDLE||m==LEAF||m==GRASS||m==PETAL;
  let fold=smoothstep(.44,.89,e.y)*smoothstep(.09,.34,press);
  let outline=max(e.x,fold*(.52+.41*far))*info.a;
  var pen=max(outline,info.b*(.61+.84*press));
  if(plant){pen*=select(.87,.64,m==GRASS);}
  if(here<1.||reclaims){
   var amount=pen;
   if(water){
    amount=max(rippleInk(pt.xz,time,d),select(smoothstep(.42,.6,info.b),.72,m==KOI));
   }else if(m==FALLS){
    amount=smoothstep(.37,.68,info.b);
   }else{
    amount=max(amount,engraving(q,m,d,sh,dry,broad,pt,normal.y));
    if(m==CRAG){amount=max(amount,windInk(pt.xz)*smoothstep(.5,.8,colour.r));}
   }
   let black=smoothstep(.22,.62,amount);
   drawing=mix(PAPER,GRAPHITE,black);
   if(m==FLAME){drawing=EMBER;}
   if(m==ACCENT&&colour.a>.5){drawing=mix(colour.rgb,GRAPHITE,black);}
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
   // The point of a blade takes its light from the dry brush, not from the plaster.
   let paint=pigmentOf(Dab(m,sh,normal.y,tone,vec4f(plaster.rgb,dry.a)),colour,pt);
   var base=paint.rgb;
   let shade=paint.a;
   if(plant&&m!=PETAL){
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
   if(m==DYED||m==ACCENT){wash=mix(wash,base,.48);}
   wash*=mix(vec3f(1.),vec3f(.48,.602,.856),dusk);
   if(m==FLAME){wash=base;}
   if(frame.shrine.w>.5&&m!=FLAME){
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
 let rain=frame.rain;
 var wetness=0.;
 if(rain>0.&&frame.moves>0.){
  let lean=.13+.30*frame.gale*dot(frame.wind,normalize(transpose(frame.viewProj)[0].xz));
  let at=i.pos.xy/frame.screen.y;
  let streak=drops(at,time,lean,rain)+.62*drops(at*1.65+9.,time*1.27,lean,rain);
  var splash=0.;
  if(!sky&&d<19.&&normal.y>.54){
   splash=impacts(pt.xz,time,rain,m==TURF||m==SAND||m==GRASS||m==NEEDLE||m==LEAF||m==PETAL)*(1.-smoothstep(8.,19.,d));
  }
  wetness=saturate(.64*streak+.94*splash);
  drawing=mix(drawing,GRAPHITE,.72*wetness);
 }
 if(hidden){
  let cloak=select(vec3f(.92,.19,.075),ownerColour(u32(frame.cloak)),frame.cloak>0.);
  wash=cloak*.86+vec3f(.055,.032,.018);
  drawing=wash;
 }
 if(here<=0.&&tear.x==0.&&tear.y==0.){return vec4f(drawing,1.);}
 var picture=wash*(1.-overlay.a)+overlay.rgb;
 let bloom=textureSampleLevel(glow,edgeSampler,p,0.);
 let warmth=mix(vec3f(1.,.936,.638),vec3f(1.,.579,.227),sunset);
 let fog=frame.fog;
 let light=min(frame.key,vec3f(1.));
 if(!sky){
  let bank=noise4(pt.xz*.053).r;
  let low=1.-smoothstep(-2.,23.,pt.y-frame.hero.y+bank*5.);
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
 return vec4f(stitchAt(picture,drawing),1.);
}
