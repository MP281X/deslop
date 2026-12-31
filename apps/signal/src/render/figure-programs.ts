// Every program a body is posed and drawn with, whoever it is: a new enemy brings a mesh, a sheet and a look.
import {Effect, Number, Record} from 'effect'

import {layoutOf} from './bindings.ts'
import bandShader from './cast-band.wgsl?raw'
import paintShader from './cast-paint.wgsl?raw'
import shadowShader from './cast-shadow.wgsl?raw'
import skinShader from './cast-skin.wgsl?raw'
import commonWgsl from './common.wgsl?raw'
import type {GlassPassInfo} from './engine.ts'
import {makeProgram} from './programs.ts'
import type {ProgramOptions} from './programs.ts'
import {Shader} from './shader.ts'

import {STUFFS, TONES} from '#figure/pose.ts'

const FLAT = {
	arrayStride: 8,
	attributes: [
		{format: 'unorm16x2', offset: 0, shaderLocation: 3},
		{format: 'uint32', offset: 4, shaderLocation: 4}
	]
} as const satisfies GPUVertexBufferLayout
const STROKE = {
	arrayStride: 60,
	attributes: [
		{format: 'float32x3', offset: 0, shaderLocation: 0},
		{format: 'float32x3', offset: 12, shaderLocation: 1},
		{format: 'float32x3', offset: 24, shaderLocation: 2},
		{format: 'float32x3', offset: 36, shaderLocation: 3},
		{format: 'float32x2', offset: 48, shaderLocation: 4},
		{format: 'uint32', offset: 56, shaderLocation: 5}
	],
	stepMode: 'instance'
} as const satisfies GPUVertexBufferLayout
// A point as `skin` leaves it.
export const SKINNED = {
	arrayStride: 20,
	attributes: [
		{format: 'float32x3', offset: 0, shaderLocation: 0},
		{format: 'snorm8x4', offset: 12, shaderLocation: 1},
		{format: 'snorm8x4', offset: 16, shaderLocation: 2}
	]
} as const satisfies GPUVertexBufferLayout

// The cover waits for these.
const FIRST = {
	band: {buffers: [], fragment: 'ribbonInk', onto: 'paint', topology: 'triangle-strip', vertex: 'ribbon'},
	bandShade: {buffers: [], onto: 'shade', topology: 'triangle-strip', vertex: 'bandDepth'},
	body: {buffers: [FLAT], cullMode: 'back', fragment: 'figure', onto: 'paint', vertex: 'body'},
	line: {buffers: [STROKE], fragment: 'graphite', onto: 'over', topology: 'triangle-strip', vertex: 'crease'},
	shade: {buffers: [], onto: 'shade', vertex: 'castDepth'}
} as const satisfies Record<string, ProgramOptions>
// These are made while he already plays.
const REFLECTED = {buffers: [FLAT], constants: {reflected: 1}, onto: 'glass'} as const
const LATER = {
	behind: {buffers: [], cullMode: 'back', fragment: 'hiddenInk', onto: 'behind', vertex: 'hiddenBody'},
	mirror: {...REFLECTED, fragment: 'echo', vertex: 'body'},
	mirrorBand: {...REFLECTED, buffers: [], fragment: 'echoBand', topology: 'triangle-strip', vertex: 'ribbon'},
	mirrorPane: {...REFLECTED, fragment: 'echoPane', vertex: 'pane'},
	pane: {buffers: [FLAT], cullMode: 'back', fragment: 'paneFire', onto: 'paint', vertex: 'pane'}
} as const satisfies Record<string, ProgramOptions>

// How the shaders find one body's rows among several.
const ROWS = `const TONES=${TONES}u;const ROW=${TONES + STUFFS * 3}u;const LAST=${Number.decrement(STUFFS)}u;`
// With the one that poses them.
export const FIGURE_PROGRAMS = Number.increment(Record.size(FIRST))

export type FigureOptions = {
	readonly device: GPUDevice
	readonly frame: GPUBindGroupLayout
	readonly glass: GlassPassInfo
	readonly onProgram: () => void
	readonly shadow: GPUBindGroupLayout
}

export const buildFigurePrograms = Effect.fnUntraced(function* (options: FigureOptions) {
	const device: GPUDevice = options.device
	const skin = layoutOf(device, ['rows', 'rows', 'written'], GPUShaderStage.COMPUTE)
	const depth = layoutOf(device, ['rows', 'rows', 'rows'])
	const paint = layoutOf(device, ['rows', 'rows', 'rows', 'picture', 'sampler'])
	const seen = [options.frame, paint]
	const dark = [options.shadow, depth]
	const bench = {
		device,
		glass: options.glass,
		shader: new Shader(device, 'cast', `${commonWgsl}${ROWS}${bandShader}${paintShader}${shadowShader}`)
	}
	const told = Effect.sync(options.onProgram)
	const poses = Effect.promise(() =>
		device.createComputePipelineAsync({
			compute: new Shader(device, 'skin', `${ROWS}${skinShader}`).stage('skin'),
			layout: device.createPipelineLayout({bindGroupLayouts: [skin]})
		})
	)
	const made = yield* Effect.all(
		{
			...Record.map(FIRST, (program: ProgramOptions) =>
				Effect.tap(makeProgram(bench, program, program.onto === 'shade' ? dark : seen), told)
			),
			skin: Effect.tap(poses, told)
		},
		{concurrency: 'unbounded'}
	)
	const sampler = device.createSampler({
		magFilter: 'linear',
		maxAnisotropy: 4,
		minFilter: 'linear',
		mipmapFilter: 'linear'
	})
	return {
		...made,
		later: Effect.all(
			Record.map(LATER, (program: ProgramOptions) => makeProgram(bench, program, seen)),
			{concurrency: 2}
		),
		layouts: {depth, paint, sampler, skin}
	}
})
export type FigurePrograms = Effect.Success<ReturnType<typeof buildFigurePrograms>>
export type LaterPrograms = Effect.Success<FigurePrograms['later']>
