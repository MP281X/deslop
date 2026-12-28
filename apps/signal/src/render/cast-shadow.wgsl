// Exact WGSL shadow pass for cast meshes and ribbons (lab/cast/paint.wgsl.js).
@group(1) @binding(0) var<storage,read> bones:array<vec4f>;
@group(1) @binding(1) var<storage,read> bands:array<vec4f>;
struct Band{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) st:vec3f,@location(2) @interpolate(flat) id:u32,@location(3) n:vec3f}
fn bp(r:u32,i:i32)->vec4f{
 if(i<0){return 2.*bands[r*16u]-bands[r*16u+1u];}
 if(i>15){return 2.*bands[r*16u+15u]-bands[r*16u+14u];}
 return bands[r*16u+u32(i)];
}
fn band(vi:u32,r:u32,vp:mat4x4f,eye:vec3f,flat_:bool)->Band{
 let k=select(select(min(vi/2u,75u),((vi-200u)/2u)*5u,vi>=200u),((vi-300u)/2u)*15u,vi>=300u);let side=f32(vi&1u)*2.-1.;let seg=min(i32(k/5u),14);let t=f32(k)/5.-f32(seg);
 let a=bp(r,seg-1);let b=bp(r,seg);let c=bp(r,seg+1);let d=bp(r,seg+2);
 let p=.5*(2.*b+(c-a)*t+(2.*a-5.*b+4.*c-d)*t*t+(3.*b-a-3.*c+d)*t*t*t);
 let g=.5*((c-a)+2.*(2.*a-5.*b+4.*c-d)*t+3.*(3.*b-a-3.*c+d)*t*t);
 let T=normalize(g.xyz+vec3f(1e-6,0.,0.));let V=normalize(eye-p.xyz);
 var S=cross(T,V);let l=length(S);S/=max(l,.05);
 let u=(f32(seg)+t)/15.;let turn=u*3.6+f32(r%8u)*1.7;
 var X=normalize(cross(T,vec3f(.31,.9,.29)));let Y=cross(T,X);let face=X*cos(turn)+Y*sin(turn);
 let lean=abs(dot(face,S));
 let brush=1.+.16*sin(u*19.+f32(r%8u)*5.);
 let w=p.w*.5*mix(.50,1.20,smoothstep(.05,.7,lean))*brush;
 let q=p.xyz+S*side*w;
 return Band(vp*vec4f(q,1.),q,vec3f(u,side,p.w),r%8u,normalize(cross(S,T)));
}
@vertex fn castDepth(@location(0) p:vec3f)->@builtin(position) vec4f{return frame.lightVP*vec4f(p,1.);}
@vertex fn bandDepth(@builtin(vertex_index) v:u32,@builtin(instance_index) r:u32)->@builtin(position) vec4f{
 return band(v,r,frame.lightVP,frame.eye.xyz,true).clip;
}
