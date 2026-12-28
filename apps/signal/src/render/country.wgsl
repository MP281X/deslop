@group(2) @binding(7) var postcard:texture_2d<f32>;
@fragment fn skylineInk(i:Surface)->@location(0) vec4f{
 takeSide(i.w);
 return vec4f(distantSheet(postcardInk(i.uv,i.material>>24u,i.w)),1.);
}
fn distantSheet(c:vec3f)->vec3f{
 if(rent<.63){return stitchAt(c,farInk(c));}
 return c;
}
fn countryInk(w:vec3f,n:vec3f,c:vec3f,al:vec3f,s:f32,pen:f32)->vec3f{
 if(rent>=.63){return c;}
 level=n.y;
 let ink=paperInk(w,c,al,s,vec3f(0.),vec4f(.5,pen*.8,0.,0.),2u);
 return stitchAt(c,ink);
}
fn postcardInk(uv:vec2f,id:u32,w:vec3f)->vec3f{
 let t=textureSampleLevel(postcard,coreRepeat,uv,0.);
 if(t.a<.42){discard;}
 let late=smoothstep(.04,.51,frame.mode.z);
 let lamp=t.r>.95&&t.b<.51&&t.g>.68;
 let glaze=mix(vec3f(1.),vec3f(.79,.55,.63),late);
 let haze=mix(vec3f(.98,.75,.57),vec3f(.92,.44,.28),late);
 let foot=1.-smoothstep(0.,38.,w.y);
 let dark=t.r<.61;
 var col=t.rgb*glaze;
 if(id==11u){col=mix(t.rgb,t.rgb*vec3f(.86,.49,.5),late);col=mix(col,haze,.79*foot*foot);}
 if(id==6u){col=mix(col,haze,.07+.29*foot*foot);}
 if(id==13u){col*=etch(w.xz+vec2f(0.,w.y),!dark);}
 return select(col,vec3f(1.,.72,.29),lamp);
}
// The street's pigment sheet, dragged across two crossing scales. The
// underlying folds shift the nib, so the sheet has no shared repeat.
fn etch(p:vec2f,lit:bool)->f32{
 let f=noise4(p*vec2f(2.1,3.8));
 let q=vec2f(p.x-p.y*.68,p.y+p.x*.68)+.037*f.zw;
 let nib=noise4(q*vec2f(81.,3.2));
 let cuts=noise4(q*vec2f(3.,106.));
 let fade=1.-smoothstep(.007,.032,max(length(dpdx(p)),length(dpdy(p))));
 let scratch=smoothstep(.71,.81,cuts.r)*smoothstep(.51,.68,f.b);
 let hatch=smoothstep(.58,.73,nib.r)*smoothstep(.39,.66,f.r);
 return .96+.076*f.g+fade*(.065*(nib.g-.5)-scratch*.24-select(.34,.115,lit)*hatch);
}
// Same four footprints as verge.js. The corner is the meeting of two
// walls, not a strip across the whole face.
fn limeCorner(p:vec2f)->f32{
 let r=abs(abs(p)-vec2f(5.,3.5));
 return max(r.x,r.y);
}
fn fresco(w:vec3f,n:vec3f,t:vec3f,d:f32)->vec3f{
 let p=select(vec2f(select(w.x,w.z,abs(n.x)>.53),w.y),w.xz,n.y>.55);
 let h=noise4(p*vec2f(1.7,1.3));let chips=noise4(p*vec2f(14.,21.));
 let sunward=dot(n,frame.sun.xyz)>.06;
 var al=t*select(vec3f(.44,.35,.47),vec3f(1.04,.93,.87),sunward);
 if(t.r>.76&&t.g>.48){
  let corner=min(min(limeCorner((w.xz-vec2f(103.,181.))/.86),limeCorner((w.xz-vec2f(116.,174.))/1.05)),
                 min(limeCorner((w.xz-vec2f(131.,178.))/.76),limeCorner((w.xz-vec2f(136.,195.))/.84)));
  let seam=p*vec2f(1.76,3.16)+.09*chips.rg+.081*h.zw;
  let row=floor(seam.y);
  let edge=abs(fract(seam+vec2f(row*.47,0.))-.5);
  let stone=1.-smoothstep(.413,.468,max(edge.x*.96,edge.y)+chips.a*.049);
  let worn=smoothstep(.65,.73,.61*h.r+.31*chips.r+.46*(1.-smoothstep(.19,.89,corner)));
  al*=1.-worn*stone*(.22+.24*h.b)-.14*smoothstep(.65,.83,h.g*.62+chips.b*.38);
 }
 if(t.r>.45&&t.g<.29){
  let tile=fract(vec2f(p.x*3.1,w.z*2.57)+chips.xy*.09);
  al*=select(1.,.59,tile.x<.105||tile.y<.14);
 }
 al*=etch(p,sunward);
 let c=mix(al*mix(vec3f(1.),vec3f(.55,.28,.46),frame.mode.z),frame.fog.rgb,.025+.11*smoothstep(12.,60.,d));
 return countryInk(w,n,c,t,select(0.,1.,sunward),0.);
}
// Intersect a finite ray to the sun with the four cottage footprints.
fn eaveShade(p:vec2f,inv:vec2f)->bool{
 let a=-p*inv;let b=abs(inv)*vec2f(5.,3.5);
 return max(0.,max(a.x-b.x,a.y-b.y))<min(4.5,min(a.x+b.x,a.y+b.y));
}
fn terraceLand(w:vec3f,n:vec3f,d:f32)->vec3f{
 let p=w.xz;
 let dry=noise4(p*vec2f(.32,.43)+w.y*vec2f(.14,-.11));
 let q=vec2f(.84*w.x+.54*w.z,.84*w.z-.54*w.x)+vec2f(.09,-.11)*w.y;
 let u=q*vec2f(.097,.185)+.18*dry.yz;
 let wash=soft(u,1,levelOf(u))-.5;
 let grit=noise4(q*vec2f(2.9,5.1)+dry.rg);
 let field=dry.r+.97*wash.x+.19*(grit.b-.5);
 var gold=mix(vec3f(.47,.37,.16),vec3f(.74,.49,.21),smoothstep(.29,.44,field));
 gold=mix(gold,vec3f(.89,.64,.31),smoothstep(.68,.75,field));
 let dashEdge=grit.a-grit.r;let walk=abs(w.x-117.-2.4*sin(w.z*.58)+.27*dry.g);
 gold=mix(gold,vec3f(.91,.635,.37),1.-smoothstep(.745,.797,walk+.23*grit.b+.038*dashEdge));
 let stalk=vec2f(w.x*.89+w.z*.46+.085*w.y,w.z*.89-w.x*.46+w.y*.16);
 let dash=noise4(stalk*vec2f(22.,5.8)+dry.xy*2.+grit.xy*.32);
 let split=noise4((stalk+vec2f(.84*stalk.y,0.))*vec2f(27.,7.1)+dry.zw);
 let fade=1.-smoothstep(.018,.083,max(length(dpdx(w)),length(dpdy(w))));
 let seed=smoothstep(.54,.74,grit.g);
 let pen=fade*(smoothstep(.61,.77,dash.g)*seed-.67*smoothstep(.66,.8,split.r)*grit.a);
 gold+=vec3f(.29,.22,.115)*pen+.13*wash.y;
 let s=frame.sun.xyz;
 let inv=max(.48,s.y)/select(s.xz,vec2f(.001),abs(s.xz)<vec2f(.001));
 let shade=eaveShade((p-vec2f(103.,181.))/.86,inv)||eaveShade((p-vec2f(116.,174.))/1.05,inv)||
           eaveShade((p-vec2f(131.,178.))/.76,inv)||eaveShade((p-vec2f(136.,195.))/.84,inv);
 let lit=dot(n,s)+.42*(field-.5)>.15&&!shade;
 let al=select(gold*vec3f(.38,.33,.52)+vec3f(.083,.053,.138),gold*vec3f(1.,.96,.81),lit);
 let c=mix(al*mix(vec3f(1.),vec3f(.76,.38,.48),frame.mode.z),frame.fog.rgb,.047+.17*smoothstep(18.,58.,d));
 return countryInk(w,n,c,gold,select(0.,1.,lit),0.);
}

