// the same brush for the air: wide strokes, all along, no pen
struct B{@builtin(position) at:vec4f,@location(0) q:vec2f,@location(1) @interpolate(flat) f:vec4f}
@vertex fn sweep(@location(0) place:vec4f,@location(1) form:vec4f,@builtin(vertex_index) v:u32)->B{
 let u=f32(v/2u)/5.-1.;let t=f32(v&1u)*2.-1.;let p=place.xy+vec2f(u*place.z,t*place.w*1.15+(form.x*u+form.y*(u*u-.33))*place.z);
 return B(vec4f(p.x*2.-1.,1.-p.y*2.,0.,1.),vec2f(u,t*1.15),form);
}
@fragment fn hair(i:B)->@location(0) vec4f{
 let seed=i.f.w*251.;let h=dice(vec2f(i.q.y*13.+seed,i.q.x*1.3+seed*.37));let rag=dice(vec2f(i.q.x*6.+seed,seed*3.)).rg-.5;
 let ends=smoothstep(-1.,-.93,i.q.x+(h.r-.5)*.14)*(1.-smoothstep(.55+.35*h.g,.62+.38*h.g,i.q.x));
 let k=ends*(1.-smoothstep(.90,1.,abs(i.q.y)+rag.x*.22))*smoothstep(.16,.34,h.b*.6+h.r*.4+.12);
 return vec4f(i.f.z+(h.b-.5)*.14,0.,0.,k*.88);
}
@group(0) @binding(2) var sweeps:texture_2d<f32>;
@vertex fn all(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32((i<<1u)&2u)*2.-1.,f32(i&2u)*2.-1.,0.,1.);}
@fragment fn bare()->@location(0) vec4f{return vec4f(0.,.5,.5,1.);}
@fragment fn keep(@builtin(position) p:vec4f)->@location(0) vec4f{return vec4f(textureLoad(sweeps,vec2i(p.xy),0).r);}
struct V{@builtin(position) at:vec4f,@location(0) q:vec2f,@location(1) y:f32,@location(2) @interpolate(flat) form:vec4f,@location(3) @interpolate(flat) face:vec4f,@location(4) x:f32}
@group(0) @binding(0) var grain:texture_2d<f32>;
@group(0) @binding(1) var again:sampler;
fn dice(p:vec2f)->vec4f{return textureSampleLevel(grain,again,p/256.,0.);}
// place: middle, half length, half width (radians). form: angle, floor, how angular, seed. face: side, up, bend, strength
@vertex fn lay(@location(0) place:vec4f,@location(1) form:vec4f,@location(2) face:vec4f,@builtin(vertex_index) v:u32,@builtin(instance_index) n:u32)->V{
 let j=v%22u;let u=f32(j/2u)/5.-1.;let t=f32(j&1u)*2.-1.;let l=vec2f(u*place.z*1.15,(t*place.w*1.15+face.z*(u*u-.33)*place.z));
 let c=cos(form.x);let d=sin(form.x);var p=place.xy+vec2f(c*l.x-d*l.y,d*l.x+c*l.y);
 if(v>=22u){p.x+=select(6.283185307179586,-6.283185307179586,place.x>3.141592653589793);}
 return V(vec4f(p.x/6.283185307179586*2.-1.,p.y/.85*2.-1.,0.,1.),vec2f(u,t)*1.15,p.y,form,face,p.x);
}
fn body(i:V)->f32{
 let seed=i.form.w*251.;let r=dice(vec2f(i.q.x*3.+seed,i.q.y*2.+seed*1.7)).rg-.5;let q=abs(i.q)+r*mix(.30,.06,i.form.z);
 let e=mix(2.4,9.,i.form.z);let d=pow(pow(max(q.x,0.),e*1.2)+pow(max(q.y,0.),e),1./e);
 return 1.-d;
}
fn above(i:V)->f32{let a=dice(vec2f(i.x*22.+i.form.w*37.,i.form.w*91.)).r-.5;let b=dice(vec2f(i.x*71.,i.form.w*53.)).g-.5;return i.y-i.form.y-a*.016-b*.007;}
@fragment fn mass(i:V)->@location(0) vec4f{let a=smoothstep(0.,.42,body(i))*smoothstep(-.005,.009,above(i))*min(1.,i.face.w);return vec4f(a,0.,0.,a);}
@fragment fn tone(i:V)->@location(0) vec4f{return vec4f(0.,i.face.xy,smoothstep(.02,.02+.16,body(i))*.94*select(1.,smoothstep(-.70,.45,i.q.y+(dice(vec2f(i.x*47.+i.form.w*91.,i.form.w*77.)).r-.5)*.9),i.face.w>1.5));}
