// Every program the world is drawn with. All land, whatever its biome or structure, goes through these: a new one brings
// meshes, stamps and numbers, never a program.
import {Array, Effect, Fiber, Number, Predicate, Record, Schema} from 'effect'

import {layoutOf} from './bindings.ts'
import type {Engine, GlassPassInfo} from './engine.ts'
import type {Shader} from './shader.ts'
import {buildCulling} from './visibility.ts'

const MESH = {
	arrayStride: 20,
	attributes: [
		{format: 'sint16x4', offset: 0, shaderLocation: 0},
		{format: 'snorm8x4', offset: 8, shaderLocation: 1},
		{format: 'unorm16x2', offset: 12, shaderLocation: 2},
		{format: 'unorm8x4', offset: 16, shaderLocation: 3}
	]
} as const satisfies GPUVertexBufferLayout
const ROOT = {
	arrayStride: 4,
	attributes: [{format: 'uint32', offset: 0, shaderLocation: 0}],
	stepMode: 'instance'
} as const satisfies GPUVertexBufferLayout
const OVER = {
	alpha: {dstFactor: 'one-minus-src-alpha', srcFactor: 'one'},
	color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
} as const satisfies GPUBlendState
// Its colour is already mixed with how much there is of it.
const MIXED = {
	alpha: {dstFactor: 'one-minus-src-alpha', srcFactor: 'one'},
	color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'one'}
} as const satisfies GPUBlendState
// Over the finished picture, whose own cover stays: ink, and what a mark leaves of what lies under it.
const INKED = {
	alpha: {dstFactor: 'one', srcFactor: 'zero'},
	color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
} as const satisfies GPUBlendState
const PRESSED = {
	alpha: {dstFactor: 'one', srcFactor: 'zero'},
	color: {dstFactor: 'src-alpha', srcFactor: 'one'}
} as const satisfies GPUBlendState
// Whichever covers less.
const LEAST = {
	alpha: {dstFactor: 'one', operation: 'min', srcFactor: 'one'},
	color: {}
} as const satisfies GPUBlendState

const FLOATS = ['float32', 'float32x2', 'float32x3', 'float32x4'] as const

// What a picture is mixed from, by `Sheet` in common.wgsl: colour, marks, detail, metres and dye.
export const SHEET = ['rgba8unorm', 'rgba8unorm', 'rgba8unorm', 'r32float', 'r32uint'] as const

// Numbers side by side: how many each part has, as many parts as the shader names.
export function packed(parts: readonly number[], stepMode: GPUVertexStepMode = 'vertex', first = 0) {
	return {
		arrayStride: 4 * Number.sumAll(parts),
		attributes: Array.map(parts, (part, i) => ({
			format: FLOATS[Number.decrement(part)] ?? 'float32',
			offset: 4 * Number.sumAll(Array.take(parts, i)),
			shaderLocation: first + i
		})),
		stepMode
	} satisfies GPUVertexBufferLayout
}
const STAMP = packed([4, 4, 4], 'instance', 4)
const PLOT = packed([4, 4, 4, 4])
const EDGE = packed([4, 4], 'instance')
const EMITTER = packed([4], 'instance')