// Pigment only. Path is a soft coverage: 1 on the tread, 0 out in the field.
// Keep the long shapes in world metres. The finer brushmarks drop out by footprint.
fn orchardFloor(w:vec3f,n:vec3f,base:vec3f,path:f32)->vec3f{
 let p=w.xz;
 let uv=vec2f(dot(p,vec2f(.8674,.4976)),dot(p,vec2f(-.4976,.8674)));
 let px=max(length(dpdx(p)),length(dpdy(p)));
 let lod=levelOf(p);
 let bank=noise4(uv*vec2f(.023,.055)+w.y*.037).rgb-.5;
 let q=uv+bank.xy*3.;
 let wind=noise4(q*vec2f(.083,.32)).rg-.5;
 let wash=soft(q*vec2f(.042,.118),1,lod-3.45)-.5;
 let close=1.-smoothstep(.028,.18,px);
 var flick=vec2f(0.);
 if(close>0.){
  flick=(soft(uv*vec2f(.27,.91)+wind*.19,1,lod-.75)-.5)*close;
 }
 // Deep blue-green cuts under a lighter, broken crown of straw.
 let roll=bank.x+.55*wind.x+1.6*wash.x+.72*flick.y;
 let cover=mix(vec3f(.245,.336,.192),vec3f(.455,.506,.218),smoothstep(-.24,-.075,roll));
 let tips=smoothstep(.115,.285,roll+.19*wind.y);
 var grass=mix(cover,vec3f(.646,.598,.272),tips);
 grass=mix(grass,base,.23)*(1.+.82*wash.y+1.17*flick.x+.13*bank.b);
 let gust=fieldGlint(p)*smoothstep(-.26,.19,roll+.8*flick.y);
 grass=mix(grass,vec3f(.84,.76,.405),gust*.34);
 let broken=wind.x*.44+wash.x*.64+bank.y*.26;
 let dry=smoothstep(-.17,.08,broken)*.38;
 let edge=step(.024,abs(flick.x))*(smoothstep(.025,.145,flick.y)-smoothstep(.028,.16,-flick.x));
 grass=mix(grass,vec3f(.74,.52,.225),dry)+vec3f(.31,.27,.15)*edge;
 let ground=mix(base,grass,smoothstep(.42,.82,n.y));
 if(path<=0.){return ground;}
 let cut=noise4(p*vec2f(6.7,9.3)+wind).rg-.5;
 let torn=path+(cut.x*.56+flick.x*1.62+wash.x*.98)*close;
 let earth=smoothstep(.46,.54,torn);
 if(earth<=0.){return ground;}
 let dust=mix(vec3f(.535,.378,.235),vec3f(.782,.616,.411),smoothstep(.34,.95,torn+.22*bank.y));
 let bed=packedEarth(p,dust,distance(w,frame.eye.xyz));
 var road=bed.al*(.98+.13*wind.y+.15*cut.y*close);
 // A few broken cuts across the packed dust, never a line down the trail.
 let tooth=soft(turned(p,.62)*.24+bank.xy*.18,4,lod-2.06).g;
 let scuff=tooth*close*smoothstep(-.19,.11,wind.x+.45*cut.y);
 road=mix(road,vec3f(.205,.143,.151),min(.79,bed.pen+.53*scuff));
 return mix(ground,road,earth)*(1.-.24*(1.-smoothstep(.025,.079,abs(torn-.46))));
}

