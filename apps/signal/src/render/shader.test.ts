import {assert, it} from '@effect/vitest'

import {Array, String, pipe} from 'effect'

import castWgsl from './cast-paint.wgsl?raw'
import commonWgsl from './common.wgsl?raw'
import countryWgsl from './country.wgsl?raw'
import lookWgsl from './look.wgsl?raw'
import {ShaderText} from './shader.ts'
import treeWgsl from './trees.wgsl?raw'

it('gives a program what it uses, however deep, and nothing else', () => {
	const text = new ShaderText(
		`enable f16;override dry:bool=false;// set by name
@group(0) @binding(0) var<uniform> light:vec4f;/* fn gone(){ */@group(0) @binding(1) var sheet:texture_2d<f32>;const TONES=array(1.,2.);fn lit(k:f32)->f32{if(dry){return k;}return TONES[1]*light.x;}fn far()->f32{return 1.;}@fragment fn wall()->@location(0) vec4f{let sky=lit(1.);let far=sky;return vec4f(far);}@fragment fn sky()->@location(0) vec4f{return textureLoad(sheet,vec2i(0),0);}`
	)
	assert.strictEqual(
		text.of('wall'),
		`enable f16;override dry:bool=false; 
@group(0) @binding(0) var<uniform> light:vec4f;const TONES=array(1.,2.);fn lit(k:f32)->f32{if(dry){return k;}return TONES[1]*light.x;}@fragment fn wall()->@location(0) vec4f{let sky=lit(1.);let far=sky;return vec4f(far);}`
	)
	assert.strictEqual(
		text.of('sky'),
		'enable f16;override dry:bool=false; @group(0) @binding(1) var sheet:texture_2d<f32>;@fragment fn sky()->@location(0) vec4f{return textureLoad(sheet,vec2i(0),0);}'
	)
})

// A program that may throw a point away has to paint it before the chip knows what it hides: five times the work in the city.
it('lets only small, thin or far things throw points away', () => {
	const code = Array.join([commonWgsl, lookWgsl, countryWgsl, treeWgsl, castWgsl], '\n')
	const text = new ShaderText(code)
	assert.deepStrictEqual(
		pipe(
			Array.fromIterable(String.matchAll(code, /@fragment\s+fn\s+(?<name>\w+)/gu)),
			Array.map(stage => stage.groups?.['name'] ?? ''),
			Array.filter(name => String.includes(text.of(name), 'discard'))
		),
		[
			'mirrorInk',
			'farBlock',
			'farLand',
			'farTwig',
			'outline',
			'westPaint',
			'rifCard',
			'settlePlace',
			'skylineInk',
			'figure',
			'contourInk',
			'ribbonInk'
		]
	)
})