function sheet(first: Partial<GPUColorTargetState>, others: Partial<GPUColorTargetState> = first) {
	return Array.map(SHEET, (format, i) => ({format, ...(i === 0 ? first : others)}))
}
function printed(target: Partial<GPUColorTargetState> = {}) {
	return (glass: GPUTextureFormat) => [{format: glass, ...target}]
}
// Onto what a program draws, and how it lies over what is there. `glass` is the format of the picture itself.
const ONTO = {
	// The land from above, where nothing hides anything.
	above: {compare: 'always', targets: () => [{format: 'rgba16float' as const}], writes: false},
	// Only where something hides it: a mark on what is in front.
	behind: {
		compare: 'less',
		targets: () =>
			Array.map(SHEET, (format, i) =>
				i === 2 ? {blend: LEAST, format, writeMask: GPUColorWrite.ALPHA} : {format, writeMask: 0}
			),
		writes: false
	},
	// The finished picture or the pool's, in one colour.
	glass: {compare: 'greater-equal', targets: printed(), writes: true},
	glassSeed: {compare: 'greater-equal', targets: printed({writeMask: 0}), writes: true},
	// The finished picture: marks on its ground, strokes in its air, ropes, and what is written on the glass itself.
	inked: {bias: 2, compare: 'greater-equal', slope: 1.5, targets: printed({blend: INKED}), writes: false},
	label: {compare: 'always', targets: printed({blend: MIXED}), writes: false},
	// Strokes and spray over the finished paint.
	over: {compare: 'greater-equal', targets: () => sheet({blend: OVER}, {writeMask: 0}), writes: false},
	// The whole glass at once.
	page: {compare: 'always', targets: printed(), writes: false},
	paint: {compare: 'greater-equal', targets: () => sheet({}), writes: true},
	pressed: {bias: 2, compare: 'greater-equal', slope: 1.5, targets: printed({blend: PRESSED}), writes: false},
	rope: {compare: 'greater-equal', targets: printed({blend: MIXED}), writes: false},
	// Only its depth, so that what lies behind is never painted.
	seed: {compare: 'greater-equal', targets: () => sheet({writeMask: 0}), writes: true},
	// Where its seed has already settled what is in front.
	seeded: {compare: 'equal', targets: () => sheet({}), writes: false},
	shade: {compare: 'less-equal', targets: () => [], writes: true}
} as const

const Onto = Schema.Literals(Record.keys(ONTO))

export type ProgramOptions = {
	readonly buffers: readonly GPUVertexBufferLayout[]
	readonly constants?: Record<string, number>
	readonly cullMode?: GPUCullMode
	// None where only depth is drawn.
	readonly fragment?: string
	readonly onto: typeof Onto.Type
	readonly topology?: GPUPrimitiveTopology
	readonly vertex: string
}

export type Bench = {readonly device: GPUDevice; readonly glass: GlassPassInfo; readonly shader: Shader}

export const makeProgram = Effect.fn('Programs.makeProgram')(function* (
	bench: Bench,
	program: ProgramOptions,
	bindGroupLayouts: GPUBindGroupLayout[]
) {
	yield* Effect.annotateCurrentSpan('program', program.vertex)
	const onto = ONTO[program.onto]
	const fragment = Predicate.isUndefined(program.fragment)
		? {}
		: {fragment: {...bench.shader.stage(program.fragment), targets: onto.targets(bench.glass.format)}}
	const depth = program.onto === 'shade' ? 'depth16unorm' : bench.glass.depthFormat
	return yield* Effect.promise(() =>
		bench.device.createRenderPipelineAsync({
			...fragment,
			...(program.onto !== 'above' && {
				depthStencil: {
					...(Predicate.hasProperty(onto, 'bias') ? {depthBias: onto.bias, depthBiasSlopeScale: onto.slope} : {}),
					depthCompare: onto.compare,
					depthWriteEnabled: onto.writes,
					format: depth
				}
			}),
			label: program.vertex,
			layout: bench.device.createPipelineLayout({bindGroupLayouts}),
			primitive: {cullMode: program.cullMode ?? 'none', topology: program.topology ?? 'triangle-list'},
			vertex: {
				...bench.shader.stage(program.vertex),
				buffers: Array.copy(program.buffers),
				constants: program.constants ?? {}
			}
		})
	)
})

