fn dye(k:u32)->vec3f{
 switch k&7u{case 0u:{return vec3f(.045,.032,.072);}case 1u:{return vec3f(1.,.958,.852);}case 2u:{return vec3f(1.,.235,.066);}case 3u:{return vec3f(.56,.062,.075);}case 4u:{return vec3f(.40,.30,.50);}case 5u:{return vec3f(1.,.70,.28);}case 6u:{return vec3f(1.,1.,.985);}default:{return vec3f(.17,.10,.20);}}
}
// Codes 8 and 9 are its owner's own colour and the dark of it; nobody's is an enemy's red and wine.
fn owned(k:u32,own:f32)->vec3f{
 if(k<8u){return dye(k);}
 if(own<=0.){return dye(k-6u);}
 let c=unpack4x8unorm(u32(own)).zyx;return select(c*vec3f(.50,.44,.54)+vec3f(.02,.0,.03),c,k==8u);
}
struct Mark{@builtin(position) clip:vec4f,@location(0) uv:vec2f,@location(1) wear:vec2f,@location(2) @interpolate(flat) k:vec4f}
@vertex fn mark(@location(0) p:vec4f,@location(1) uv:vec2f,@location(2) wear:vec2f,@location(3) k:vec4f)->Mark{
 if(p.w< -5.){return Mark(vec4f(p.xy,0.,1.),uv,wear,k);} // on the glass
 let e=frame.eye.xyz-p.xyz;let d=length(e);
 let q=p.xyz+e/d*min(p.w,d*.6);
 // lifted towards the eye in depth alone: it stays where it is in the picture
 var c=frame.viewProj*vec4f(p.xyz,1.);let l=frame.viewProj*vec4f(q,1.);c.z=l.z/l.w*c.w;
 return Mark(c,uv,wear,k);
}
fn cut(a:f32,b:f32,x:f32,w:f32)->f32{return smoothstep(a-w,a+w,x)*(1.-smoothstep(b-w,b+w,x));}
@fragment fn markInk(i:Mark)->@location(0) vec4f{
 let code=u32(i.k.x);let kind=code&7u;let c1=owned((code>>3u)&15u,i.k.w);let c2=owned((code>>7u)&15u,i.k.w);let seed=i.k.y;
 let u=i.uv.x;let v=i.uv.y;let wear=i.wear.x;
 let g=max(length(vec2f(dpdx(v),dpdy(v))),1e-5);
 let edge=(1.-abs(v))/g;                  // pixels to the drawn edge
 let dpr=frame.screen.z;
 let wob=noise4(vec2f(u*11.+seed*37.,sign(v)*9.+seed*13.));
 let fine=noise4(vec2f(u*34.+seed*17.,v*7.+seed*5.));
 if(kind==1u||kind==2u){                   // a cut of a blade: mine is paper with a red heel, his is ink with a lip in the colour of the warning
  let dry=noise4(vec2f(u*2.6+seed*31.,v*19.+seed*7.)).r*.62+noise4(vec2f(u*6.5+seed*11.,v*58.)).g*.38;
  let rake=wear+smoothstep(-.25,-1.05,v)*.60;
  if(dry<rake*1.22-.17){discard;}
  let y=v+(wob.r-.5)*.17+(fine.g-.5)*.07;let aa=g*1.1;let along=i.wear.y;
  var c:vec3f;
  if(kind==1u){
   let turn=mix(.95,-.20,smoothstep(.04,.80,along)); // the tail is red, the head is paper
   c=mix(c2,c1,smoothstep(turn-aa,turn+aa,y));
   c=mix(dye(0u),c,smoothstep(-.60-aa,-.60+aa,y+.55*(dry-.5)));
   let hair=cut(.40,.455,y+.06*(wob.b-.5),aa)*step(.40,fine.r)+cut(-.12,-.07,y,aa)*step(.52,wob.g);
   c=mix(c,dye(0u),clamp(hair,0.,1.)*.92);
  }else{
   c=mix(dye(0u),dye(7u),smoothstep(.52,.60,dry));
   c=mix(c,c1,cut(.28,2.,y+.30*(1.-along)*(dry-.6),aa));
   c=mix(c,dye(0u),cut(.52,.57,y,aa)*step(.45,fine.r));
  }
  let nib=dpr*i.k.z*(.55+1.0*wob.b);
  c=mix(dye(0u),c,select(1.,smoothstep(nib-.7,nib+.7,edge),v>0.));
  return vec4f(c,1.);
 }
 if(kind==3u){                             // a dry brush pulled fast: no outline, it splits into hairs
  let dry=noise4(vec2f(u*2.1+seed*31.,v*9.+seed*7.)).r*.55+noise4(vec2f(u*4.7+seed*11.,v*31.)).g*.45;
  if(dry<wear*1.25-.12+.30*smoothstep(.45,1.,abs(v))){discard;}
  let core=smoothstep(.50,.53,dry+.22*(v+.1));
  return vec4f(mix(c1,c2,core),clamp(edge+.4,0.,1.));
 }
 if(kind==4u){                             // a shade on the ground: the street shows through it; its rim is torn, inwards only
  let q=max(abs(u),abs(v));let along=select(u,v,abs(u)>abs(v));
  let hem=noise4(vec2f(along*2.6+seed*5.,select(.2,.7,abs(u)>abs(v))+seed)).r;let tooth=abs(fract(along*4.5+hem*1.6)-.5)*2.;
  if(q>1.-.10*tooth*(.3+hem)){discard;}
  let n=noise4(vec2f(u*1.3+seed*7.,v*1.9+seed*3.)).r*.6+noise4(vec2f(u*5.,v*17.)).g*.4;
  if(n<wear*1.15-.1){discard;}
  return vec4f(vec3f(.032,.030,.038),.62);
 }
 if(kind==5u){                             // a plain pen line
  if(fine.r*.5+wob.r*.5<wear*1.2-.12){discard;}
  return vec4f(c1,clamp(edge+.5,0.,1.));
 }
 // High bit of the slash: the hood's black, split by bone and one red hair.
 if((code&2048u)!=0u){
  let t=i.wear.y;
  let rake=noise4(vec2f(u*2.7+seed*31.,v*22.+seed*7.)).r;
  let y=v+.11*(wob.r-.5)+.07*(fine.b-.5);
  let split=.42*smoothstep(.42,1.,abs(y))+.55*smoothstep(.66,1.,t);
  let splitEnd=abs(y+.37-.12*t+.045*(fine.g-.5));
  if(splitEnd<.052*smoothstep(.46,.79,t)||abs(y-.58+.18*t)<.04*smoothstep(.48,.84,t)){discard;}
  if(rake*.74+fine.g*.26<split+wear-.12){discard;}
  let aa=min(.14,g*.8);
  let bone=.28*(1.-smoothstep(.61,.96,t))*(1.-wear);
  let edgeInk=ribbonBlack(smoothstep(.65,.72,rake));
  let slash=mix(edgeInk,c1,1.-smoothstep(bone-aa,bone+aa,abs(y-.15+.21*t)));
  let thread=cut(-.63,-.52,y+.18*t,aa)*smoothstep(.1,.4,t);
  return vec4f(mix(slash,c2,thread),clamp(edge+.5,0.,1.));
 }
 if(kind==7u){                             // a blow: ink torn along its length, the slit of the edge in it
  let t=i.wear.y;let hairs=noise4(vec2f(u*3.2+seed*31.,v*8.+seed*7.)).r*.55+noise4(vec2f(u*9.+seed*11.,v*23.)).g*.45;
  let torn=.30*smoothstep(.55,1.,abs(v))+.62*smoothstep(.62,1.,t)*(.35+.65*abs(v))+.35*(1.-smoothstep(0.,.16,t));
  if(hairs<torn+wear*1.1-.06){discard;}
  let y=v+(wob.r-.5)*.22;let slit=.46*smoothstep(.02,.35,t)*(1.-smoothstep(.55,.93,t))*(1.-wear);
  return vec4f(mix(c2,c1,smoothstep(-g,g,slit-abs(y))),1.);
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
  let a=smoothstep(-.5*aa,.5*aa,d)*step(abs(v),.97);if(a<.02){discard;}
  return vec4f(select(c1,c2,q>.60),a);
 }
 // a piece with an edge: two flat tones, hatching where they meet, the outline of the street
 let n=(wob.g-.5)*.16;
 var c=mix(c1,c2,smoothstep(.0,.03,i.wear.y+n));
 let run=(i.clip.x*.62+i.clip.y)/(dpr*3.6);
 c=mix(c,dye(0u),(1.-smoothstep(.15,.30,abs(fract(run)-.5)))*cut(-.22,.0,i.wear.y+n,.04)*.75*select(0.,1.,((code>>3u)&15u)!=((code>>7u)&15u)));
 let nib=dpr*i.k.z*(.5+1.05*wob.r);
 c=mix(dye(0u),c,smoothstep(nib-.7,nib+.7,edge));
 if(fine.r*.5+wob.b*.5<wear*1.2-.12){discard;}
 return vec4f(c,1.);
}

