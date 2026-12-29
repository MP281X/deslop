// what happened, written once into the field: every cell gets the moment it falls, so the picture needs no work later and all friends see the same
struct Deed { at:vec4f, how:vec4f, box:vec4i, now:vec4f } // at: x z, way x z; how: kind (0 a tread, 2 a fall, 3 a cut), half width, length, metres a second; box: first cell, cells; now: when, now, strength, bare
struct Cell { at:f32, how:u32 }
@group(0) @binding(0) var<uniform> D:Deed;
@group(0) @binding(1) var<storage,read_write> trod:array<Cell>;
const N=1024; const CELL=.15;
fn hash(p:vec2f)->f32{var q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
fn soft(p:vec2f)->f32{let i=floor(p);let f=fract(p);let u=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2f(1,0)),u.x),mix(hash(i+vec2f(0,1)),hash(i+vec2f(1,1)),u.x),u.y);}
fn stands(c:Cell,now:f32)->f32{if(c.how==0u){return 0.;}let u=unpack4x8unorm(c.how);let age=now-c.at;if(age<0.){return u.z;}let life=mix(60.,900.,max(u.w*3.,smoothstep(.55,.9,u.y)));return u.y*(1.-smoothstep(.6,1.,age/life));}
@compute @workgroup_size(8,8) fn lay(@builtin(global_invocation_id) id:vec3u){
 let i=D.box.xy+vec2i(id.xy);if(any(i<vec2i(0))||any(i>=vec2i(N))||any(vec2i(id.xy)>=D.box.zw)){return;}
 let p=(vec2f(i-N/2)+.5)*CELL;let v=p-D.at.xy;let f=D.at.zw;let along=dot(v,f);let off=dot(v,vec2f(f.y,-f.x));
 var to=0.;var way=f;var when=D.now.x;var bare=0.;let rag=(soft(p*1.7)-.5)*.55+(soft(p*5.3)-.5)*.35;
 if(D.how.x==3.){
  let half=D.how.y*smoothstep(-.4,.9,along)*(1.-.4*smoothstep(D.how.z*.6,D.how.z,along));let u=abs(off)/max(half,.01);
  let tongue=soft(vec2f(off*5.5+40.,along*.45))-.5;let end=D.how.z+.3*rag+tongue*.9;let side=.93+tongue*.42+rag*.16;let rim=max(u/side,1.+(along-end)*.9);
  if(along<-.2+tongue*.7||rim>1.42){return;}
  to=.86-.25*u;way=normalize(f+vec2f(f.y,-f.x)*sign(off)*select(u*u*.75,-.9,rim>1.));when+=(max(along,0.)+.7*u*u)/D.how.w;
  if(rim>1.){to=mix(.62,.12,smoothstep(1.,1.42,rim))*mix(.5,1.2,hash(vec2f(i)));}
 }else if(D.how.x==2.){
  let r=length(v)/D.how.y;if(r>1.+rag*.35){return;}
  to=mix(1.,.82,r);way=normalize(v+f*.02+vec2f(.0001));when+=r*D.how.y/14.;bare=1.-smoothstep(.32+rag*.2,.72+rag*.2,r);
 }else{let r=length(v-f*clamp(along,0.,D.how.z))/D.how.y;if(r>1.+rag*.4){return;}to=D.now.z*(1.-.4*r);way=normalize(f+v*.35);}
 let j=i.y*N+i.x;let old=trod[j];let was=stands(old,D.now.y);let u=unpack4x8unorm(old.how);
 if((D.how.x==0.||to<.7)&&was>to){return;} // a step does not lift what a blow has laid
 bare=max(bare,select(0.,u.w,was>.3));
 trod[j]=Cell(when,pack4x8unorm(vec4f(fract(atan2(way.x,way.y)/6.2831853+1.),to,was,bare))|1u);
}
