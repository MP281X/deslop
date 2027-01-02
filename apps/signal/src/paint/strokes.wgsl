// Local runs, in metres. Reject under-sampled strokes rather than aliasing
// a distant bank into a repeating screen pattern.
fn scumble(q:vec2f,d:f32,dark:f32)->f32{
 let field=noise4(q*1.65);
 let bend=.024*(field.g-.5)+.013*sin(q.x*4.+q.y*.57);
 let p=vec2f(dot(q,vec2f(.8,.6)),dot(q,vec2f(-.6,.8))+bend);
 let lanes=p.y/.083;
 let pitch=max(.0001,length(vec2f(dpdx(lanes),dpdy(lanes))));
 let rhythm=noise4(vec2f(floor(lanes)*9.34+.5,17.5));
 let along=p.x+rhythm.r*2.;
 let run=fract(along*(1.09+.75*rhythm.a))-.5;
 // Place the point and its pressure on the surface, even on a grazing
 // board. Only the antialiasing footprint depends on the view.
 let h=hand(along*94.,rhythm.b,d);
 let across=fract(lanes)-.5+.35*(rhythm.g-.5)+run*(rhythm.b-.5)*.37;
 let scale=scaleAt(d);
 let gap=abs(across-.052*h.drift/scale)-(.09+.033*dark)*h.width/scale;
 let line=saturate(.5-gap/pitch)*(1.-smoothstep(.21,.46,pitch));
 let cluster=smoothstep(.49,.81,dark+.81*(field.r-.5));
 let lift=1.-smoothstep(.33,.51,abs(run)+.11*(rhythm.a-.5));
 // Hand off to wider, world-anchored runs before the fine nib aliases.
 let weight=strengthAt(d);
 let fine=line*mix(h.load,weight,.26*dark)*cluster*lift;
 let coarse=smoothstep(.12,.38,pitch);
 let bank=noise4(q*.062);
 let tone=smoothstep(.48,.98,dark+.36*(bank.r-.5));
 let bands=dot(q,vec2f(-.51,.86))+2.7*bank.g;
 let strokes=noise4(vec2f(dot(q,vec2f(.86,.51))*.85,floor(bands)*7.13));
 let graphite=smoothstep(.22,.74,strokes.r+.37*(bank.b-.5));
 let footprint=max(.0001,fwidth(bands));
 let broad=1.-smoothstep(.04,.10+min(.25,footprint),abs(fract(bands+.28*strokes.g)-.5));
 let ridge=1.-smoothstep(.022,.074+min(.18,footprint*.125),abs(fract(bands*.125+.19*bank.a)-.5));
 let marks=mix(broad*graphite,ridge*smoothstep(.32,.68,noise4(q*.16).b),smoothstep(.13,.41,footprint));
 let wash=mix(marks,.19,smoothstep(1.,3.,footprint));
 return fine+coarse*weight*tone*(.095+.59*wash);
}
@group(1) @binding(0) var<uniform> dyes:array<vec4f,8>;
// Codes 8 and 9 are its owner's own colour and the dark of it; nobody's is an enemy's red and wine.
fn owned(k:u32,own:f32)->vec3f{
 if(k<8u){return dyes[k].rgb;}
 if(own<=0.){return dyes[k-6u].rgb;}
 let c=ownerColour(u32(own));return select(c*vec3f(.50,.44,.54)+vec3f(.02,.0,.03),c,k==8u);
}
struct Mark{@builtin(position) clip:vec4f,@location(0) uv:vec2f,@location(1) wear:vec2f,@location(2) @interpolate(flat) k:vec4f}
@vertex fn mark(@location(0) p:vec4f,@location(1) uv:vec2f,@location(2) wear:vec2f,@location(3) k:vec4f)->Mark{
 if(p.w< -5.){return Mark(vec4f(p.xy,0.,1.),uv,wear,k);} // on the glass
 let e=frame.eye.xyz-p.xyz;let d=length(e);
 let q=p.xyz+e/d*min(p.w,d*.6);
 let c=depthLift(p.xyz,q);
 return Mark(c,uv,wear,k);
}
fn cut(a:f32,b:f32,x:f32,w:f32)->f32{return smoothstep(a-w,a+w,x)*(1.-smoothstep(b-w,b+w,x));}
@fragment fn markInk(i:Mark)->@location(0) vec4f{
 let code=u32(i.k.x);let kind=code&15u;let c1=owned((code>>4u)&15u,i.k.w);let c2=owned((code>>8u)&15u,i.k.w);let seed=i.k.y;
 let u=i.uv.x;let v=i.uv.y;let wear=i.wear.x;
 let g=max(length(vec2f(dpdx(v),dpdy(v))),1e-5);
 let edge=(1.-abs(v))/g;                  // pixels to the drawn edge
 let reach=1./max(.001,i.clip.w);
 let wob=noise4(vec2f(u*11.+seed*37.,sign(v)*9.+seed*13.));
 let fine=noise4(vec2f(u*34.+seed*17.,v*7.+seed*5.));
 // One continuous silhouette: wear fades the whole cut, never isolated pixels.
 if(kind==9u){
  let rim=abs(v)+.15*fine.r;
  let core=1.-smoothstep(.21,.91,rim*.68+u*.53+.16*wob.b);
  let dye=mix(c2,mix(c1,vec3f(1.,.94,.53),core),core);
  let fill=mix(GRAPHITE,mix(vec3f(.94),dye,frame.style),smoothstep(.04,1.3,edge));
  return vec4f(fill,saturate(edge+.3)*(1.-wear));
 }
 if(kind==1u||kind==2u){
  let t=i.wear.y;
  let y=v+hand(u*158.,seed,reach).drift*g;
  let aa=min(.24,g*.75);
  // On the paper it is only black, and his own colour at its heel.
  let black=mix(GRAPHITE,ribbonBlack(smoothstep(.65,.72,wob.b)),frame.style);
  let seam=.12-.32*t;
  let bone=cut(seam-.31,seam+.36,y,aa);
  let heel=cut(seam-.78,seam-.31,y,aa)*smoothstep(.05,.4,t);
  let lip=select(c2,c1,kind==2u);
  let core=select(mix(GRAPHITE,c1,frame.style),black,kind==2u);
  var colour=mix(black,core,bone);
  colour=mix(colour,lip,heel);
  // Loaded at the head, dry and split into hairs towards its tail; what is left dries all at once.
  let hairs=noise4(vec2f(u*2.6+seed*31.,v*6.+seed*7.)).r*.6+noise4(vec2f(u*7.+seed*11.,v*19.)).g*.4;
  let dried=1.05*wear+.62*smoothstep(.35,1.,1.-t)*(.45+.55*abs(v))+.16*abs(v);
  if(hairs<dried-.02){discard;}
  let opacity=clamp(edge+.5,0.,1.)*smoothstep(.48,1.35,1./g);
  let seamInk=pencil(u*158.,(v-seam+.31)/g,reach,seed,.89);
  return vec4f(mix(colour,GRAPHITE,seamInk*.6),opacity);
 }
 if(kind==3u){                             // a dry brush pulled fast: no outline, it splits into hairs
  let dry=noise4(vec2f(u*2.1+seed*31.,v*9.+seed*7.)).r*.55+noise4(vec2f(u*4.7+seed*11.,v*31.)).g*.45;
  if(dry<wear*1.25-.12+.30*smoothstep(.45,1.,abs(v))){discard;}
  let core=smoothstep(.50,.53,dry+.22*(v+.1));
  return vec4f(mix(c1,c2,core),saturate(edge+.4)*(.46+.54*hand(u*117.,seed,reach).load));
 }
 if(kind==4u){                             // a shade on the ground: the street shows through it; its rim is torn, inwards only
  let q=max(abs(u),abs(v));let along=select(u,v,abs(u)>abs(v));
  let hem=hand(along*104.,seed,reach);
  if(q>1.-.086*hem.width*hem.load){discard;}
  let n=noise4(vec2f(u*1.3+seed*7.,v*1.9+seed*3.)).r*.6+noise4(vec2f(u*5.,v*17.)).g*.4;
  if(n<wear*1.15-.1){discard;}
  return vec4f(vec3f(.032,.030,.038),.62);
 }
 if(kind==5u){
  let ink=pencil(u*134.,v/g,reach,seed,max(.65,.94/g));
  return vec4f(c1,ink*(1.-wear));
 }
 if(kind==7u){                             // a blow: ink torn along its length, the slit of the edge in it
  let t=i.wear.y;let hairs=noise4(vec2f(u*3.2+seed*31.,v*8.+seed*7.)).r*.55+noise4(vec2f(u*9.+seed*11.,v*23.)).g*.45;
  let torn=.30*smoothstep(.55,1.,abs(v))+.62*smoothstep(.62,1.,t)*(.35+.65*abs(v))+.35*(1.-smoothstep(0.,.16,t));
  if(hairs<torn+wear*1.1-.06){discard;}
  let y=v+hand(u*164.,seed,reach).drift*g;let slit=.46*smoothstep(.02,.35,t)*(1.-smoothstep(.55,.93,t))*(1.-wear);
  let split=pencil(u*164.,(slit-abs(y))/g,reach,seed,.86);
  return vec4f(mix(c2,c1,max(split,smoothstep(-g,g,slit-abs(y)))),1.);
 }
 if(kind==6u){                             // ink thrown off the edge: tongues that let go of the body, drops ahead of them
  let ratio=i.k.z;let open=.05+.95*pow(u,.85);let n=6.;
  let bent=(v/open)+(noise4(vec2f(u*4.+seed*9.,v*1.5+seed*13.)).r-.5)*.5;let t=(bent+.15*sin(bent*3.1+seed*20.))*n*.5;let c=floor(t);let f=fract(t)-.5;
  let h=fract(sin((c+seed*91.)*127.1)*43758.5);let q=fract(sin((c+seed*37.)*311.7)*23421.6);
  let len=(.20+.74*h*h)*(.62+.38*min(1.,wear*2.4))*(1.-.45*abs(v));let root=wear*(.55+.35*q)*len*1.25;
  let cell=2.*ratio*open/n;let tip=cell*.40/1.;                // the round end keeps its shape however the sheet is stretched
  let head=.40*sqrt(max(0.,1.-pow((u-len+tip)/tip,2.)))*step(len-tip,u);let neck=.36*pow(clamp((u-root)/max(.01,len-tip-root),0.,1.),1.4)*step(root,u)*step(u,len-tip);
  let far=len+.05+.13*q;let r=tip*.5;let drop=.20*sqrt(max(0.,1.-pow((u-far)/(r*1.7),2.)));
  let d=(max(max(head,neck),drop)-abs(f))+(fine.r-.5)*.10;let aa=max(fwidth(t),.001);
  let a=smoothstep(-.5*aa,.5*aa,d)*step(abs(v),.97)*step(abs(t),n*.5);if(a<.02){discard;}
  return vec4f(select(c1,c2,q>.60),a);
 }
 if(kind==8u){                             // a blow that runs over the ground: v from 0 to 1 is all that it strikes, above that its crest; u: round it in metres at its widest, tone: metres from its middle
  let claw=i.k.z>.5;let turns=u*select(.80,1.1,claw);let nth=floor(turns);let f=turns-nth;let a=max(fwidth(turns),.004);
  let h=fract(sin(nth*127.1+seed*91.)*43758.5);
  if(v>1.){
   // broken stone and water that stands up, or hooks that all lean one way
   let stone=(.40+.42*h+.22*(f-.5)*(h-.5)+.30*(fine.r-.5))*smoothstep(0.,.07+a,f)*(1.-smoothstep(.90-a,1.,f));
   let hook=(.58+.42*h)*select((1.-f)/.16,pow(f/.84,1.9),f<.84);
   let top=select(stone,hook,claw)*(.72+.28*wear)-(v-1.);
   let on=smoothstep(-g,g,top);let side=select(min(f,.90-f)/a,9.,claw);
   let lip=max(1.-smoothstep(1.4*g,3.2*g,top),1.-smoothstep(1.2,2.6,side));
   return vec4f(mix(mix(c2,c1,smoothstep(.02,.30,top)),GRAPHITE,lip*.85),on);
  }
  // The streaks lie on the ground and the blow runs over them.
  let q=select(vec2f(u*2.7,i.wear.y*.62),vec2f(u*.52,i.wear.y*4.9),claw)+seed*31.;
  let dry=noise4(q).r*.62+noise4(q*3.3+7.).g*.38;
  let body=smoothstep(-.06,.06,dry-mix(.70,.16,smoothstep(.05,.78+.3*(h-.5),v)));
  let head=smoothstep(-g,g,v-mix(.84,.50,wear)-.30*(dry-.5));
  let heel=smoothstep(-g,g,.045+.03*dry-v)*step(.35,dry);
  let edge=hand(u*121.,seed,reach);let lip=smoothstep(-g,g,v-1.+(2.6+edge.width)*g);
  // Ink runs through it where the ground gives.
  let vein=(1.-smoothstep(.02,.07,abs(noise4(q*1.7+53.).b-.5)))*smoothstep(.4,.7,noise4(q*.6+19.).a);
  return vec4f(mix(mix(c2,c1,max(head,smoothstep(.12,.5,v))),GRAPHITE,max(max(lip*.9,heel*.7),vein*.8)),max(max(head,body*.86),heel*.8));
 }
 // a piece with an edge: two flat tones, hatching where they meet, the outline of the street
 let n=(wob.g-.5)*.16;
 var c=mix(c1,c2,smoothstep(.0,.03,i.wear.y+n));
 let shade=cut(-.22,.0,i.wear.y+n,.04)*select(0.,1.,((code>>4u)&15u)!=((code>>8u)&15u));
 let hatch=scumble(i.uv*.53,reach,shade);
 let outline=pencil(u*147.,edge-.65,reach,seed,i.k.z);
 c=mix(c,GRAPHITE,max(outline,.73*hatch));
 if(fine.r*.5+wob.b*.5<wear*1.2-.12){discard;}
 return vec4f(c,1.);
}