// Light and pen of the walk's open land, after settled.jpg: two clear tones, violet against warm, large shapes of shade from clouds that pass,
// hatching where shade begins, thin scratches over all of it. By style. Stands behind the look's own functions (look.wgsl and bundle.wgsl).
// orchardLight(place, normal, painted colour without light) -> lit colour, before air(). soleContact(w) and air() stay with whoever calls.
// Afterwards orchardSee (0 shade, 1 sun) and orchardPen (0 to 1) hold what paperInk() asks for.
var<private> orchardSee:f32=1.;
var<private> orchardPen:f32=0.;
// How far inside the sun this place lies, under 0 in the shade of a cloud. The bands lie across the way and fall along the sun, so walls and ground share one edge.
fn orchardBand(w:vec3f)->f32{
 let S=frame.sun.xyz;let p=w.xz-S.xz/max(S.y,.25)*(w.y-frame.eye.y)+frame.eye.w*vec2f(.55,.21);
 let q=vec2f(dot(p,vec2f(.96,.28)),dot(p,vec2f(-.28,.96)));
 let bend=noise4(q*vec2f(.031,.045)+17.).rg-.5;
 let long=noise4(vec2f(q.x*.070+bend.x*1.1,q.y*.022+bend.y*.5)+5.).b;
 return (long-.43)*2.2+bend.y*.32;
}
// One hand of strokes about the middle of its patch: thin, side by side, each ending where it likes.
// p metres from the middle, a the way they run, gap between them, far how wide the patch is, dx and dy what one dot is across.
fn orchardHand(p:vec2f,a:f32,gap:f32,far:f32,seed:vec2f,dx:vec2f,dy:vec2f)->f32{
 let run=vec2f(cos(a),sin(a));let over=vec2f(-run.y,run.x);
 let x=dot(p,run);let y=dot(p,over)/gap+x/gap*.018;let row=floor(y);let own=dice2(seed+vec2f(row*3.+7.,row+19.));
 let px=(abs(dot(over,dx))+abs(dot(over,dy)))/gap;
 let half_=sqrt(max(0.,1.-pow((row+.5)*gap/far,2.)))*far*(.55+.45*own.r);let along=abs(x-(own.g-.5)*far*.35)/max(half_,.001);
 let wide=(.05+.055*own.b)*(1.-.75*along*along);
 let y_=abs(y-row-.5-(own.a-.5)*.34);
 return select(0.,1.,along<1.&&own.r>.10)*(1.-smoothstep(wide,wide+max(px,.03),y_))*(1.-smoothstep(.30,.60,px));
}
// Hatching stands in patches, each at its own angle, some crossed by a second hand; most of the shade has none.
fn orchardHatch(uv:vec2f,size:f32,often:f32,dx:vec2f,dy:vec2f)->f32{
 let g=uv/(2.3*size);let cell=floor(g);let id=dice2(cell*vec2f(5.,7.)+vec2f(11.,3.)+size);if(id.r>often){return 0.;}
 let more=dice2(cell*vec2f(3.,11.)+vec2f(29.,41.)+size);let far=(.50+.42*id.g)*size;
 let p=(g-cell-.5)*2.3*size-(more.rg-.5)*2.*(1.12*size-far);if(dot(p,p)>far*far*1.4){return 0.;}
 let a=(id.b-.5)*2.6+.7;var k=orchardHand(p,a,.052*size,far,cell*13.,dx,dy);
 if(more.b>.45){k=max(k,orchardHand(p-(more.ab-.5)*far*.5,a+.75+.7*id.a,.060*size,far*.66,cell*17.+5.,dx,dy));}
 return k;
}
fn orchardLight(w:vec3f,n:vec3f,c:vec3f)->vec3f{
 let S=frame.sun.xyz;let d=distance(frame.eye.xyz,w);let up=smoothstep(.45,.75,n.y);
 let uv=select(select(w.xy,w.zy,abs(n.x)>abs(n.z)),w.xz,n.y>.45);
 // before any branch: these ask the neighbours
 let level=levelOf(uv);let dx=dpdx(uv);let dy=dpdy(uv);
 let t=.6*soft(uv*.21+.4,1,level-2.25)+.4*soft(turned(uv,1.3)*.83,1,level-.27)-.5;
 let rain=select(frame.mode.y,0.,clearSky);let night=hour();let dry=(1.-rain)*(1.-night);
 // what stands there throws its shade as everywhere; the map ends some way off, from there on the clouds do it alone
 let baseRake=turned(uv,.72);
 let bend=noise4(uv*vec2f(2.6,3.8)).rg-.5;
 let rake=baseRake+bend*.085;
 let nick=(noise4(rake*vec2f(3.2,21.3)).rg-.5)*.137+(noise4(rake*vec2f(1.1,5.6)).rg-.5)*.133+bend*.098;
 let sampleW=w+vec3f(nick.x,0.,nick.y)*select(1.,3.8,w.z>107.&&w.z<195.&&w.x<100.)*up*(1.-smoothstep(16.,32.,d));
 var field=vec2f(1.);if(d<85.){field=mix(settled(sampleW,n).rg,field,smoothstep(24.,85.,d));}
 let band=orchardBand(sampleW)+t.x*.095+nick.y*.52;let soft_=clamp(fwidth(band)*.8,.0015,.08);
 // the map's soft edge is cut like paint: one dot wide, a little unsteady
 let cut=field.r+t.x*.46+nick.x*1.7;let blur=clamp(fwidth(cut)*.8,.03,.30);let cast_=smoothstep(.5-blur,.5+blur,cut);
 let sky=mix(smoothstep(-soft_,soft_,band),1.,.80*rain);
 let turn_=dot(n,S)+t.x*.16;let see=min(cast_,sky)*smoothstep(-.012,.018,turn_);
 let shade=shaded()*mix(.83,1.02,up)+sunlit()*.055*(1.-.64*night)+vec3f(.030,-.048,.082)*dry;
 let light=mix(sunlit()*vec3f(1.07,1.,.89),shaded()*.95+sunlit()*.12,.55*rain);
 let dark=mix(c,cooler(c),.42)*(1.+t.x*.34);let warm=mix(c,warmer(c),.24)*(1.+t.x*.22);
 var lit=mix(dark*shade,warm*light,see);
 // the sun's edge glows a little before it goes
 let edge=(1.-smoothstep(0.,.09,abs(band-.02)))*see*dry;lit+=c*vec3f(.20,.055,-.035)*edge;
 // paint gathers along the inside of the edge
 let rim=max((1.-smoothstep(0.,.045,-band))*step(band,0.)*cast_,smoothstep(.06,.34,field.r)*step(field.r,.98)*sky)*(1.-see)*dry;lit*=1.-.17*rim;
 lit*=mix(deepest()*1.58,vec3f(1.),field.g);
 // pen: faint long scratches, and hatching in patches, a little more of them where shade begins
 let gone=1.-see;var pen=scratches(uv,d,level)*mix(.08,.30,gone);
 if(gone>.02&&d<140.){
  let often=mix(.34,.52,1.-smoothstep(.05,.35,-band));
  let size=max(0.,log2(max(d,1.)/7.));let k=floor(size);let f=smoothstep(.42,.58,size-k);let a=exp2(k);
  var row=0.;if(f<1.){row=(1.-f)*orchardHatch(uv,a,often,dx,dy);}if(f>0.){row+=f*orchardHatch(uv,a*2.,often,dx,dy);}
  pen=max(pen,row*gone*.80);
 }
 pen*=1.-.35*smoothstep(60.,140.,d);
 orchardSee=see;orchardPen=pen;
 return mix(lit,mix(pal.line.rgb,shade*c*.5,.35),HATCH*pen);
}

