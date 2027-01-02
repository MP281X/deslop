// The same swept spline for paint, shadow and reflection. A hero keeps all
// eight body bands; three shorter curves live in the gaps in the pose row.
@group(1) @binding(0) var<storage,read> bones:array<vec4f>;
@group(1) @binding(1) var<storage,read> bands:array<vec4f>;
// Shared skin output; one copy of the immutable indices and UVs for all instances.
@group(1) @binding(2) var<storage,read> skinWords:array<u32>;
fn pointIndex(vertex:u32,instance:u32)->u32{return (vertex+instance*u32(bones[TONES+3u].w))*5u;}
fn positionAt(i:u32)->vec3f{return bitcast<vec3f>(vec3u(skinWords[i],skinWords[i+1u],skinWords[i+2u]));}
struct Band{@builtin(position) clip:vec4f,@location(0) w:vec3f,@location(1) st:vec3f,@location(2) @interpolate(flat) id:u32,@location(3) n:vec3f}
fn band(vi:u32,r:u32,vp:mat4x4f)->Band{
 let count=u32(bones[TONES+5u].w);let id=r%count;let row=(r/count)*ROW;let hood=id>=8u;
 let side=f32(vi&1u)*2.-1.;
 let u=f32((vi&255u)/2u)/f32(vi>>8u);
 let last=select(15u,3u,hood);let k=u*f32(last);let seg=min(u32(k),last-1u);let t=k-f32(seg);
 var a:vec4f;var b:vec4f;var c:vec4f;var d:vec4f;
 if(hood){
  let start=row+select(233u+(id-9u)*4u,60u,id==8u);
  a=bones[start+max(1u,seg)-1u];b=bones[start+seg];c=bones[start+seg+1u];d=bones[start+min(seg+2u,last)];
 }else{
  let start=(r/count)*128u+id*16u;
  a=bands[start+max(1u,seg)-1u];b=bands[start+seg];c=bands[start+seg+1u];d=bands[start+min(seg+2u,last)];
 }
 if(seg==0u){a=2.*b-c;}if(seg==last-1u){d=2.*c-b;}
 let p=.5*(2.*b+(c-a)*t+(2.*a-5.*b+4.*c-d)*t*t+(3.*b-a-3.*c+d)*t*t*t);
 let g=.5*((c-a)+2.*(2.*a-5.*b+4.*c-d)*t+3.*(3.*b-a-3.*c+d)*t*t);
 let T=normalize(g.xyz+vec3f(1e-6,0.,0.));let V=normalize(frame.eye-p.xyz);
 var S=cross(T,V);let l=length(S);S/=max(l,.05);
 // The hood's are thick ribbons: they hardly twist, and are never thin from the side.
 let turn=u*select(3.6,1.2,hood)+f32(id)*1.7;
 let X=normalize(cross(T,vec3f(.31,.9,.29)));let Y=cross(T,X);let face=X*cos(turn)+Y*sin(turn);
 let lean=abs(dot(face,S));
 let brush=1.+.16*sin(u*19.+f32(id)*5.);
 let w=p.w*.5*mix(select(.50,.90,hood),1.20,smoothstep(.05,.7,lean))*brush;
 let q=p.xyz+S*side*w;
 let dye=select(u32(bones[row+TONES+2u].w),0u,hood);
 return Band(vp*vec4f(q,1.),q,vec3f(u,side,p.w),id|(dye<<8u),normalize(cross(S,T)));
}