const PROGRAMS = {
	blade: {buffers: [ROOT], fragment: 'tuft', onto: 'paint', vertex: 'blade'},
	card: {buffers: [MESH], fragment: 'leafCard', onto: 'paint', vertex: 'scene'},
	cardShade: {buffers: [MESH], fragment: 'gaps', onto: 'shade', vertex: 'occluder'},
	crown: {buffers: [STAMP], fragment: 'canopy', onto: 'paint', vertex: 'treeCrown'},
	earth: {buffers: [PLOT], fragment: 'hillside', onto: 'paint', vertex: 'earth'},
	earthSeed: {buffers: [PLOT], fragment: 'depthOnly', onto: 'seed', vertex: 'earth'},
	echo: {buffers: [MESH], fragment: 'inverted', onto: 'glass', vertex: 'reflection'},
	echoSeed: {buffers: [MESH], fragment: 'bankDepth', onto: 'glassSeed', vertex: 'reflection'},
	echoSky: {buffers: [], fragment: 'skyImage', onto: 'glass', vertex: 'domeVertex'},
	falls: {buffers: [MESH], fragment: 'torrent', onto: 'paint', vertex: 'current'},
	guide: {buffers: [], fragment: 'windStroke', onto: 'paint', vertex: 'guidingWind'},
	haze: {buffers: [EMITTER], fragment: 'vapour', onto: 'over', topology: 'triangle-strip', vertex: 'haze'},
	hillShade: {buffers: [PLOT], onto: 'shade', vertex: 'hillShade'},
	leaf: {buffers: [MESH, STAMP], fragment: 'propFoliage', onto: 'paint', vertex: 'propLeaf'},
	leafShade: {buffers: [MESH, STAMP], onto: 'shade', vertex: 'propLeafShade'},
	pool: {buffers: [MESH], fragment: 'poolPaint', onto: 'seeded', vertex: 'poolVertex'},
	poolSeed: {buffers: [MESH], fragment: 'depthOnly', onto: 'seed', vertex: 'poolVertex'},
	ridge: {buffers: [EDGE], fragment: 'graphite', onto: 'over', topology: 'triangle-strip', vertex: 'ridge'},
	river: {buffers: [PLOT], fragment: 'rapids', onto: 'paint', vertex: 'river'},
	rock: {buffers: [MESH], fragment: 'stone', onto: 'seeded', vertex: 'scene'},
	rockSeed: {buffers: [MESH], fragment: 'depthOnly', onto: 'seed', vertex: 'scene'},
	seed: {buffers: [MESH, STAMP], fragment: 'depthOnly', onto: 'seed', vertex: 'propSolid'},
	sky: {buffers: [], fragment: 'daylight', onto: 'paint', vertex: 'domeVertex'},
	soil: {buffers: [PLOT], fragment: 'soilCover', onto: 'above', vertex: 'soil'},
	solid: {buffers: [MESH, STAMP], fragment: 'propPaint', onto: 'paint', vertex: 'propSolid'},
	solidShade: {buffers: [MESH, STAMP], onto: 'shade', vertex: 'propSolidShade'},
	streamer: {buffers: [STAMP], fragment: 'vermilion', onto: 'paint', vertex: 'streamer'},
	wood: {buffers: [MESH, STAMP], fragment: 'trunkPaint', onto: 'paint', vertex: 'trunk'}
} as const satisfies Record<string, ProgramOptions>

export const buildPrograms = Effect.fn('World.buildPrograms')(function* (engine: Engine, shader: Shader) {
	const device: GPUDevice = engine.device
	// The authored ground, the air around him, the plates of strokes and how they are read, the clouds, and the land from
	// above.
	const plates = layoutOf(device, ['picture', 'numbers', 'picture', 'sampler', 'picture', 'picture'])
	const plots = layoutOf(device, ['rows'])
	const scene = [engine.frameLayout, plates]
	// A blade finds its root in the tile it grows on.
	const meadow = [...scene, plots]
	const sun = [engine.shadowLayout, plates]
	const bench = {device, glass: engine.glass, shader}
	const land = Record.map(PROGRAMS, (program: ProgramOptions, name) => {
		if (name === 'blade') return makeProgram(bench, program, meadow)
		if (name === 'soil') return makeProgram(bench, program, [engine.shadowLayout])
		return makeProgram(bench, program, program.onto === 'shade' ? sun : scene)
	})
	const culling = yield* Effect.forkScoped(buildCulling(device))
	const made = yield* Effect.all(land, {concurrency: 'unbounded'})
	return {...made, culling: yield* Fiber.join(culling), plates, plots}
})
export type Programs = Effect.Success<ReturnType<typeof buildPrograms>>