// The figure itself in flat ink, with a warning rim or sinking into a pool.
struct Print{lit:vec4f,dark:vec4f,pull:vec4f,how:vec4f} // how: kind, amount, seed, width
@group(1) @binding(0) var<uniform> o:Print;
struct Skin{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f}
fn stand(p0:vec3f)->vec3f{
 var p=p0;
 if(o.how.x==3.){ // it sinks into its own pool
  let m=o.how.y;let n=noise4(vec2f(p.x*7.+o.how.z*9.,p.z*7.)).r;
  let k=smoothstep(0.,1.,clamp(m*1.5-.5*n,0.,1.));
  p.y=mix(p.y,o.pull.y+.015+.05*n,k);let c=o.pull.xz;p=vec3f(c.x+(p.x-c.x)*(1.+.55*k),p.y,c.y+(p.z-c.y)*(1.+.55*k));
 }
 return p;
}
@vertex fn flat_(@location(0) p0:vec3f,@location(1) n:vec4f)->Skin{
 let p=stand(p0);
 let c=depthLift(p,p+normalize(frame.eye.xyz-p)*o.how.w);
 return Skin(c,p,n.xyz);
}
@fragment fn flatInk(i:Skin)->@location(0) vec4f{
 let n=normalize(i.n);let v=normalize(frame.eye.xyz-i.w);
 if(o.how.x==2.){ // ink creeps over it from below
  let q=noise4(vec2f((i.w.x+i.w.z)*8.,i.w.y*4.)).r*.65+noise4(vec2f((i.w.x-i.w.z)*27.,i.w.y*13.)).g*.35;
  if(q+(i.w.y-o.pull.y)*.16>o.how.y*1.45){discard;}
  return vec4f(o.lit.rgb,1.);
 }
 if(o.how.x==3.){let r=smoothstep(.55,.62,noise4(i.w.xz*9.).r+.2*n.y);return vec4f(mix(o.lit.rgb,o.dark.rgb,r),1.);}
 // struck
 if(tornAway(i.w,o.how.y)){discard;}
 if(o.pull.w>0.&&distance(i.w,o.pull.xyz)>o.pull.w*(.62+.75*noise4(i.w.xy*11.+i.w.z*7.+o.how.z*31.).r)){discard;}
 let k=dot(n,normalize(frame.sun.xyz+v*.9))+.30*(noise4(i.w.xy*17.+i.w.z*9.).r-.5);
 let stroke=pencil(i.w.y*129.,(k+.11)/max(.001,fwidth(k)),distance(frame.eye.xyz,i.w),o.how.z,1.);
 return vec4f(mix(o.dark.rgb,o.lit.rgb,smoothstep(-.12,-.09,k)*(1.-stroke)),1.);
}
struct Rim{@builtin(position) clip:vec4f,@location(0) w:vec3f}
@vertex fn rim(@location(0) p0:vec3f,@location(2) h:vec4f)->Rim{
 let p=stand(p0);let P=frame.viewProj*vec4f(p,1.);let Q=frame.viewProj*vec4f(p+h.xyz*.02,1.);
 let s=(Q.xy*P.w-P.xy*Q.w)*frame.screen.xy;let d=distance(frame.eye.xyz,p);
 // Keep an unbroken warning core. The outer lip takes the same
 // pressure as every crease, not a second animated noise pattern.
 let stroke=hand((p.y+.39*p.x+.26*p.z)*93.,o.how.z,d);
 let w=o.how.w*max(.64,stroke.width)*max(h.w,.6);
 return Rim(P+vec4f(s/max(length(s),1e-5)*w*2./frame.screen.xy*P.w,.0004*P.w,0.),p);
}
@fragment fn rimInk(i:Rim)->@location(0) vec4f{
 if(tornAway(i.w,o.how.y)){discard;}
 // Bare paper round him keeps his lines off the other's, only where the page is ink.
 let bare=o.how.x>6.;
 if(bare&&frame.style>.5&&(whole()||lies(i.w)>=0.)){discard;}
 return vec4f(select(o.lit.rgb,PAPER,bare),1.);
}
