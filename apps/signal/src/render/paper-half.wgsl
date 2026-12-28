@group(0) @binding(0) var t:texture_2d<f32>;@group(0) @binding(1) var s:sampler;
@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(f32((i<<1u)&2u)*2.-1.,f32(i&2u)*2.-1.,0.,1.);}
@fragment fn f(@builtin(position) p:vec4f)->@location(0) vec4f{return textureSampleLevel(t,s,p.xy*2./vec2f(textureDimensions(t)),0.);}
