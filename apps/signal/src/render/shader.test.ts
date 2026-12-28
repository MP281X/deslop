import {assert, it} from '@effect/vitest'

import {ShaderText} from './shader.ts'

it('gives a program what it uses, however deep, and nothing else', () => {
	const text = new ShaderText(
		`enable f16;override dry:bool=false;// set by name
@group(0) @binding(0) var<uniform> light:vec4f;/* fn gone(){ */@group(0) @binding(1) var sheet:texture_2d<f32>;const TONES=array(1.,2.);fn lit(k:f32)->f32{if(dry){return k;}return TONES[1]*light.x;}@fragment fn wall()->@location(0) vec4f{let sky=lit(1.);return vec4f(sky);}@fragment fn sky()->@location(0) vec4f{return textureLoad(sheet,vec2i(0),0);}`
	)
	assert.strictEqual(
		text.of('wall'),
		`enable f16;override dry:bool=false; 
@group(0) @binding(0) var<uniform> light:vec4f;const TONES=array(1.,2.);fn lit(k:f32)->f32{if(dry){return k;}return TONES[1]*light.x;}@fragment fn wall()->@location(0) vec4f{let sky=lit(1.);return vec4f(sky);}`
	)
	assert.strictEqual(
		text.of('sky'),
		'enable f16;override dry:bool=false; @group(0) @binding(1) var sheet:texture_2d<f32>;@fragment fn sky()->@location(0) vec4f{return textureLoad(sheet,vec2i(0),0);}'
	)
})
