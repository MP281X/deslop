// Sketchbook v2. Both finishes use the very same contours, nib plate and
// pencil pressure. Only the glaze and the concentration of the ink differ.
@group(1) @binding(4) var details:texture_2d<f32>;
@group(1) @binding(5) var ranges:texture_2d<f32>;
@group(1) @binding(6) var nib:texture_2d<f32>;
@group(1) @binding(7) var dyes:texture_2d<u32>;

fn planar(tex:texture_2d<f32>,p:vec3f,weights:vec3f,l:f32)->vec4f{
 return textureSampleLevel(tex,coreRepeat,p.zy,l)*weights.x+
 textureSampleLevel(tex,coreRepeat,p.xz,l)*weights.y+
 textureSampleLevel(tex,coreRepeat,p.xy,l)*weights.z;
}
fn octave(tex:texture_2d<f32>,p:vec3f,weights:vec3f,lod:f32,fade:f32)->vec4f{
 if(fade==0.){return planar(tex,p,weights,lod);}
 if(fade==1.){return planar(tex,p*.25,weights,lod-2.);}
 return mix(planar(tex,p,weights,lod),planar(tex,p*.25,weights,lod-2.),fade);
}
fn edge(a:vec4f,uv:vec2f)->vec2f{
 let b=textureSampleLevel(sheetNormals,edgeSampler,uv,0.);
 let dd=select(b.w,1.,b.w<.001)-a.w;
 return vec2f(smoothstep(.003,.017,dd),smoothstep(.12,.48,length(a.xyz-b.xyz)));
}
fn material(uv:vec2f)->vec4f{return textureSampleLevel(details,edgeSampler,uv,0.);}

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
fn impacts(xz:vec2f,t:f32,rain:f32)->f32{
 let q=xz*1.55;
 let seed=textureLoad(coreNoise,vec2i(floor(q))&vec2i(511),0);
 let age=fract(t*1.52+seed.x);
 let r=length(fract(q)-(.28+seed.yz*.44));
 return (1.-smoothstep(.008,.04,abs(r-.03-age*.38)))*
  (1.-smoothstep(.08,.58,age))*smoothstep(seed.w,seed.w+.1,rain*1.1);
}

