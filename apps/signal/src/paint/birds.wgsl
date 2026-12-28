struct O{@builtin(position) at:vec4f,@location(0) w:vec3f}
fn r(n:f32)->vec4f{return fract(sin(vec4f(n,n+3.1,n+7.7,n+11.3)*vec4f(12.99,78.23,37.72,93.99))*43758.5);}
@vertex fn v(@builtin(vertex_index) i:u32,@builtin(instance_index) id:u32)->O{
 let t=frame.eye.w;let g=f32(id/9u);let k=f32(id%9u);let q=r(k+g*17.);let round=floor(t/64.+g*.47);let s=fract(t/64.+g*.47);let e=r(round*5.+g);
 let way=e.x*6.2832;let f=vec2f(sin(way),cos(way));let side=vec2f(f.y,-f.x);
 let gap=(k-4.)*2.6+(q.x-.5)*3.;let mid=f*(s-.5)*420.+side*(26.+44.*e.y+gap)-f*abs(k-4.)*2.1+side*sin(t*.23+q.y*6.)*2.;
 let glide=smoothstep(.1,.6,sin(t*.5+q.z*6.3));let flap=mix(sin(t*(7.+q.w*2.)+q.x*6.3)*.72,.16,glide);let y=15.+14.*e.z+q.y*4.+sin(t*.6+q.x*6.)*.8;
 // wing tip, elbow, body, either side; the head is a corner more
 let P=array<vec3f,12>(vec3f(0.,0.,.34),vec3f(.62,.5,.10),vec3f(0.,0.,-.26), vec3f(.62,.5,.10),vec3f(1.36,1.05,-.34),vec3f(.40,.32,-.16), vec3f(0.,0.,.34),vec3f(-.62,.5,.10),vec3f(0.,0.,-.26), vec3f(-.62,.5,.10),vec3f(-1.36,1.05,-.34),vec3f(-.40,.32,-.16));
 let p=P[i];let at=vec3f(mid.x,y,mid.y)+array<vec3f,4>(vec3f(62.,10.,147.),vec3f(167.,8.,244.),vec3f(286.,30.,377.),vec3f(410.,43.,550.))[id/18u]+(vec3f(side.x,0.,side.y)*p.x+vec3f(0.,p.y*flap,0.)+vec3f(f.x,0.,f.y)*p.z)*.92;return O(frame.viewProj*vec4f(at,1.),at);}
@fragment fn f(i:O)->@location(0) vec4f{return vec4f(solidAir(pal.line.rgb*1.15,i.w),1.);}
