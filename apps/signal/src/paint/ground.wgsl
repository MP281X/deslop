struct Slot{how:vec4f,size:vec4f} // kind, age 0 to 1, seed, how far it has grown; half length, half width, strength
@group(1) @binding(0) var<uniform> slots:array<Slot,24>;
struct Decal{@builtin(position) clip:vec4f,@location(0) q:vec2f,@location(1) w:vec3f,@location(2) @interpolate(flat) how:vec4f,@location(3) @interpolate(flat) size:vec4f}
@vertex fn decal(@builtin(vertex_index) i:u32,@location(0) p:vec3f,@location(1) q:vec2f)->Decal{
 let s=slots[i/720u];if(s.how.y>=1.){return Decal(vec4f(2.,2.,2.,1.),q,p,s.how,s.size);}
 let e=frame.eye.xyz-p;let d=length(e);var c=frame.viewProj*vec4f(p,1.);let l=frame.viewProj*vec4f(p+e/d*(.008+.0014*d+min(.06,.006*d/max(.2,e.y))),1.);c.z=l.z/l.w*c.w;
 return Decal(c,q,p,s.how,s.size);
}
fn h1(x:f32)->f32{return fract(sin(x*127.1)*43758.5453);}
// a: how much of what lies there stays, so its grain and light come through; rgb: what is laid over it, in the light of the place
@fragment fn pressed(i:Decal)->@location(0) vec4f{
 let m=i.q*i.size.xy;let kind=u32(i.how.x);let seed=i.how.z;let grow=i.how.w;let age=i.how.y; // metres in the mark's own plane
 let px=max(length(fwidth(m)),1e-4);
 let grain=noise4((i.w.xz+i.w.yy*vec2f(1.,.7))*3.1).r;let fine=noise4((i.w.xz+i.w.yy*vec2f(1.,.7))*13.+seed*7.);
 let worn=smoothstep(.55,1.,age);
 var a=0.;var lip=0.; // ink, and the pale torn rim
 if(kind==7u){ // where the point of his sword is dragged: a hair of his light that cools to a scratch
  let y=m.y+(noise4(vec2f((i.size.w+m.x)*5.,3.)).r-.5)*.02;let w=.016*(.5+.9*fine.r)*(1.-.5*age);let on=smoothstep(-px,px,w-abs(y));let rim=smoothstep(-px,px,w+.012-abs(y))*(1.-on);if(on+rim<.01){discard;}
  let hot=1.-smoothstep(.10,.55,age);let hold=1.-smoothstep(.7,1.,age);let paint=coreWipe(i.w);
  let glow=mix(vec3f(1.,.958,.852),mix(vec3f(.12,.50,.95),vec3f(.80,.97,1.),smoothstep(.5,1.,hot)),paint);
  return vec4f(glow*on*hot,1.-(on*max(hot,.8)+rim*.5)*hold);
 }
 if(kind==6u){ // a light runs over the ground ahead of him: how.w is how far it has come, size.w where this piece of its way begins, both in metres; age: his run
  let s=i.size.w+m.x+i.size.x;let back=grow-s;if(back<-.75||grow<=0.){discard;}
  let torn=(fine.r-.5)*.16+(grain-.5)*.10;let across=abs(m.y)/i.size.y;
  let head=1.-length(vec2f(select(back*.55,back*1.35,back<0.),m.y*2.1))+torn; // the pool in front
  let bars=abs(fract(i.q.y*2.5)-.5)*2.; // behind it what falls through the bars, three stripes that thin out until he is there
  let thin=mix(.60,.30,smoothstep(0.,1.,age))+.10*smoothstep(0.,2.5,back);
  let trail=min((bars-1.+thin)*.5,(1.-across)*.5)+torn*.55-select(1.,0.,back>-.05);
  let e=max(head-.34,trail);let soft=max(px*1.4,.012);
  let on=smoothstep(-soft,soft,e);let rim=smoothstep(-soft,soft,e+.055)*(1.-on);if(on+rim<.01){discard;}
  let gone=1.-smoothstep(.86,1.,age);let hot=smoothstep(.10,.30,head-.34);
  let day=1.-frame.mode.z;let paint=coreWipe(i.w);
  let blue=mix(vec3f(.16,.56,.98),vec3f(.80,.97,1.),max(hot,.35*smoothstep(.05,.2,e)))*(.86+.28*grain);
  let c=mix(vec3f(1.,.958,.852),blue,paint);
  let cover=on*mix(.78,.96,hot)*gone;let dark=rim*mix(.30,.62,day)*gone;
  return vec4f(c*cover,1.-cover-dark);
 }
 if(kind==0u){ // ink thrown: tongues the way of the edge, drops before them
  let u=i.q.x*.5+.5;let open=.16+.84*u;let t=i.q.y/open*4.+(fine.r-.5)*.5;let c=floor(t);let f=fract(t)-.5;let h=h1(c+seed*91.);let g=h1(c*3.7+seed*17.);
  let len=(.30+.62*h)*(1.-.35*abs(i.q.y));let x=u-.04;let head=.36*sqrt(max(0.,1.-pow((x-len*.86)/(.10+.08*g),2.)));let neck=(.30-.24*clamp(x/len,0.,1.))*step(x,len)*step(0.,x);
  let far=len+.10+.16*g;let drop=.20*sqrt(max(0.,1.-pow((x-far)/(.03+.03*h),2.)));
  let cell=2.*i.size.y*open/8.;a=smoothstep(-px,px,(max(max(head,neck),drop)-abs(f))*cell)*step(abs(i.q.y),.96);
 }else if(kind==1u){ // a few thin cracks, thickest where the blow fell
  let now=i.size.w>0.;let r=length(m);let L=i.size.x;let th=atan2(m.y,m.x)+(noise4(vec2f(r*3.+seed*9.,seed*5.)).r-.5)*select(1.1,.5,now);let n=select(5.,8.,now);let t=(th/6.2831853+.5)*n+seed;let c=floor(t);let f=fract(t)-.5+(h1(c+seed*31.)-.5)*.5+(noise4(vec2f(r*8.,c*3.+seed)).g-.5)*.34;
  let len=L*(select(.45,.60,now)+select(.5,.36,now)*h1(c*5.+seed*13.))*grow;let wide=select(.013,.15,now)*(1.-r/len);let d=abs(f)*r*6.2831853/n;
  if(now&&age<.72){ // his stance is gone, strike now: the ground under him stands open, paper in ink, as long as he does
   let shut=smoothstep(.5,.72,age)*.13;let edge=wide-d-shut+(fine.g-.5)*.03;let ink=smoothstep(-px,px,edge)*step(r,len);let hot=smoothstep(-px,px,edge-.024);if(ink<.01){discard;}
   return vec4f(mix(vec3f(.03,.02,.05),vec3f(1.,.958,.852),hot)*ink,1.-ink);
  }
  a=smoothstep(-px,px,wide-d)*step(r,len);lip=smoothstep(-px,px,wide+.006-d)*step(r,len)*(1.-a);
  let core=smoothstep(-px,px,.055*(.6+.9*fine.r)-r);a=max(a,core*.85);
 }else if(kind==2u){ // a sole dragged over stone
  let v=i.q.y*2.;let hairs=noise4(vec2f(m.x*1.6+seed*7.,m.y*70.)).g*.6+grain*.5;let ends=abs(i.q.x);
  a=smoothstep(.50,.56,hairs-.45*ends*ends-.25*smoothstep(.6,1.,abs(i.q.y)))*.8;
 }else if(kind==3u){ // the edge has scraped: one gouge with a pale torn flank, a hair beside it
  let along=i.q.x;let y=m.y-i.size.w*(1.-along*along)+(noise4(vec2f(m.x*5.+seed*9.,seed)).r-.5)*.02;let w=.013*pow(max(0.,1.-pow(abs(along),2.4)),.7)*(.55+.9*fine.r);
  let hop=abs(fract(m.x/.062+(fine.g-.5)*.9+seed)-.5)*2.;let g=w*1.15*mix(.10,1.,smoothstep(.12,.42,hop));lip=smoothstep(-px,px,g-abs(y));a=smoothstep(-px,px,g*.9-abs(y+.020))*(1.-lip);
  let w2=.004*(1.-abs(along+.2)*1.5);lip=max(lip,smoothstep(-px,px,w2-abs(y+.052)));
 }else if(kind==4u){ // pressed away: a torn ring that runs outward
  let r=length(i.q)/max(grow,.05);let w=.10*(1.-age);let n=noise4(vec2f(atan2(i.q.y,i.q.x)*2.2+seed*9.,seed*3.)).r;
  lip=smoothstep(0.,.03,w*(.4+n)-abs(r-.88))*step(.36+.4*age,n);a=0.;
 }else{ // the pool he sinks into
  let r=length(i.q)/max(grow,.02);let n=noise4(i.w.xz*2.6+seed).r*.5;a=smoothstep(-.02,.02,.62+n*.7-r);
 }
 // it goes as it dries: first where the grain is high
 let hold=smoothstep(worn*1.1-.12,worn*1.1,grain*.6+fine.g*.4);a*=hold*i.size.z;lip*=hold*i.size.z;
 a*=.86+.14*smoothstep(.35,.5,grain);
 if(a+lip<.01){discard;}
 let light=(frame.shade.rgb*.7+frame.key.rgb*.35)*(1.-.55*frame.mode.z)*(.72+.56*grain);
 if(kind==3u){let hot=1.-smoothstep(.05,.09,age);return vec4f(mix(max(light,vec3f(.21))*vec3f(1.,.95,.88)*(.7+.5*fine.r),vec3f(1.,.93,.78),hot)*lip,1.-.95*lip-.8*a);} // bare metal, bright while it is fresh
 let wet=select(vec3f(.045,.036,.06),vec3f(.20,.028,.036),kind==0u);
 return vec4f(light*(wet*a+vec3f(.62,.56,.50)*lip*1.15),1.-.90*a-.35*lip);
}