@fragment fn impression(i:Horizon)->@location(0) vec4f{
 let xy=vec2i(i.pos.xy);

 let p=i.uv;
 let pixel=1./frame.screen.xy;
 let a=textureLoad(sheetNormals,xy,0);
 let info=textureLoad(details,xy,0);
 let overlay=textureLoad(page,xy,0);
 let colour=unpack4x8unorm(textureLoad(dyes,xy,0).x);
 let m=round(info.g*32.);
 let sh=info.r;
 let ray=viewRay(p);
 let d=textureLoad(ranges,xy,0).r;
 let pt=frame.eye.xyz+ray*d;
 let normal=a.rgb*2.-1.;
 let sky=m==0.||m==21.;
 let river=m==27.;
 let point=select(pt,ray*85.,sky);
 let time=frame.eye.w*frame.wind.z;
 let solar=frame.sun.xyz;
 let sunset=pow(abs(sin(frame.mode.z*3.14159265)),2.);
 let dusk=saturate(frame.mode.z*2.-1.);
 if(sky){dome=smoothstep(.02,.67,ray.y);}
 rip(pt);
 var wts=abs(select(normal,ray,sky));
 wts*=wts;wts*=wts;
 wts=(wts+.000001)/(wts.x+wts.y+wts.z+.000003);
 // Crossfade *samples*, never coordinates: changing the viewing
 // distance cannot translate or stretch the marks on the object.
 let footprint=select(max(.0001,d*pixel.y),.092,sky);
 let level=clamp(.5*log2(footprint*365.),-1.,3.);
 let coarse=exp2(2.*floor(level));
 let fade=smoothstep(.12,.88,fract(level));
 let base=point/coarse;
 let lod=log2(footprint*365./coarse);
 let fiber=octave(nib,base*.356,wts,lod-.27,fade);
 let wob=octave(coreNoise,base*.137,wts,0.,fade)-.5;
 let slow=octave(coreNoise,base*.029,wts,0.,fade)-.5;
 let grain=fiber.a-.5;let tooth=(fiber.g+fiber.b-1.)+.48*wob.r;
 let press=saturate(.659+wob.a*.73+.81*slow.g+.27*tooth);
 let drag=(slow.rg*1.07+wob.rg*.67+(fiber.ba-.5)*.24);
 let dist=1./(1.+d*.012);
 let wide=(.46+.87*press+.24*dist)*(.87+.16*dist);
 let u=vec2f(pixel.x*wide,0);let b=vec2f(0,pixel.y*wide);
 let test=p+pixel*drag;
 var e=max(max(edge(a,test+u),edge(a,test-u)),max(edge(a,test+b),edge(a,test-b)));
 let j=(u+b)*.71;let k=(u-b)*.71;
 let diagonal=max(max(edge(a,test+j),edge(a,test-j)),max(edge(a,test+k),edge(a,test-k)));
 e=max(e,diagonal*.93);
 var strength=.24+.76*pow(dist,.87);
 var crease=0.;
 if((m>0.&&m<17.)||m==25.||m==26.){
  let k0=material(p+u);let k1=material(p-u);let k2=material(p+b);let k3=material(p-b);
  let seam=max(max(abs(k0.g-info.g),abs(k1.g-info.g)),max(abs(k2.g-info.g),abs(k3.g-info.g)));
  crease=.48*smoothstep(.019,.079,seam)+.31*smoothstep(.25,.68,max(abs(k0.r-k1.r),abs(k2.r-k3.r)));
 }
 if(m==9.||m==8.){crease*=smoothstep(.0,.42,info.a);}
 let broken=.28+.72*smoothstep(.04,.44,press+.17*tooth);
 var line=max(e.x,.69*e.y*broken)*info.a;
 if(m==19.){line=max(e.x,.64*e.y*broken);strength=mix(.54,.91,colour.b);}
 var ink=max(max(line,crease*broken),info.b*broken)*strength*(.59+.62*press+.11*grain);
 let shadow=smoothstep(.22,.91,sh+.24*slow.b+.117*wob.r);
 let hat=fiber.r;
 var under=0.;
 if(!sky&&!river&&m!=24.&&m!=23.&&sh+.25*slow.a>.61){under=octave(nib,vec3f(-base.x,base.y,-base.z)*.236,wts,lod-.73,fade).r;}
 var value=(.077*sh+.062*shadow+.064*tooth+.97*hat)*shadow+.67*under*smoothstep(.61,.99,sh+.25*slow.a);
 if(m==19.){value*=mix(1.27,.74,colour.b);}if(m==23.){ink*=1.08;} if(river||m==24.||m==23.||m==21.){value=0.;}
 if(m==0.){value=0.;ink=0.;}
 let graphite=saturate(ink+(1.-ink)*value*strength);
 let paper=vec3f(.966,.939,.881)+.012*tooth+.011*grain+.008*slow.b;
 var tint=paper;
 if(m==26.){
  let mono=mix(GRAPHITE,paper,smoothstep(.18,.72,dot(colour.rgb,vec3f(.29,.54,.17))));
  tint=mix(mono,mix(paper,colour.rgb,.92),colour.a);
 }
 if(m==12.){tint=mix(paper,vec3f(.894,.184,.078),saturate(.77+.21*sh+.14*slow.b+.09*wob.r+.05*grain));}
 // Koi stay legible through the unpainted surface, without coloring the pool.
 if(m==24.&&colour.a>.75){tint=mix(paper,GRAPHITE,.17+.37*(1.-colour.g));}
 if(river){tint=mix(paper,GRAPHITE,(.04+.17*colour.g+.09*(1.-colour.b))*colour.r*(1.-sh));}
 let drawingTint=tint;
 if(here>0.&&m!=12.){
  let farwash=select(smoothstep(8.,65.,d),0.,sky||m==19.);
  var washField=point*(select(select(1.,.073,m==19.),.075,sky));
  if(m==23.){washField=vec3f(1.36*pt.x,.32*pt.y+.18*pt.z+.41*time,pt.z);}
  let bloomdir=(planar(coreNoise,washField*3.21/512.,wts,0.).rgb-.5)*.64;
  let stained=washField+.031*bloomdir+.018*slow.rgb;
  let pool=planar(coreNoise,stained*.91/512.,wts,0.).rgb;
  var low=pool.r;
  var mid=pool.g;
  var fine=0.;
  if(farwash>0.){low=mix(pool.r,planar(coreNoise,washField*.24/512.,wts,0.).g,farwash);}
  if(farwash<1.){mid=mix(planar(coreNoise,(stained*2.39+low*.74+bloomdir)/512.,wts,0.).r,pool.g,farwash);}
  if(farwash<1.){fine=planar(coreNoise,(stained*7.01+mid*1.41)/512.,wts,0.).r;}
  if(farwash>0.){fine=mix(fine,planar(coreNoise,(washField*2.11+mid*.56)/512.,wts,0.).r,farwash);}
  let pigment=smoothstep(.33,.68,.67*mid+.33*fine+.21*wob.y);
  var speck=0.;if(!sky){speck=planar(coreNoise,(stained*16.4+fine*4.)/512.,wts,0.).r+.18*wob.g+.146*grain;}
  let puddle=.39*low+.35*mid+.26*fine+.088*wob.a+.052*tooth;
  let eddy=smoothstep(.35,.64,puddle);

  var shade=saturate(sh*.96+.16*(mid-.5)+.09*(fine-.5));
  let wetEdge=1.-smoothstep(.0,.046,abs(puddle-.44+.009*grain));
  let dry=smoothstep(.59,.736,puddle+.16*wob.g+.045*grain);
  var basecoat=vec3f(.69,.563,.405);
  var density=.71;
  var blue=vec3f(.316,.346,.512);
  let light=saturate(.51+.54*normal.y);
  let tone=mid*.35+low*.46+pigment*.19;
  let yellow=smoothstep(.18,.84,tone+.154*sin(.34*pt.x-.2*pt.z));
  if(sky){
   let alt=smoothstep(-.05,.53,ray.y);
   basecoat=mix(vec3f(1.,.871,.661),vec3f(.462,.752,.913),alt);
   density=.51+.19*alt;
   basecoat=mix(basecoat,mix(vec3f(1.,.877,.532),vec3f(.957,.474,.298),alt),sunset);density=mix(density,.77,sunset);
   basecoat=mix(basecoat,mix(vec3f(.991,.789,.705),vec3f(.343,.65,.84),alt),dusk);density=mix(density,.72,dusk);
   if(m==21.){density=.55+.18*eddy;basecoat=mix(vec3f(1.,.992,.925),mix(vec3f(.657,.721,.802),vec3f(.849,.479,.374),sunset),saturate(sh*1.8+.37*(1.-eddy)));shade=0.;}
  }else if(m<6.){
   basecoat=mix(vec3f(.591,.513,.441),vec3f(.94,.787,.521),tone);
   if(m==2.){basecoat*=.93;}
   if(m==3.){basecoat+=.049;}
   if(m==4.||m==5.){
    basecoat=mix(vec3f(.494,.51,.586),vec3f(.88,.748,.573),saturate(.23+tone*.63+.36*normal.y));
    let moss=smoothstep(.54,.77,.24*normal.y+.34*mid+.33*low+.21*fine+.14*wob.r+.08*speck);
    basecoat=mix(basecoat,vec3f(.354,.489,.16),moss*.86);
    let damp=select(0.,1.-smoothstep(.02,.82,pt.y+.35*(mid-.5)),m==5.);
    basecoat=mix(basecoat,vec3f(.163,.291,.294),damp*.86);
    density=.72+.17*damp;
   }
  }else if(m==6.||m==7.||m==14.){
   basecoat=select(select(vec3f(.346,.21,.157),mix(vec3f(.351,.231,.176),vec3f(.762,.522,.303),tone),m==7.),vec3f(.705,.515,.26),m==14.);
   density=select(.898,.82,m==7.);
  }else if(m==8.||m==9.||m==20.){
   basecoat=select(select(mix(vec3f(.222,.379,.253),vec3f(.803,.689,.269),yellow),mix(vec3f(.324,.454,.215),vec3f(.852,.64,.246),yellow),m==20.),vec3f(.248,.377,.282),m==8.);
   density=.78;
   blue=vec3f(.169,.268,.283);
  }else if(m==13.){basecoat=mix(vec3f(.947,.915,.78),vec3f(.445,.554,.662),tone);density=.77;}
  else if(m==15.||m==22.){basecoat=vec3f(1.,.982,.873);density=.87;}
  else if(m==16.){basecoat=vec3f(.29,.191,.157);}
  else if(m==17.){
   let meadow=saturate(yellow*.46+.61*smoothN(pt.xz*.19+puddle)+.12);
   let grass=mix(vec3f(.481,.594,.246),vec3f(.965,.74,.359),meadow);
   let dirt=mix(vec3f(.71,.481,.229),vec3f(.957,.824,.526),tone);
   let stone=mix(vec3f(.494,.51,.586),vec3f(.88,.748,.573),saturate(.23+tone*.63+.36*normal.y));
   basecoat=mix(mix(grass,dirt,colour.g),stone,colour.r);
   density=mix(mix(.69,.53,colour.g),.72,colour.r);
  }else if(m==18.){basecoat=mix(vec3f(.71,.481,.229),vec3f(.957,.824,.526),tone);density=.53;}
  else if(m==19.){
   let vein=noise4(pt.xz*1.93+pt.y*vec2f(.49,-1.34)).r;
   let stone=mix(vec3f(.345,.395,.488),vec3f(.852,.736,.575),saturate(.79*colour.g+.41*tone+.24*vein-.19));
   let rock=mix(vec3f(.462,.536,.622),stone,colour.b);
   basecoat=mix(rock,vec3f(.996,.96,.89),colour.r);
   density=.58+.24*colour.b;blue=vec3f(.358,.376,.543);
  }else if(river){
   let bed=mix(vec3f(.71,.481,.229),vec3f(.957,.824,.526),tone);
   let water=mix(vec3f(.294,.702,.635),vec3f(.073,.333,.421),colour.g);
   let poolTint=water+vec3f(.17,.14,.12)*(colour.b-.5)+.087*(eddy-.5);
   basecoat=mix(mix(bed,poolTint,colour.r),vec3f(1.,.992,.921),sh);
   density=mix(.53,.74+.17*colour.g,colour.r);
   shade=colour.a*(1.-.77*colour.r)*(1.-sh);
  }else if(m==23.){
   basecoat=mix(vec3f(.989,.997,.951),vec3f(.218,.599,.638),(1.-sh)*saturate(.63-eddy*.37+info.b*.28+.27*sin(pt.x*10.+pt.y*.4)));density=.65;shade=0.;
  }else if(m==24.){
   let wav=paperNoise(pt.xz*vec2f(.93,3.8)+time*.35);
   basecoat=mix(vec3f(.16,.398,.401),vec3f(.416,.795,.752),saturate(.56*tone+.62*wav));
   basecoat=mix(basecoat,vec3f(.981,.98,.916),saturate(sh+smoothstep(.64,.86,wav)));
   basecoat=mix(basecoat,colour.rgb,colour.a);density=.8;shade=0.;
  }
  if(m==25.||m==26.){
   // Live cast dyes, mask trim, lanterns and worn metal replace the
   // landscape swatch, never the granulation or the drawing.
   basecoat=colour.rgb;
   density=.91;
  }
  var stain=clamp(density+.43*(.5-puddle)+.093*wetEdge-.24*dry+.063*grain+.051*tooth,.09,1.);
  let fleck=smoothstep(.75,.92,speck)*smoothstep(.52,.67,puddle+.19*slow.x);
  let lift=smoothstep(.51,.68,fine+.15*wob.g+.16*slow.b)*smoothstep(.48,.64,mid);
  // Sparse thirsty brush tips, lifted along the broken ridges.
  if(m>0.&&m<21.&&d<34.){let straw=planar(coreNoise,(stained*vec3f(19.,69.,63.)+mid*3.)/512.,wts,0.).y;
   stain-=.37*smoothstep(.67,.92,straw+.18*grain)*smoothstep(.44,.67,puddle+.16*wob.b)*(1.-shade)*(1.-smoothstep(8.,34.,d));}
  if(m>0.&&m!=21.){stain-=.19*fleck+.089*lift;}
  if(m!=0.&&m!=21.){
   // A pigment edge is a displaced world-space sample. Only the
   // projection, not the offset itself, changes with the camera.
   let displaced=pt+(.019+.054*smoothstep(1.,23.,d))*(slow.xyz+.43*wob.xyz);
   let uvw=frame.viewProj*vec4f(displaced,1.);
   let boundary=select(material(uvw.xy/uvw.w*vec2f(.5,-.5)+.5).r,shade,river);
   let penumbra=mix(shade,boundary,.33);
   let bloom=.08*smoothstep(.21,.51,abs(shade-boundary));
   var cool=smoothstep(.13,.94,penumbra)*.51; if(m==4.||m==5.){cool*=1.24;}
   if(sunset>0.){
    let neutral=basecoat;
    basecoat=basecoat*vec3f(1.07,.945,.794)+vec3f(.078,.039,.018);
    blue=mix(blue,vec3f(.315,.245,.391),sunset);
    let rim=pow(1.-saturate(dot(normal,-ray)),3.)*max(0.,dot(normal,solar));
    basecoat=mix(basecoat,vec3f(1.,.811,.423),.12*light+.52*rim);
    if(river||m==23.||m==24.){basecoat.b+=.076;}
    basecoat=mix(neutral,basecoat,sunset);
   }
   basecoat*=mix(vec3f(1.),vec3f(.92,1.,1.09),dusk);blue=mix(blue,vec3f(.231,.356,.539),dusk);
   basecoat=mix(basecoat,blue,cool);
   if(sunset>0.){
    let edgeLight=(1.-saturate(dot(normal,-ray)))*smoothstep(.13,.77,dot(normal,solar));
    basecoat+=vec3f(.14,.095,.03)*edgeLight*sunset;
   }
   if(!river&&m!=23.&&m!=24.){stain+=bloom+.079*shade;}
   if(d>12.&&m!=19.){stain*=mix(1.,.66,smoothstep(12.,112.,d));}
   if(m==8.||m==9.){stain*=mix(1.,.81,smoothstep(7.,64.,d));}
  }
  tint=mix(paper,basecoat,saturate(stain))+.026*tooth+.029*grain+.024*wob.a;
 }

 let inkColour=mix(drawingTint,vec3f(.076,.058,.068),graphite);
 let wash=mix(tint*mix(vec3f(1.),frame.key.rgb,dusk),vec3f(.153,.108,.086),graphite*.817);
 // The quiet court is drawn but not washed. A ragged capillary front
 // releases the original colour, never overriding combat or inspection ink.
 var reclaimed=wash;
 if(!sky&&frame.shrine.w>.5){
  let r=distance(pt.xz,frame.shrine.xy)+.87*slow.x+.27*wob.y+.09*grain;
  let front=r-frame.shrine.z;
  let outside=smoothstep(19.,29.,r);
  let unpainted=(1.-outside)*smoothstep(-.86,.45,front);
  reclaimed=mix(wash,inkColour,.89*unpainted);
  if(frame.shrine.z>=0.){
   let rim=(1.-smoothstep(.04,.43,abs(front)))*(1.-outside);
   reclaimed=mix(reclaimed,vec3f(1.,.79,.32),rim*.82);
  }
 }
 var result=stitchAt(reclaimed,inkColour);
 if(abs(info.a-HIDDEN)<.001){
  let cloak=select(vec3f(.92,.19,.075),unpack4x8unorm(u32(frame.me.w)).zyx,frame.me.w>0.);
  result=cloak*.86+vec3f(.055,.032,.018);
 }
 result=result*(1.-overlay.a)+overlay.rgb;
 var halo=vec3f(0.);if(here>0.){halo=textureSampleLevel(glow,edgeSampler,p,0.).rgb*.093*here;}
 var picture=result+halo;
 let fog=frame.fog.w;
 let rain=frame.mode.y;
 let light=mix(vec3f(1.),min(frame.key.rgb,vec3f(1.)),here);
 if(fog>0.&&!sky){
  // Let high ridges break through a low bank. Keep the last ink
  // silhouette even at the far clip, and the first few metres clear.
  let bank=noise4(pt.xz*.08).r;
  let low=1.-smoothstep(-2.,19.,pt.y-frame.me.y+bank*5.);
  let depth=max(0.,d-3.)*(.018+.046*low)*fog;
  let veil=(1.-exp(-depth))*(.48+.38*fog)*(.88+.12*bank);
  picture=mix(picture,PAPER*light,veil);
 }
 if(rain>0.){
  picture*=mix(vec3f(1.),vec3f(.72,.80,.88),rain);
  if(frame.wind.z>0.){
   let lean=.13+.30*frame.wind.w*dot(frame.wind.xy,normalize(transpose(frame.viewProj)[0].xz));
   let uv=i.pos.xy/frame.screen.y;
   let streak=drops(uv,time,lean,rain)+.62*drops(uv*1.65+9.,time*1.27,lean,rain);
   var splash=0.;
   if(!sky&&d<19.&&normal.y>.54){
    splash=impacts(pt.xz,time,rain)*(1.-smoothstep(8.,19.,d));
   }
   picture=mix(picture,light,saturate(.64*streak+.94*splash));
  }
 }
 return vec4f(picture,1.);
}
