@group(0) @binding(1) var opaque:texture_depth_2d;
@group(0) @binding(1) var source:texture_2d<f32>;
@group(0) @binding(0) var dest:texture_storage_2d<r32float,write>;

@compute @workgroup_size(8,8)
fn first(@builtin(global_invocation_id) id:vec3u){
 if(any(id.xy>=textureDimensions(dest))){return;}
 let start=id.xy*4u;
 var z=1.;
 if(any(start+3u>=textureDimensions(opaque))){z=0.;}
 else {
  for(var y=0u;y<4u;y++){
   for(var x=0u;x<4u;x++){z=min(z,textureLoad(opaque,start+vec2u(x,y),0));}
  }
 }
 textureStore(dest,id.xy,vec4f(z));
}

@compute @workgroup_size(8,8)
fn reduce(@builtin(global_invocation_id) id:vec3u){
 if(any(id.xy>=textureDimensions(dest))){return;}
 let p=id.xy*2u;
 let z=min(min(textureLoad(source,p,0).x,textureLoad(source,p+vec2u(1,0),0).x),
           min(textureLoad(source,p+vec2u(0,1),0).x,textureLoad(source,p+1u,0).x));
 textureStore(dest,id.xy,vec4f(z));
}
