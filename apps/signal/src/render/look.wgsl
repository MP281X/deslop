diagnostic(off, derivative_uniformity);
override clearSky:bool=false;
override paintOnly:bool=false;
override inkOnly:bool=false;
struct Frame {
 viewProj:mat4x4f, lightVP:mat4x4f, invVP:mat4x4f,
 eye:vec4f,screen:vec4f,mode:vec4f,sun:vec4f,key:vec4f,shade:vec4f,deep:vec4f,fog:vec4f,me:vec4f,
 lamps:array<vec4f,8>,lampRGB:array<vec4f,8>,edition:vec4f,shift:vec4f,focal:vec4f,dye:array<vec4f,12>,open:array<vec4f,8>,foe:vec4f,soleL:vec4f,soleR:vec4f,farA:vec4f,farB:vec4f,zone:vec4f,ebb:vec4f,faces:array<vec4f,4>,heavy:array<vec4f,2>,wind:vec4f,cage:array<vec4f,2>,brush:array<vec4f,12>
}
@group(0) @binding(0) var<uniform> frame:Frame;

struct Palette{
  s0:vec4f,s1:vec4f,s2:vec4f,c0:vec4f,c1:vec4f,line:vec4f,
}

@group(0) @binding(1) var coreNoise:texture_2d<f32>;
@group(0) @binding(2) var coreRepeat:sampler;
@group(0) @binding(3) var coreStatic:texture_depth_2d;

@group(0) @binding(5) var corePCF:sampler_comparison;

fn noise4(p:vec2f)->vec4f{return textureSampleLevel(coreNoise,coreRepeat,p/256.,0.);}




@group(0) @binding(8) var<uniform> strike:mat4x4f;
var<private> seen:bool=false;
var<private> kept:f32=9.;
var<private> wet:f32=1.;
var<private> dome:f32=-1.;
fn lum(c:vec3f)->f32{return dot(c,vec3f(.30,.56,.14));}
fn whole()->bool{return frame.mode.x>=1.&&frame.zone.z<=0.&&frame.ebb.w<=0.;}
fn unitAt(w:vec3f)->f32{return clamp(distance(frame.eye.xyz,w)/7.,.35,14.);}
fn lies(w:vec3f)->f32{
 if(seen){return kept;}
 seen=true;let unit=unitAt(w);
 let R=frame.zone.z;let dying=frame.zone.w<0.;var ground=9.;
 if(R>0.&&dome<0.){
  let v=w.xz-frame.zone.xy;let r=length(v);let play=min(1.4,.05+.28*R);let band=max(0.,frame.zone.w);var g=r-R;

  if(g< -play*1.1-unit*.65){ground=-9.;kept=-9.;if(!dying){wet=0.;return kept;}}
  else if(g<play*1.1+unit*.65+band*1.5){let p=w.xz*.50+w.y*vec2f(.31,.23)+17.3;g+=play*((noise4(p).r-.5)*1.35+(noise4(p*3.7).g-.5)*.62+(noise4(p*13.).b-.5)*.18);kept=g/unit;ground=kept;
    if(band>.02){let q=w.xz+w.y*vec2f(.71,-.53);wet=smoothstep(0.,1.,g/band+(noise4(q*2.4).r-.5)*.5+(noise4(q*.62+9.).b-.5)*.4);}}
 }
 if(dying){if(ground>.6){return kept;}kept=9.;}
 let E=frame.ebb.w;
 if(E>0.){
  var r=distance(w,frame.ebb.xyz);r=select(r,20.+14.*(1.-exp(-(r-20.)/24.)),r>20.);if(dome>=0.){r=27.+9.*dome;}
  let play=min(.05+.46*E,.55+.12*min(E,9.));let near=1.-smoothstep(1.,6.,E);let band=.35+.42*min(E,14.);var g=r-E;
  if(g< -play*1.5-unit){wet=0.;kept=select(-9.,ground,dying);return kept;}
  if(g<play*1.5+band*1.5){

   let p=(w.xz+w.y*vec2f(.71,-.53))*select(.62,.15,dome>=0.);let a=noise4(p+9.);let b=noise4(p*3.9);
   g+=play*((a.r-.5)*mix(1.35,.7,near)+(b.g-.5)*mix(.7,1.25,near)+(noise4(p*13.).b-.5)*mix(.22,.6,near));
   if(g<kept*unit){wet=smoothstep(0.,1.,g/band+(b.r-.5)*.5+(a.b-.5)*.4);kept=g/unit;}
  }
 }
 if(dying&&ground>kept){kept=ground;if(ground>0.){wet=1.;}}
 return kept;
}



