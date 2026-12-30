// The rope of the hook: bands that always face the eye. Black ink, its owner's colour along one edge, embers running through.
struct V{@builtin(position) p:vec4f,@location(0) c:vec4f,@location(1) s:f32} @group(0) @binding(0) var<uniform> vp:mat4x4f;
@vertex fn line(@location(0) p:vec3f,@location(1) s:f32,@location(2) c:vec4f)->V{return V(vp*vec4f(p,1.),c,s);}
@fragment fn ink(i:V)->@location(0) vec4f{let w=fwidth(i.s);let a=clamp((1.-abs(i.s))/max(w,.0001),0.,1.);let rim=smoothstep(.3-w,.3+w,i.s);let hot=smoothstep(.35,.8,i.c.a)*(1.-smoothstep(.35,.95,abs(i.s)));let c=mix(mix(pigment(BLACK),i.c.rgb,rim),pigment(RED),hot);return vec4f(c*a,a);}