// 394–560. One hand for all: a flat tone, one large wash, hatching in the shade, few drawn things; sun and shade as two clear families.
fn rifSun(w:vec3f,n:vec3f,d:f32)->f32{
 let turn_=dot(n,frame.sun.xyz);
 let nick=noise4(vec2f(w.x+w.z*.7,w.y*1.3+w.z)*2.7).rg-.5;
 var cast_=1.;if(d<85.){cast_=mix(settled(w+n*.05+vec3f(nick.x,0.,nick.y)*.16*smoothstep(.5,.9,n.y),n).r,1.,smoothstep(26.,85.,d));}
 return smoothstep(.40,.56,cast_+nick.x*.16)*smoothstep(.02,.07,turn_+nick.y*.05);
}
// Keep each lamp a literal: dynamically indexing this table in a fragment
// can make every land pixel cost two orders of magnitude more on Metal.
fn rifLamp(l:vec4f,w:vec3f,n:vec3f)->f32{
 let v=l.xyz-w;let r=length(v);let f=max(0.,1.-r/l.w);
 return f*f*(.45+.55*max(0.,dot(n,v/max(r,.1))));
}
fn rifGlow(w:vec3f,n:vec3f)->f32{
 return rifLamp(vec4f(237.05,11.81,305.76,6.50),w,n)+
        rifLamp(vec4f(246.43,16.00,313.81,6.50),w,n)+
        rifLamp(vec4f(252.31,21.64,325.81,6.50),w,n)+
        rifLamp(vec4f(264.20,28.09,336.57,6.50),w,n)+
        rifLamp(vec4f(236.34,8.29,292.82,6.50),w,n)+
        rifLamp(vec4f(285.25,33.34,354.34,6.50),w,n)+
        rifLamp(vec4f(297.90,33.15,384.97,6.50),w,n)+
        rifLamp(vec4f(286.95,33.05,392.61,6.50),w,n)+
        rifLamp(vec4f(254.52,20.69,318.04,6.00),w,n)+
        rifLamp(vec4f(276.52,38.25,347.48,9.00),w,n);
}
// a tone in the sun and in the shade, dusk over it, haze behind it
fn rifTone(c:vec3f,see:f32,w:vec3f,n:vec3f,d:f32)->vec3f{
 let late=frame.mode.z;
 let dark=c*vec3f(.43,.37,.54)+vec3f(.030,.012,.055);
 var lit=mix(dark,c*vec3f(1.06,.97,.86)+vec3f(.02,.008,0.),see);
 lit*=mix(vec3f(1.),mix(vec3f(.60,.46,.74),vec3f(.97,.60,.52),see),late*1.55);
 lit+=c*vec3f(1.,.56,.20)*rifGlow(w,n)*(.18+1.5*late);
 return mix(lit,frame.fog.rgb,.015+.16*smoothstep(14.,90.,d)+.22*smoothstep(90.,400.,d));
}
fn rifRows(uv:vec2f,size:vec2f,w:vec3f)->vec3f{ // joint, how light this stone, how near its upper rim
 let bend=(noise4(uv*2.3+w.xz*.3).rg-.5)*.07;let q=uv/size+bend/size.y;let row=floor(q.y);
 let long=1.+.45*(dice2(vec2f(row,7.)).r-.5);let x=q.x*long+dice2(vec2f(row,3.)).g*3.;let f=vec2f(fract(x),fract(q.y));
 let e=min(min(f.x,1.-f.x)*size.x,min(f.y,1.-f.y)*size.y);
 return vec3f(e,dice2(vec2f(floor(x),row)).b,f.y);
}
fn rifStone(uv:vec2f,t:vec3f,w:vec3f,n:vec3f,see:f32,d:f32)->vec3f{
 let far=1.-smoothstep(.010,.050,max(length(dpdx(uv)),length(dpdy(uv))));
 let s=rifRows(uv,vec2f(.92,.46),w);let h=noise4(uv*.55+w.xz*.21);
 var c=t*(.86+.24*s.y)*(1.+.30*(h.r-.5));
 let gap=1.-smoothstep(.012,.034,s.x+.02*(h.b-.5));let some=smoothstep(.30,.52,h.g+.3*s.y);
 c*=1.-.52*gap*some*far;c+=t*.13*see*smoothstep(.72,.95,s.z)*(1.-gap)*far;
 c*=1.-.20*smoothstep(.62,.72,h.b);                       // a stain
 c*=mix(vec3f(.72,.66,.80),vec3f(1.),smoothstep(0.,.8,uv.y+.5*h.r)); // darker at the foot
 return c*etch(uv+w.xz*.1,see>.5);
}
fn rifPlaster(uv:vec2f,t:vec4f,wide:f32,w:vec3f,n:vec3f,see:f32,d:f32)->vec3f{
 let p=uv+vec2f(w.x+w.z,0.)*.31;let h=noise4(p*vec2f(.85,.7));let g=noise4(p*vec2f(9.,13.));
 let blue=smoothstep(.02,.16,t.b-t.r);
 // two coats: the pale old one, the blue one brushed over it to where the arm reached
 let reach=t.a*5.+.55*(h.r-.5)+.10*(g.r-.5);let band=1.-smoothstep(-.05,.05,uv.y-1.-reach);
 let pale=mix(t.rgb,mix(t.rgb,vec3f(.86,.87,.86),.42),blue);let deep=mix(t.rgb*vec3f(.94,.86,.80),t.rgb*vec3f(.74,.88,1.03),blue);
 var c=mix(pale,deep,band);c*=1.+.22*(h.b-.5)+.10*(noise4(p*vec2f(5.,.6)).r-.5);
 c*=1.-.16*(1.-smoothstep(.0,.05,abs(uv.y-1.-reach)))*blue;
 // plaster gone from corners and foot, stones under it
 let corner=min(uv.x,max(wide-uv.x,0.));let near=1.-smoothstep(.1,1.1,min(corner,uv.y*.7));
 let gone=smoothstep(.70,.735,h.g*.60+g.g*.24+.36*near);
 let s=rifRows(uv,vec2f(.42,.22),w);let raw=vec3f(.62,.45,.37)*(.80+.40*s.y)*(1.-.45*(1.-smoothstep(.01,.03,s.x)));
 c=mix(c,raw,gone);c*=1.-.34*smoothstep(.62,.70,h.g*.60+g.g*.24+.36*near)*(1.-gone);
 // rain has run down from sills and roof
 let run=smoothstep(.66,.80,noise4(vec2f(p.x*3.1,uv.y*.16)).g);c*=1.-.15*run;
 c*=mix(vec3f(.70,.66,.82),vec3f(1.),smoothstep(-.1,1.2,uv.y+.7*(h.r-.5)));
 return c*etch(p,see>.5);
}
fn rifWood(uv:vec2f,t:vec3f,see:f32)->vec3f{
 let b=uv.x/.21;let k=floor(b);let r=dice2(vec2f(k,5.));let g=noise4(vec2f(uv.x*21.,uv.y*1.4+r.r*9.));
 var c=t*(.84+.34*r.g)*(1.+.34*(g.r-.5));c=mix(c,vec3f(.45,.33,.29),smoothstep(.70,.78,g.g)*.6);
 return c*(1.-.5*(1.-smoothstep(.03,.09,min(fract(b),1.-fract(b)))));
}
fn rifRock(w:vec3f,n:vec3f,see:f32,t:vec3f)->vec3f{
 let p=vec2f(w.x*.74+w.z*.67,w.y+.18*w.x-.11*w.z);let h=noise4(p*vec2f(.13,.34));let g=noise4(p*vec2f(.9,2.6)+h.rg*1.5);
 let lay=fract(p.y*.42+h.r*1.3+.10*g.r);let edge=1.-smoothstep(.0,.05+.03*g.b,lay);
 var c=mix(vec3f(.60,.44,.40),vec3f(.84,.64,.49),smoothstep(.42,.56,h.g+.22*(g.r-.5)))*mix(vec3f(1.),t,.25);
 c*=1.-.40*edge*smoothstep(.35,.55,g.g);c*=1.+.16*(g.b-.5);
 c=mix(c,vec3f(.42,.47,.30),smoothstep(.55,.85,n.y)*smoothstep(.40,.56,h.b+.2*(g.r-.5))*.8);
 // blocks between the layers: each its own tone, a broken pen line where two part, a lit lip on the ledge and herbs in it
 let bed=floor(p.y*.42+h.r*1.3+.10*g.r);let long=.17+.12*dice2(vec2f(bed,3.)).r;let run=p.x*long+dice2(vec2f(bed,9.)).g*7.+.16*(g.g-.5)+.10*(lay-.5);let own=dice2(vec2f(bed,floor(run)));
 let side=min(fract(run),1.-fract(run))/long;let px=max(length(dpdx(p)),length(dpdy(p)));let near=1.-smoothstep(.03,.16,px);let steep=1.-smoothstep(.55,.8,n.y);
 c*=mix(1.,.84+.30*own.r,steep);c=mix(c,c*vec3f(.80,.70,.88),step(.76,own.g)*steep*.8);
 c*=1.-steep*near*.62*(1.-smoothstep(.035,.035+.05*g.a+px,side))*smoothstep(.36,.46,g.b+.25*own.g);
 c*=1.-steep*near*.50*(1.-smoothstep(.02,.05+.02*g.a+px*.4,lay))*smoothstep(.30,.42,g.a);
 c=mix(c,vec3f(.98,.82,.60),steep*.55*smoothstep(.80,.86,lay)*(1.-smoothstep(.93,.97,lay))*smoothstep(.45,.6,h.b));
 c=mix(c,vec3f(.40,.47,.27),steep*smoothstep(.62,.70,h.a+.35*(g.r-.5))*(1.-smoothstep(.10,.34+.3*g.g,lay))*.85);
 return c*etch(p*.8,see>.5);
}
// dry grass and herbs: long washes, broken dabs on top; wind goes over it as a pale front
fn rifHerb(p:vec2f,a:vec3f,b:vec3f,c0:vec3f,close:f32,gust:f32)->vec3f{
 let q=vec2f(.84*p.x+.54*p.y,.84*p.y-.54*p.x);let big=noise4(q*vec2f(.045,.09));let mid=noise4(q*vec2f(.27,.62)+big.rg);
 let dab=noise4(q*vec2f(3.1,9.7)+mid.rg*2.);let tip=noise4(q.yx*vec2f(2.3,14.)+mid.ba*2.);
 let v=big.r+.55*(mid.r-.5)+.26*(dab.r-.5)*close;
 var c=mix(a,b,smoothstep(.40,.47,v));c=mix(c,c0,smoothstep(.60,.66,v+.10*(mid.g-.5)));
 c*=1.+.14*(mid.b-.5);c+=close*(c0*.42*smoothstep(.62,.74,tip.r)*smoothstep(.42,.6,mid.g)-c*.38*smoothstep(.64,.76,dab.g));
 return mix(c,c0*vec3f(1.16,1.13,1.06),gust);
}
fn rifGround(se:vec2f,t:vec4f,w:vec3f,n:vec3f,see:f32,d:f32)->vec3f{
 let p=w.xz;let close=1.-smoothstep(.02,.11,max(length(dpdx(p)),length(dpdy(p))));
 let h=noise4(p*vec2f(.31,.37));let g=noise4(p*vec2f(2.3,2.9)+h.rg);
 var c=rifHerb(p,vec3f(.33,.40,.27),vec3f(.60,.57,.31),vec3f(.86,.72,.40),close,.25*fieldGlint(p));
 // the way: worn paving, washed with the walls' blue where it meets them
 let torn=1.-abs(se.y)/(t.r*9.)+.42*(h.g-.5)+.26*(g.r-.5)+.10*(noise4(p*7.1).r-.5);let way=smoothstep(.13,.17,torn);
 let row=floor(se.x*1.55+.10*(g.r-.5));let own=dice2(vec2f(row,11.));let q=vec2f(se.x*1.55+.30*(h.r-.5)+.10*(g.r-.5),se.y*(1.05+.5*own.r)+own.g*3.+.12*(g.g-.5));let k=vec2f(row,floor(q.y));let f=min(fract(q),1.-fract(q));let id=dice2(k+31.);
 var road=mix(vec3f(.70,.55,.46),vec3f(.88,.74,.59),smoothstep(.25,.75,h.r+.35*(id.r-.5)))*(.93+.14*id.g);
 let nib=.012+.034*smoothstep(.3,.7,g.b)+.02*id.b;let joint=1.-smoothstep(nib*.55,nib,min(f.x*.8,f.y));
 road=mix(road,vec3f(.27,.17,.23),joint*close*.80*smoothstep(.30,.44,h.b+.25*id.g));
 road*=1.-close*.22*smoothstep(.62,.70,g.a)*step(.5,id.a);road*=mix(1.,etch(p,see>.5),.8);
 road=mix(road,vec3f(.50,.62,.74),smoothstep(.50,.62,h.a*.6+.5*id.b)*.55*smoothstep(418.,426.,se.x)*(1.-smoothstep(466.,472.,se.x)));
 c=mix(c*(1.-.26*smoothstep(.02,.13,torn)*(1.-way)),road,way);
 c=mix(c,rifRock(w,n,see,vec3f(1.)),smoothstep(.40,.52,t.g+.28*(h.r-.5)));
 return c*(.965+.07*g.g);
}
// the court's floor: rings, waves and plaits of small stones, worn out to sand
fn rifMosaic(e:vec2f,close:f32,g:vec4f)->vec4f{
 let q=abs(e);let r=length(e);let a=atan2(e.y,e.x);
 let sand=vec3f(.93,.75,.50);let ink=vec3f(.20,.15,.22);let red=vec3f(.72,.24,.13);let blue=vec3f(.22,.40,.52);let gold=vec3f(.93,.66,.27);let bone=vec3f(.96,.86,.68);
 var c=bone;let box=max(q.x/9.6,q.y/6.6);
 // border: a plait between two lines
 let along=select(e.x,e.y,q.x/9.6>q.y/6.6);let deep=(1.-box)*7.;
 if(deep<1.5){let s1=sin(along*2.6)*.36;let x=deep-.75;c=mix(bone,red,step(abs(x-s1),.15));c=mix(c,blue,step(abs(x+s1),.15));c=mix(c,ink,step(.62,abs(x)));}
 else if(r<4.7){ // the great wheel
  let ray=cos(a*16.);let k=r/4.7;c=select(bone,red,ray>0.);c=select(c,select(gold,blue,ray>0.),k<.62);c=select(c,bone,k<.36);
  c=select(c,ink,abs(k-.62)<.022||abs(k-.36)<.022||k>.955);if(k<.30){let l=cos(a*6.)*.5+.5;c=select(bone,red,k<.12+.17*l);c=select(c,gold,k<.09);}
 }else{ // waves run outside it
  let v=fract(e.x*.55+.18*sin(e.y*5.)+.5*floor(e.y/.9));let u=fract(e.y/.9);c=select(bone,blue,abs(u-.5-.28*sin(v*6.283))<.11);c=select(c,gold,length(vec2f((v-.5)*1.7,u-.5))<.13);}
 // small stones
 let s=e/.058+.5*(g.rg-.5);let f=min(fract(s),1.-fract(s));let id=dice2(floor(s));let fine=close*close;
 c*=1.+fine*(.30*(id.r-.5)-.20*(1.-smoothstep(.04,.18,min(f.x,f.y))));
 return vec4f(c,1.-smoothstep(.97,1.,box+.05*(g.b-.5)));
}
fn rifPlain(se:vec2f,t:vec4f,w:vec3f,n:vec3f,see:f32,d:f32)->vec3f{
 let p=w.xz;let close=1.-smoothstep(.02,.11,max(length(dpdx(p)),length(dpdy(p))));
 let h=noise4(p*vec2f(.27,.33));let g=noise4(p*vec2f(2.3,2.9)+h.rg);
 var c=rifHerb(p,vec3f(.60,.45,.26),vec3f(.83,.66,.36),vec3f(1.,.87,.58),close,.62*fieldGlint(p));
 let e=vec2f(se.x-510.,se.y);
 let court=(1.-smoothstep(10.6,12.4,abs(e.x)+.9*(h.g-.5)))*(1.-smoothstep(6.3,8.2,abs(e.y)+.9*(h.r-.5)));
 let track=1.-smoothstep(1.7,2.6,abs(se.y+.5*sin(se.x*.31))+1.1*(h.r-.5)+.5*(g.r-.5));
 let dust=mix(vec3f(.80,.60,.40),vec3f(.97,.79,.54),smoothstep(.40,.56,h.b+.24*(g.g-.5)));
 c=mix(c,dust*(1.-.10*step(.66,g.r)*close),max(track,court));
 let fine=1.-smoothstep(.02,.06,max(length(dpdx(p)),length(dpdy(p))));
 let m=rifMosaic(e,fine,g);let kept=smoothstep(.335,.375,h.a*.55+h.g*.35+.12*(g.b-.5)+.10*(1.-smoothstep(3.,7.,length(e))));
 let rim=smoothstep(.30,.335,h.a*.55+h.g*.35+.12*(g.b-.5)+.10*(1.-smoothstep(3.,7.,length(e))))-kept;
 c=mix(c,m.rgb*(.88+.22*h.b),m.a*kept);c*=1.-.30*rim*m.a;
 let grit=smoothstep(.70,.76,noise4(p*vec2f(3.7,4.9)).b)*close*max(track,court)*(1.-m.a*kept);c*=1.-.34*grit;c*=mix(1.,etch(p*.9,see>.5),.9);
 c=mix(c,rifRock(w,n,see,vec3f(1.05,.95,.8)),smoothstep(.42,.54,t.g+.28*(h.r-.5)));
 return c;
}
fn rifSheet(uv:vec2f,w:vec3f)->vec3f{
 let t=textureSampleLevel(postcard,coreRepeat,uv,0.);if(t.a<.45){discard;}
 let late=smoothstep(.04,.51,frame.mode.z);let lamp=t.r>.95&&t.b<.51&&t.g>.68;
 // the range is barely darker than the sky; what lies in the sun keeps its warmth into dusk
 let high=uv.y<.235;let warm=smoothstep(.10,.34,t.r-t.b);
 var c=t.rgb*mix(vec3f(1.),mix(vec3f(.74,.46,.55),vec3f(1.,.60,.42),warm),late);
 if(high){c=mix(c,frame.fog.rgb,.34);}
 return select(c,vec3f(1.,.74,.32),lamp);
}
// the floor of the valley, seen from above through haze: fields in long strips
fn rifFloor(p:vec2f,d:f32)->vec3f{
 let h=noise4(p*.011);let q=vec2f(.92*p.x-.38*p.y,.92*p.y+.38*p.x)+h.rg*26.;let k=floor(q/vec2f(46.,15.));let id=dice2(k+17.);
 var c=mix(vec3f(.78,.52,.33),vec3f(.98,.76,.42),id.r);c=mix(c,vec3f(.55,.53,.30),step(.72,id.g));c*=.94+.16*h.b;
 let f=abs(fract(q/vec2f(46.,15.))-.5);c*=1.-.22*smoothstep(.46,.49,max(f.x,f.y))*(1.-smoothstep(150.,420.,d));
 c*=mix(vec3f(1.),vec3f(.80,.42,.40),frame.mode.z*1.5);
 return mix(c,mix(frame.fog.rgb,vec3f(.98,.72,.50)*(1.-.35*frame.mode.z),.45),smoothstep(60.,620.,d)*.86);
}
fn rifPaint(mode:u32,w:vec3f,n:vec3f,uv:vec2f,t:vec4f,wide:f32,d:f32)->vec3f{
 if(mode==28u){return distantSheet(rifSheet(uv,w));}
 if(mode==27u){return stitchAt(vec3f(1.,.70,.28)*(.95+.05*sin(5.*frame.eye.w+w.x*3.)+.12*(noise4(w.xy*2.).r-.5)),vec3f(1.));}
 if(mode==29u&&t.a<.5){return distantSheet(rifFloor(w.xz,d));}
 var see=rifSun(w,n,d);if(mode==25u){see=smoothstep(.0,.05,dot(n,frame.sun.xyz));}var c=t.rgb;
 // the paving breaks off slab by slab where the dust begins, not along the triangles
 if(mode<22u){let r=noise4(w.xz*vec2f(.23,.29));let slab=dice2(vec2f(floor(uv.x*1.55),floor(uv.y*1.3)+7.));if(uv.x+7.*(r.r-.5)+2.6*(slab.r-.5)+.5*(r.b-.5)<494.5){c=rifGround(uv,t,w,n,see,d);}else{c=rifPlain(uv,t,w,n,see,d);}}
 else if(mode==22u){c=rifPlaster(uv,t,wide,w,n,see,d);}
 else if(mode==23u){if(t.a<.5){let r=noise4(uv*vec2f(1.1,.6)+w.xz*.4);c=t.rgb*(1.+.34*(r.r-.5));let y=uv.y/1.32+.03*r.g;let j=min(fract(y),1.-fract(y));c*=1.-.5*(1.-smoothstep(.008,.022,j))*step(.35,r.b);c*=1.-.22*smoothstep(.60,.68,r.a);c*=mix(vec3f(.72,.66,.80),vec3f(1.),smoothstep(-.1,.9,uv.y));c*=etch(uv+w.xz*.2,see>.5);}else{c=rifStone(uv,t.rgb,w,n,see,d);}if(t.a<.9&&t.a>.5){c*=select(vec3f(.74,.66,.76)+.26*smoothstep(.09,.13,uv.y-.0),vec3f(1.04),n.y>.5);}}
 else if(mode==24u){c=rifWood(uv,t.rgb,see);}
 else if(mode==25u){let f=sin(uv.x*8.+uv.y*1.3+sin(frame.eye.w*2.1+uv.x*2.3));c*=1.-.20*smoothstep(.2,.8,f);let hem=fract(uv.y*3.1);c*=1.-.30*step(uv.y,.10)-.12*step(.93,hem);c*=etch(uv*.7,true);}
 else if(mode==26u){c=rifRock(w,n,see,t.rgb);}
 else{c*=(1.+.20*(noise4(uv*2.7+w.xz).r-.5))*etch(uv+w.xz*.3,see>.5);if(c.r>.42&&c.g<.36&&n.y>.4){let f=fract(vec2f(uv.x*4.6,uv.y*2.7));c*=1.-.42*step(min(f.x,f.y),.11);}}
 if(mode<22u){c*=soleContact(w);}
 return countryInk(w,n,rifTone(c,see,w,n,d),c,see,0.);
}

// how much of the old brown lies on the sand: torn strokes along the way, longer and denser towards 560, all of it there
fn rifTorn(se:vec2f,w:vec3f)->f32{
 let t=(se.x-548.6)/10.;if(t<=0.){return 0.;}
 let big=noise4(w.xz*vec2f(.19,.23)).rg-.5;
 let drag=noise4(vec2f(se.x*.13+big.r*.5,se.y*.62+big.g*.9)).rg-.5;
 let hair=noise4(vec2f(se.x*.42,se.y*5.6)+drag*2.).rg-.5;let chip=noise4(w.xz*vec2f(2.9,3.7)).r-.5;
 let px=max(length(dpdx(se)),length(dpdy(se)));
 let v=t-.5+(1.25*drag.r+.55*big.r+.62*hair.r+.24*chip)*(1.-smoothstep(.72,1.,t))-.55*(1.-smoothstep(0.,.22,t));
 return max(smoothstep(-.006-px*.12,.006+px*.12,v),step(1.,t));
}
