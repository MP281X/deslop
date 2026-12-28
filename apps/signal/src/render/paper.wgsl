struct Stroke{@location(0) place:vec4f,@location(1) form:vec4f,@location(2) paint:vec4f}
struct V{@builtin(position) at:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) form:vec4f,@location(2) @interpolate(flat) paint:vec4f,@location(3) @interpolate(flat) shape:f32}
@group(0) @binding(0) var grain:texture_2d<f32>;
@group(0) @binding(1) var again:sampler;
fn dice(p:vec2f)->vec4f{return textureSampleLevel(grain,again,p/256.,0.);}
// place: middle, half length, half width. form: angle, bend, how dry, seed. paint: tone, hue, how strong, 1 = a flat blunt slab (a brick)
@vertex fn lay(s:Stroke,@builtin(vertex_index) v:u32)->V{
 let j=v;let u=f32(j/2u)/5.-1.;let t=(f32(j&1u)*2.-1.)*1.12;
 let bend=s.form.y*(u*u-.33);let l=vec2f(u*s.place.z*1.06,t*s.place.w+bend*s.place.z);
 let c=cos(s.form.x);let d=sin(s.form.x);
 let p=s.place.xy+vec2f(c*l.x-d*l.y,d*l.x+c*l.y);
 return V(vec4f(p.x*2.-1.,1.-p.y*2.,0.,1.),vec2f(u*1.06,t),s.form,s.paint,s.place.z/s.place.w);
}
@fragment fn load(i:V)->@location(0) vec4f{
 let seed=i.form.w*251.;let dry=i.form.z;let hair=dice(vec2f(i.q.y*(9.+dry*22.)+seed,i.q.x*.8+seed*.37));
 let rag=dice(vec2f(i.q.x*5.+seed,seed*3.)).rg-.5;let rag2=dice(vec2f(i.q.y*4.+seed*2.,seed)).rg-.5;
 if(i.paint.w>1.5){ // a wash: no edge anywhere, or (3) the faint rim where the water stopped
  let d=length(i.q)+(dice(i.q*3.1+seed).r-.5)*.55+(dice(i.q*9.+seed).g-.5)*.16;let k=select((1.-smoothstep(.15,1.,d)),(1.-smoothstep(.84,.96,d))*(.45+.55*smoothstep(.5,.86,d)),i.paint.w>2.5);
  return vec4f(i.paint.x+(dice(i.at.xy*.4923077).b-.5)*.05,i.paint.y,0.,select(k,1.,i.paint.w>3.5)*i.paint.z);
 }
 if(i.paint.w>0.){ // one stone: worn corners, a wavering edge, a little broken inside
  let e=vec2f((1.-abs(i.q.x)+rag2.x*.05)*i.shape,1.-abs(i.q.y)+rag.y*.22);
  let r=.30;let k=max(vec2f(r)-e,vec2f(0.));let edge=r-length(k);
  let cover=smoothstep(-.02,.10,edge)*i.paint.z;
  return vec4f(i.paint.x+(hair.b-.5)*.10+(hair.r-.5)*.10,i.paint.y,0.,cover);
 }
 let front=smoothstep(-1.,-.965,i.q.x+rag.x*.05+(hair.r-.5)*.05);
 let away=smoothstep(.1,1.,i.q.x);let gone=smoothstep(away*1.25-.22,away*1.25-.05,hair.r+.05);
 let across=1.-smoothstep(.93,1.,abs(i.q.y)+rag.y*.16+.05*hair.g);
 let skip=smoothstep(dry*.62-.10,dry*.62+.06,hair.g*.7+.3*dice(vec2f(i.q.y*40.+seed,i.q.x*6.)).b);
 let cover=front*gone*across*skip*i.paint.z;
 let ridge=smoothstep(.62,.93,abs(i.q.y))*.05;
 return vec4f(i.paint.x+(hair.b-.5)*(.05+.20*dry)+ridge,i.paint.y,0.,cover);
}
@fragment fn ink(i:V)->@location(0) vec4f{
 let seed=i.form.w*251.;let press=dice(vec2f(i.q.x*3.1+seed,seed)).rg;
 let w=(.24+.76*press.r)*smoothstep(1.,.62,abs(i.q.x));
 let d=abs(i.q.y+(press.g-.5)*.5);let broken=smoothstep(i.form.z-.08,i.form.z+.05,dice(vec2f(i.q.x*7.+seed,seed*2.)).b);
 let k=(1.-smoothstep(w*.72,w*.95+.05,d))*broken*i.paint.z;
 return vec4f(i.paint.x,i.paint.y,0.,k);
}
