// Every program the world is drawn with. All land, whatever its biome or structure, goes through these: a new one brings
// meshes, stamps and numbers, never a program.
import {Array, Effect, Fiber, Record, Schema, String} from 'effect'

import type {Engine} from './engine.ts'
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

// What a picture is mixed from, by `Sheet` in common.wgsl: colour, marks, detail, metres and dye.
export const SHEET = ['rgba8unorm', 'rgba8unorm', 'rgba8unorm', 'r32float', 'r32uint'] as const

// Rows of four numbers, as many as the shader names.
function rows(count: number, first: number, stepMode: GPUVertexStepMode) {
	return {
		arrayStride: 16 * count,
		attributes: Array.makeBy(count, i => ({format: 'float32x4', offset: 16 * i, shaderLocation: first + i})),
		stepMode
	} satisfies GPUVertexBufferLayout
}
const STAMP = rows(3, 4, 'instance')
const PLOT = rows(4, 0, 'vertex')
const EDGE = rows(2, 0, 'instance')
const EMITTER = rows(1, 0, 'instance')

function sheet(first: Partial<GPUColorTargetState>, others: Partial<GPUColorTargetState> = first) {
	return Array.map(SHEET, (format, i) => ({format, ...(i === 0 ? first : others)}))
}
// Onto what a program draws, and how it lies over what is there. `glass` is the format of the picture itself.
const ONTO = {
	mirror: {
		compare: 'less-equal',
		layout: 'scene',
		targets: (glass: GPUTextureFormat) => [{format: glass}],
		topology: 'triangle-list',
		writes: true
	},
	mirrorSeed: {
		compare: 'less-equal',
		layout: 'scene',
		targets: (glass: GPUTextureFormat) => [{format: glass, writeMask: 0}],
		topology: 'triangle-list',
		writes: true
	},
	// Strokes and spray over the finished paint.
	over: {
		compare: 'less-equal',
		layout: 'scene',
		targets: () => sheet({blend: OVER}, {writeMask: 0}),
		topology: 'triangle-strip',
		writes: false
	},
	paint: {compare: 'less-equal', layout: 'scene', targets: () => sheet({}), topology: 'triangle-list', writes: true},
	// Only its depth, so that what lies behind is never painted.
	seed: {
		compare: 'less-equal',
		layout: 'scene',
		targets: () => sheet({writeMask: 0}),
		topology: 'triangle-list',
		writes: true
	},
	// Where its seed has already settled what is in front.
	seeded: {compare: 'equal', layout: 'scene', targets: () => sheet({}), topology: 'triangle-list', writes: false},
	shade: {compare: 'less-equal', layout: 'sun', targets: () => [], topology: 'triangle-list', writes: true},
	// Paint that finds its root in the tile it grows on.
	tufts: {compare: 'less-equal', layout: 'meadow', targets: () => sheet({}), topology: 'triangle-list', writes: true}
} as const

const Onto = Schema.Literals(Record.keys(ONTO))