var<private> here:f32=1.;
var<private> rent:f32=9.;
var<private> day:f32=0.;
const KEY=vec3f(1.0000,0.9569,0.8627);const SHADE=vec3f(0.4980,0.4667,0.5882);
fn sunlit()->vec3f{if(paintOnly){return frame.key.rgb;}return mix(frame.key.rgb,KEY,day);}
fn shaded()->vec3f{if(paintOnly){return frame.shade.rgb;}return mix(frame.shade.rgb,SHADE,day);}
fn hour()->f32{if(paintOnly){return select(frame.mode.z,0.,clearSky);}return select(mix(frame.mode.z,0.,day),0.,clearSky);}
var<private> ripped:bool=false;
var<private> back:f32=1.;
var<private> tear:vec4f=vec4f(0.,1.,1.,0.);
fn rip(w:vec3f){
 if(ripped){return;}ripped=true;
 if(whole()){return;}
 let there=lies(w);let dry=(frame.ebb.w>0.||frame.zone.w>0.)&&wet<1.;let style=frame.mode.x;
 var cut=9.;var q=vec2f(0.);
 if(style<=0.){cut=-9.;}else if(style<1.&&there>-.6){q=cutCoords(w);cut=cutField(q)*strike[3].w;}
 let g=min(there,cut);let slope=fwidth(g)*.61;
 back=select(1.,wet,dry);here=select(0.,back,g>0.);rent=select(g,min(g,.0299),dry);day=select(1.-back,1.,g<0.);
 if(g>.63){return;}
 tear=vec4f(0.);if(g<-.6){return;}
 let ground=there<cut;let mine=strike[3].w<0.;
 var aa=clamp(slope,.002,.023);var small=q*vec2f(16.,21.);var wide=q*1.93;var deep=1.;
 if(ground){
  q=w.xz+w.y*vec2f(.7,.45);aa=clamp(slope,.002,.09);wide=q*1.1;
  small=q*vec2f(11.,14.)/exp2(floor(log2(max(1.,unitAt(w)))));
 }else{deep=smoothstep(0.,.09,select(style,1.-style,mine));}
 let lip=(.037+.22*pow(noise4(wide+31.).b,2.))*deep;let grit=noise4(small+72.).g;let rim=lip+max(0.,grit-.69)*.86;
 tear=vec4f(smoothstep(-rim-aa,-rim+aa,g)*smoothstep(-lip-.22-aa,-lip-.22+aa,g),smoothstep(-aa,aa,g),smoothstep(.018-aa,.018+aa,g),0.);
 if(!ground){
  if(mine){tear.z=max(tear.z,step(aa,g));}
  else{tear.w=smoothstep(.04,.16,g)*(1.-smoothstep(.19,.34,g))*smoothstep(.77,.91,grit);}
 }
}
fn stitchAt(colour:vec3f,ink:vec3f)->vec3f{
 if(inkOnly){return ink;}if(paintOnly||clearSky){return colour;}
 let paint=mix(vec3f(1.,.959,.86),mix(mix(ink,colour,back),vec3f(1.,.945,.84),tear.w),tear.z);
 return mix(mix(ink,vec3f(.015,.011,.028),tear.x),paint,tear.y);
}
fn stitch(colour:vec3f,ink:vec3f,world:vec3f)->vec3f{
 if(paintOnly||clearSky){return colour;}if(inkOnly){return ink;}
 rip(world);return stitchAt(colour,ink);
}
const FAR0=115.;const FAR1=150.;



fn takeSide(w:vec3f){
 if(paintOnly||clearSky){return;}
 if(inkOnly){here=0.;rent=-9.;day=1.;return;}
 rip(w);
}


