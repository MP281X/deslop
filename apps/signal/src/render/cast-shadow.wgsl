@vertex fn castDepth(@location(0) p:vec3f)->@builtin(position) vec4f{return frame.lightVP*vec4f(p,1.);}
@vertex fn bandDepth(@builtin(vertex_index) v:u32,@builtin(instance_index) r:u32)->@builtin(position) vec4f{
 return band(v,r,frame.lightVP).clip;
}
