// Exact WGSL shader for cast skinning compute pass (lab/cast/skin.wgsl.js).
struct Vert{x:f32,y:f32,z:f32,n:u32,h:u32,info:u32}
@group(0) @binding(0) var<storage,read> verts:array<Vert>;
@group(0) @binding(1) var<storage,read> live:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outv:array<u32>;
// One dispatch row per fighter: TONES vectors of bones and cloth, then colours.
var<private> poseAt:u32;
var<private> pointAt:u32;
fn bone(b:u32,p:vec4f)->vec3f{return vec3f(dot(live[poseAt+b*3u],p),dot(live[poseAt+b*3u+1u],p),dot(live[poseAt+b*3u+2u],p));}
fn raw(g:vec4f,c:i32,r:i32)->vec3f{return live[poseAt+u32(g.x)+u32(r*i32(g.y)+c)].xyz;}
fn pick(g:vec4f,c0:i32,r:i32)->vec3f{
 let cols=i32(g.y);var c=c0;
 if(g.w>.5){c=(c+cols*4)%cols;}
 else if(c<0){return 2.*raw(g,0,r)-raw(g,-c,r);}
 else if(c>=cols){return 2.*raw(g,cols-1,r)-raw(g,2*(cols-1)-c,r);}
 return raw(g,c,r);
}
fn knot(g:vec4f,c0:i32,r0:i32)->vec3f{
 let rows=i32(g.z);var r=r0;var c=c0;
 if(r<0){return 2.*pick(g,c,0)-pick(g,c,-r);}
 if(r>=rows){return 2.*pick(g,c,rows-1)-pick(g,c,2*(rows-1)-r);}
 return pick(g,c,r);
}
// The sheet of Torn paper opens along its middle, and its rim is pressed aside.
fn rip(v:vec3f)->vec3f{
 let r=live[poseAt+66u].x;let x=v.x-7.5;let ax=abs(x);if(live[poseAt+66u].y<.5||r<=0.||v.z<-.032||ax>7.5){return v;}
 let g=r*smoothstep(-.1,1.5,v.y)*(1.-smoothstep(4.75,5.75,v.y));let A=1.95;let B=mix(A,4.95,g);
 var y=select(B+(ax-A)*(7.5-B)/(7.5-A),B*pow(ax/A,mix(1.,.36,g)),ax<A);
 let up=r*.62*smoothstep(-.3,.45,v.y)*(1.-smoothstep(.5,2.4,v.y))*(1.-smoothstep(2.,6.,y));
 let crush=(7.5-A)/(7.5-B);return vec3f(7.5+sign(x)*y,v.y-up,select(v.z,v.z*mix(1.,crush*1.25,select(.35,1.,ax>A)*smoothstep(.3,2.2,v.y)),v.z>0.));
}
fn wt(t:f32)->vec4f{let s=1.-t;return vec4f(s*s*s,3.*t*t*t-6.*t*t+4.,-3.*t*t*t+3.*t*t+3.*t+1.,t*t*t)/6.;}
fn dw(t:f32)->vec4f{let s=1.-t;return vec4f(-s*s,3.*t*t-4.*t,-3.*t*t+2.*t+1.,t*t)*.5;}

fn put(i:u32,p:vec3f,n:vec3f,h:vec3f,w:f32,gone:bool){
 // One contact surface for skin, seams and cloth. Never separate adjacent joints.
 let ground=live[poseAt+TONES-1u];
 var at=p;
 if(ground.y>0. && !gone){
  let d=dot(ground.xyz,p)-ground.w;
  // Ease into contact over the last two centimetres.
  let edge=max(0.,.022-abs(d-.003));
  at.y+=(max(0.,.003-d)+edge*edge/.088)/ground.y;
 }
 let k=(pointAt+i)*5u;outv[k]=bitcast<u32>(p.x);outv[k+1u]=bitcast<u32>(at.y);outv[k+2u]=bitcast<u32>(p.z);
 outv[k+3u]=pack4x8snorm(vec4f(normalize(n),0.));outv[k+4u]=pack4x8snorm(vec4f(normalize(h),w));
}
@compute @workgroup_size(64) fn skin(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=arrayLength(&verts)){return;}
 poseAt=id.y*ROW;pointAt=id.y*arrayLength(&verts);
 var v=verts[i];let n=unpack4x8snorm(v.n).xyz;let hh=unpack4x8snorm(v.h);let h=hh.xyz;
 let b=v.info&255u;let kind=(v.info>>8u)&255u;
 if(kind<2u){
  let o=rip(vec3f(v.x,v.y,v.z));v.x=o.x;v.y=o.y;v.z=o.z;
  let g=live[poseAt+64u+kind];let rows=i32(g.z);
  var ci=i32(floor(v.x));if(g.w<.5){ci=clamp(ci,0,i32(g.y)-2);}
  let ri=clamp(i32(floor(v.y)),0,rows-2);
  let tu=v.x-f32(ci);let tv=v.y-f32(ri);
  let a=wt(tu);let da=dw(tu);let q=wt(tv);let dq=dw(tv);
  var P=vec3f(0.);var U=vec3f(0.);var W=vec3f(0.);
  for(var y=0;y<4;y++){
   var s=vec3f(0.);var d=vec3f(0.);
   for(var x=0;x<4;x++){let k=knot(g,ci-1+x,ri-1+y);s+=a[x]*k;d+=da[x]*k;}
   P+=q[y]*s;U+=q[y]*d;W+=dq[y]*s;
  }
  let N=normalize(cross(W,U));let T=normalize(U);let B=cross(N,T);
  put(i,P+N*v.z,T*n.x+B*n.y+N*n.z,T*h.x+B*h.y+N*h.z,hh.w,false);return;
 }
 // What is only drawn: its line trembles, and once paper is round it it is hidden. Paper grows out of the bone's middle.
 let line=live[poseAt+60u];var q=vec3f(v.x,v.y,v.z);var gone=false;
 if(kind==3u){let s=line.x*vec3f(1.7,2.9,4.3);
  q+=(.011+.005*sin(s.x))*vec3f(sin(q.y*11.+s.y)+.6*sin(q.z*27.+s.z),.6*sin(q.z*17.+q.x*13.+s.x),sin(q.y*13.+q.x*9.+s.z)+.6*sin(q.y*31.+s.y));gone=line.y>.5;}
 if(kind==4u){q=vec3f(mix(line.zw,q.xz,min(1.,line.y)),q.y).xzy;gone=line.y<=0.;}
 // A ribbon that winds over a joint goes partly with the bone beyond it.
 if(kind==5u){let o=(v.info>>16u)&255u;let s=f32(v.info>>24u)/255.;
  put(i,mix(bone(b,vec4f(q,1.)),bone(o,vec4f(q,1.)),s),mix(bone(b,vec4f(n,0.)),bone(o,vec4f(n,0.)),s),mix(bone(b,vec4f(h,0.)),bone(o,vec4f(h,0.)),s),hh.w,false);return;}
 var p=bone(b,vec4f(q,1.));if(gone){p=vec3f(0.,-50.,0.);} // all in one point under the ground
 put(i,p,bone(b,vec4f(n,0.)),bone(b,vec4f(h,0.)),hh.w,gone);
}
