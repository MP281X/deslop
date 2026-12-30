struct Stamp { pos:vec4f, scale:vec4f, turn:vec4f }
struct Resident { stamp:Stamp, centre:vec4f, radius:vec4f }
struct Cluster { start:u32, count:u32, command:u32, lit:u32, base:u32, capacity:u32, local:u32, split:u32 }
struct Draw { indices:u32, instances:atomic<u32>, first:u32, vertex:u32, instance:u32 }
struct Camera { view:mat4x4f, light:mat4x4f, inverse:mat4x4f, eye:vec4f, screen:vec4f }
@group(0) @binding(0) var<uniform> camera:Camera;
@group(0) @binding(1) var<storage,read> props:array<Resident>;
@group(0) @binding(2) var<storage,read> clusters:array<Cluster>;
@group(0) @binding(3) var<storage,read_write> draws:array<Draw>;
@group(0) @binding(4) var<storage,read_write> packed:array<Stamp>;
@group(0) @binding(5) var<storage,read_write> pending:array<u32>;
@group(0) @binding(6) var pyramid:texture_2d<f32>;
// 0: sparse eye. 1: dense prediction. 2: same-frame recovery.
// 3: guarded receivers. 4: whole light map (also covers reflections).
@group(0) @binding(7) var<uniform> phase:u32;

override pad:f32;
override travel:f32;

fn reachesLight(p:Resident)->bool {
 // First reject outside the light's receiver square plus one PCF texel.
 let m=camera.light;
 let c=(m*vec4f(p.centre.xyz,1.)).xyz;
 let r=abs(m[0].xyz)*p.radius.x+abs(m[1].xyz)*p.radius.y+abs(m[2].xyz)*p.radius.z;
 if(any(abs(c.xy)>r.xy+1.001) || c.z+r.z<0. || c.z-r.z>1.){return false;}
 if(phase==4u){return true;}
 // Intersect the extruded box with all four guard planes at a common
 // distance down the ray. Never clip a caster to the eye itself.
 let pos=camera.view*vec4f(p.centre.xyz,1.);
 let v=camera.view;
 let radius=p.radius.xyz+vec3f(travel+.5);
 let rEye=abs(v[0])*radius.x+abs(v[1])*radius.y+abs(v[2])*radius.z;
 let ray=v*vec4f(m[0].z,m[1].z,m[2].z,0.)*220.;
 let start=vec4f(pos.w+pos.x,pos.w-pos.x,pos.w+pos.y,pos.w-pos.y);
 let bound=rEye.wwww+rEye.xxyy;
 let drift=vec4f(ray.w+ray.x,ray.w-ray.x,ray.w+ray.y,ray.w-ray.y);

 let line=start+bound+pad*(pos.w+rEye.w);
 let slope=drift+pad*ray.w;
 // Flat slopes cannot cross a plane unless already within roundoff.
 let flat=abs(slope)<vec4f(1e-6);
 let t=line/-select(slope,vec4f(1.),flat);
 let lo=select(vec4f(0.),t,slope>=vec4f(1e-6));
 let hi=select(vec4f(220.),t,slope<vec4f(-1e-6));
 let startAt=max(max(max(lo.x,lo.y),max(lo.z,lo.w)),0.);
 let endAt=min(min(min(hi.x,hi.y),min(hi.z,hi.w)),220.);
 return startAt<=endAt;
}

// A max tree: clear (1) anywhere in a footprint always keeps it open.
// Use integer texel coordinates throughout, including partial edge blocks.
fn hidden(lo:vec2f,hi:vec2f,z:f32)->bool {
 let pixels=camera.screen.xy;
 let a=vec2u(max(vec2f(0.),floor(lo*pixels)-1.))/4u;
 let b=vec2u(min(pixels-1.,ceil(hi*pixels)+1.))/4u;
 let size=max(b.x-a.x,b.y-a.y);
 let level=min(textureNumLevels(pyramid)-1u,firstLeadingBit(max(1u,size))+1u);
 let l=a>>vec2u(level);
 let h=b>>vec2u(level);
 if(any(h-l>vec2u(1u))){return false;}
 let far=max(max(textureLoad(pyramid,l,level).x,textureLoad(pyramid,h,level).x),
             max(textureLoad(pyramid,vec2u(l.x,h.y),level).x,textureLoad(pyramid,vec2u(h.x,l.y),level).x));
 return z>far;
}