fn cutField(q0:vec2f)->f32{
 let mine=strike[3].w<0.;let s=select(frame.mode.x,1.-frame.mode.x,mine);let more=select(.37,0.,mine);
 let q=mat2x2f(.825,.565,-.565,.825)*(q0+vec2f(.01,1.));let r=abs(q.y);let d=q.x;
 let run=smoothstep(.04,1.,(s*44.-r)/(.72+s*8.));
 let w=s*(2.44+4.18*s*s+32.*pow(s,18.))*mix(.91,1.09,smoothstep(-.075,.075,d))*run;
 let play=min(.64+.07*r,w*.60);var g=w-abs(d)-.018-(1.-run)*1.84;
 if(g>play+.82){return 3.;}if(g<-play-.82){return -3.;}
 let track=vec2f(q.y*.91,log(r+.6)*2.1)+select(9.7,0.,d>0.)+17.3;
 g+=play*(noise4(track).r-.5)*1.35;
 if(g>play*.5+.82){return 3.;}if(g<-play*.5-.82){return -3.;}
 let mid=noise4(track*3.7);g+=play*((mid.g-.5)*.9+(noise4(track*13.+d*.02).b-.5)*.45);
 if(g>.82){return 3.;}if(g<-.82){return -3.;}
 let open=smoothstep(0.,.087,s);
 g+=((noise4(q*vec2f(3.1,.34)+7.).r-.5)*.49+(noise4(q*3.+40.).g-.5)*.22)*open;
 if(!mine){let fleck=noise4(q*7.5+90.).b;g+=more*(1.-smoothstep(.2,.5,abs(g)))*(smoothstep(.76,.94,fleck)-1.+smoothstep(.06,.21,fleck))*open;}
 return g;
}
fn cutCoords(world:vec3f)->vec2f{
 let ray=strike*vec4f(world,1.);
 return ray.xy*7./max(.7,-ray.z);
}
@group(0) @binding(9) var glass:texture_2d<f32>;
@group(0) @binding(10) var<uniform> pal:Palette;
@group(0) @binding(13) var edgeSampler:sampler;
fn coreLightUV(p:vec3f)->vec3f{
 return (frame.lightVP*vec4f(p,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-.000066);
}
@group(0) @binding(16) var mobile:texture_depth_2d;
fn openSky(w:vec3f,n:vec3f)->f32{
 let p=coreLightUV(w+n*.019);
 if(any(abs(p.xy-.5)>vec2f(.5))){return 1.;}
 if(frame.mode.w==5.){return 1.;}
 let depth=p.z-.00004;
 let d=distance(frame.eye.xyz,w);
 var level=0.;
 if(d>5.){
  level=textureSampleCompareLevel(mobile,corePCF,p.xy,depth);
  if(d>=8.){return level;}
 }


 let f=fract(p.xy*2048.-.5);
 let high=(1.+2.*f)*.25;
 let a=p.xy-(f+(1.-f)/(3.-2.*f))*.00048828125;
 let b=p.xy+(1.-f+f/(1.+2.*f))*.00048828125;
 let s00=textureSampleCompareLevel(mobile,corePCF,a,depth);
 let s10=textureSampleCompareLevel(mobile,corePCF,vec2f(b.x,a.y),depth);
 let s01=textureSampleCompareLevel(mobile,corePCF,vec2f(a.x,b.y),depth);
 let s11=textureSampleCompareLevel(mobile,corePCF,b,depth);
 let shadow=mix(mix(s00,s10,high.x),mix(s01,s11,high.x),high.y);
 return mix(shadow,level,smoothstep(5.,8.,d));
}
fn sunLift(n:vec3f)->f32{let base=mix(.013,.031,smoothstep(.48,.91,n.y));if(n.y>=.4){return base;}let l=abs((frame.lightVP*vec4f(n,0.)).xyz);return max(base,.821289*(l.x+l.y)-2.72*l.z+.0005);}
fn sunlight(w:vec3f,n:vec3f)->f32{
 let shade=compareSun(w+n*sunLift(n),frame.lightVP,coreStatic,corePCF,.000066,0.);
 if(shade==0.){return 0.;}
 return min(openSky(w,n),select(shade,1.,shade<0.));
}



fn murky(c:vec3f,d:f32,side:f32)->vec3f{
 if(frame.fog.w<=0.){return c;}
 return mix(c,mix(vec3f(.80),frame.fog.rgb*1.076-.045,side),frame.fog.w*(1.-exp(-.05*max(0.,d-3.))));
}



var<private> level:f32=0.;

var<private> tileInk:f32=0.;
const PAPER=vec3f(1.,.985,.94);
fn paperInk(w:vec3f,c0:vec3f,al0:vec3f,s0:f32,local0:vec3f,mark0:vec4f,k:u32)->vec3f{
 if(k==8u){return PAPER;}
 let sun=smoothstep(.10,.42,s0);let v=lum(al0);

 let press=clamp(sqrt(max(0.,lum(c0-local0))/(v*mix(lum(shaded()),lum(sunlit()),sun)+.03)),.62,1.12);
 var x=(.36+.64*min(v,1.))*mix(.42,1.02,sun)*press+.9*min(lum(local0),.8)+(mark0.r-.5)*.11;
 if(k==2u){x=max(x,.25*smoothstep(.2,.42,v));}
 let tooth=mark0.g+mark0.b*.58;let e=x-.07*tooth;
 let flat=smoothstep(.72,.92,level);let grey=max(select(0.,.23*flat,frame.zone.z>0.),.05+.33*smoothstep(.13,.20,e)+.27*smoothstep(.36,.42,e)+.31*smoothstep(.57,.63,e));
 let bar=select(select(select(select(.43,.54,k==0u||k==3u||k==26u),.36,k==6u),.25,k==52u),2.,k==49u);let red=smoothstep(bar,bar+.035,(al0.r-max(al0.g,al0.b))/max(al0.r,.05)-.16*smoothstep(.72,.92,level));
 let pen=mix(vec3f(grey,grey,grey*.985+.004),mix(vec3f(.52,.055,.035),vec3f(1.,.24,.08),smoothstep(.12,.50,e)),red)*(1.-.88*tileInk*red);
 return pen*(1.-.07*frame.mode.z)*(1.-.57*tooth*(1.-smoothstep(.29,.63,e)));
}
fn dice2(p:vec2f)->vec4f{return textureLoad(coreNoise,vec2i(floor(p))&vec2i(255),0);}
const AIRFROM=3.;const AIRSPAN=11.55;

@group(0) @binding(23) var airPages:texture_storage_3d<rgba16float,write>;
@compute @workgroup_size(8,8,1) fn airTable(@builtin(global_invocation_id) id:vec3u){
 let d=AIRFROM*exp2(f32(id.x)/127.*AIRSPAN);let base=1.-smoothstep(0.,1.,f32(id.y)/15.);
 let rain=frame.mode.y;let night=frame.mode.z;let key=frame.key.rgb;
 let mist=smoothstep(8.,32.,d)*(.06+.16*base+.29*rain*base)+smoothstep(24.,93.,d)*.81+smoothstep(70.,360.,d)*.69;
 let share=min(.92-.44*smoothstep(500.,3000.,d),mist*.32);
 let tint=frame.fog.rgb*(.91+.14*base)+night*(.038+.13*base)*key;
 let murk=frame.fog.w*(1.-exp(-.05*max(0.,d-3.)));
 for(var right=0u;right<2u;right++){
  let side=mix(f32(right),.5,smoothstep(16.,40.,d));
  let light=key*(.016+.020*base+.0425*side)*smoothstep(7.,10.,d)*(1.-.86*rain)*(1.-.46*night);
  let kept=(1.-light*.74)*1.076*(1.-murk);
  textureStore(airPages,vec3u(id.xy,right),vec4f((1.-share)*kept,0.));
  textureStore(airPages,vec3u(id.xy,right+2u),vec4f(tint*share*kept+(light*1.076-.045)*(1.-murk)+(frame.fog.rgb*1.076-.045)*murk,0.));
 }
}





fn compareSun(w:vec3f,lightVP:mat4x4f,map:texture_depth_2d,
              pcf:sampler_comparison,bias:f32,margin:f32)->f32{
 let p=(lightVP*vec4f(w,1.)).xyz*vec3f(.5,-.5,1.)+vec3f(.5,.5,-bias);
 if(any(abs(p.xy-.5)>vec2f(.5-margin))||p.z<0.||p.z>1.){return -1.;}
 return textureSampleCompareLevel(map,pcf,p.xy,p.z);
}
struct Line{
 @builtin(position) pos:vec4f,
 @location(0) w:vec3f,@location(1) attr:vec3f
}

fn penInk()->vec3f{return pal.line.rgb*(1.-.75*hour());}
fn nibCoverage(distanceAcross:f32,halfWidth:f32)->f32{
 return clamp(halfWidth-abs(distanceAcross)+.5,0.,1.);
}

fn outlinePaint(i:Line)->vec4f{
 takeSide(i.w);let mist=mix(vec3f(.40),frame.fog.rgb*.62,here);let reach=distance(frame.eye.xyz,i.w);let nibInk=murky(mix(vec3f(.045,.04,.055),penInk(),here),reach,here);
 let fade=smoothstep(12.,37.,reach)*.36+.18*smoothstep(60.,150.,reach);
 let leave=1.-smoothstep(FAR0+5.,FAR1-3.,reach);
 if(i.attr.z>4.5){
  let grain=noise4((i.w.xy+i.w.z*vec2f(.81,.37))*1.76);
  let broken=smoothstep(.04,.31,grain.r+.12*grain.g);
  let cover=nibCoverage(i.attr.x,i.attr.y*(.69+.66*grain.b));
  return vec4f(mix(nibInk,mist,fade*.86),cover*broken*leave);
 }
 let white=select(0.,.78,frame.edition.x!=0.&&hour()>.7&&i.w.y>1.);
 let ink=mix(nibInk,vec3f(.99,.971,.926)*select(i.attr.z,.98,i.attr.z>=3.),white);
 let dry=noise4((i.w.xy+i.w.z*.69)*5.87).r;
 var taper=select(smoothstep(.22,.32,dry),smoothstep(.34,.66,dry),i.attr.z<0.);
 if(i.attr.z>=3.){
   let id=dot(i.w.xz,vec2f(18.931,9.21));
   let pool=noise4(vec2f(i.w.y*2.31+id,id)).gb;
   let run=i.w.y*6.7+pool.x*2.3+id;
   let nib=noise4(vec2f(run,id+59.)).rg;
   let pressWeight=.41*pool.y+.39*nib.x+.20*nib.y;
   let broken=smoothstep(.36,.43,pressWeight);
   let swell=.60+.55*smoothstep(.27,.75,nib.x*.35+pool.x*.65);
   taper=mix(taper,broken*swell,i.attr.z-3.);
 }
 let depth=distance(frame.eye.xyz,i.w);
 return vec4f(mix(ink,mix(mist,vec3f(.42),white),fade),leave*nibCoverage(i.attr.x,i.attr.y*taper));
}
fn countryInk(w:vec3f,n:vec3f,c:vec3f,al:vec3f,s:f32,pen:f32)->vec3f{
 if(rent>=.63){return c;}
 level=n.y;
 let ink=paperInk(w,c,al,s,vec3f(0.),vec4f(.5,pen*.8,0.,0.),2u);
 return stitchAt(c,ink);
}


fn orchardHand(p:vec2f,a:f32,gap:f32,far:f32,seed:vec2f,dx:vec2f,dy:vec2f)->f32{
 let run=vec2f(cos(a),sin(a));let over=vec2f(-run.y,run.x);
 let x=dot(p,run);let y=dot(p,over)/gap+x/gap*.018;let row=floor(y);let own=dice2(seed+vec2f(row*3.+7.,row+19.));
 let px=(abs(dot(over,dx))+abs(dot(over,dy)))/gap;
 let half_=sqrt(max(0.,1.-pow((row+.5)*gap/far,2.)))*far*(.55+.45*own.r);let along=abs(x-(own.g-.5)*far*.35)/max(half_,.001);
 let wide=(.05+.055*own.b)*(1.-.75*along*along);
 let y_=abs(y-row-.5-(own.a-.5)*.34);
 return select(0.,1.,along<1.&&own.r>.10)*(1.-smoothstep(wide,wide+max(px,.03),y_))*(1.-smoothstep(.30,.60,px));
}