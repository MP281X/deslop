@vertex fn castDepth(@builtin(vertex_index) vertex:u32,@builtin(instance_index) instance:u32)->@builtin(position) vec4f{return frame.lightVP*vec4f(positionAt(pointIndex(vertex,instance)),1.);}
@vertex fn bandDepth(@builtin(vertex_index) v:u32,@builtin(instance_index) r:u32)->@builtin(position) vec4f{
 return band(v,r,frame.lightVP).clip;
}