type Program = {
	readonly buffers: readonly GPUVertexBufferLayout[]
	// None where only depth is drawn.
	readonly fragment: string
	readonly onto: typeof Onto.Type
	readonly vertex: string
}
const PROGRAMS = {
	blade: {buffers: [ROOT], fragment: 'tuft', onto: 'tufts', vertex: 'blade'},
	card: {buffers: [MESH], fragment: 'leafCard', onto: 'paint', vertex: 'scene'},
	cardShade: {buffers: [MESH], fragment: 'gaps', onto: 'shade', vertex: 'occluder'},
	crown: {buffers: [STAMP], fragment: 'canopy', onto: 'paint', vertex: 'treeCrown'},
	droplets: {buffers: [], fragment: 'droplet', onto: 'over', vertex: 'droplets'},
	earth: {buffers: [PLOT], fragment: 'hillside', onto: 'paint', vertex: 'earth'},
	echo: {buffers: [MESH], fragment: 'inverted', onto: 'mirror', vertex: 'reflection'},
	echoSeed: {buffers: [MESH], fragment: 'bankDepth', onto: 'mirrorSeed', vertex: 'reflection'},
	echoSky: {buffers: [], fragment: 'skyImage', onto: 'mirror', vertex: 'domeVertex'},
	falls: {buffers: [MESH], fragment: 'torrent', onto: 'paint', vertex: 'current'},
	guide: {buffers: [], fragment: 'windStroke', onto: 'paint', vertex: 'guidingWind'},
	hillShade: {buffers: [PLOT], fragment: '', onto: 'shade', vertex: 'hillShade'},
	leaf: {buffers: [MESH, STAMP], fragment: 'propFoliage', onto: 'paint', vertex: 'propLeaf'},
	leafShade: {buffers: [MESH, STAMP], fragment: '', onto: 'shade', vertex: 'propLeafShade'},
	mist: {buffers: [], fragment: 'spray', onto: 'over', vertex: 'mist'},
	pool: {buffers: [MESH], fragment: 'poolPaint', onto: 'seeded', vertex: 'poolVertex'},
	poolSeed: {buffers: [MESH], fragment: 'depthOnly', onto: 'seed', vertex: 'poolVertex'},
	ridge: {buffers: [EDGE], fragment: 'graphite', onto: 'over', vertex: 'ridge'},
	river: {buffers: [PLOT], fragment: 'rapids', onto: 'paint', vertex: 'river'},
	rock: {buffers: [MESH], fragment: 'stone', onto: 'seeded', vertex: 'scene'},
	rockSeed: {buffers: [MESH], fragment: 'depthOnly', onto: 'seed', vertex: 'scene'},
	seed: {buffers: [MESH, STAMP], fragment: 'depthOnly', onto: 'seed', vertex: 'propDepth'},
	sky: {buffers: [], fragment: 'daylight', onto: 'paint', vertex: 'domeVertex'},
	solid: {buffers: [MESH, STAMP], fragment: 'propPaint', onto: 'paint', vertex: 'propSolid'},
	solidShade: {buffers: [MESH, STAMP], fragment: '', onto: 'shade', vertex: 'propSolidShade'},
	spray: {buffers: [EMITTER], fragment: 'fallsSpray', onto: 'over', vertex: 'fallsMist'},
	streamer: {buffers: [STAMP], fragment: 'vermilion', onto: 'paint', vertex: 'streamer'}
} as const satisfies Record<string, Program>

export const buildPrograms = Effect.fn('World.buildPrograms')(function* (engine: Engine, shader: Shader) {
	const device: GPUDevice = engine.device
	// The authored ground, the air around him, the plates of strokes and how they are read, and the clouds.
	const plates = device.createBindGroupLayout({
		entries: [
			{binding: 0, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 1, buffer: {}, visibility: GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT},
			{binding: 2, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 3, sampler: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 4, texture: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const plots = device.createBindGroupLayout({
		entries: [{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}]
	})
	const layouts = {
		meadow: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, plates, plots]}),
		scene: device.createPipelineLayout({bindGroupLayouts: [engine.frameLayout, plates]}),
		sun: device.createPipelineLayout({bindGroupLayouts: [engine.shadowLayout, plates]})
	}
	const land = Record.map(PROGRAMS, (program: Program) => {
		const onto = ONTO[program.onto]
		return Effect.promise(() =>
			device.createRenderPipelineAsync({
				depthStencil: {
					depthCompare: onto.compare,
					depthWriteEnabled: onto.writes,
					format: onto.layout === 'sun' ? 'depth16unorm' : engine.glass.depthFormat
				},
				...(String.isEmpty(program.fragment)
					? {}
					: {fragment: {...shader.stage(program.fragment), targets: onto.targets(engine.glass.format)}}),
				layout: layouts[onto.layout],
				primitive: {topology: onto.topology},
				vertex: {...shader.stage(program.vertex), buffers: Array.copy(program.buffers)}
			})
		)
	})
	const culling = yield* Effect.forkScoped(buildCulling(device))
	const made = yield* Effect.all(land, {concurrency: 'unbounded'})
	return {...made, culling: yield* Fiber.join(culling), plates, plots}
})
export type Programs = Effect.Success<ReturnType<typeof buildPrograms>>
