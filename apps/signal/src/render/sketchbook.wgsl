// Shared surface record; independent dip pen and painted-light resolves.
@group(1) @binding(3) var details:texture_2d<f32>;
@group(1) @binding(4) var ranges:texture_2d<f32>;
@group(1) @binding(5) var dyes:texture_2d<u32>;

// Keep the small ray and the large translation separate. Multiplying
// world-space inverse VP by device depth loses line-scale precision a few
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
// `foot` is what the ground left on it: there the hand goes over it once more, across.
fn hatch(uv:vec2f,shade:f32,grain:f32,foot:f32)->f32{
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
 let across=cutLine(dot(uv,vec2f(.69,-.72))*18.+drag*1.9,.05+.13*foot*(.5+sway.r));
 return max(max(first*lifts*smoothstep(.42,.51,shade),second*halts*smoothstep(.61,.69,shade)),across*smoothstep(.1,.4,foot));
}
fn engraving(q:vec2f,m:f32,d:f32,shade:f32,grit:vec4f,broad:vec4f,point:vec3f,up:f32,foot:f32)->f32{
 let level=log2(clamp(d*.43,.125,1.))+log2(clamp(d*.168,1.,32.));
 let uv=q*exp2(-floor(level));
 // Leave pockets of paper between the leaves, and separate the dark
 // underside of the timber bridge from the cliff behind it.
 let leaf=m==NEEDLE||m==LEAF;
 let lift=select(select(0.,.109,m==WETROCK||m==TIMBER),.19,leaf);
 // Stone is a few rough lines and whole shapes of shade: its tone changes by the hand, never by the grain.
 let rock=(m>=ASHLAR&&m<=WETROCK)||m==DYED||m==FIGURE||m==SNOW;
 let tone=select(shade+.13*grit.b+.08*grit.r,shade+.19*broad.b+.03*grit.r,rock)-lift;
 // Crossfade marks instead of rescaling their phase as the eye moves.
 var density=hatch(uv,tone,grit.g,foot);
 if(fract(level)>.56){density=mix(density,hatch(uv*.5,tone,grit.g,foot),smoothstep(.56,1.,fract(level)));}
 let core=select(.919,.784,leaf);
 density=max(density,select(smoothstep(core-.018,core+.018,tone+.063*grit.a),smoothstep(.99,1.03,tone+.34*broad.a+.035*grit.a),rock));
 if(m>=TURF&&m<=GRASS){
  density*=select(max(smoothstep(-.02,.16,grit.r),smoothstep(.5,.62,shade)),1.,rock);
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
// How much the ground left on it, by `rooted`. Where a material mixes its own dye this is not told apart.
fn footOf(m:f32,held:f32)->f32{return select(held,0.,m==TURF||m==RIVER||m>=SHALLOWS);}
fn pigmentOf(i:Dab,dye:vec4f,at:vec3f)->vec4f{
 let own=ownPigment(i,dye,at);
 return vec4f(mix(own.rgb,dye.rgb*(1.+.34*i.tone),footOf(i.m,dye.a)),own.a);
}
fn ownPigment(i:Dab,dye:vec4f,at:vec3f)->vec4f{
 let look=frame.look;
 let m=i.m;
 let tone=i.tone;
 // Stone is laid in flat planes of two tones, with an edge where they meet.
 let plane=.49+tone+.28*i.up;
 let slate=mix(look.slate[0].rgb,look.slate[1].rgb,mix(saturate(plane),smoothstep(.50,.57,plane),.6));
 let rock=mix(slate,look.moss[0].rgb,.69*smoothstep(.21,.41,.26*i.up+tone+.14*i.grain.b));
 let sand=mix(look.sand[0].rgb,look.sand[1].rgb,saturate(.63+tone));
 if(m==MOSSY){return vec4f(rock,i.shade);}
 if(m==WETROCK){return vec4f(mix(rock,look.algae[0].rgb,1.-smoothstep(.02,.84,at.y+tone*.41)),i.shade);}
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
  // Strokes of the one lie over the other where they meet.
  let worn=smoothstep(vec2f(.36),vec2f(.64),dye.rg+.9*tone*step(vec2f(.01),dye.rg));
  return vec4f(mix(mix(grass,sand,worn.g),mix(rock,sand,.6),worn.r),i.shade);
 }
 if(m==RIVER){
  let pool=mix(look.pool[0].rgb,look.pool[1].rgb,dye.g)+.17*(dye.b-.5);
  return vec4f(mix(mix(sand,pool,dye.r),vec3f(.96,.983,.903),i.shade),dye.a*(1.-.84*dye.r)*(1.-i.shade));
 }
 if(m==SHALLOWS||m==KOI){return vec4f(dye.rgb,0.);}
 if(m>SHALLOWS){return vec4f(dye.rgb,i.shade);}
 let own=PIGMENTS[u32(m)];
 if(m==FALLS){return vec4f(mix(own.low*.62,own.high,i.shade),.05);}
 return vec4f(mix(own.low,own.high,saturate(own.tone.x+own.tone.y*tone+own.tone.z*i.up)),i.shade);
}
// The same surface at a glance, for what is only seen in the water.
fn glance(sheet:Sheet,w:vec3f)->vec3f{
 let n=sheet.marks.xyz*2.-1.;
 let grain=noise4(planeAt(w,n)*1.62)-.5;
 let m=round(sheet.detail.g*64.)%KEPT;
 let paint=pigmentOf(Dab(m,sheet.detail.r,n.y,.8*grain.r,grain),unpack4x8unorm(sheet.dye),w);
 return gouache(paint.rgb,1.-paint.a,w)+sheet.colour.rgb;
}
// A place in the picture, as the sheet tells it. `broad` and `dry` are the hand's own unrest there, `pen` what is drawn.
struct Place { m:f32, shade:f32, d:f32, pen:f32, n:vec3f, at:vec3f, ray:vec3f, uv:vec2f, dye:vec4f, broad:vec4f, dry:vec4f }
// The water of sea, lake and river: flat strokes of two or three tones that go with the stream, a cream one here and
// there, the image that stands in it between them, and white over all.
fn waterPaint(i:Place,seen:vec3f)->vec3f{
 let wet=i.dye.r;
 var way=i.n.xz/max(.2,i.n.y)*2.5*wet;
 way*=min(1.,1.1/max(.01,length(way)));
 let running=smoothstep(.1,.6,length(way));
 let going=mix(frame.wind*.3,way,running);
 let metres=i.d*2.*length(frame.reach[1].xyz)/frame.screen.y;
 let size=3.1;
 let level=log2(metres*1024./size)-.55*log2(max(.05,-i.ray.y));
 // Two lots of strokes take turns, so that none is ever carried far from where it was laid; the stronger covers.
 let clock=vec2f(0.,.5)+frame.time*frame.moves*.21+.35*noise4(i.at.xz*.06).r;
 let age=fract(clock);
 let heave=.05*sin(dot(i.at.xz,vec2f(.7,1.9))+frame.time*frame.moves*1.3);
 let one=textureSampleLevel(daubs,coreRepeat,(i.at.xz-going*(age.x-.5)*2.4)/size+heave*.3,level);
 let two=textureSampleLevel(daubs,coreRepeat,(i.at.zx-going.yx*(age.y-.5)*2.4)/size+.43-heave*.3,level);
 let share=1.-abs(2.*age-1.);
 let stroke=select(two,one,share.x+.55*one.r>share.y+.55*two.r);
 let broad=noise4(i.at.xz*.21+.02*going).g-.5;
 // Far out single strokes are only grain: broad planes take over from them.
 let out=smoothstep(8.,50.,i.d);
 let plane=noise4(i.at.xz*vec2f(.021,.043)+.3*broad).r-.5;
 let tone=(stroke.r-.5)*(1.-.68*out)+.55*broad*(1.-.5*out)+.75*plane*out;
 let paint=pigmentOf(Dab(RIVER,0.,1.,.3*tone,vec4f(i.broad.rgb,i.dry.a)),vec4f(wet,saturate(i.dye.g+.5*tone*wet),.5,i.dye.a),i.at).rgb;
 let steps=stepsOf(i.dye.a);
 let light=lightOn(vec3f(0.,1.,0.),vec3f(steps.x,0.,0.),0.,vec3f(0.));
 let shallow=1.-i.dye.g;
 var wash=paint*light*(.80+.20*smoothstep(-.16,-.08,tone)+.24*smoothstep(.07,.13,tone)*wet);
 // On its bed the shade is that of the ground beside it.
 wash+=skyLight(vec3f(0.,1.,0.))*.34*(1.-steps.x)*(1.-wet)*(1.-.5*luminance(paint));
 let facing=saturate(-i.ray.y);
 // The flatter one looks at water, the more of it is mirror; strokes of its own colour always stay between.
 let gleam=wet*(.14+.56*pow(1.-facing,2.6))*mix(.45,1.1,smoothstep(-.10,.0,tone));
 wash=mix(wash,seen*vec3f(.78,.93,.95),saturate(gleam));
 let cream=vec3f(.95,.97,.93)*mix(light,vec3f(luminance(light)),.5);
 let close=1.-smoothstep(30.,80.,i.d);
 wash=mix(wash,mix(cream,openSkyAt(vec3f(0.,.3,0.)),.35),.72*wet*close*smoothstep(.20,.235,stroke.r-.5+.55*broad-.07*shallow-.3*out*smoothstep(.06,-.02,plane)));
 return mix(mix(wash,cream,smoothstep(.25,.6,i.shade)),inkOn(wash),saturate(i.pen)*.72*(1.-smoothstep(.1,.45,i.shade)));
}
// The paint of one place: what it is made of, the strokes on it, the light, the water that stands there, and the pen.
fn litPaint(i:Place)->vec3f{
 let m=i.m;
 if(m==FLAME){return i.dye.rgb;}
 if(m==SHALLOWS||m==KOI){return mix(shoulder(i.dye.rgb*mix(vec3f(1.),frame.mood.above*1.6,smoothstep(.5,1.,frame.night))),inkOn(i.dye.rgb),saturate(i.pen)*.8);}
 let river=m==RIVER;
 let plant=plantOf(m);
 let figure=figureOf(m);
 let snow=m==SNOW||m==WHITE;
 let grain=grainOf(m);
 var marks=Strokes(0.,0.,0.);
 if(!river){marks=strokesOn(i.at,i.n,i.ray,i.d,grain,i.broad.a,m==TURF);}
 var water=vec2f(0.);
 if(frame.wet>.01&&!river&&(plantOf(m)||!dryAt(m,i.dye))){
  water=poolOn(m,i.dye,i.at,i.n,marks.tone,i.broad);
  water.x*=1.-smoothstep(20.,28.,i.d);
 }
 // One mirror for a river and for what the rain left.
 var image=vec3f(0.);
 if(river||water.x>.02){image=imageIn(i.at,i.ray,i.d,.06*(noise4(i.at.xz*1.1+frame.time*frame.moves*f32(river)*.4).rg-.5));}
 if(river){return shoulder(waterPaint(i,image));}
 let paint=pigmentOf(Dab(m,i.shade,i.n.y,.53*i.broad.r+.16*i.dry.g+.3*marks.tone,vec4f(i.broad.rgb,i.dry.a)),i.dye,i.at);
 var base=select(paint.rgb,vec3f(.94,.945,.95),m==WHITE);
 // A lighter stroke is a warmer one.
 let green=plant||m==TURF;
 base*=(1.+2.1*grain.tone*marks.tone)*mix(vec3f(1.),mix(vec3f(.90,.985,1.10),vec3f(1.09,1.,.90),saturate(marks.tone+.5)),min(1.,3.2*grain.tone));
 // No two stones of a wall are quite the same.
 if(m>=ASHLAR&&m<=MOSSY&&i.dye.a==0.&&i.dye.g>.5){
  base*=(.84+.30*i.dye.r)*mix(vec3f(1.),mix(vec3f(.88,.95,1.10),vec3f(1.10,.98,.86),fract(i.dye.r*7.3)),.7);
 }
 let lift=marks.lift*grain.relief;
 var value=paint.a+select(select(.18,.34,m==TURF),.05,snow)*marks.tone-.16*lift;
 if(snow){
  // Wind has combed it: long tongues of light between long tongues of shade, more of them the lower the sun.
  let low=1.-smoothstep(.2,.6,frame.sun.y);
  let p=mat2x2f(frame.wind.x,-frame.wind.y,frame.wind.y,frame.wind.x)*i.at.xz;
  let comb=noise4(p*vec2f(.17,.60)+vec2f(0.,1.3*i.broad.b)).r*.66+noise4(p*vec2f(.60,2.7)).g*.34-.5+.12*marks.tone*(1.-smoothstep(8.,26.,i.d));
  let blown=(1.-smoothstep(60.,190.,i.d))*smoothstep(.5,.8,i.n.y);
  value+=((.55+.60*low)*comb+.05+.20*low)*blown;
  // Where a hill keeps the sun off, some of it still runs along the crests.
  value=mix(value,.3,smoothstep(.12,.20,comb)*blown*low);
 }
 // Far off nothing is big enough to be shut in.
 var close=vec4f(0.);
 if(i.d<30.){close=gatheredAt(i.uv,green)*(1.-smoothstep(20.,30.,i.d));}
 // The brush sets what is shut in down in two flat steps, never as a blur.
 let h=close.a+.10*marks.tone+.05*i.broad.g;
 let held=select(select(1.,.6,m==TURF),.5,plant)*(.52*smoothstep(.16,.24,h)+.48*smoothstep(.40,.50,h))*smoothstep(.06,.16,close.a);
 var steps=stepsOf(value);
 // Far off light and shade on grass and leaves come closer together.
 if(green){steps=mix(steps,vec3f(.62,.3,0.),.55*smoothstep(10.,50.,i.d));}
 // Green goes to yellow in the sun and to blue out of it, and keeps its strokes there.
 if(m==TURF||m==GRASS){base=mix(base,frame.look.grass[1].rgb,.32*steps.x);}
 if(green){base*=mix(mix(vec3f(.66,.95,1.10)*(1.+.9*marks.tone),vec3f(1.06,1.11,.84),steps.x),vec3f(1.),select(0.,i.dye.r,m==TURF));}
 var light=lightOn(i.n,steps,held,close.rgb);
 // Leaves let the sky through: their shade stays green.
 if(green){light=mix(light,vec3f(luminance(light)),.4*steps.x)+skyLight(i.n)*.34*(1.-steps.x);}
 // Snow is white first: it takes only a part of the colour of its light.
 if(snow){light=mix(light,vec3f(luminance(light)),.62*steps.x+.34*(1.-steps.x));}
 var wash:vec3f;
 if(figure){
  // He brings his own light and dark; the hour only lends them its colour and its strength.
  let lit=max(steps.x,.8*smoothstep(.30,.42,dot(i.n,frame.sun)+.2*marks.tone));
  wash=i.dye.rgb*mix(vec3f(1.),light/max(luminance(light),.05),.34*lit)*mix(1.26,1.5,lit)*mix(1.,luminance(frame.mood.sun),.5)*(1.-.35*held)+i.dye.rgb*close.rgb*.6;
 }else{
  // Shade is paint of its own: it lends its colour to dark ground too, where a product alone would go black.
  wash=base*light*(1.+.34*lift*mix(.45,1.,steps.x))+skyLight(i.n)*(.30*(1.+1.3*marks.tone)*(1.-steps.x)*(1.-.7*held)*(1.-luminance(base)));
 }
 if(frame.shrine.w>.5){
  let r=distance(i.at,vec3f(frame.shrine.x+.925,frame.flameY,frame.shrine.y-4.77));
  wash+=vec3f(.64,.213,.042)*max(.21,-i.n.y+.46)/(1.+1.72*r*r);
 }
 var pen=max(i.pen,marks.pen*grain.pen);
 if(water.y>0.){
  // Wet paint is deeper and fuller.
  let soaked=wash*(1.-select(.28,.15,green)*water.y*(1.-.6*steps.x));
  wash=mix(wash,max(vec3f(0.),mix(vec3f(luminance(soaked)),soaked,1.16)),water.y);
  // What stands in it is laid on with the brush as well, deeper than it is, and the pen goes along its shore.
  wash=mix(wash,image*vec3f(.90,.92,.98)*(1.+.45*marks.tone),water.x*(1.-.35*steps.x)*(.46+.46*pow(1.-saturate(-i.ray.y),2.6)));
  pen=max(pen*(1.-.5*water.x),2.2*water.x*(1.-water.x)*smoothstep(.42,.58,i.broad.b+.5));
 }
 if(i.d<60.&&frame.lamps[0].w>0.){wash+=lampPaint(base,green)*lampsOn(i.at,i.n,marks.tone)*select(1.,.6,figure);}
 wash=shoulder(wash);
 return mix(wash,inkOn(select(base,i.dye.rgb,figure)),saturate(pen)*(.55+.45*(1.-smoothstep(25.,169.,i.d))));
}
// No red: that is only ever a blow to get out of.
const EMBER=vec3f(217.,154.,58.)/255.;
@fragment fn impression(i:Horizon)->@location(0) vec4f{
 let xy=vec2i(i.pos.xy);
 let p=i.uv;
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
 let water=waterOf(m);
 let time=frame.time*frame.moves;
 if(sky){dome=smoothstep(.02,.67,ray.y);}
 if(!seamless){rip(pt);}
 let hidden=abs(info.a-HIDDEN)<.001;
 let reclaims=id>=KEPT&&frame.shrine.w>.5&&frame.shrine.z<19.;
 var drawing=PAPER;
 var wash=colour.rgb;
 if(sky){
  drawing=mix(PAPER,GRAPHITE,smoothstep(.34,.6,info.b)*.8);
 }else{
  let q=planeAt(pt,normal);
  let broad=noise4(q*1.62)-.5;
  // On bare paper the pen needs a finer grain; in paint the plate of strokes has it.
  var dry=.8*broad.gbar;
  if(!inkless&&here<1.){dry=mix(noise4(q*17.+broad.rg*.58)-.5,dry,here);}
  let press=saturate(.55+.79*broad.g+.49*dry.b);
  var line=vec2f(0.);
  // Water is drawn by its own strokes: what stands in it has the line. Of the grass only a clump here and there has one.
  if(info.a>.02&&!water&&m!=FALLS&&((!inkless&&here<1.)||!plantOf(m)||(d<36.&&(m!=GRASS||broad.b>.02)))){line=penAt(xy,a.rgb,d,m,sh,broad)*vec2f(smoothstep(.02,.5,info.a),info.a);}
  var pen=max(max(line.x,line.y),info.b*select(1.,1.-here,m==SNOW)*(.34+.9*press)*(1.-.4*smoothstep(10.,60.,d)));
  // The pen on water widens with its distance: asked for here, where every pixel comes by.
  var ripples=0.;
  if(!inkless){ripples=rippleInk(pt.xz,time,d);}
  // Far off a blade or a leaf is thinner than the pen, and its line would only flicker.
  if(plantOf(m)){pen*=select(.87,mix(.06,.8,smoothstep(.02,.18,broad.b)),m==GRASS)*(1.-here*smoothstep(10.,36.,d));}
  if(!inkless&&(here<1.||reclaims)){
   var amount=pen;
   if(water){
    amount=max(ripples,select(smoothstep(.42,.6,info.b),.72,m==KOI));
   }else if(m==FALLS){
    amount=smoothstep(.37,.68,info.b);
   }else{
    // His red stays whole.
    amount=max(amount,engraving(q,m,d,sh,dry,broad,pt,normal.y,footOf(m,colour.a))*f32(m!=ACCENT));
    if(frame.wet>.01&&d<70.&&!dryAt(m,colour)){
     let pool=poolOn(m,colour,pt,normal,0.,broad).x;
     amount=mix(amount,max(pen*.5,ripples),pool);
    }
   }
   let black=smoothstep(.3,.54,amount);
   drawing=mix(PAPER,GRAPHITE,black);
   if(m==FLAME){drawing=EMBER;}
   if(m==ACCENT&&colour.a>.5){drawing=mix(colour.rgb,GRAPHITE,black);}
   // Overlaid graphite is premultiplied; keep spray and light off the ink plate.
   drawing=mix(drawing,GRAPHITE,overlay.a*step(overlay.r,.12*overlay.a));
  }
  // Keep the same quad control flow through the derivative-based engraving.
  // In uniform Ink, rip sets here to zero and the whole wash is skipped.
  if(here>0.){
   wash=litPaint(Place(m,sh,d,pen,normalize(normal),pt,ray,p,colour,broad,dry));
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
 if(!rainless&&rain>0.&&frame.moves>0.){
  let lean=.13+.30*frame.gale*dot(frame.wind,normalize(transpose(frame.viewProj)[0].xz));
  let at=i.pos.xy/frame.screen.y;
  let streak=drops(at*1.25,time*1.1,lean,1.5*rain);
  var splash=0.;
  if(!sky&&d<19.&&normal.y>.54){
   splash=impacts(pt.xz,time,rain,m==TURF||m==SAND||m==SNOW||m==GRASS||m==NEEDLE||m==LEAF||m==PETAL)*(1.-smoothstep(8.,19.,d));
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
 if(!sky){
  picture=airOver(picture,pt,ray,d,1.3*noise4(pt.xz*.09+pt.y*.05).r-.65);
  picture+=frame.mood.glow*bloom.a*.5*smoothstep(1.,14.,d)*(1.-saturate(frame.night*2.-1.)*.8);
 }
 let bar=shaftsAt(ray,d);
 picture=mix(picture,picture*.5+frame.mood.glow*.62,.85*bar);
 picture+=bloom.rgb*.17;
 if(rain>0.){picture=mix(picture,mix(frame.mood.air,frame.mood.glow,.5)*1.1,.6*wetness);}
 return vec4f(stitchAt(picture,drawing),1.);
}
