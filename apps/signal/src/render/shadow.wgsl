enable f16; diagnostic(off, derivative_uniformity);
struct Frame {
 viewProj:mat4x4f, lightVP:mat4x4f, invVP:mat4x4f,
 eye:vec4f,screen:vec4f,mode:vec4f,sun:vec4f,key:vec4f,shade:vec4f,deep:vec4f,fog:vec4f,me:vec4f,
 lamps:array<vec4f,8>,lampRGB:array<vec4f,8>,edition:vec4f,shift:vec4f,focal:vec4f,dye:array<vec4f,12>,open:array<vec4f,8>,foe:vec4f,soleL:vec4f,soleR:vec4f,farA:vec4f,farB:vec4f,zone:vec4f,ebb:vec4f,faces:array<vec4f,4>,heavy:array<vec4f,2>,bolt:vec4f,wind:vec4f,cage:array<vec4f,2>,
 farLightVP:mat4x4f
}
@group(0) @binding(0) var<uniform> frame:Frame;