@compute @workgroup_size(64)
fn compact(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32){
 let run=clusters[group.x];
 if(lane>=run.count){return;}
 let id=run.start+lane;
 // History is only a prediction. A zero-initialized tree after resize
 // simply sends work to recovery; it cannot drop a visible stamp.
 if(phase==2u && pending[id]==0u){return;}
 if(phase==1u){pending[id]=0u;}
 let p=props[id];
 var stamp=p.stamp;
 var far=false;
 var seed=false;
 var tier=0u;
 if(phase>=3u){
  if(run.local==0u || !reachesLight(p)){return;}
 }else{
  let m=camera.view;
  let c=m*vec4f(p.centre.xyz,1.);
  let r=abs(m[0])*p.radius.x+abs(m[1])*p.radius.y+abs(m[2])*p.radius.z;
  if(c.w+r.w<=0. || any(abs(c.xy)>r.xy+c.w+r.w) || c.z+r.z<0.){return;}
  if(stamp.pos.w<8. && distance(stamp.pos.xz,camera.eye.xz)>282.1){return;}
  let depth=c.w-r.w;
  let zoom=length(vec3f(m[0].y,m[1].y,m[2].y))*camera.screen.y*.5;
  let error=zoom*max(max(stamp.scale.x,stamp.scale.y),stamp.scale.z)/max(.01,distance(stamp.pos.xyz,camera.eye.xyz));
  // Retain full detail through the authored transition band. Beyond it,
  // keep tall structures sharp when zoomed and simplify small projections.
  let budget=select(150.,12.,run.local!=0u);
  far=run.split!=0u && error<budget;
  if(phase!=0u || stamp.pos.w>=8.){
   var lo=vec2f(0.);
   var hi=vec2f(1.);
   if(c.z>r.z && depth>0.){
    let centre=c.xy*vec2f(.5,-.5);
    let low=centre-r.xy*.5;
    let high=centre+r.xy*.5;
    lo=saturate(.5+min(low/depth,low/(c.w+r.w)));
    hi=saturate(.5+max(high/depth,high/(c.w+r.w)));
    // z and w grow together in our perspective projection. Subtract
    // cancellation and raster roundoff before comparing their nearest ratio.
    let margin=0.000002*(1.+dot(abs(camera.eye.xyz),vec3f(1.))/depth);
    if(phase!=0u && hidden(lo,hi,(c.z-r.z)/depth-margin)){
     if(phase==1u){pending[id]=1u;}
     return;
    }
   }
   let coverage=(hi.x-lo.x)*(hi.y-lo.y);
   // In a deep stack, limit duplicate vertex work to the front walls.
   tier=u32(depth>8.);
   // Low-poly cliffs can mask an expensive hillside even across a valley.
   let cliff=phase==0u && draws[run.command].indices<=512u;
   let front=coverage>select(.12,.008,phase==0u) && depth<22.;
   seed=phase!=2u && !far && stamp.pos.w>=8. && select(front,coverage>.003,cliff);
  }
 }
 if(run.lit==0u){stamp.turn.w=0.;}
 let band=u32(far);
 let command=run.command+band;
 let offset=atomicAdd(&draws[command].instances,1u);
 packed[run.base+band*run.capacity+offset]=stamp;
 if(draws[command+2u].indices>0u){atomicAdd(&draws[command+2u].instances,1u);}
 if(seed){
  let at=atomicAdd(&draws[run.command+4u+tier].instances,1u);
  packed[run.base+(2u+tier)*run.capacity+at]=stamp;
 }
}
