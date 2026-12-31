// The rope of the hook: bands that always face the eye. Black ink with a torn edge, its owner's colour in a broken line along one side.
struct V{@builtin(position) p:vec4f,@location(0) c:vec4f,@location(1) s:f32} @group(0) @binding(0) var<uniform> vp:mat4x4f;
@vertex fn line(@location(0) p:vec3f,@location(1) s:f32,@location(2) c:vec4f)->V{return V(vp*vec4f(p,1.),c,s);}
fn rough(x:f32)->f32{let k=floor(x);let f=smoothstep(0.,1.,x-k);return mix(fract(sin(k*91.7)*4375.5),fract(sin((k+1.)*91.7)*4375.5),f);}
@fragment fn ink(i:V)->@location(0) vec4f{let w=max(fwidth(i.s),.0001);let along=i.c.a*140.;let torn=.5*i.c.a*rough(along+sign(i.s)*17.);let a=clamp((1.-torn-abs(i.s))/w,0.,1.);
 let rim=smoothstep(.42-w,.42+w,i.s)*smoothstep(.42,.58,rough(along*.37+5.));return vec4f(mix(pigment(BLACK),i.c.rgb,.8*rim)*a,a);}
