// The rope of the hook, a band that always faces the eye (lab/hook/thumb.js).
struct V{@builtin(position) p:vec4f,@location(0) c:vec4f,@location(1) s:f32} @group(0) @binding(0) var<uniform> vp:mat4x4f;
@vertex fn line(@location(0) p:vec3f,@location(1) s:f32,@location(2) c:vec4f)->V{var clip=vp*vec4f(p,1.);
 // Keep the chalk above the roof, with no second program or depth write.
 if(c.a==2.){clip.z=0.;}
 return V(clip,c,s);}
@fragment fn ink(i:V)->@location(0) vec4f{let w=fwidth(i.s);let a=clamp((1.-abs(i.s))/max(w,.0001),0.,1.);let rim=smoothstep(.62-w,.62+w,i.s);let c=mix(i.c.rgb,vec3f(.96,.9,.8),rim*.85*step(i.c.a,1.));return vec4f(c*a,a);}