// The figure itself in flat ink, with a warning rim or sinking into a pool.
struct Print{lit:vec4f,dark:vec4f,pull:vec4f,how:vec4f} // how: kind, amount, seed, width
@group(1) @binding(0) var<uniform> o:Print;
struct Skin{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) n:vec3f,@location(2) a:vec2f}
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
 var p=stand(p0);var a=0.;
 var c=frame.viewProj*vec4f(p,1.);let e=frame.eye.xyz-p;let l=frame.viewProj*vec4f(p+normalize(e)*o.how.w,1.);c.z=l.z/l.w*c.w;
 return Skin(c,p,n.xyz,vec2f(a,p0.y));
}
@fragment fn flatInk(i:Skin)->@location(0) vec4f{
 let n=normalize(i.n);let v=normalize(frame.eye.xyz-i.w);let dpr=frame.screen.z;
 if(o.how.x==2.){ // ink creeps over it from below
  let q=noise4(vec2f((i.w.x+i.w.z)*8.,i.w.y*4.)).r*.65+noise4(vec2f((i.w.x-i.w.z)*27.,i.w.y*13.)).g*.35;
  if(q+(i.w.y-o.pull.y)*.16>o.how.y*1.45){discard;}
  return vec4f(dye(0u),1.);
 }
 if(o.how.x==3.){let r=smoothstep(.55,.62,noise4(i.w.xz*9.).r+.2*n.y);return vec4f(mix(dye(0u),dye(7u),r),1.);}
 if(o.how.x==5.){if(o.pull.w>0.&&distance(i.w,o.pull.xyz)>o.pull.w*(.62+.75*noise4(i.w.xy*11.+i.w.z*7.+o.how.z*31.).r)){discard;}let k=dot(n,normalize(frame.sun.xyz+v*.9))+.30*(noise4(i.w.xy*17.+i.w.z*9.).r-.5);return vec4f(mix(o.dark.rgb,o.lit.rgb,smoothstep(-.12,-.09,k)),1.);}
 // one picture in changed colours, all of him or round the wound
 if(o.pull.w>0.&&distance(i.w,o.pull.xyz)>o.pull.w*(.62+.75*noise4(i.w.xy*11.+i.w.z*7.+o.how.z*31.).r)){discard;}
 let nl=dot(n,normalize(frame.sun.xyz+v*.55))+.35*(noise4(i.w.xy*17.+i.w.z*9.).r-.5);
 let run=(i.clip.x*.6+i.clip.y)/(dpr*3.8);let h=1.-smoothstep(.16,.32,abs(fract(run)-.5));
 let t=smoothstep(.30,.33,nl);let half_=smoothstep(.02,.05,nl);
 return vec4f(mix(mix(o.dark.rgb,mix(o.lit.rgb,o.dark.rgb,h),half_),o.lit.rgb,t),1.);
}
@vertex fn rim(@location(0) p0:vec3f,@location(1) n:vec4f,@location(2) h:vec4f)->Skin{
 let p=stand(p0);let P=frame.viewProj*vec4f(p,1.);let Q=frame.viewProj*vec4f(p+h.xyz*.02,1.);
 let s=(Q.xy*P.w-P.xy*Q.w)*frame.screen.xy;let d=distance(frame.eye.xyz,p);
 let j=noise4(vec2f(p.y*9.+o.how.z*31.,(p.x+p.z)*6.)).r;
 let w=o.how.w*frame.screen.z*clamp(4.6/d,.55,1.3)*(.55+.95*j)*max(h.w,.6)*select(1.,.25+2.6*smoothstep(.52,.62,noise4(vec2f(p.y*23.+o.how.z*31.,(p.x-p.z)*19.)).g),o.how.x==4.);
 return Skin(P+vec4f(s/max(length(s),1e-5)*w*2./frame.screen.xy*P.w,.0004*P.w,0.),p,n.xyz,vec2f(j,p0.y));
}
@fragment fn rimInk(i:Skin)->@location(0) vec4f{
 if(noise4(vec2f(i.w.y*15.+o.how.z*31.,(i.w.x+i.w.z)*11.)).g<o.how.y){discard;}
 return vec4f(o.lit.rgb,1.);
}
