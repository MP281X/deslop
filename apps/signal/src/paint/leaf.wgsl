struct Blade{at:vec4f,along:vec4f,over:vec4f,look:vec4f} // place, half length | long axis, curl | wide axis, kind 0 leaf 1 sliver | dice
struct Blades{leaf:vec4f,dark:vec4f,straw:vec4f,all:array<Blade,27>}
@group(1) @binding(0) var<uniform> blades:Blades;
struct Leaf{@builtin(position) clip:vec4f,@location(0) q:vec2f,@location(1) w:vec3f,@location(2) @interpolate(flat) kind:vec3f}
@vertex fn blade(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Leaf{
 let b=blades.all[i];let cell=v/6u;let c=v%6u;let cx=f32(cell/2u)+select(0.,1.,c==1u||c==2u||c==4u);let cy=f32(cell&1u)+select(0.,1.,c==2u||c==4u||c==5u);
 let q=vec2f(cx/8.*2.4-1.35,cy-1.);let up=cross(b.along.xyz,b.over.xyz);
 let w=b.at.xyz+b.at.w*(b.along.xyz*q.x+b.over.xyz*q.y*select(.50,.085,b.over.w>.5)+up*(b.along.w*(q.x*q.x*.22-.1)+.20*abs(q.y)));
 var o:Leaf;o.q=q;o.w=w;o.clip=frame.viewProj*vec4f(w,1.);o.clip.z=max(o.clip.z,0.);o.kind=vec3f(b.over.w,b.look.x,b.look.y);return o;
}
@fragment fn paint(i:Leaf,@builtin(front_facing) front:bool)->@location(0) vec4f{
 let q=i.q;let s=i.kind.y*20.;let sliver=i.kind.x>.5;let g=noise4(q*vec2f(13.,6.)+s*5.);let far=fwidth(q.y);
 let e=min(1.,abs(q.x));var half=pow(max(0.,1.-e*e),1.12)*(1.02-.42*q.x)+.03*(g.r-.5);
 let stem=.055+.02*q.x;half=max(half,select(0.,stem,q.x<-.8));
 if(sliver){half=.9*(1.-smoothstep(.2,1.,e))+.05;}
 let d=half-abs(q.y);let aa=max(.004,fwidth(d));var a=smoothstep(-aa*.5,aa*.5,d);if(i.kind.z>.5){a=smoothstep(-.02,.15,d+.05*(g.b-.5))*.94;}
 // pressed hard on the lower side, light on the upper, and lifted once
 var line=.085+.055*sin(q.x*2.6+s)+select(0.,.05,q.y<0.);line*=.75+.6*(g.g-.3);
 let vein=abs(q.y-.05*sin(q.x*2.5+s));let lower=q.y<.05*sin(q.x*2.5+s);
 var c=mix(blades.leaf.rgb,blades.dark.rgb,select(0.,1.,lower==front));
 c=mix(c,blades.straw.rgb,.38*smoothstep(.56,.60,g.b+.18*q.x)*select(0.,1.,lower!=front));
 let ribs=abs(fract((q.x*1.-abs(q.y)*.55)*3.6)-.5);
 var ink=1.-smoothstep(line-far*.5,line+far*.5,d);
 ink=max(ink,1.-smoothstep(.030-.018*q.x,.030-.018*q.x+far,vein));
 ink=max(ink,.8*(1.-smoothstep(.035,.035+far*3.,ribs))*step(abs(q.y),half*.72)*step(.42,g.a)*(1.-smoothstep(.05,.14,far)));
 if(sliver){c=select(blades.straw.rgb,blades.straw.rgb*vec3f(.72,.52,.50),q.y<-.15);ink=0.;}
 // Reuse the smaller wind-borne strokes for petals, fireflies and chaff.
 if(i.kind.z<.5){
  if(sliver){
   c=mix(c,vec3f(.86,.61,.32),blades.straw.w);
   let light=blades.dark.w*(.35+.65*frame.mode.z);
   c=mix(c,vec3f(1.,.86,.31),light);
   a*=1.-light*(.45+.4*sin(frame.eye.w*3.+s));
  }else{
   c=mix(c,vec3f(1.,.69,.61),blades.leaf.w);
   ink*=1.-.7*blades.leaf.w;
  }
 }
 let night=frame.mode.z;let rain=frame.mode.y;
 c=mix(c,c*vec3f(.60,.55,.78),.75*night*night+.16*rain);
 if(i.kind.z>.5){ink*=smoothstep(.30,.46,g.g+.12);} // near the lens the pen skips
 c=mix(c,vec3f(.055,.038,.075),ink);
 let o=stitch(c,mix(vec3f(.88),vec3f(.05),max(ink,select(0.,.6,lower==front))),i.w);
 return vec4f(o*a,a);
}
