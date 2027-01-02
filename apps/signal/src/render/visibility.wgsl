struct Stamp { pos:vec4f, scale:vec4f, turn:vec4f }
struct Resident { stamp:Stamp, centre:vec4f, radius:vec4f }
struct Cluster { start:u32, count:u32, command:u32, lit:u32, base:u32, capacity:u32, local:u32, split:u32 }
struct Draw { indices:u32, instances:atomic<u32>, first:u32, vertex:u32, instance:u32 }
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var<storage,read> props:array<Resident>;
@group(0) @binding(2) var<storage,read> clusters:array<Cluster>;
@group(0) @binding(3) var<storage,read_write> draws:array<Draw>;
@group(0) @binding(4) var<storage,read_write> packed:array<Stamp>;
@group(0) @binding(5) var<storage,read_write> pending:array<u32>;
@group(0) @binding(6) var pyramid:texture_2d<f32>;
// 0: what the last picture suggests. 1: what it wrongly left out. 2: what the sun sees.
@group(0) @binding(7) var<uniform> phase:u32;

fn reachesLight(p:Resident)->bool {
 // First reject outside the light's receiver square plus one PCF texel.
 let m=frame.lightVP;
 let c=(m*vec4f(p.centre.xyz,1.)).xyz;
 let r=abs(m[0].xyz)*p.radius.x+abs(m[1].xyz)*p.radius.y+abs(m[2].xyz)*p.radius.z;
 return all(abs(c.xy)<=r.xy+1.001) && c.z+r.z>=0. && c.z-r.z<=1.;
}

// A max tree: clear (1) anywhere in a footprint always keeps it open.
// Use integer texel coordinates throughout, including partial edge blocks.
fn hidden(lo:vec2f,hi:vec2f,z:f32)->bool {
 let pixels=frame.screen;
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
 if(phase==1u && pending[id]==0u){return;}
 if(phase==0u){pending[id]=0u;}
 let p=props[id];
 if(p.centre.w>0.){return;}
 var stamp=p.stamp;
 var far=false;
 var seed=false;
 let opens=phase!=2u && blocks(stamp.pos,stamp.scale.x);
 var tier=0u;
 if(phase==2u){
  if(run.local==0u || !reachesLight(p)){return;}
 }else{
  let m=frame.viewProj;
  let c=m*vec4f(p.centre.xyz,1.);
  let r=abs(m[0])*p.radius.x+abs(m[1])*p.radius.y+abs(m[2])*p.radius.z;
  if(c.w+r.w<=0. || any(abs(c.xy)>r.xy+c.w+r.w) || c.z+r.z<0.){return;}
  if(stamp.pos.w<=RING && distance(stamp.pos.xz,frame.eye.xz)>282.1){return;}
  let depth=c.w-r.w;
  let zoom=length(vec3f(m[0].y,m[1].y,m[2].y))*frame.screen.y*.5;
  let error=zoom*max(max(stamp.scale.x,stamp.scale.y),stamp.scale.z)/max(.01,distance(stamp.pos.xyz,frame.eye.xyz));
  // Retain full detail through the authored transition band. Beyond it,
  // keep tall structures sharp when zoomed and simplify small projections.
  let budget=select(150.,12.,run.local!=0u);
  far=run.split!=0u && error<budget && !opens;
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
   let margin=0.000002*(1.+dot(abs(frame.eye.xyz),vec3f(1.))/depth);
   if(hidden(lo,hi,(c.z-r.z)/depth-margin)){
    if(phase==0u){pending[id]=1u;}
    return;
   }
  }
  // In a deep stack, limit duplicate vertex work to the front walls.
  tier=u32(depth>8.);
  seed=phase==0u && !far && stamp.pos.w>RING && (hi.x-lo.x)*(hi.y-lo.y)>.12 && depth<22.;
 }
 if(run.lit==0u){stamp.turn.w=0.;}
 let band=u32(far);
 let command=run.command+band;
 let offset=atomicAdd(&draws[command].instances,1u);
 packed[run.base+band*run.capacity+offset]=stamp;
 if(draws[command+2u].indices>0u){atomicAdd(&draws[command+2u].instances,1u);}
 // Its leaves still come from the first run, which the program of the others passes over.
 if(opens){
  let at=atomicAdd(&draws[run.command+4u].instances,1u);
  packed[run.base+2u*run.capacity+at]=stamp;
 }
 if(seed){
  let at=atomicAdd(&draws[run.command+4u+tier].instances,1u);
  packed[run.base+(2u+tier)*run.capacity+at]=stamp;
 }
}
