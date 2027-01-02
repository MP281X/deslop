@group(1) @binding(3) var art:texture_2d<f32>;
@group(1) @binding(4) var artSampler:sampler;
struct Seen{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,@location(2) uv:vec2f,@location(3) @interpolate(flat) k:vec4u,@location(4) @interpolate(flat) fade:f32}
// a phone keeps every corner of the picture until the last is known: three colours in twelve bytes, by their roots, so the darks stay fine
fn tight(c:vec3f)->u32{let q=vec3u(sqrt(clamp(c,vec3f(0.),vec3f(1.)))*vec3f(2047.,2047.,1023.)+.5);return q.x|(q.y<<11u)|(q.z<<22u);}
fn loose(u:u32)->vec3f{let q=vec3f(f32(u&2047u),f32((u>>11u)&2047u),f32(u>>22u))/vec3f(2047.,2047.,1023.);return q*q;}
override reflected:bool=false;
fn projection()->mat4x4f{
 var vp=frame.viewProj;
 if(reflected){vp[1]=-vp[1];}
 return vp;
}
@vertex fn body(@builtin(vertex_index) vertex:u32,@builtin(instance_index) instance:u32,@location(3) uv:vec2f,@location(4) k:u32)->Seen{
 let at=pointIndex(vertex,instance);
 let p=positionAt(at);
 let n=unpack4x8snorm(skinWords[at+3u]);
 let row=TONES+ROW*instance;
 let cloth=k&255u;let q=row+min(cloth,LAST)*3u;
 var lit=bones[q].rgb;var mid=bones[q+1u].rgb;var dark=bones[q+2u].rgb;
 if(cloth==19u){ // the light: where on it, seen from the cage, and how strong
  let a=bones[row-TONES+6u];let b=bones[row-TONES+7u];let c=bones[row-TONES+8u];
  let at=vec4f(0.,1.5,.03,1.);let d=p-vec3f(dot(a,at),dot(b,at),dot(c,at));
  let g=a.xyz*d.x+b.xyz*d.y+c.xyz*d.z;
  return Seen(projection()*vec4f(p,1.),p,n.xyz,vec2f(g.x*1.3/max(.1,length(g.xz)),g.y),vec4u(k,bitcast<u32>(bones[row+4u].w),0u,0u),bones[row+1u].w);
 }
 let ally=bones[row].w>0. && (cloth==2u||cloth==3u||cloth==9u);
 if(ally){
  // The waist runs from row 320 to 719 in the original 1024-row sheet.
  let trim=uv.y>=.3125 && uv.y<.703125;
  let dye=ownerColour(u32(select(bones[row].w,bones[row+2u].w,trim)));
  let side=select(1.,.58,cloth==3u);
  lit=dye*side;mid=(dye*vec3f(.81,.8,.82))*side;dark=(dye*.34+vec3f(.016,.017,.05))*side;
 }
 return Seen(projection()*vec4f(p,1.),p,n.xyz,uv,vec4u(k|select(0u,0x80000000u,ally)|select(0u,0x40000000u,bones[row+6u].w>0.),tight(lit),tight(mid),tight(dark)),bones[row+1u].w);
}
struct Tone{lit:vec3f,mid:vec3f,dark:vec3f}
// The light itself: three flat blues with ragged borders that climb, bright where one looks into the middle.
fn caged(i:Seen,v:vec3f)->vec3f{
 let t=frame.time;let up=vec2f(i.uv.x,i.uv.y*2.4);
 let a=noise4(vec2f(up.x*5.,(up.y-t*.55)*5.)+7.).r;let b=noise4(vec2f(up.x*13.,(up.y-t*.8)*11.)).g;
 // Far off, bars and ink cover most of it: more of it is bright.
 let k=abs(dot(normalize(i.n),v))*.95+(a-.5)*.95+(b-.5)*.35-.10*i.uv.y+.30*smoothstep(6.,14.,distance(frame.eye,i.w));
 var c=mix(vec3f(.045,.20,.42),vec3f(.12,.52,.82),smoothstep(.24,.29,k));c=mix(c,vec3f(.42,.86,.98),smoothstep(.56,.61,k));c=mix(c,vec3f(.90,1.,.98),smoothstep(.86,.92,k));
 return mix(vec3f(.030,.050,.085),c,saturate(bitcast<f32>(i.k.y)*1.1)); // out: dark glass
}
// Keep the values of the light, flames and window even when their
// pigment is gone. Exposed paper is the highlight, not the entire pane.
fn lantern(c:vec3f,w:vec3f,uv:vec2f)->vec3f{
 let value=luminance(c);
 let dark=1.-smoothstep(.05,.81,value);
 let seam=length(vec2f(dpdx(value),dpdy(value)));
 let ink=pencil(uv.y*156.,0.,distance(frame.eye,w),.56,.84)*smoothstep(.088,.37,seam);
 let tone=mix(PAPER,GRAPHITE,.41*dark);
 return stitch(c,mix(mix(tone,c,.43),GRAPHITE,ink),w);
}
fn painted(i:Seen,a:vec4f)->vec4f{
 let m=i.k.x&255u;let edge=(i.k.x>>8u)&255u;let seed=f32((i.k.x>>16u)&255u);
 let ts=vec2f(textureDimensions(art));let high=2.*ts.y/ts.x;
 let v=normalize(frame.eye-i.w);
 if(m==19u){return vec4f(lantern(caged(i,v),i.w,i.uv),.08);}
 if(m==22u){return vec4f(mix(PAPER,GRAPHITE,pencil(i.uv.y*95.,0.,distance(i.w,frame.eye),seed,.82)),.14);}
 let soft=m==2u||m==3u||m==9u||m==11u||m==12u||m==13u||m==17u||m==18u||m==24u||m==25u||m==27u||m==30u||m==31u;
 var n=normalize(i.n);
 let f=cross(dpdx(i.w),dpdy(i.w));let fl=length(f);
 if((!soft||m==27u)&&fl>1e-12){n=f/fl;n*=select(-1.,1.,dot(n,v)>0.);}
 let sun=frame.sun;let nl=dot(n,sun);
 let grit=noise4(i.uv*vec2f(1900.,950.*high)+seed).rg-.5;
 let tone=(a.g-.5)*select(1.,.5,m==27u);
 let rawOpen=sunlight(i.w,n);
 // Moving dappled pools of light & shade across the hero under/near canopy shadows (stops under reduced motion via frame.moves).
 let driftT=frame.time*frame.moves;
 let ray=i.w.xz-i.w.y*sun.xz/max(.15,sun.y)-frame.wind*driftT*.38;
 let poolWave=smoothstep(.36,.68,noise4(ray*.95).g+.32*noise4(ray*3.1+frame.wind*driftT*.55).b);
 let canopyBreak=smoothstep(.04,.45,nl)*(1.-rawOpen)*poolWave*.42;
 let open=saturate(mix(rawOpen,rawOpen*(.52+.48*poolWave),smoothstep(.96,.30,rawOpen))+canopyBreak);
 let sharp=smoothstep(-.105,.105,nl-.10+tone*select(.30,.40,soft)+grit.r*.08)*smoothstep(.30,.62,open+tone*select(.15,.35,soft));
 let sky=.55*n.y+.32*dot(n,normalize(vec3f(-sun.z,.25,sun.x)))+.30*nl;
 let half_=smoothstep(-.125,.125,sky+select(.20,.12,soft)+tone*select(.35,.50,soft));
 let t=Tone(loose(i.k.y),loose(i.k.z),loose(i.k.w));
 var lit=t.lit;var mid=t.mid;var dark=t.dark;
 let creamy=select(0.,smoothstep(.44,.56,a.a),(m==2u||m==9u)&&edge!=1u);
 lit=mix(lit,vec3f(.880,.765,.575),creamy);mid=mix(mid,vec3f(.700,.570,.425),creamy);dark=mix(dark,vec3f(.375,.265,.240),creamy);
 // brush: the tone wanders inside each plane
 var c=mix(mix(dark,mid,half_),lit,sharp);
 c*=1.+tone*select(.62,.44,soft)+grit.g*.07;
 c=mix(c,c*vec3f(1.05,.96,.86),a.g);
 // stains: old red on the stone and cream, dark blots on the cloth
 let red=mix(vec3f(.42,.10,.08),vec3f(.86,.30,.15),mix(.35*half_,1.,sharp));
 if(m==0u||m==1u||m==6u||m==7u||m==8u||creamy>.5){c=mix(c,red,a.b*select(select(.72,.5,m==7u),.22,m==1u));}
 else if(m==13u||m==14u){c=mix(c,vec3f(.93,.27,.10),a.b);}
 else if(m==24u){c=mix(c,red*vec3f(1.05,.95,.9),a.b);}
 else{c*=1.-.24*a.b;}
 if(m==27u){ // paper: what is painted on it, and its back
  if(edge==2u){c=mix(vec3f(.25,.185,.26),vec3f(.40,.235,.215),smoothstep(.45,.62,i.uv.y*4.-1.+(a.g-.5)*.2));}
  c=mix(c,vec3f(1.,.945,.83)*mix(.84+.08*half_,1.04,sharp),smoothstep(.30,.62,a.a)*select(1.,.75,edge==2u));
 }
 // worn edges and chamfers catch the light
 if(!soft){
  let w=max(a.a,select(0.,.85,edge==1u));
  c=mix(c,select(mix(t.mid*1.12,t.lit*1.13+.03,mix(.35*half_,1.,sharp)),mix(vec3f(.36,.30,.31),vec3f(.80,.71,.62),mix(.35*half_,1.,sharp)),m==21u),w*select(.62,.35,m==5u||m==4u));
 }else if(edge==1u){c=mix(lit,vec3f(1.,.62,.34),.32)*(.60+.42*open)*(1.+tone*.4);if(m==12u||m==10u||m==18u){c=mid;}}
 // Keep the livery on the torn cloth and the Doorman’s hot accents. Shading describes planes on
 // the page, not the darkness of a dye or a baked black contour.
 let shade=(1.-sharp)*(1.-half_*.61);
 let hollow=m==3u||m==12u||m==18u;
 let shadow=1.-smoothstep(.11,.58,dot(c,vec3f(.24,.62,.14)));
 let pool=lamplight(i.w,n);
 let full=saturate(shade*.79+select(.0,.42,hollow)+.34*shadow+.21*(1.-abs(dot(n,v))));
 // A dark animal is paper on top and solid black below, never grey: he is white and red before the one and a gap in the other.
 let graphite=(1.-saturate(pool))*select(full,.2+.8*max(smoothstep(.24,.46,shade+.3*tone),smoothstep(.02,.3,.3*tone-n.y)),(i.k.x&0x40000000u)!=0u);
 let pigment=c*.96+vec3f(.044,.018,.009)+(cageLight(i.w,n)+gold*pool)*(t.mid*.85+.03);
 // By night the sky draws a broken pale edge along whoever would melt into the grass.
 let moon=smoothstep(.35,.8,frame.night)*(1.-saturate(pool))*smoothstep(.52,.70,1.-abs(dot(n,v))+.22*n.y+grit.r*.30+tone*.3);
 return vec4f(pigment+vec3f(.17,.21,.27)*moon,graphite);
}
// Keep actual cloth dyes in both media. The coverage of the mask,
// gauntlets and each crease still comes from the original posed mesh.
fn castSheet(w:vec3f,n:vec3f,c:vec4f,accent:bool,weight:f32)->Sheet{
 let value=luminance(c.rgb);
 return penned(w,n,c,accent,weight,.38*smoothstep(.15,.55,length(vec2f(dpdx(value),dpdy(value)))));
}
// `crease` is how much of it is ink that somebody drew.
fn penned(w:vec3f,n:vec3f,c:vec4f,accent:bool,weight:f32,crease:f32)->Sheet{
 var sheet=sketch(w,n,c.a,select(25.,26.,accent),crease,1.);
 sheet.dye=pack4x8unorm(vec4f(c.rgb,saturate(weight)));
 return sheet;
}
// the sheet is a hole onto a painted place: three layers, one behind the other, in the lower half of his art. uv: 0..1 over the whole window
// the fire: three tones, drawn anew ten times a second (T goes in steps). p: metres in the window, x from its middle, y up; T 0: it stands still
fn flames(p:vec2f,T:f32,to:vec3f)->vec3f{
 let x=(p.x-.05)/.56;let y=(p.y-.80)/1.08;if(y<-.1||y>1.25||abs(x)>1.25){return to;}
 let a=noise4(vec2f(p.x*7.,p.y*3.1-T*5.2)).r;let b=noise4(vec2f(p.x*17.+40.,p.y*7.-T*9.)).g;let tall=.46+.62*noise4(vec2f(p.x*5.5+9.,T*1.7)).b;
 let v=1.-y/tall-x*x*(.75+.6*y)+(a-.5)*1.25+(b-.5)*.55;let w=.02;
 var c=mix(to,vec3f(.18,.04,.05),smoothstep(-.10,-.07,v)*.85);c=mix(c,vec3f(.93,.27,.07),smoothstep(-w,w,v));
 c=mix(c,vec3f(1.,.55,.12),smoothstep(.40-w,.40+w,v));return mix(c,vec3f(1.,.88,.50),smoothstep(.86-w,.86+w,v));
}
// embers rise and sway; one at most in every square of the net. k: how large, d: how close they stand
fn embers(p:vec2f,T:f32,k:f32,seed:f32,to:vec3f)->vec3f{
 let g=.21*k;let q=vec2f(p.x/g+seed,(p.y-T*.34*k)/g);let cell=floor(q);let h=noise4(cell*vec2f(7.,13.)+.5+seed);if(h.a<.40){return to;}
 let at=vec2f(.5+(h.r-.5)*.5+.16*sin(T*(1.4+h.g*2.)+h.b*6.3),.5+(h.g-.5)*.5);let o=(q-cell-at)*g;let tilt=.9*(h.b-.5)+.4*sin(T*2.+h.r*6.);
 let e=vec2f(o.x-o.y*tilt,o.y*.42);let r=(.0052+.0050*h.b)*k;let on=1.-smoothstep(r*.8,r*1.15,length(e));let hot=.5+.5*sin(T*(5.+h.r*6.)+h.g*6.3);
 return mix(to,mix(vec3f(.93,.30,.08),vec3f(1.,.86,.46),smoothstep(.35,.6,hot)),on*smoothstep(-.35,.1,p.y)*(1.-smoothstep(1.5,2.0,p.y+h.r*.3)));
}
fn glows(c:vec3f,beat:f32)->vec3f{return c*mix(1.,beat,smoothstep(.22,.60,c.r));}
fn through(uv:vec2f,v:vec3f,n:vec3f,X:vec3f,time:f32)->vec3f{
 let a=dpdx(uv);let b=dpdy(uv);
 // where the ray goes behind the sheet, in the sheet's own metres (it is 2.14 x 2.40 m); the way is bent back so that nobody sees past the painted edge
 let r=v/max(abs(dot(v,n)),.72*length(v));let up=normalize(cross(n,X));let t=vec2f(dot(r,X)/2.14,-dot(r,up)/2.40);
 let lo=vec2f(.004,.003);let hi=vec2f(.996,.997);let m=vec2f(1./3.,.5);let da=a*m;let db=b*m;let q=abs(t);
 let near=textureSampleGrad(art,artSampler,clamp(uv+t*.14/(1.+q*.5),lo,hi)*m+vec2f(2./3.,.5),da,db);
 let mid=textureSampleGrad(art,artSampler,clamp(uv+t*.52/(1.+q*1.7),lo,hi)*m+vec2f(1./3.,.5),da,db);
 let U=clamp(uv+t*1.05/(1.+q*3.4),lo,hi);let far=textureSampleGrad(art,artSampler,U*m+vec2f(0.,.5),da,db);
 let T=floor(time*10.)*.1;let P=vec2f(2.14,-2.40);let O=vec2f(-1.07,2.09);let beat=1.+.30*(noise4(vec2f(T*9.,3.5)).r-.5)+.16*(noise4(vec2f(T*31.,9.5)).g-.5);
 let w=1.4*max(length(da),length(db))+.04;
 // what the fire lights beats with it, what lies in the shade stays
 let back=glows(far.rgb,beat);var c=mix(flames(U*P+O,T,back),back,far.a);c=mix(c,glows(mid.rgb,beat),smoothstep(.5-w,.5+w,mid.a));c=embers((uv+t*.60/(1.+q*1.9))*P+O,time,1.,3.,c);
 c=mix(c,glows(near.rgb,beat),smoothstep(.5-w,.5+w,near.a));return embers((uv+t*.10)*P+O,time,1.9,11.,c);
}
struct Pane{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) uv:vec2f,@location(2) e:vec3f,@location(3) @interpolate(flat) front:vec3f,@location(4) @interpolate(flat) side:vec3f,@location(5) @interpolate(flat) time:f32}
@vertex fn pane(@builtin(vertex_index) vertex:u32,@builtin(instance_index) instance:u32,@location(3) uv:vec2f)->Pane{
 let p=positionAt(pointIndex(vertex,instance));let base=instance*ROW;
 return Pane(projection()*vec4f(p,1.),p,uv*vec2f(2.,4.),p-frame.eye,normalize(vec3f(bones[base+0u].z+bones[base+6u].z,bones[base+1u].z+bones[base+7u].z,bones[base+2u].z+bones[base+8u].z)),normalize(vec3f(bones[base+0u].x+bones[base+6u].x,bones[base+1u].x+bones[base+7u].x,bones[base+2u].x+bones[base+8u].x)),bones[base+66u].z);
}
fn fire(i:Pane)->vec3f{
 return lantern(through(i.uv,i.e,i.front,i.side,i.time),i.w,i.uv);
}
@fragment fn paneFire(i:Pane)->Sheet{return castSheet(i.w,i.front,vec4f(fire(i),.18),false,1.);}
@fragment fn echoPane(i:Pane)->@location(0) vec4f{return vec4f(fire(i),1.);}
// A single dye over the obstruction, without screen-door coverage.
@vertex fn hiddenBody(@builtin(vertex_index) vertex:u32,@builtin(instance_index) instance:u32)->@builtin(position) vec4f{
 let p=positionAt(pointIndex(vertex,instance));
 return frame.viewProj*vec4f(p,1.);
}
@fragment fn hiddenInk()->@location(2) vec4f{
 return vec4f(0.,0.,0.,HIDDEN);
}
@fragment fn figure(i:Seen)->Sheet{
 let a=textureSample(art,artSampler,i.uv);
 let colour=painted(i,a);
 // Lift pigment continuously as another player crosses the sightline.
 // Only a fully hidden figure leaves the depth buffer.
 if(i.fade>=1.||(i.fade<0.&&tornAway(i.w,-i.fade))){discard;}
 let m=i.k.x&255u;
 let cloak=m==2u||m==9u;
 // Only clean cloak dye stays accented in Ink; the ragged hem and stains stay monochrome.
 let rim=((i.k.x>>8u)&255u)==1u;
 let clean=select((1.-smoothstep(.44,.56,a.a))*(1.-smoothstep(.15,.45,a.b)),0.,rim);
 let dye=mix(colour,vec4f(PAPER,0.),max(0.,i.fade));
 // Folds, rips, cracks and the border of the hem are drawn on him, in both media.
 let drawn=a.r*(1.-max(0.,i.fade));
 return penned(i.w,normalize(i.n),vec4f(mix(dye.rgb,GRAPHITE,drawn*.94),dye.a),cloak,clean*(1.-drawn),drawn);
}
@fragment fn echo(i:Seen)->@location(0) vec4f{return vec4f(painted(i,textureSample(art,artSampler,i.uv)).rgb,1.);}
var<private> creaseRow:u32;
fn turn(b:u32,p:vec4f)->vec3f{return vec3f(dot(bones[creaseRow+b*3u],p),dot(bones[creaseRow+b*3u+1u],p),dot(bones[creaseRow+b*3u+2u],p));}
@vertex fn crease(@location(0) s:vec3f,@location(1) e:vec3f,@location(2) n1:vec3f,@location(3) n2:vec3f,@location(4) q:vec2f,@location(5) bb:u32,@builtin(vertex_index) ix:u32)->Sweep{
 creaseRow=(ix/4u)*ROW;
 let b=bb&63u;
 if(bb>63u&&bones[creaseRow+60u].y<.9){return blank();}
 let A=turn(b,vec4f(s,1.));let B=turn(b,vec4f(e,1.));let L=frame.eye-(A+B)*.5;
 if(cutOpen((A+B)*.5)*-bones[creaseRow+TONES+1u].w>.45){return blank();}
 let f1=dot(turn(b,vec4f(n1,0.)),L)>0.;let f2=dot(turn(b,vec4f(n2,0.)),L)>0.;
 if(!f1&&!f2){return blank();}
 return sweep(A,B,fract(q.x),q.y*select(.66,.93,f1!=f2),ix%4u,.41);
}
// ---- the ribbons that hold it all together
@vertex fn ribbon(@builtin(vertex_index) v:u32,@builtin(instance_index) r:u32)->Band{return band(v,r,projection());}
fn cloth(i:Band)->vec3f{
 let u=i.st.x;let s=i.st.y;let seed=f32(i.id)*13.7;
 let dry=noise4(vec2f(u*5.+seed,s*13.+seed)).r;let nick=noise4(vec2f(u*38.+seed,sign(s)*9.+seed)).g;
 if(abs(s)>1.-.20*smoothstep(.74,.86,nick)){discard;}
 let loose=select(0.,1.,i.id>5u);
 let away=smoothstep(mix(.955,.86,loose),1.,u);if(dry<away*1.1-.16){discard;}
 let near=1.-smoothstep(0.,.035,u);if(dry<near*.9-.2){discard;}
 let face=abs(dot(i.n,frame.sun));
 let lip=pencil(u*128.,(1.-abs(s))/max(.001,fwidth(s)),distance(i.w,frame.eye),seed,.94);
 return mix(gouache(ribbonBlack(face),face,i.w),GRAPHITE,lip);
}
@fragment fn ribbonInk(i:Band)->Sheet{return penned(i.w,i.n,vec4f(cloth(i),.42),false,1.,.86);}
@fragment fn echoBand(i:Band)->@location(0) vec4f{return vec4f(cloth(i),1.);}
