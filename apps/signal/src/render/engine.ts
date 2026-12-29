import {
	Array,
	Effect,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Semaphore,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Air} from './air.ts'
import {Faces, boxMasks, lantern, patch, sunlight} from './bundle.ts'
import type {BallTest, GpuShape} from './bundle.ts'
import {createCast} from './cast.ts'
import type {CastRenderer} from './cast.ts'
import {ChipClock, GpuPass} from './chip-clock.ts'
import type {Times} from './chip-clock.ts'
import commonWgsl from './common.wgsl?raw'
import countryWgsl from './country.wgsl?raw'
import {CutSides} from './cut-sides.ts'
import {paintDistance} from './distance-paint.ts'
import type {DistancePaint} from './distance-paint.ts'
import {Distance} from './distance.ts'
import {hourOf} from './hour.ts'
import {Lists} from './lists.ts'
import type {Reach} from './lists.ts'
import lookWgsl from './look.wgsl?raw'
import {lowShapes} from './low-shapes.ts'
import {Told, lyingOf, sidesOf} from './lying.ts'
import type {Ebb, Lying, Zone} from './lying.ts'
import type {Mask} from './mask.ts'
import {looseShadows} from './moving.ts'
import {FIRST_WORD, SlotType, blockReach} from './pack.ts'
import type {BlockLayer, BlockModel, BlockSlot} from './pack.ts'
import {FRAME, fillLight, makeNoiseTextureData, projectMatrix} from './palette.ts'
import {PAPER_BYTES, paintPaper} from './paper.ts'
import {Pools} from './pools.ts'
import {Ranges, chooseCountry, groundView} from './ranges.ts'
// One WebGPU renderer for terrain, blocks, cast figures, sky, reflections, ink tear and overlays (lab/style/walk/index.js).
import {Shader} from './shader.ts'
import shadowWgsl from './shadow.wgsl?raw'
import {SKY_BUFFER_BYTES, SKY_TEXTURE_BYTES, Sky} from './sky.ts'
import {StillPainter} from './still-painter.ts'
import {StreamStats, bindCorners, createStreams} from './streams.ts'
import type {ResidentBlock, ResidentSlot, StretchRenderBody} from './streams.ts'
import {STROKE_ROW} from './stroke-rows.ts'
import {Sun} from './sun.ts'
import {Tape} from './tape.ts'
import type {Brush} from './tape.ts'
import {Trees} from './trees.ts'
import type {Ground} from './trees.ts'
import treeWgsl from './trees.wgsl?raw'

import {clamp, f32, forRange, positiveMod, u32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {WIND} from '#rules/weather.ts'
import {timed} from '#stage/watch.ts'
import {standsStill} from '#stretch/signs.ts'

// Seconds the browser may take to hand over the graphics.
const ANSWER = 5
const NO_ZONE: Zone = {radius: 0, wash: 0, x: 0, z: 0}
const NO_EBB: Ebb = {radius: 0, x: 0, y: 0, z: 0}
const PEN_CUTOFFS: readonly number[] = [90, 260, 700, 2600, 0, 0]
// What each kind of slot is painted with, by its number in SlotType.
const COLOUR_PROGRAMS = [
	Option.some({cull: false, family: 0, frag: 'surface'}),
	Option.some({cull: false, family: 0, frag: 'sprout'}),
	Option.some({cull: true, family: 0, frag: 'lime'}),
	Option.some({cull: true, family: 0, frag: 'slabPaint'}),
	Option.none(),
	Option.some({cull: false, family: 1, frag: 'timber'}),
	Option.some({cull: true, family: 0, frag: 'dryPaint'}),
	Option.some({cull: true, family: 0, frag: 'floorDry'}),
	Option.some({cull: true, family: 0, frag: 'floorWet'}),
	Option.some({cull: false, family: 2, frag: 'timber'}),
	Option.some({cull: false, family: 3, frag: 'timber'})
]
// Where ink lies, one program paints wood, leaves and cloth: seldom on the glass, and each takes a phone a quarter of a second to build.
const INK_PROGRAMS = pipe(
	COLOUR_PROGRAMS,
	Array.take(SlotType.Foliage),
	Array.map(Option.map(one => ({...one, family: 0})))
)

export class RenderError {
	readonly _tag = 'RenderError'
	readonly cause: unknown
	readonly message: string
	constructor(options: {readonly cause: unknown; readonly message: string}) {
		this.cause = options.cause
		this.message = options.message
	}
}

export type CameraTuple = readonly [x: number, y: number, z: number, yaw: number, pitch: number, fov: number]

// What opens so that he is seen: middle east and south, half sizes, turn, from which height to which, and how far.
export type Opening = readonly [number, number, number, number, number, number, number, number]

export type RenderStateOptions = {
	readonly brush?: Float32Array
	// The light in the nearest cage: place, strength and turn.
	readonly cage?: Float32Array
	readonly cut?: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly ebb?: Ebb
	readonly flip?: boolean
	readonly foe?: readonly [number, number, number, number]
	readonly gate?: number
	// Under the feet of the Doorman nearest to him, where the ground is dark: place and how wide.
	readonly heavy?: Float32Array
	readonly hero?: readonly [x: number, y: number, z: number, behind: number]
	readonly near?: number
	readonly open?: readonly Opening[]
	readonly punch?: number
	readonly red?: number
	readonly sink?: number
	// 1 is paint, 0 ink.
	readonly style?: number
	readonly zone?: Zone
}

export type Landmark = {
	readonly destroy: () => void
	readonly light: ReturnType<typeof hourOf>
	readonly mirror: (pass: GPURenderPassEncoder) => void
	readonly paint: (pass: GPURenderPassEncoder) => void
	readonly prepare: (
		encoder: GPUCommandEncoder,
		frame: GPUBindGroup,
		width: number,
		height: number,
		stamps: {
			readonly bloom: Pick<GPURenderPassDescriptor, 'timestampWrites'>
			readonly scene: Pick<GPURenderPassDescriptor, 'timestampWrites'>
		}
	) => void
	readonly shadow: (pass: GPURenderPassEncoder, frame: GPUBindGroup) => void
	readonly step: (
		steps: readonly {readonly x: number; readonly y: number; readonly z: number}[],
		focus: {readonly x: number; readonly y: number; readonly z: number},
		time: number,
		options: {readonly calm: boolean}
	) => void
}

export type DrawOptions = {
	readonly cam: CameraTuple
	// Last thing over the picture.
	readonly glass?: (pass: GPURenderPassEncoder, viewProj: Float32Array<ArrayBuffer>) => void
	readonly landmark?: Landmark
	readonly line?: number
	readonly motes?: number
	readonly plane?: readonly [number, number, number, number]
	// Of the server's clock, which tells the hour and the weather.
	readonly seconds: number
	readonly state?: RenderStateOptions
	// Of the pictures.
	readonly time: number
}

// ShaderText keeps only the declarations each material actually uses.
export function worldShader(device: GPUDevice, label: string, material = '') {
	return new Shader(device, label, Array.join([lookWgsl, countryWgsl, treeWgsl, material], '\n'))
}

export type EngineOptions = {
	readonly animate?: (body: BlockLayer, seconds: number, ink: number, eye: Vec3, hero: Vec3) => void
	readonly effects?: (pass: GPURenderPassEncoder, viewProj: Float32Array) => void
	readonly mobile?: boolean
	readonly models?: readonly BlockModel[]
	readonly onCompile?: (group: string, count: number, start: number, ms: number) => void
	readonly onDeviceLost?: (reason: string) => void
	readonly onProgram?: (ratio: number) => void
	readonly onTimes?: Times
}

export type GlassPassInfo = {
	readonly depthFormat: GPUTextureFormat
	readonly format: GPUTextureFormat
	readonly samples: number
}

// Nothing open: 32 numbers of the frame.
const CLOSED = new Float32Array(32)
const NO_BRUSH = new Float32Array(48)
const NO_CAGE = new Float32Array(8)

export type EngineMemory = {readonly buffers: number; readonly stretches: number; readonly textures: number}

export type Engine = {
	readonly add: (key: string, body: StretchRenderBody) => boolean
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	// Who is to be seen is written here before each picture.
	readonly cast: CastRenderer
	readonly country: Effect.Effect<void, RenderError>
	readonly destroy: () => void
	readonly device: GPUDevice
	readonly draw: (options: DrawOptions) => void
	readonly drop: (key: string) => void
	readonly fence: () => number
	readonly frameLayout: GPUBindGroupLayout
	readonly glass: GlassPassInfo
	readonly hillside: (keys: readonly string[], image: ImageBitmap) => void
	readonly init: (key: string, body: StretchRenderBody) => number
	readonly memory: () => EngineMemory
	readonly models: readonly BlockModel[]
	readonly next: (key: string, limit: number) => boolean
	readonly noise: Uint8Array
	readonly plant: (record: ArrayBuffer, ground: Ground) => void
	readonly shadowLayout: GPUBindGroupLayout
	readonly stats: StreamStats
	readonly warm: Effect.Effect<void>
}

type Programs = readonly Option.Option<GPURenderPipeline>[]

type InkPrograms = {inked: Programs; torn: Programs}

type StampSlot = {readonly bind: GPUBindGroup; readonly data: GPUBuffer; x: number; z: number}

type TileAddress = {x: number; z: number}

type ScreenTargets = {
	readonly attachments: readonly GPUTexture[]
	readonly byteLength: number
	readonly glass: GPUTexture
	readonly glassZ: GPUTexture
	readonly h: number
	readonly mirrorGroup: GPUBindGroup
	readonly msaa: Option.Option<GPUTexture>
	readonly paperGroup: GPUBindGroup
	readonly w: number
	readonly z: GPUTexture
}

function depthView(tex: GPUTexture, options: {readonly store: boolean}) {
	return {
		depthClearValue: 1,
		depthLoadOp: 'clear' as const,
		depthStoreOp: options.store ? ('store' as const) : ('discard' as const),
		view: tex.createView()
	} satisfies GPURenderPassDepthStencilAttachment
}

// Metres to which a piece of that radius keeps its silhouette, and its pen edges.
function rimReach(radius: number, piece: {readonly isShell: boolean}) {
	if (piece.isShell) return 14
	return radius > 1.6 ? 36 : 20
}

function penReach(radius: number) {
	if (radius > 1.2) return 150
	return radius > 0.6 ? 60 : 35
}

// The place in the drawing order of its plainer shape, or of the whole one if it has none.
function slotFrom(less: number, whole: number) {
	return less > 0 ? less : whole
}

type Cull = {
	readonly a0: number
	readonly a1: number
	readonly a3: number
	readonly a5: number
	readonly a7: number
	readonly a8: number
	readonly a9: number
	readonly a11: number
	readonly ex: number
	readonly ey: number
	readonly ez: number
	readonly floorOffset: number
	readonly floorY: number
	readonly inland: Uint8Array
	readonly isWet: boolean
	// Squared, of a metre on the glass, a metre away.
	readonly lens: number
	readonly level: boolean
	readonly main: boolean
	readonly mask: Mask
	readonly mir: boolean
	readonly open: boolean
	readonly order: ResidentBlock['drawOrder']
	readonly points: Float32Array
	readonly regions: ResidentBlock['regions']
	readonly rx: number
	readonly ry: number
	readonly travel: number
}
function reflectActor(options: Cull, j: number, x: number, y: number, z: number, r: number) {
	const p = j * 4
	const mirSlot = u32(options.regions.meta, Number.increment(p))
	if (mirSlot === 0 || x * x + y * y + z * z >= (30 + r) ** 2) return
	if (!options.isWet && (f32(options.regions.rays, p + 3) <= 2.8 || options.inland[j] === 1)) return
	const w = options.a3 * x + options.a11 * z
	const w0 = Math.abs(x * options.a0 + z * options.a8)
	const w1 = x * options.a1 + z * options.a9
	const radius = r + options.travel
	const m = w + (options.floorOffset - y) * options.a7
	if (
		!options.level ||
		(y + options.ey + r > options.floorY + 0.05 &&
			m + radius > 0.1 &&
			w0 < m + options.rx * radius &&
			Math.abs(w1 + (options.floorOffset - y) * options.a5) < m + options.ry * radius)
	) {
		options.order.append(Number.decrement(mirSlot), j)
	}
}
function appendActor(options: Cull, j: number, r: number, distSq: number) {
	const regions: ResidentBlock['regions'] = options.regions
	const size = f32(regions.big, j)
	if (size > 0 && size * size * options.lens < 4 * distSq) return
	const p = j * 4
	const small = f32(regions.tiny, j) * options.lens < distSq
	const tiny = small && u32(regions.least, 2 * j) > 0 && f32(regions.tiny2, j) * options.lens < distSq
	const paint = j * 2
	const rim = Number.increment(paint)
	const paintSlot = slotFrom(
		tiny ? u32(regions.least, paint) : 0,
		slotFrom(small ? u32(regions.less, paint) : 0, Number.increment(u32(regions.meta, p)))
	)
	const rimSlot = slotFrom(
		tiny ? u32(regions.least, rim) : 0,
		slotFrom(small ? u32(regions.less, rim) : 0, u32(regions.meta, p + 2))
	)
	options.order.append(Number.decrement(paintSlot), j)
	if (rimSlot > 0) {
		const slot = Number.decrement(rimSlot)
		if (distSq < (rimReach(r, {isShell: regions.slots[slot]?.type === 1}) + r) ** 2) options.order.append(slot, j)
	}
	if (distSq < penReach(r) ** 2) options.order.appendPens(regions.strokes, u32(options.regions.meta, p + 3))
}

function cullBlockActor(j: number, options: Cull) {
	const p = j * 4
	const x = f32(options.points, p) - options.ex
	const y = f32(options.points, Number.increment(p)) - options.ey
	const z = f32(options.points, p + 2) - options.ez
	const r = f32(options.points, p + 3)
	const radius = r + options.travel
	if (options.mir) reflectActor(options, j, x, y, z, r)
	if (!options.main) return
	const d = options.a3 * x + options.a11 * z + options.a7 * y
	if (
		d > blockReach(r) + r ||
		d + radius < 0.1 ||
		Math.abs(x * options.a0 + z * options.a8) > d + options.rx * radius ||
		Math.abs(x * options.a1 + z * options.a9 + options.a5 * y) > d + options.ry * radius
	) {
		return
	}
	if (!options.open && options.mask.behind(x, y, z, r)) return
	appendActor(options, j, r, x * x + y * y + z * z)
}
function layerReflects(area: ResidentSlot, draws: ResidentSlot['layers'][number]['draws'], eye: Vec3, sees: BallTest) {
	for (const draw of draws) {
		const r = Number.increment(draw.r)
		const centre = Option.getOrUndefined(draw.c)
		if (Predicate.isUndefined(centre)) return true
		const dx = area.origin[0] + centre[0] - eye[0]
		const dy = area.origin[1] + centre[1] - eye[1]
		const dz = area.origin[2] + centre[2] - eye[2]
		if (Math.hypot(dx, dy, dz) - r < 40 && sees(dx, dy, dz, r)) return true
	}
	return false
}

// Whether anything wet lies near by; without it the mirror holds only the sky.
function reflects(
	drawing: DrawOptions,
	rain: number,
	areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
	eye: Vec3,
	sees: BallTest
) {
	if (rain > 0 || Predicate.isNotUndefined(drawing.landmark)) return true
	if (Predicate.isUndefined(drawing.plane)) return false
	for (const area of MutableHashMap.values(areas)) {
		for (const layer of area.layers) {
			if (layer.kind === 'water' && layerReflects(area, layer.draws, eye, sees)) return true
		}
	}
	return false
}

type CloseEdgeMark = {
	readonly bearing: number
	readonly hi: number
	readonly lo: number
	readonly p: number
	readonly score: number
}

function collectCloseEdgeMarks(options: {
	readonly angle: number
	readonly block: ResidentBlock
	readonly eyeX: number
	readonly eyeY: number
	readonly eyeZ: number
	readonly frame: Float32Array
	readonly out: Uint32Array<ArrayBuffer>
	readonly shapes: readonly GpuShape[]
	readonly view: Float32Array
}) {
	const wallShape = options.shapes[0]
	if (Predicate.isUndefined(wallShape)) return Array.empty<CloseEdgeMark>()
	const b = options.block.v
	const edges = wallShape.edges
	const dpr = f32(options.frame, 54)
	const v0 = f32(options.view, 0)
	const v3 = f32(options.view, 3)
	const v8 = f32(options.view, 8)
	const v11 = f32(options.view, 11)
	const vScale = Math.hypot(v0, v8)
	return Array.flatMap(options.block.regions.edges, slot => {
		if (slot.mesh !== 0 || slot.count <= 0) return Array.empty<CloseEdgeMark>()
		const first = slot.begin - FIRST_WORD
		return pipe(
			slot.count,
			Array.makeBy(offset => first + offset),
			Array.filterMap(p => {
				const packed = u32(options.out, p)
				const i = Math.floor(packed / 256) * 20
				const e = (packed % 256) * 16
				const kind = f32(b, i + 3)
				const fam = f32(b, i + 15)
				if (
					(fam !== 1 && kind !== 22 && kind !== 21 && kind !== 27) ||
					f32(b, i + 7) >= 10 ||
					Math.abs(f32(edges, Number.increment(e)) - f32(edges, e + 5)) < 0.98
				) {
					return Result.failVoid
				}
				const u = f32(edges, e)
				const w = f32(edges, e + 2)
				const x = f32(b, i + 12) + f32(b, i) * u + f32(b, i + 8) * w - options.eyeX
				const z = f32(b, i + 14) + f32(b, i + 2) * u + f32(b, i + 10) * w - options.eyeZ
				const d = Math.hypot(x, z)
				if (!Number.between(d, {maximum: 7, minimum: 0.12})) return Result.failVoid
				const front = (x * f32(b, i + 8) + z * f32(b, i + 10)) * w < 0
				const side = (x * f32(b, i) + z * f32(b, i + 2)) * u < 0
				if (fam === 1 ? !front || (side && kind !== 33) : !front && !side) return Result.failVoid
				if ((Math.hypot(f32(b, i + 8), f32(b, i + 9), f32(b, i + 10)) / (options.angle * d)) * dpr <= 12) {
					return Result.failVoid
				}
				const height = Math.abs(f32(b, i + 5))
				const y = f32(b, i + 13) - options.eyeY
				const bearing = Math.atan2(x * v0 + z * v8, (x * v3 + z * v11) * vScale)
				return Result.succeed<CloseEdgeMark>({
					bearing,
					hi: (y + height * 0.5) / d,
					lo: (y - height * 0.5) / d,
					p,
					score: Number.min(height, 3) / d
				})
			})
		)
	})
}

function combCloseEdges(options: {
	readonly block: ResidentBlock
	readonly frame: Float32Array
	readonly heightPx: number
	readonly inverse: Float32Array
	readonly out: Uint32Array<ArrayBuffer>
	readonly shapes: readonly GpuShape[]
	readonly view: Float32Array
}) {
	const angle =
		((2 * f32(options.frame, 54)) / Number.max(1, options.heightPx)) *
		Math.hypot(f32(options.inverse, 4), f32(options.inverse, 5), f32(options.inverse, 6))
	const marks = collectCloseEdgeMarks({
		angle,
		block: options.block,
		eyeX: f32(options.frame, 48) - options.block.origin[0],
		eyeY: f32(options.frame, 49) - options.block.origin[1],
		eyeZ: f32(options.frame, 50) - options.block.origin[2],
		frame: options.frame,
		out: options.out,
		shapes: options.shapes,
		view: options.view
	})
	if (marks.length < 2) return
	const out = options.out
	const sorted = Array.sortWith(marks, Struct.get('score'), Order.flip(Order.Number))
	const maxGap = angle * 7.1
	const changed = MutableRef.make(false)
	forRange(1, sorted.length, i => {
		const m = sorted[i]
		if (Predicate.isUndefined(m)) return
		const spanM = m.hi - m.lo
		const cursor = {j: 0, killed: false}
		while (cursor.j < i && !cursor.killed) {
			const t = sorted[cursor.j]
			cursor.j += 1
			if (
				Predicate.isNotUndefined(t) &&
				out[t.p] !== 4_294_967_295 &&
				Math.abs(t.bearing - m.bearing) <= maxGap &&
				Number.min(m.hi, t.hi) - Number.max(m.lo, t.lo) >= 0.4 * Number.min(spanM, t.hi - t.lo)
			) {
				out[m.p] = 4_294_967_295
				changed.current = true
				cursor.killed = true
			}
		}
	})
	if (!changed.current) return
	for (const slot of options.block.regions.edges) {
		if (slot.mesh === 0) {
			const first = slot.begin - FIRST_WORD
			const write = MutableRef.make(first)
			forRange(first, first + slot.count, i => {
				const val = u32(out, i)
				if (val !== 4_294_967_295) {
					out[write.current] = val
					MutableRef.increment(write)
				}
			})
			slot.count = write.current - first
			slot.pen = slot.count
		}
	}
}

function batchBlock(options: {
	readonly block: ResidentBlock
	readonly frame: Float32Array
	readonly heightPx: number
	readonly inverse: Float32Array
	readonly lying: Option.Option<Lying>
	readonly mask: Mask
	readonly queue: GPUQueue
	readonly reach: Reach
	readonly shapes: readonly GpuShape[]
}) {
	const regions: ResidentBlock['regions'] = options.block.regions
	const view: Float32Array = options.reach.wide
	const out: Uint32Array<ArrayBuffer> = options.block.drawOrder.words
	const ex = f32(options.frame, 48) - options.block.origin[0]
	const ey = f32(options.frame, 49) - options.block.origin[1]
	const ez = f32(options.frame, 50) - options.block.origin[2]
	const level = f32(options.frame, 157) > 0.9999
	const floorY = -f32(options.frame, 159) - options.block.origin[1]
	forRange(0, regions.slots.length, i => {
		regions.ends[i] = (regions.slots[i]?.first ?? FIRST_WORD) - FIRST_WORD
	})
	const points = options.block.movers.place(options.block.body)
	looseShadows(options.block, points, options.frame, view, options.reach.travel)
	const a0 = f32(view, 0)
	const a1 = f32(view, 1)
	const a3 = f32(view, 3)
	const a5 = f32(view, 5)
	const a7 = f32(view, 7)
	const a8 = f32(view, 8)
	const a9 = f32(view, 9)
	const a11 = f32(view, 11)
	const floorOffset = 2 * (floorY - ey)
	const lens =
		(options.heightPx / 2) ** 2 * (f32(options.frame, 1) ** 2 + f32(options.frame, 5) ** 2 + f32(options.frame, 9) ** 2)
	const rx = 1.02 * Math.hypot(1, a0, a8)
	const ry = 1.02 * Math.hypot(1, a1, a5, a9)
	const cull = {
		a0,
		a1,
		a3,
		a5,
		a7,
		a8,
		a9,
		a11,
		ex,
		ey,
		ez,
		floorOffset,
		floorY,
		inland: options.block.body.inland,
		isWet: f32(options.frame, 57) > 0,
		lens,
		level,
		main: false,
		mask: options.mask,
		mir: false,
		open: false,
		order: options.block.drawOrder,
		points,
		regions,
		rx,
		ry,
		travel: options.reach.travel
	}
	for (const cell of regions.bins) {
		const radius = cell.side + options.reach.travel
		const cx = cell.x - ex
		const cy = cell.y - ey
		const cz = cell.z - ez
		const depth = cx * a3 + cy * a7 + cz * a11
		const xProj = Math.abs(cx * a0 + cz * a8)
		const main =
			depth <= cell.reach + radius &&
			depth + radius > 0.1 &&
			xProj < depth + rx * radius &&
			Math.abs(cx * a1 + cy * a5 + cz * a9) < depth + ry * radius &&
			!options.mask.behind(cx, cy, cz, radius)
		const mirDepth = depth + (floorOffset - 2 * cy) * a7
		const mirInView =
			!level ||
			(mirDepth + radius > 0.1 &&
				xProj < mirDepth + rx * radius &&
				Math.abs(cx * a1 + (floorOffset - cy) * a5 + cz * a9) < mirDepth + ry * radius)
		const mir = cell.reflect && cx * cx + cy * cy + cz * cz < (30 + radius) ** 2 && mirInView
		if (main || mir) {
			cull.main = main
			cull.mir = mir
			cull.open = !main || options.mask.clear(cx, cy, cz, radius)
			const at = {i: 0}
			while (at.i < cell.ids.length) {
				cullBlockActor(u32(cell.ids, at.i), cull)
				at.i += 1
			}
		}
	}

	const offset = MutableRef.make(0)
	forRange(0, regions.slots.length, i => {
		const item = regions.slots[i]
		if (Predicate.isUndefined(item)) return
		const base = item.first - FIRST_WORD
		const end = regions.ends[i] ?? base
		const count = end - base
		item.count = count
		item.pen = count
		out.copyWithin(offset.current, base, end)
		item.begin = FIRST_WORD + offset.current
		offset.current += count
	})
	Option.map(options.lying, lying => {
		const eye: Vec3 = [f32(options.frame, 48), f32(options.frame, 49), f32(options.frame, 50)]
		const side = sidesOf(lying, eye, options.block.origin)
		for (const slot of regions.colour) slot.sides = options.block.drawOrder.part(slot, regions.rays, side)
	})
	combCloseEdges({
		block: options.block,
		frame: options.frame,
		heightPx: options.heightPx,
		inverse: options.inverse,
		out,
		shapes: options.shapes,
		view
	})
	if (offset.current > 0) {
		options.queue.writeBuffer(options.block.raw, options.block.order.offset, out, 0, offset.current)
	}
}

function emitFoliageDraw(pass: Brush, kind: string, q: ResidentSlot['layers'][number]['draws'][number], dist: number) {
	if (kind === 'grass') {
		// Where the blades are sorted by how long they stay, the ring says how many times over that share must be drawn so
		// that each has shrunk away before it is left out.
		const share = q.ring > 0 ? q.ring : 0.55
		const keep = Number.min(1, Number.max(0.1, 1.25 - Number.max(0, dist) / 26) + 0.02)
		const num = Number.min(q.count, Math.ceil(q.count * share * keep))
		if (dist < 9) pass.draw(11, num, 100, q.first)
		else if (dist < 34) pass.draw(7, num, 0, q.first)
		else pass.draw(5, num, 200, q.first)
		return
	}
	const leaves = Math.ceil(q.count * 0.55)
	if (!q.far && dist < 12) pass.draw(78, leaves, 0, q.first)
	else if (!q.far && dist < 34) pass.draw(42, leaves, 100, q.first)
	else pass.draw(18, leaves, 200, q.first)
}

function emitTerrainDraw(options: {
	readonly dist: number
	readonly layer: ResidentSlot['layers'][number]
	readonly pass: Brush
	readonly q: ResidentSlot['layers'][number]['draws'][number]
}) {
	if (Option.isSome(options.layer.index)) {
		options.pass.drawIndexed(options.q.count, 1, options.q.first)
	} else if (options.layer.kind === 'grass' || options.layer.kind === 'leaf') {
		emitFoliageDraw(options.pass, options.layer.kind, options.q, options.dist)
	} else if (options.layer.kind === 'pen') {
		options.pass.draw(options.dist > 28 ? 8 : 18, options.q.count, options.dist > 28 ? 18 : 0, options.q.first)
	} else if (options.layer.kind === 'spray') {
		options.pass.draw(4, options.q.count, 0, options.q.first)
	} else {
		options.pass.draw(options.q.count, 1, options.q.first)
	}
}

function findNextStampTile(options: {
	readonly addresses: readonly TileAddress[]
	readonly ax: number
	readonly az: number
	readonly side: number
	readonly x: number
	readonly z0: number
}) {
	if (Array.isReadonlyArrayEmpty(options.addresses)) {
		return Option.none<{readonly tileIdx: number; readonly tx: number; readonly tz: number}>()
	}
	const bestDist = MutableRef.make(Infinity)
	const bestTile = MutableRef.make(Option.none<{readonly tileIdx: number; readonly tx: number; readonly tz: number}>())
	forRange(options.az - 4, options.az + 4, tz => {
		forRange(options.ax - 4, options.ax + 4, tx => {
			const tileIdx = positiveMod(tz, options.side) * options.side + positiveMod(tx, options.side)
			const tile = options.addresses[tileIdx]
			if (Predicate.isUndefined(tile) || (tile.x === tx && tile.z === tz)) return
			const d = (tx * 4 + 2 - options.x) ** 2 + (tz * 4 + 2 - options.z0) ** 2
			if (d < bestDist.current) {
				bestDist.current = d
				bestTile.current = Option.some({tileIdx, tx, tz})
			}
		})
	})
	return bestTile.current
}

type NearLamp = {readonly d: number; readonly p: number; readonly x: number; readonly y: number; readonly z: number}

function forEachBoundBlock(
	areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
	fn: (area: ResidentSlot, block: ResidentBlock, bind: GPUBindGroup) => void
) {
	for (const area of MutableHashMap.values(areas)) {
		const b = Option.getOrUndefined(area.block)
		const bind = Option.getOrUndefined(Option.flatMap(area.block, Struct.get('bind')))
		if (Predicate.isNotUndefined(b) && Predicate.isNotUndefined(bind)) fn(area, b, bind)
	}
}

// A lamp keeps its six atlas faces even as neighbours change order. When
// a stretch arrives refresh one occupied row per picture, nearest first.
class Lanterns {
	private readonly revisions = Array.makeBy(8, Function.constant(-1))
	private find(frame: Float32Array, n: number, lamp: NearLamp) {
		return Array.findFirstIndex(this.revisions, (_, i) => {
			const o = 84 + i * 4
			return (
				i < n &&
				f32(frame, o) === Math.fround(lamp.x) &&
				f32(frame, Number.increment(o)) === Math.fround(lamp.y) &&
				f32(frame, o + 2) === Math.fround(lamp.z)
			)
		})
	}
	private seat(frame: Float32Array, wanted: readonly NearLamp[], revision: number) {
		const previous = f32(frame, 152)
		const count = Number.min(Number.increment(previous), wanted.length)
		const seats = Array.map(wanted, lamp =>
			Option.getOrElse(this.find(frame, Number.min(count, previous), lamp), Function.constant(-1))
		)
		const row = pipe(
			Array.findFirstIndex(this.revisions, (_, i) => i < count && !Array.contains(seats, i)),
			Option.zipWith(
				Array.findFirst(wanted, (_, i) => seats[i] === -1),
				(i, lamp) => {
					frame.set([lamp.x, lamp.y, lamp.z, lamp.p * 1.54], 84 + i * 4)
					return i
				}
			),
			Option.orElse(() => Array.findFirst(seats, i => i >= 0 && this.revisions[i] !== revision)),
			Option.getOrElse(Function.constant(-1))
		)
		if (row >= 0) this.revisions[row] = revision
		return {changed: row >= 0 || count !== previous, count, row}
	}
	update(options: {
		readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
		readonly eye: Vec3
		readonly frame: Float32Array
		readonly maxLamps: number
		readonly night: number
		readonly rain: number
		readonly revision: number
	}) {
		const glow = clamp(3.1 * options.night - 0.58) + 0.44 * options.rain
		const sorted =
			glow > 0
				? pipe(
						options.areas,
						MutableHashMap.values,
						Array.fromIterable,
						Array.flatMap(area => {
							const lamps = pipe(
								area.block,
								Option.flatMap(b => b.body.lamps),
								Option.orElse(() => Option.flatMap(area.body, Struct.get('lamps'))),
								Option.getOrUndefined
							)
							if (Predicate.isUndefined(lamps) || lamps.length < 4) return Array.empty<NearLamp>()
							return pipe(
								Math.floor(lamps.length / 4),
								Array.makeBy(idx => idx * 4),
								Array.filterMap(j => {
									const lx = f32(lamps, j) + area.origin[0]
									const ly = f32(lamps, Number.increment(j)) + area.origin[1]
									const lz = f32(lamps, j + 2) + area.origin[2]
									const d = (lx - options.eye[0]) ** 2 + (ly - options.eye[1]) ** 2 + (lz - options.eye[2]) ** 2
									return d < 625
										? Result.succeed<NearLamp>({d, p: f32(lamps, j + 3), x: lx, y: ly, z: lz})
										: Result.failVoid
								})
							)
						}),
						Array.sortWith(Struct.get('d'), Order.Number)
					)
				: Array.empty<NearLamp>()
		const change = this.seat(options.frame, Array.take(sorted, options.maxLamps), options.revision)
		options.frame.set([change.count, glow, Math.sin(Math.PI * options.night) ** 2], 152)
		const clampedGlow = clamp(glow)
		forRange(0, change.count, i => {
			options.frame.set([1, 0.51, 0.22, clampedGlow], 116 + i * 4)
		})
		return change
	}
}

function stampSpread(stamp: Option.Option<GPURenderPassTimestampWrites>) {
	return Option.match(stamp, {onNone: Record.empty, onSome: timestampWrites => ({timestampWrites})})
}

function hasDryReflections(areas: MutableHashMap.MutableHashMap<string, ResidentSlot>) {
	for (const area of MutableHashMap.values(areas)) {
		if (Option.contains(area.key, 'lisbon')) return true
		if (
			pipe(
				area.body,
				Option.flatMap(Struct.get('light')),
				Option.flatMap(Struct.get('wet')),
				Option.exists(level => level > 0.01)
			)
		) {
			return true
		}
	}
	return false
}

function stampOf(clock: Option.Option<ChipClock>, id: number) {
	return Option.map(clock, one => one.pass(id))
}

function submitFramePasses(options: {
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly cast: CastRenderer
	readonly clock: Option.Option<ChipClock>
	readonly context: GPUCanvasContext
	readonly cubes: GPUTexture
	readonly drawBlocks: (pass: Brush, phase: number, stamp: Option.Option<StampSlot>) => void
	readonly drawTerrain: (pass: Brush, phase: number, stamp: Option.Option<StampSlot>) => void
	readonly dustPipe: Option.Option<GPURenderPipeline>
	readonly effects?: ((pass: GPURenderPassEncoder, viewProj: Float32Array) => void) | undefined
	readonly emitter: Option.Option<GPUBindGroup>
	readonly encoder: GPUCommandEncoder
	readonly eye: Vec3
	readonly eyeGroup: GPUBindGroup
	readonly faces: Faces
	readonly frame: Float32Array
	readonly glass?: ((pass: GPURenderPassEncoder, viewProj: Float32Array<ArrayBuffer>) => void) | undefined
	readonly haloPipe: Option.Option<GPURenderPipeline>
	readonly isWet: boolean
	readonly landmark: Option.Option<Landmark>
	readonly lightRoomDirty: MutableRef.MutableRef<boolean>
	readonly lightRoomPipe: Option.Option<GPUComputePipeline>
	readonly line: number
	readonly mirrorSkyDryPipe: Option.Option<GPURenderPipeline>
	readonly mirrorSkyPipe: Option.Option<GPURenderPipeline>
	readonly moved: ReturnType<Lanterns['update']>
	readonly movingDepth: GPUTexture
	readonly night: number
	readonly palette: Float32Array
	readonly projectLampPipe: Option.Option<GPURenderPipeline>
	readonly rain: number
	// Lists what the picture draws, where the lists are new.
	readonly record: () => void
	readonly skyPipe: GPURenderPipeline
	readonly stampStage: () => void
	readonly sun: Sun
	readonly sunMoved: boolean
	readonly tapes: {
		readonly blocks: Tape
		readonly land: Tape
		readonly lines: Tape
		readonly mirror: Tape
		readonly moving: Tape
		readonly pens: Tape
		readonly plants: Tape
		readonly rims: Tape
		readonly shadows: Tape
		readonly stones: Tape
		readonly wash: Tape
	}
	readonly targets: ScreenTargets
	readonly trees: Option.Option<Trees>
	readonly view: Float32Array<ArrayBuffer>
	readonly weatherPipe: Option.Option<GPURenderPipeline>
	readonly wipe: Option.Option<GPURenderPipeline>
}) {
	options.record()
	options.sun.draw(
		options.encoder,
		options.frame,
		pass => {
			options.drawTerrain(pass, 1, Option.none())
			// All of them at once, into the first of the four parts.
			if (options.sun.refresh) {
				Option.map(options.landmark, place => {
					place.shadow(pass, options.sun.group)
				})
				Option.map(options.trees, plants => {
					plants.shade({centre: options.sun.centre, group: options.sun.group, pass})
				})
			}
			options.drawBlocks(pass, 1, Option.none())
		},
		contact => options.drawBlocks(contact, 6, Option.none()),
		Option.map(options.clock, clock => ({
			height: () => clock.pass(GpuPass.SunHeight),
			shade: () => clock.pass(GpuPass.SunShade)
		}))
	)
	const motionPass = options.encoder.beginRenderPass({
		colorAttachments: [],
		depthStencilAttachment: depthView(options.movingDepth, {store: true}),
		...stampSpread(stampOf(options.clock, GpuPass.MovingShadow))
	})
	options.tapes.moving.play(motionPass)
	motionPass.setBindGroup(0, options.eyeGroup)
	options.cast.shadow(motionPass)
	motionPass.end()

	const lampCount = f32(options.frame, 152)
	if (lampCount === 0) {
		MutableRef.set(options.lightRoomDirty, false)
	} else if (options.moved.row >= 0) {
		const cubeTools = Option.getOrUndefined(Option.all([options.projectLampPipe, options.wipe]))
		if (Predicate.isNotUndefined(cubeTools)) {
			const pass = options.encoder.beginRenderPass({
				colorAttachments: [],
				depthStencilAttachment: {depthLoadOp: 'load', depthStoreOp: 'store', view: options.cubes.createView()},
				...stampSpread(stampOf(options.clock, GpuPass.LampCubes))
			})
			pass.setPipeline(cubeTools[1])
			pass.setBindGroup(0, options.eyeGroup)
			pass.setViewport(0, options.moved.row * 64, 384, 64, 0, 1)
			pass.setScissorRect(0, options.moved.row * 64, 384, 64)
			pass.draw(3)
			pass.setPipeline(cubeTools[0])
			forEachBoundBlock(options.areas, (_area, b, bind) => {
				pass.setBindGroup(1, bind)

				forRange(0, 6, face => {
					pass.setViewport(face * 64, options.moved.row * 64, 64, 64, 0, 1)
					pass.setScissorRect(face * 64, options.moved.row * 64, 64, 64)
					options.faces.project(
						pass,
						b,
						{least: 0.15, sees: lantern(options.frame, options.moved.row, face), square: true},
						7,
						(options.moved.row * 6 + face) * 4_194_304
					)
				})
			})
			pass.end()
			MutableRef.set(options.lightRoomDirty, true)
		}
	} else if (options.lightRoomDirty.current || options.sunMoved || options.moved.changed) {
		Option.zipWith(options.lightRoomPipe, options.emitter, (lightRoomPipe, emitter) => {
			const lightPass = options.encoder.beginComputePass(
				Option.match(stampOf(options.clock, GpuPass.LightRoom), {
					onNone: Function.constUndefined,
					onSome: timestampWrites => ({timestampWrites})
				})
			)
			lightPass.setPipeline(lightRoomPipe)
			lightPass.setBindGroup(0, emitter)
			lightPass.dispatchWorkgroups(12, 6, 12)
			lightPass.end()
			MutableRef.set(options.lightRoomDirty, false)
		})
	}

	pipe(
		options.landmark,
		Option.match({
			onNone: () =>
				Option.map(
					options.isWet
						? options.mirrorSkyPipe
						: Option.filter(options.mirrorSkyDryPipe, () => hasDryReflections(options.areas)),
					skyPipe => (pass: GPURenderPassEncoder) => {
						pass.setPipeline(skyPipe)
						pass.draw(3)
					}
				),
			onSome: place => Option.some(place.mirror)
		}),
		Option.map(paint => {
			const mirrorPass = options.encoder.beginRenderPass({
				colorAttachments: [
					{
						clearValue: [f32(options.palette, 4), f32(options.palette, 5), f32(options.palette, 6), 1],
						loadOp: 'clear',
						storeOp: 'store',
						view: options.targets.glass.createView()
					}
				],
				...(options.isWet ? {depthStencilAttachment: depthView(options.targets.glassZ, {store: false})} : {}),
				...stampSpread(stampOf(options.clock, GpuPass.Mirror))
			})
			if (options.isWet) {
				options.tapes.mirror.play(mirrorPass)
				mirrorPass.setBindGroup(0, options.targets.mirrorGroup)
				options.cast.mirror(mirrorPass)
			}
			mirrorPass.setBindGroup(0, options.targets.mirrorGroup)
			paint(mirrorPass)
			mirrorPass.end()
		})
	)

	options.stampStage()

	Option.map(options.landmark, place => {
		place.prepare(options.encoder, options.targets.paperGroup, options.targets.w, options.targets.h, {
			bloom: stampSpread(stampOf(options.clock, GpuPass.LagoonBloom)),
			scene: stampSpread(stampOf(options.clock, GpuPass.LagoonScene))
		})
	})
	const swapView = options.context.getCurrentTexture().createView()
	const mainColor: GPURenderPassColorAttachment = Option.match(options.targets.msaa, {
		onNone: () => ({loadOp: 'clear', storeOp: 'store', view: swapView}),
		onSome: msaa => ({loadOp: 'clear', resolveTarget: swapView, storeOp: 'discard', view: msaa.createView()})
	})
	const mainPass = options.encoder.beginRenderPass({
		colorAttachments: [mainColor],
		depthStencilAttachment: depthView(options.targets.z, {store: false}),
		...stampSpread(stampOf(options.clock, GpuPass.Main))
	})
	mainPass.setBindGroup(0, options.targets.paperGroup)
	const covered = f32(options.frame, 83) > 0
	options.cast.draw(mainPass, options.line, covered)
	options.tapes.stones.play(mainPass)
	options.tapes.blocks.play(mainPass)
	Option.match(options.landmark, {
		onNone: () => {
			options.tapes.plants.play(mainPass)
			options.tapes.land.play(mainPass)
			options.tapes.shadows.play(mainPass)
			mainPass.setBindGroup(0, options.targets.paperGroup)
			mainPass.setPipeline(options.skyPipe)
			mainPass.draw(3)
		},
		onSome: place => {
			mainPass.setBindGroup(0, options.targets.paperGroup)
			place.paint(mainPass)
		}
	})
	options.tapes.wash.play(mainPass)
	options.tapes.rims.play(mainPass)
	options.tapes.lines.play(mainPass)
	options.tapes.pens.play(mainPass)
	mainPass.setBindGroup(0, options.targets.paperGroup)
	if (covered) options.cast.reveal(mainPass, options.line)
	options.cast.lines(mainPass)
	if (lampCount > 0) {
		Option.map(options.haloPipe, haloPipe => {
			mainPass.setBindGroup(0, options.targets.paperGroup)
			mainPass.setPipeline(haloPipe)
			mainPass.draw(4, lampCount)
		})
	}
	if (f32(options.frame, 155) > 0) {
		Option.map(options.dustPipe, dustPipe => {
			mainPass.setBindGroup(0, options.targets.paperGroup)
			mainPass.setPipeline(dustPipe)
			mainPass.draw(4, options.night === 1 ? 396 : 1188)
		})
	}
	if (options.rain > 0) {
		Option.map(options.weatherPipe, weatherPipe => {
			mainPass.setBindGroup(0, options.targets.paperGroup)
			mainPass.setPipeline(weatherPipe)
			mainPass.draw(4, 1400)
		})
	}
	if (Predicate.isNotUndefined(options.effects)) {
		mainPass.setBindGroup(0, options.targets.paperGroup)
		options.effects(mainPass, options.view)
	}
	if (Predicate.isNotUndefined(options.glass)) options.glass(mainPass, options.view)
	mainPass.end()
}

function prepareAreaBlocks(options: {
	readonly animate?: ((body: BlockLayer, seconds: number, ink: number, eye: Vec3, hero: Vec3) => void) | undefined
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly eye: Vec3
	readonly frame: Float32Array
	readonly fresh: boolean
	readonly heightPx: number
	readonly ink: number
	readonly inverse: Float32Array
	readonly lying: Option.Option<Lying>
	readonly mask: Mask
	readonly queue: GPUQueue
	readonly reach: Reach
	readonly shapes: readonly GpuShape[]
	readonly time: number
}) {
	if (options.fresh) options.mask.look(options.eye, options.reach.travel)
	for (const area of MutableHashMap.values(options.areas)) {
		const areaBlock = Option.getOrUndefined(area.block)
		if (Predicate.isNotUndefined(areaBlock)) {
			const poseSlice = Option.getOrUndefined(areaBlock.poses)
			const poseBuf = Option.getOrUndefined(areaBlock.body.poses)
			if (
				Predicate.isNotUndefined(options.animate) &&
				Predicate.isNotUndefined(poseSlice) &&
				Predicate.isNotUndefined(poseBuf) &&
				Option.exists(areaBlock.body.actors, Array.isReadonlyArrayNonEmpty)
			) {
				options.animate(
					areaBlock.body,
					options.time,
					options.ink,
					[options.eye[0] - area.origin[0], options.eye[1] - area.origin[1], options.eye[2] - area.origin[2]],
					[f32(options.frame, 80), f32(options.frame, 81), f32(options.frame, 82)]
				)
				options.queue.writeBuffer(areaBlock.raw, poseSlice.offset, poseBuf)
			}
			if (options.fresh) {
				batchBlock({
					block: areaBlock,
					frame: options.frame,
					heightPx: options.heightPx,
					inverse: options.inverse,
					lying: options.lying,
					mask: options.mask,
					queue: options.queue,
					reach: options.reach,
					shapes: options.shapes
				})
			}
		}
	}
}

function writeTearStrike(options: {
	readonly angle: number
	readonly aspect: number
	readonly bladeBuf: GPUBuffer
	readonly cut: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly flip: boolean
	readonly queue: GPUQueue
	readonly red: number
	readonly strike: Float32Array
	readonly view: Float32Array
}) {
	const invX = Math.tan(options.angle * 0.5) * options.aspect
	const invY = Math.tan(options.angle * 0.5)
	forRange(0, 4, j => {
		options.strike.set(
			[
				f32(options.view, 4 * j) * invX,
				f32(options.view, Number.increment(4 * j)) * invY,
				-f32(options.view, 4 * j + 3)
			],
			4 * j
		)
	})
	Option.map(options.cut, cut => {
		const w = Number.max(
			1e-5,
			f32(options.view, 3) * cut.x +
				f32(options.view, 7) * cut.y +
				f32(options.view, 11) * cut.z +
				f32(options.view, 15)
		)
		const cx =
			((f32(options.view, 0) * cut.x +
				f32(options.view, 4) * cut.y +
				f32(options.view, 8) * cut.z +
				f32(options.view, 12)) /
				w) *
			invY *
			options.aspect
		const cy =
			((f32(options.view, 1) * cut.x +
				f32(options.view, 5) * cut.y +
				f32(options.view, 9) * cut.z +
				f32(options.view, 13)) /
				w) *
			invY
		const ang = 0.97 - cut.a
		const cosA = Math.cos(ang)
		const sinA = Math.sin(ang)
		forRange(0, 4, col => {
			const j = col * 4
			const sz = f32(options.strike, j + 2)
			const sx = f32(options.strike, j) + cx * sz
			const sy = f32(options.strike, Number.increment(j)) + cy * sz
			options.strike.set([cosA * sx - sinA * sy + (0.01 / 7) * sz, sinA * sx + cosA * sy + (1 / 7) * sz], j)
		})
	})
	options.strike.set([options.red], 3)
	options.strike.set([options.flip ? -1 : 1], 15)
	options.queue.writeBuffer(options.bladeBuf, 0, options.strike)
}

function writeGround(frame: Float32Array, state: RenderStateOptions) {
	const zone = state.zone ?? NO_ZONE
	const ebb = state.ebb ?? NO_EBB
	frame.set(state.cage ?? NO_CAGE, 296)
	frame.set(state.brush ?? NO_BRUSH, 304)
	frame.set(state.heavy ?? NO_CAGE, 284)
	frame.set([zone.x, zone.z, zone.radius, zone.wash, ebb.x, ebb.y, ebb.z, ebb.radius], 260)
	if (Predicate.isNotUndefined(state.foe)) frame.set(state.foe, 240)
}

function fieldOfView(camFov: number, aspect: number, punch = 0) {
	return (camFov > 0 ? camFov : Number.clamp(1.2 / aspect, {maximum: 1.39, minimum: 1.04})) * (1 - punch)
}

function writeFrameState(options: {
	readonly anchor: readonly [number, number, number, number, number, number]
	readonly angle: number
	readonly aspect: number
	readonly atlasPixels: number
	readonly bladeBuf: GPUBuffer
	readonly dpr: number
	readonly drawOptions: DrawOptions
	readonly eye: Vec3
	readonly frame: Float32Array
	readonly ink: number
	readonly line: number
	readonly motes: number
	readonly night: number
	readonly open: readonly Opening[]
	readonly queue: GPUQueue
	readonly rain: number
	readonly soles: readonly number[]
	readonly strike: Float32Array
	readonly targets: ScreenTargets
	readonly time: number
	readonly view: Float32Array
	readonly wasCut: boolean
}) {
	const [x, y, z0] = options.eye
	const state: RenderStateOptions = options.drawOptions.state ?? {}
	const styleValue = 1 - options.ink
	options.frame.set(
		[
			x,
			y,
			z0,
			options.time,
			options.targets.w,
			options.targets.h,
			options.dpr,
			options.open.length,
			styleValue,
			options.rain,
			options.night,
			0
		],
		48
	)
	options.frame.set(state.hero ?? [...options.eye, 0], 80)
	options.frame.set([0, options.line, options.anchor[1] - 1.66, options.atlasPixels], 148)
	options.frame.set([options.motes * (1 - options.rain) * (1 - options.night * 0.72)], 155)
	options.frame.set(options.drawOptions.plane ?? [0, 1, 0, 1.66 - y], 156)
	options.frame.set([options.anchor[0], options.anchor[1] - 1.66, options.anchor[2], options.drawOptions.seconds], 204)
	options.frame.set(CLOSED, 208)
	options.frame.set(Array.flatten(options.open), 208)
	options.frame.set(options.soles, 244)
	writeGround(options.frame, state)
	const tear = styleValue > 0 && styleValue < 1
	const cut = state.cut ?? Option.none()
	if (tear && (!options.wasCut || Option.isSome(cut))) {
		writeTearStrike({
			angle: options.angle,
			aspect: options.aspect,
			bladeBuf: options.bladeBuf,
			cut,
			flip: state.flip === true,
			queue: options.queue,
			red: state.red ?? 0,
			strike: options.strike,
			view: options.view
		})
	}
	return tear
}

// What is paint, what lies across the rim of the ink, and what is ink, each with its own program.
function runsOf(
	q: BlockSlot,
	style: {
		readonly closed: Programs
		readonly ink: number
		readonly isWet: boolean
		readonly lies: boolean
		readonly sets: InkPrograms
	}
) {
	const floor = q.type === SlotType.DryFloor && style.isWet ? SlotType.WetFloor : q.type
	const type = q.type === SlotType.DryPaving && style.isWet ? SlotType.Paving : floor
	const inky = type === SlotType.Foliage || type === SlotType.Cloth ? SlotType.Wood : type
	const painted = style.closed[type] ?? Option.none()
	if (style.ink >= 1) {
		return [{count: q.count, pipe: Option.orElse(style.sets.inked[inky] ?? Option.none(), () => painted)}]
	}
	if (!style.lies) return [{count: q.count, pipe: painted}]
	return [
		{count: q.sides.paint, pipe: painted},
		{count: q.sides.across, pipe: Option.orElse(style.sets.torn[inky] ?? Option.none(), () => painted)},
		{count: q.sides.ink, pipe: Option.orElse(style.sets.inked[inky] ?? Option.none(), () => painted)}
	]
}

function inkAt(state: RenderStateOptions, ink: number, cutSides: CutSides, anchorState: {readonly wasCut: boolean}) {
	const cut = Option.filter(Option.some(cutSides), () => anchorState.wasCut)
	Option.map(cut, sides => {
		sides.read(1 - ink)
	})
	return ink < 1
		? lyingOf(Option.fromUndefinedOr(state.zone), Option.fromUndefinedOr(state.ebb), cut)
		: Option.none<Lying>()
}
export const createEngine = Effect.fn('Render.createEngine')(function* (
	canvas: HTMLCanvasElement,
	options: EngineOptions = {}
) {
	if (Predicate.isUndefined(navigator.gpu)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU is unavailable in this browser'}))
	}
	const gpu = navigator.gpu
	const asked = performance.now()
	const adapter = yield* Effect.raceFirst(
		Effect.tryPromise({
			catch: cause => new RenderError({cause, message: 'Could not request WebGPU adapter'}),
			try: () => gpu.requestAdapter({powerPreference: 'high-performance'})
		}),
		standsStill('The graphics', MutableRef.make(0), ANSWER)
	)
	if (Predicate.isNull(adapter)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU adapter unavailable'}))
	}

	if (!adapter.features.has('shader-f16')) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU shader-f16 feature unavailable'}))
	}
	const requiredFeatures = Array.filter<GPUFeatureName>(
		['texture-compression-astc', 'timestamp-query', 'shader-f16'],
		feature => adapter.features.has(feature)
	)
	const device = yield* Effect.raceFirst(
		Effect.tryPromise({
			catch: cause => new RenderError({cause, message: 'Could not request WebGPU device'}),
			try: () => adapter.requestDevice({requiredFeatures})
		}),
		standsStill('The graphics', MutableRef.make(0), ANSWER)
	)

	if (Predicate.isNotUndefined(options.onDeviceLost)) {
		const notify = options.onDeviceLost
		yield* Effect.promise(() => device.lost).pipe(
			Effect.map(lostDetail => {
				notify(lostDetail.reason)
			}),
			Effect.forkScoped
		)
	}

	const rawContext = canvas.getContext('webgpu')
	if (Predicate.isNull(rawContext)) {
		device.destroy()
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'Could not acquire WebGPU canvas context'}))
	}
	const context: GPUCanvasContext = rawContext

	const format = gpu.getPreferredCanvasFormat()
	const depthFormat: GPUTextureFormat = 'depth24plus'
	context.configure({alphaMode: 'opaque', device, format})

	const clock = pipe(
		Option.fromUndefinedOr(options.onTimes),
		Option.filter(() => device.features.has('timestamp-query')),
		Option.map(tell => new ChipClock(device, tell))
	)
	const city = worldShader(device, 'Settled city')

	const VF = GPUShaderStage.VERTEX + GPUShaderStage.FRAGMENT

	const fullLayout = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {type: 'uniform'}, visibility: VF},
			{binding: 1, texture: {}, visibility: VF},
			{binding: 2, sampler: {}, visibility: VF},
			{binding: 3, texture: {sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 4, texture: {viewDimension: '2d-array'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 5, sampler: {type: 'comparison'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 7, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 8, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 9, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 10, buffer: {type: 'uniform'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 11, texture: {viewDimension: '3d'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 12, texture: {sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 13, sampler: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 14, texture: {viewDimension: '3d'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 15, sampler: {type: 'non-filtering'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 16, texture: {sampleType: 'depth'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 17, texture: {viewDimension: '2d-array'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 18, texture: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})

	const basicLayout = device.createBindGroupLayout({entries: [{binding: 0, buffer: {type: 'uniform'}, visibility: VF}]})
	const actorLayout = device.createBindGroupLayout({
		entries: [
			{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX},
			{binding: 1, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX},
			{binding: 3, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX},
			{binding: 5, buffer: {type: 'uniform'}, visibility: VF},
			{binding: 6, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}
		]
	})
	const edgeLayout = device.createBindGroupLayout({
		entries: [{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}]
	})
	const bakeLayout = device.createBindGroupLayout({
		entries: [
			{binding: 1, texture: {}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 7, texture: {}, visibility: GPUShaderStage.FRAGMENT}
		]
	})
	const treeLayout = device.createBindGroupLayout({
		entries: Array.makeBy(6, i => ({
			binding: 9 + i,
			buffer: {type: 'read-only-storage' as const},
			visibility: i === 0 || i === 1 || i === 4 ? VF : GPUShaderStage.VERTEX
		}))
	})
	const geoLayout = device.createBindGroupLayout({entries: [{binding: 5, buffer: {type: 'uniform'}, visibility: VF}]})
	const draftLayout = device.createBindGroupLayout({
		entries: [{binding: 0, texture: {}, visibility: GPUShaderStage.FRAGMENT}]
	})
	const stampLayout = device.createBindGroupLayout({entries: [{binding: 2, buffer: {type: 'uniform'}, visibility: VF}]})

	function pl(...bindGroupLayouts: GPUBindGroupLayout[]) {
		return device.createPipelineLayout({bindGroupLayouts})
	}
	const shadeLayout = pl(fullLayout, actorLayout, bakeLayout)
	const stageLayout = pl(fullLayout, actorLayout)
	const soloLayout = pl(fullLayout)
	const linesLayout = pl(fullLayout, actorLayout, edgeLayout)
	const simpleLayout = pl(basicLayout, actorLayout)
	const landLayout = pl(fullLayout, geoLayout, bakeLayout)
	const countryLayout = pl(fullLayout, geoLayout)
	const castLayout = pl(basicLayout, geoLayout)
	const stampMeshLayout = pl(fullLayout, geoLayout, stampLayout)
	const stampBlockLayout = pl(fullLayout, actorLayout, stampLayout)

	const corner: GPUVertexBufferLayout[] = [
		{
			arrayStride: 32,
			attributes: [
				{format: 'float32x3', offset: 0, shaderLocation: 0},
				{format: 'snorm8x4', offset: 12, shaderLocation: 1},
				{format: 'float32x2', offset: 16, shaderLocation: 2},
				{format: 'unorm8x4', offset: 24, shaderLocation: 3},
				{format: 'uint32', offset: 28, shaderLocation: 4}
			]
		}
	]
	const plant: GPUVertexBufferLayout[] = [
		{
			arrayStride: 32,
			attributes: [
				{format: 'float32x4', offset: 0, shaderLocation: 0},
				{format: 'float32x4', offset: 16, shaderLocation: 1}
			],
			stepMode: 'instance'
		}
	]
	const pens: GPUVertexBufferLayout[] = [
		{
			arrayStride: 56,
			attributes: [
				{format: 'float32x3', offset: 0, shaderLocation: 0},
				{format: 'float32x3', offset: 12, shaderLocation: 1},
				{format: 'float32x3', offset: 24, shaderLocation: 2},
				{format: 'float32x3', offset: 36, shaderLocation: 3},
				{format: 'float32x2', offset: 48, shaderLocation: 4}
			],
			stepMode: 'instance'
		}
	]
	const mist: GPUVertexBufferLayout[] = [
		{arrayStride: 16, attributes: [{format: 'float32x4', offset: 0, shaderLocation: 0}], stepMode: 'instance'}
	]

	const strokeRow: GPUVertexBufferLayout[] = [
		{
			arrayStride: STROKE_ROW,
			attributes: [
				{format: 'float32x3', offset: 0, shaderLocation: 0},
				{format: 'uint32', offset: 12, shaderLocation: 1},
				{format: 'float32x3', offset: 16, shaderLocation: 2},
				{format: 'float32', offset: 28, shaderLocation: 3},
				{format: 'snorm8x4', offset: 32, shaderLocation: 4},
				{format: 'snorm8x4', offset: 36, shaderLocation: 5},
				{format: 'float32x4', offset: 48, shaderLocation: 6}
			],
			stepMode: 'instance'
		}
	]
	const stoneRow: GPUVertexBufferLayout[] = [
		{
			arrayStride: STROKE_ROW,
			attributes: [
				{format: 'float32x3', offset: 0, shaderLocation: 0},
				{format: 'float32x3', offset: 16, shaderLocation: 1},
				{format: 'float32', offset: 28, shaderLocation: 2},
				{format: 'snorm8x4', offset: 32, shaderLocation: 3},
				{format: 'snorm8x4', offset: 36, shaderLocation: 4},
				{format: 'snorm8x4', offset: 40, shaderLocation: 5},
				{format: 'snorm8x4', offset: 44, shaderLocation: 6},
				{format: 'float32', offset: 48, shaderLocation: 7}
			],
			stepMode: 'instance'
		}
	]

	const mainSamples = options.mobile === true ? 1 : 4
	const maxLamps = options.mobile === true ? 4 : 8
	const mirrorScale = options.mobile === true ? 0.25 : 0.32

	const alphaBlend: GPUBlendState = {
		alpha: {dstFactor: 'one', srcFactor: 'zero'},
		color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
	}
	const additiveBlend: GPUBlendState = {
		alpha: {dstFactor: 'one', srcFactor: 'zero'},
		color: {dstFactor: 'one', srcFactor: 'src-alpha'}
	}

	const firstFrameClosed = Array.getSomes(COLOUR_PROGRAMS).length
	// 23 core + 5 trees + 10 closed + 7 cast + 4 paper + 5 sky = 54 first-frame pipelines (all compiled in parallel).
	const work = {ready: 0, total: 23 + 5 + firstFrameClosed + 7 + 4 + 5}
	function done() {
		work.ready += 1
		options.onProgram?.(Number.min(1, work.ready / work.total))
	}
	const timedGroup = Effect.fnUntraced(function* <A, E>(group: string, count: number, task: Effect.Effect<A, E>) {
		const start = performance.now()
		const out = yield* task
		const ms = performance.now() - start
		timed(`compile.${group}`, start)
		options.onCompile?.(group, count, start, ms)
		return out
	})
	const compile = Effect.fnUntraced(function* (spec: {
		readonly blend?: typeof alphaBlend
		readonly buffers?: GPUVertexBufferLayout[]
		readonly constants?: Readonly<Record<string, number>>
		readonly cull?: boolean
		readonly depth?: Option.Option<GPUTextureFormat>
		readonly frag?: string
		readonly layout: GPUPipelineLayout
		readonly samples?: number
		readonly silent?: boolean
		readonly target?: GPUTextureFormat
		readonly vert: string
	}) {
		const isStrip =
			spec.vert === 'sward' ||
			(Predicate.isNotUndefined(spec.blend) &&
				!Array.contains(['crest', 'leafCast', 'pebble', 'shell', 'treeCast'], spec.vert))
		const cull = spec.cull === true ? 'back' : 'none'
		const comparison = spec.vert === 'crest' ? 'equal' : 'less-equal'
		const depth = Option.map(
			spec.depth ?? Option.some(spec.samples === 1 ? ('depth16unorm' as const) : depthFormat),
			depthTarget =>
				({
					depthCompare: spec.vert === 'wipe' ? 'always' : comparison,
					depthWriteEnabled: Predicate.isUndefined(spec.blend),
					format: depthTarget
				}) satisfies GPUDepthStencilState
		)
		const surface: GPUColorTargetState = {format: spec.target ?? format}
		const target = Predicate.isNotUndefined(spec.blend) ? {...surface, blend: spec.blend} : surface
		const fragmentPart = Predicate.isNotUndefined(spec.frag)
			? {fragment: {...city.stage(spec.frag), constants: {...spec.constants}, targets: [target]}}
			: {}
		const built = yield* Effect.tryPromise({
			catch: cause => new RenderError({cause, message: `Shader pipeline failed: ${spec.vert}`}),
			try: () =>
				device.createRenderPipelineAsync({
					...Option.match(depth, {onNone: Record.empty, onSome: depthStencil => ({depthStencil})}),
					...fragmentPart,
					label: `City ${spec.vert}`,
					layout: spec.layout,
					multisample: {count: spec.samples ?? mainSamples},
					primitive: {
						cullMode: spec.vert === 'treeInk' ? 'front' : cull,
						frontFace: 'ccw',
						topology: isStrip ? 'triangle-strip' : 'triangle-list'
					},
					vertex: {...city.stage(spec.vert), buffers: spec.buffers ?? []}
				})
		})
		if (spec.silent === true) return built
		done()
		return built
	})

	const computes = Effect.fnUntraced(function* (entry: string, mode: {readonly silent?: boolean} = {}) {
		const built = yield* Effect.tryPromise({
			catch: cause => new RenderError({cause, message: `Compute pipeline failed: ${entry}`}),
			try: () => device.createComputePipelineAsync({compute: city.stage(entry), label: `City ${entry}`, layout: 'auto'})
		})
		if (mode.silent === true) return built
		done()
		return built
	})

	// For the pictures of the painted distance.
	const far = {constants: {paintOnly: 1}, depth: Option.some(depthFormat), samples: 1, target: 'rgba8unorm'} as const

	const programsFor = Effect.fnUntraced(function* (
		only: Readonly<Record<string, number>>,
		slots: typeof COLOUR_PROGRAMS,
		optionsFor: {readonly concurrency: number; readonly silent: boolean}
	) {
		return yield* Effect.all(
			Array.map(
				slots,
				Option.match({
					onNone: () => Effect.succeedNone,
					onSome: one =>
						Effect.asSome(
							compile({
								constants: {...only, family: one.family},
								cull: one.cull,
								frag: one.frag,
								layout: shadeLayout,
								silent: optionsFor.silent,
								vert: 'world'
							})
						)
				})
			),
			{concurrency: optionsFor.concurrency}
		)
	})

	const owned = Array.empty<GPUBuffer | GPUTexture>()
	function own(resource: GPUBuffer | GPUTexture) {
		owned[owned.length] = resource
	}
	const stats = new StreamStats()

	function makeBuffer(usage: number, source: ArrayBufferView | number) {
		const size = Predicate.isNumber(source) ? source : source.byteLength
		const aligned = Number.max(4, Math.ceil(size / 4) * 4)
		const buf = device.createBuffer({
			mappedAtCreation: !Predicate.isNumber(source),
			size: aligned,
			usage: usage + GPUBufferUsage.COPY_DST
		})
		if (!Predicate.isNumber(source)) {
			new Uint8Array(buf.getMappedRange()).set(new Uint8Array(source.buffer, source.byteOffset, size))
			buf.unmap()
		}
		own(buf)
		stats.addBuffer(aligned)
		return buf
	}

	function makeTexture(
		width: number,
		height: number,
		fmt: GPUTextureFormat = format,
		samples = 1,
		flags: number = GPUTextureUsage.RENDER_ATTACHMENT
	) {
		const usage = flags === GPUTextureUsage.RENDER_ATTACHMENT ? flags + GPUTextureUsage.TRANSIENT_ATTACHMENT : flags
		return device.createTexture({format: fmt, sampleCount: samples, size: [width, height], usage})
	}

	const wrap = device.createSampler({
		addressModeU: 'repeat',
		addressModeV: 'repeat',
		magFilter: 'linear',
		maxAnisotropy: 4,
		minFilter: 'linear',
		mipmapFilter: 'linear'
	})
	const compare = device.createSampler({compare: 'less-equal', magFilter: 'linear', minFilter: 'linear'})
	const clampEdge = device.createSampler({magFilter: 'linear', minFilter: 'linear'})
	const nearestDepth = device.createSampler({})

	const noise = makeNoiseTextureData()
	const random = device.createTexture({
		format: 'rgba8unorm',
		size: [256, 256],
		usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING
	})
	device.queue.writeTexture({texture: random}, noise, {bytesPerRow: 1024}, [256, 256])
	own(random)
	stats.addTexture(256 * 256 * 4)

	// First-frame core pipelines only; mirror, distance, night/weather and ink permutations compile in background after uncover.
	const core = [
		compile({buffers: corner, cull: true, frag: 'landPaint', layout: landLayout, vert: 'terrain'}),
		compile({buffers: corner, frag: 'river', layout: countryLayout, vert: 'tidal'}),
		compile({buffers: plant, frag: 'grassPrint', layout: countryLayout, vert: 'sward'}),
		compile({buffers: plant, frag: 'twigPaint', layout: countryLayout, vert: 'twig'}),
		compile({blend: alphaBlend, buffers: pens, frag: 'outline', layout: countryLayout, vert: 'landPen'}),
		compile({blend: alphaBlend, buffers: mist, frag: 'sprayPaint', layout: countryLayout, vert: 'sprayCard'}),
		compile({buffers: corner, layout: castLayout, samples: 1, vert: 'castTerrain'}),
		compile({buffers: corner, frag: 'settlePlace', layout: stampMeshLayout, samples: 1, vert: 'terrainPoint'}),
		compile({frag: 'settlePlace', layout: stampBlockLayout, samples: 1, vert: 'blockPoint'}),
		compile({layout: simpleLayout, samples: 1, vert: 'shade'}),
		compile({layout: simpleLayout, samples: 1, vert: 'swing'}),
		compile({blend: alphaBlend, buffers: [], frag: 'outline', layout: linesLayout, vert: 'stroke'}),
		compile({layout: simpleLayout, samples: 1, vert: 'height'}),
		compile({buffers: [], frag: 'sky', layout: soloLayout, vert: 'tri'}),
		compile({blend: alphaBlend, frag: 'leafContact', layout: stageLayout, vert: 'leafCast'}),
		compile({blend: alphaBlend, frag: 'outline', layout: stageLayout, vert: 'crest'}),
		compile({blend: alphaBlend, frag: 'shellInk', layout: stageLayout, vert: 'shell'}),
		computes('airTable'),
		compile({blend: alphaBlend, buffers: strokeRow, frag: 'reedInk', layout: stageLayout, vert: 'reed'}),
		compile({blend: alphaBlend, buffers: strokeRow, frag: 'footWash', layout: stageLayout, vert: 'foot'}),
		compile({buffers: strokeRow, frag: 'tuftPaint', layout: stageLayout, vert: 'tuft'}),
		compile({buffers: stoneRow, frag: 'pebblePaint', layout: shadeLayout, vert: 'pebble'}),
		compile({blend: alphaBlend, buffers: stoneRow, frag: 'pebblePaint', layout: shadeLayout, vert: 'pebble'})
	] as const
	const treeIds: GPUVertexBufferLayout[] = [
		{arrayStride: 4, attributes: [{format: 'uint32', offset: 0, shaderLocation: 0}], stepMode: 'instance'}
	]
	const treePass = {buffers: treeIds, layout: pl(fullLayout, treeLayout)}

	timed('device', asked)
	const compiled = performance.now()
	// Compile all first-frame groups in one parallel wave: core, trees, painted blocks, figures, paper and sky.
	const [corePipes, closedPrograms, programs, cast, paper, sky] = yield* Effect.all(
		[
			timedGroup('core', core.length, Effect.all(core, {concurrency: 'unbounded'})),
			timedGroup(
				'blocks',
				firstFrameClosed,
				programsFor({paintOnly: 1}, COLOUR_PROGRAMS, {concurrency: firstFrameClosed, silent: false})
			),
			timedGroup(
				'trees',
				5,
				Effect.all(
					{
						cast: compile({
							...treePass,
							blend: {alpha: {dstFactor: 'one', srcFactor: 'zero'}, color: {dstFactor: 'src', srcFactor: 'zero'}},
							frag: 'treeCastPaint',
							vert: 'treeCast'
						}),
						ink: compile({...treePass, frag: 'treeInkPaint', vert: 'treeInk'}),
						leaves: compile({...treePass, frag: 'treeLeafPaint', vert: 'treeLeafy'}),
						shade: compile({buffers: treeIds, layout: pl(basicLayout, treeLayout), samples: 1, vert: 'treeShade'}),
						solid: compile({...treePass, cull: true, frag: 'treeSolidPaint', vert: 'treeSolid'})
					},
					{concurrency: 'unbounded'}
				)
			),
			timedGroup(
				'figures',
				7,
				createCast({
					common: commonWgsl,
					depthFormat,
					device,
					format,
					frameLayout: fullLayout,
					onProgram: done,
					samples: mainSamples,
					shadowCommon: shadowWgsl,
					shadowDepthFormat: 'depth16unorm',
					shadowLayout: basicLayout
				})
			),
			timedGroup('paper', 4, paintPaper(device, random, wrap, done)),
			timedGroup('sky', 5, Sky.make(device, random, wrap, done))
		],
		{concurrency: 'unbounded'}
	)
	const [
		soil,
		river,
		grass,
		leaf,
		pen,
		spray,
		terrainDepth,
		bakeLand,
		bakeBlock,
		depthPipe,
		swingPipe,
		strokePipe,
		heightPipe,
		skyPipe,
		leafCastPipe,
		crestPipe,
		shellPipe,
		airPipe,
		reedPipe,
		footPipe,
		tuftPipe,
		pebblePipe,
		bedPipe
	] = corePipes
	timed('firstPrograms', compiled)

	const models = options.models ?? []
	const forms = [...models, ...lowShapes(models)]
	const points = new Float32Array(Number.sumAll(Array.map(forms, form => form.v.length)))
	const written = MutableRef.make(0)
	const shapes: readonly GpuShape[] = Array.map(forms, (model, id) => {
		// All closed forms in the parcel, including lower levels, wind outwards.
		const count = Math.floor(model.edges.length / 16)
		const lowest = Option.getOrUndefined(Array.last(models[id]?.levels ?? []))
		const coarse = pipe(
			forms,
			Array.findFirstIndex(entry => entry.v === (lowest?.v ?? model.v)),
			Option.getOrElse(() => id)
		)
		const base = written.current / 8
		points.set(model.v, written.current)
		written.current += model.v.length
		return {
			base,
			coarse,
			count,
			edge:
				count > 0
					? Option.some(
							device.createBindGroup({
								entries: [{binding: 0, resource: {buffer: makeBuffer(GPUBufferUsage.STORAGE, model.edges)}}],
								layout: edgeLayout
							})
						)
					: Option.none(),
			edges: model.edges,
			faces: model.i,
			i: makeBuffer(GPUBufferUsage.INDEX, model.i),
			n: model.i.length,
			source: model.v
		}
	})

	const lists = new Lists(models)
	const frame = new Float32Array(FRAME)
	const masks = shapes[0]?.n === 36 ? boxMasks(shapes[0]) : []
	const faces = new Faces(frame, shapes, masks, makeBuffer)
	const farFrame = new Float32Array(51)
	const farFaces = new Faces(farFrame, shapes, masks, makeBuffer)
	const book = makeBuffer(GPUBufferUsage.STORAGE, points)
	const palette = new Float32Array(24)
	const strike = new Float32Array(16)
	const frameBuf = makeBuffer(GPUBufferUsage.UNIFORM, frame.byteLength)
	const palBuf = makeBuffer(GPUBufferUsage.UNIFORM, 96)
	const bladeBuf = makeBuffer(GPUBufferUsage.UNIFORM, 64)
	const eyeGroup = device.createBindGroup({entries: [{binding: 0, resource: {buffer: frameBuf}}], layout: basicLayout})

	own(paper)
	stats.addTexture(PAPER_BYTES)
	const pools = new Pools(device)
	own(pools.sheet)
	stats.addTexture(pools.byteLength)
	stats.addTexture(SKY_TEXTURE_BYTES)
	stats.addBuffer(SKY_BUFFER_BYTES)
	const warmth = device.createTexture({
		dimension: '3d',
		format: 'rgba8unorm',
		label: 'Lamp probes',
		size: [48, 24, 288],
		usage: GPUTextureUsage.STORAGE_BINDING + GPUTextureUsage.TEXTURE_BINDING
	})
	const depthBinding: number = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
	const shadow = makeTexture(2048, 2048, 'depth16unorm', 1, depthBinding + GPUTextureUsage.COPY_DST)
	const movingDepth = makeTexture(2048, 2048, 'depth16unorm', 1, depthBinding)
	const ao = makeTexture(1024, 1024, 'depth16unorm', 1, depthBinding + GPUTextureUsage.COPY_DST)
	const cubes = makeTexture(384, 512, 'depth16unorm', 1, depthBinding)
	own(warmth)
	const nextShade = makeTexture(
		2048,
		2048,
		'depth16unorm',
		1,
		GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.COPY_SRC
	)
	const nextHeight = makeTexture(
		1024,
		1024,
		'depth16unorm',
		1,
		GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.COPY_SRC
	)
	const sunState = new Sun(device, basicLayout, makeBuffer(GPUBufferUsage.UNIFORM, frame.byteLength), {
		height: ao,
		nextHeight,
		nextShade,
		shade: shadow
	})
	own(nextShade)
	own(nextHeight)
	own(shadow)
	own(movingDepth)
	own(ao)
	own(cubes)
	// warmth (48*24*288*4) + 3*shadow2048 (2048*2048*2*3) + 2*ao1024 (1024*1024*2*2) + cubes (384*512*2) + air (128*16*4*8)
	stats.addTexture(48 * 24 * 288 * 4 + 2048 * 2048 * 6 + 1024 * 1024 * 4 + 384 * 512 * 2 + 128 * 16 * 4 * 8)

	const air = new Air(device, airPipe, frameBuf)
	own(air.table)
	const trees = MutableRef.make(Option.none<Trees>())
	const stream = createStreams({actorLayout, book, device, landLayout: geoLayout, own, stats})
	const tileSize = 192
	const side = 8
	const atlasPixels = tileSize * side
	const atlas = makeTexture(
		atlasPixels,
		atlasPixels,
		format,
		1,
		GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
	)
	const tileDepth = makeTexture(atlasPixels, atlasPixels, 'depth16unorm')
	own(atlas)
	own(tileDepth)
	stats.addTexture(atlasPixels * atlasPixels * 6)

	// Deferred pipelines compiled in background after the first frame lifts the cover.
	const deferred = {
		dustPipe: Option.none<GPURenderPipeline>(),
		emitter: Option.none<GPUBindGroup>(),
		farBlockPipe: Option.none<GPURenderPipeline>(),
		farLandPipe: Option.none<GPURenderPipeline>(),
		farOutlinePipe: Option.none<GPURenderPipeline>(),
		farTwigPipe: Option.none<GPURenderPipeline>(),
		haloPipe: Option.none<GPURenderPipeline>(),
		inkWarmed: false,
		lightRoomPipe: Option.none<GPUComputePipeline>(),
		mirrorPipe: Option.none<GPURenderPipeline>(),
		mirrorSkyDryPipe: Option.none<GPURenderPipeline>(),
		mirrorSkyPipe: Option.none<GPURenderPipeline>(),
		mirrorWarmed: false,
		projectLampPipe: Option.none<GPURenderPipeline>(),
		weatherPipe: Option.none<GPURenderPipeline>(),
		wipe: Option.none<GPURenderPipeline>()
	}
	const inkSets: InkPrograms = {
		inked: Array.map(INK_PROGRAMS, () => Option.none<GPURenderPipeline>()),
		torn: Array.map(INK_PROGRAMS, () => Option.none<GPURenderPipeline>())
	}
	const lightRoomDirty = MutableRef.make(false)
	const deferredConcurrency = options.mobile === true ? 2 : 4

	const warmMirror = timedGroup(
		'deferred.mirror',
		8,
		Effect.map(
			Effect.all(
				[
					Effect.map(
						compile({
							depth: Option.some(depthFormat),
							frag: 'mirrorInk',
							layout: simpleLayout,
							samples: 1,
							silent: true,
							vert: 'mirrorWorld'
						}),
						built => {
							deferred.mirrorPipe = Option.some(built)
						}
					),
					Effect.map(
						compile({
							buffers: [],
							constants: {mirrorScale},
							depth: Option.some(depthFormat),
							frag: 'mirrorSky',
							layout: soloLayout,
							samples: 1,
							silent: true,
							vert: 'tri'
						}),
						built => {
							deferred.mirrorSkyPipe = Option.some(built)
						}
					),
					Effect.map(
						compile({
							buffers: [],
							constants: {mirrorScale},
							depth: Option.none(),
							frag: 'mirrorSky',
							layout: soloLayout,
							samples: 1,
							silent: true,
							vert: 'tri'
						}),
						built => {
							deferred.mirrorSkyDryPipe = Option.some(built)
						}
					),
					cast.warm
				],
				{concurrency: deferredConcurrency, discard: true}
			),
			() => {
				deferred.mirrorWarmed = true
			}
		)
	)
	const warmFar = timedGroup(
		'deferred.far',
		4,
		Effect.all(
			[
				Effect.map(compile({...far, frag: 'farBlock', layout: shadeLayout, silent: true, vert: 'world'}), built => {
					deferred.farBlockPipe = Option.some(built)
				}),
				Effect.map(
					compile({...far, buffers: corner, frag: 'farLand', layout: landLayout, silent: true, vert: 'terrain'}),
					built => {
						deferred.farLandPipe = Option.some(built)
					}
				),
				Effect.map(
					compile({...far, buffers: plant, frag: 'farTwig', layout: countryLayout, silent: true, vert: 'twig'}),
					built => {
						deferred.farTwigPipe = Option.some(built)
					}
				),
				Effect.map(
					compile({
						...far,
						buffers: [],
						depth: Option.none(),
						frag: 'farOutline',
						layout: pl(fullLayout, draftLayout),
						silent: true,
						vert: 'tri'
					}),
					built => {
						deferred.farOutlinePipe = Option.some(built)
					}
				)
			],
			{concurrency: deferredConcurrency, discard: true}
		)
	)
	const warmNight = timedGroup(
		'deferred.night',
		7,
		Effect.all(
			[
				Effect.map(compile({layout: simpleLayout, samples: 1, silent: true, vert: 'projection'}), built => {
					deferred.projectLampPipe = Option.some(built)
				}),
				Effect.map(compile({buffers: [], layout: pl(basicLayout), samples: 1, silent: true, vert: 'wipe'}), built => {
					deferred.wipe = Option.some(built)
				}),
				Effect.map(computes('lightRoom', {silent: true}), built => {
					deferred.lightRoomPipe = Option.some(built)
					deferred.emitter = Option.some(
						device.createBindGroup({
							entries: [
								{binding: 0, resource: {buffer: frameBuf}},
								{binding: 5, resource: compare},
								{binding: 21, resource: cubes.createView()},
								{binding: 22, resource: warmth.createView()}
							],
							layout: built.getBindGroupLayout(0)
						})
					)
					lightRoomDirty.current = true
				}),
				Effect.map(
					compile({
						blend: additiveBlend,
						buffers: [],
						frag: 'halo',
						layout: soloLayout,
						silent: true,
						vert: 'lampCard'
					}),
					built => {
						deferred.haloPipe = Option.some(built)
					}
				),
				Effect.map(
					compile({
						blend: alphaBlend,
						buffers: [],
						frag: 'rainInk',
						layout: soloLayout,
						silent: true,
						vert: 'rainVertex'
					}),
					built => {
						deferred.weatherPipe = Option.some(built)
					}
				),
				Effect.map(
					compile({
						blend: alphaBlend,
						buffers: [],
						frag: 'rainInk',
						layout: soloLayout,
						silent: true,
						vert: 'dustVertex'
					}),
					built => {
						deferred.dustPipe = Option.some(built)
					}
				),
				pools.warm
			],
			{concurrency: deferredConcurrency, discard: true}
		)
	)
	const inkCount = Array.getSomes(INK_PROGRAMS).length
	const warmInk = timedGroup(
		'deferred.ink',
		inkCount * 2,
		Effect.map(
			Effect.all(
				[
					...Array.map(
						INK_PROGRAMS,
						Option.match({
							onNone: () => Effect.succeedNone,
							onSome: one =>
								Effect.asSome(
									compile({
										constants: {family: one.family, inkOnly: 1},
										cull: one.cull,
										frag: one.frag,
										layout: shadeLayout,
										silent: true,
										vert: 'world'
									})
								)
						})
					),
					...Array.map(
						INK_PROGRAMS,
						Option.match({
							onNone: () => Effect.succeedNone,
							onSome: one =>
								Effect.asSome(
									compile({
										constants: {family: one.family},
										cull: one.cull,
										frag: one.frag,
										layout: shadeLayout,
										silent: true,
										vert: 'world'
									})
								)
						})
					)
				],
				{concurrency: deferredConcurrency}
			),
			built => {
				inkSets.inked = Array.take(built, INK_PROGRAMS.length)
				inkSets.torn = Array.drop(built, INK_PROGRAMS.length)
				deferred.inkWarmed = true
			}
		)
	)
	const warm = Semaphore.makeUnsafe(1).withPermits(1)(
		Effect.suspend(() =>
			Option.isSome(deferred.mirrorPipe)
				? Effect.void
				: warmMirror.pipe(
						Effect.andThen(warmFar),
						Effect.andThen(warmNight),
						Effect.andThen(warmInk),
						Effect.ignore({log: 'Warn', message: 'Deferred shader compilation interrupted'})
					)
		)
	)

	function bindSheet(sheet: GPUTextureView) {
		return device.createBindGroup({
			entries: [
				{binding: 1, resource: atlas.createView()},
				{binding: 7, resource: sheet}
			],
			layout: bakeLayout
		})
	}
	const charts = bindSheet(random.createView({arrayLayerCount: 1, dimension: '2d'}))
	const hills = MutableRef.make<Readonly<Record<string, GPUBindGroup>>>({})
	const stamps: readonly StampSlot[] = Array.makeBy(1, () => {
		const buffer = makeBuffer(GPUBufferUsage.UNIFORM, 16)
		return {
			bind: device.createBindGroup({entries: [{binding: 2, resource: {buffer}}], layout: stampLayout}),
			data: buffer,
			x: 0,
			z: 0
		}
	})
	const stampData = new Float32Array(4)
	const addresses: readonly TileAddress[] = Array.makeBy(side * side, () => ({x: Infinity, z: Infinity}))

	const view = frame.subarray(0, 16)
	const sunView = frame.subarray(16, 32)
	const inverse = frame.subarray(32, 48)
	// Lisbon uses only landPaint. Compile the seven country terrain programs
	// after the first picture, before any country stretch is installed.
	const pigments = MutableRef.make<readonly GPURenderPipeline[]>([soil])
	const country = Semaphore.makeUnsafe(1).withPermits(1)(
		Effect.suspend(() =>
			pigments.current.length > 1
				? Effect.void
				: timedGroup(
						'country',
						7,
						Effect.map(
							Effect.all(
								Array.map(
									['fieldsPaint', 'stonePaint', 'westPaint', 'skylineInk', 'rifHand', 'rifCard', 'meeting'] as const,
									frag =>
										compile({buffers: corner, cull: true, frag, layout: landLayout, silent: true, vert: 'terrain'})
								),
								{concurrency: deferredConcurrency}
							),
							extra => {
								pigments.current = [soil, ...extra]
							}
						)
					)
		)
	)
	const family: Readonly<Record<string, GPURenderPipeline>> = {grass, land: soil, leaf, pen, spray, water: river}

	const screenTargets = MutableRef.make(Option.none<ScreenTargets>())

	function makeFrameBind(glassTex: GPUTexture, buffer: GPUBuffer, sheet: GPUTexture) {
		return device.createBindGroup({
			entries: [
				{binding: 0, resource: {buffer}},
				{binding: 1, resource: random.createView()},
				{binding: 2, resource: wrap},
				{binding: 3, resource: shadow.createView()},
				{binding: 4, resource: paper.createView()},
				{binding: 5, resource: compare},
				{binding: 7, resource: sky.texture.createView()},
				{binding: 8, resource: {buffer: bladeBuf}},
				{binding: 9, resource: glassTex.createView()},
				{binding: 10, resource: {buffer: palBuf}},
				{binding: 11, resource: warmth.createView()},
				{binding: 12, resource: ao.createView()},
				{binding: 13, resource: clampEdge},
				{binding: 14, resource: air.table.createView()},
				{binding: 15, resource: nearestDepth},
				{binding: 16, resource: movingDepth.createView()},
				{binding: 17, resource: sheet.createView({dimension: '2d-array'})},
				{binding: 18, resource: pools.sheet.createView()}
			],
			layout: fullLayout
		})
	}
	const distance = new Distance({
		bind: (buffer, sheet) => makeFrameBind(random, buffer, sheet),
		device,
		draftLayout,
		frame,
		outline: () => deferred.farOutlinePipe,
		own
	})
	// distance sheet (1664*656*5*4) + draft (184*1272*4) + depth (184*1272*4)
	stats.addTexture(1664 * 656 * 5 * 4 + 184 * 1272 * 8)
	const landRanges = new Ranges(makeBuffer)
	const eyeRanges = new Ranges(makeBuffer)
	const eyeFaces = new Faces(frame, shapes, masks, makeBuffer)
	// Those of the blocks are laid together, and those of the strokes and the ground.
	const tapes = {
		blocks: new Tape(),
		land: new Tape(),
		lines: new Tape(),
		mirror: new Tape(),
		moving: new Tape(),
		pens: new Tape(),
		plants: new Tape(),
		rims: new Tape(),
		shadows: new Tape(),
		stones: new Tape(),
		wash: new Tape()
	}

	const cutSides = new CutSides(strike, noise)
	const painter = new StillPainter(makeBuffer, lists, stream.areas, charts, {
		bed: bedPipe,
		lines: reedPipe,
		stones: pebblePipe,
		tufts: tuftPipe,
		wash: footPipe
	})

	const lamps = new Lanterns()
	const anchorState = {
		clear: true,
		open: '',
		px: Option.none<number>(),
		pz: Option.none<number>(),
		told: new Told(),
		wasCut: false
	}

	const fallbackFence = MutableRef.make(0)
	return {
		add: stream.add,
		areas: stream.areas,
		cast,
		country,
		destroy() {
			cast.destroy()
			pools.destroy()
			Option.map(screenTargets.current, targets => {
				for (const tex of targets.attachments) tex.destroy()
			})
			for (const item of owned) item.destroy()
			sky.destroy()
			Option.map(clock, one => {
				one.destroy()
			})
			context.unconfigure()
			device.destroy()
		},
		device,
		draw(drawOptions: DrawOptions) {
			const landmark = Option.fromUndefinedOr(drawOptions.landmark)
			const hour = Option.match(landmark, {onNone: () => hourOf(drawOptions.seconds), onSome: place => place.light})
			const forest = Option.filter(trees.current, () => Option.isNone(landmark))
			const state = drawOptions.state ?? {}
			const line = drawOptions.line ?? 2
			const ink = 1 - (state.style ?? 1)
			const targets = pipe(
				screenTargets.current,
				Option.filter(existing => existing.w === canvas.width && existing.h === canvas.height),
				Option.getOrElse(() => {
					const prevBytes = Option.match(screenTargets.current, {
						onNone: Function.constant(0),
						onSome: prev => {
							for (const tex of prev.attachments) tex.destroy()
							return prev.byteLength
						}
					})
					const safeW = Number.max(1, canvas.width)
					const safeH = Number.max(1, canvas.height)
					const msaaSamples = mainSamples > 1 ? mainSamples : 0
					const msaa = pipe(
						msaaSamples,
						Option.liftPredicate(n => n > 1),
						Option.map(samples => makeTexture(safeW, safeH, format, samples))
					)
					const zTex = makeTexture(safeW, safeH, depthFormat, mainSamples)
					const mw = Number.max(1, Math.ceil(safeW * mirrorScale))
					const mh = Number.max(1, Math.ceil(safeH * mirrorScale))
					const glassTex = makeTexture(
						mw,
						mh,
						format,
						1,
						GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
					)
					const glassZ = makeTexture(mw, mh, depthFormat)
					const byteLength = safeW * safeH * (msaaSamples + mainSamples) * 4 + mw * mh * 8
					stats.addTexture(byteLength - prevBytes)
					const nextTargets: ScreenTargets = {
						attachments: [...Option.toArray(msaa), zTex, glassTex, glassZ],
						byteLength,
						glass: glassTex,
						glassZ,
						h: safeH,
						mirrorGroup: makeFrameBind(random, frameBuf, distance.sheet),
						msaa,
						paperGroup: makeFrameBind(glassTex, frameBuf, distance.sheet),
						w: safeW,
						z: zTex
					}
					screenTargets.current = Option.some(nextTargets)
					distance.bind()
					return nextTargets
				})
			)

			const [x, y, z0, yaw, pitch, camFov] = drawOptions.cam
			const eye: Vec3 = [x, y, z0]
			landRanges.begin()
			chooseCountry(stream.areas, eye)
			const aspect = targets.w / targets.h
			const angle = fieldOfView(camFov, aspect, state.punch)
			const sink = state.sink ?? 0
			const mx = Math.hypot(1, 1 / (Math.tan(angle * 0.5) * aspect))
			const my = Math.hypot(1, 1 / Math.tan(angle * 0.5))
			projectMatrix({
				aspect,
				eye,
				fov: angle,
				gate: state.gate ?? 0,
				inv: inverse,
				near: state.near,
				out: view,
				pitch,
				sink,
				yaw
			})
			fillLight({...hour, frame, palette})
			sky.step(drawOptions.seconds)
			frame.set(
				[
					WIND.x,
					WIND.z,
					0.68 * hour.wind,
					Option.match(landmark, {onNone: Function.constant(0), onSome: Function.constant(1)})
				],
				292
			)

			const sx = f32(frame, 60)
			const sy = f32(frame, 61)
			const sz = f32(frame, 62)
			const dpr = targets.w / (canvas.clientWidth > 0 ? canvas.clientWidth : targets.w)
			const motes = drawOptions.motes ?? 0.45
			const encoder = device.createCommandEncoder()
			// Whether a ball, from the eye, is in the picture.
			function sees(dx: number, dy: number, dz: number, r: number) {
				const depth = f32(view, 3) * dx + f32(view, 7) * dy + f32(view, 11) * dz
				return (
					depth + r > 0.1 &&
					Math.abs(f32(view, 0) * dx + f32(view, 8) * dz) < depth + mx * r &&
					Math.abs(f32(view, 1) * dx + f32(view, 5) * dy + f32(view, 9) * dz) < depth + my * r
				)
			}

			// The camera ranks the four openings, including grouped foliage and awnings.
			const open = state.open ?? []
			const doors = Array.isReadonlyArrayEmpty(open)
				? ''
				: pipe(
						open,
						Array.filter(box => box[7] > 0.5),
						Array.map(box => `${Number.round(box[0] * 4, 0)},${Number.round(box[1] * 4, 0)}`),
						Array.join(';')
					)
			const door = doors !== anchorState.open
			anchorState.open = doors
			const anchor = sunState.begin([x, y, z0, sx, sy, sz], stream.revision(), {door}, sunView, addresses)
			// A replaced stretch changes the occluders. Reject all its old
			// impressions together, not a four-metre square at a time.
			anchorState.clear = sunState.needsClear(anchorState)
			faces.sun.set(sunState.matrix)
			anchorState.wasCut = writeFrameState({
				anchor,
				angle,
				aspect,
				atlasPixels,
				bladeBuf,
				dpr,
				drawOptions,
				eye,
				frame,
				ink,
				line,
				motes,
				night: hour.night,
				open,
				queue: device.queue,
				rain: hour.rain,
				soles: cast.soles(),
				strike,
				targets,
				time: drawOptions.time,
				view,
				wasCut: anchorState.wasCut
			})
			const lying = inkAt(state, ink, cutSides, anchorState)
			const needInk = ink > 0 || Option.isSome(lying)
			const rewarmBlocks = deferred.mirrorWarmed || (deferred.inkWarmed && needInk)
			deferred.mirrorWarmed = false
			deferred.inkWarmed &&= !needInk
			const fresh = lists.refresh({
				angle,
				areas: stream.areas,
				aspect,
				door,
				eye,
				frame,
				height: targets.h,
				revision: stream.revision(),
				sink,
				view,
				works: sunState.refresh || rewarmBlocks || !anchorState.told.holds(lying)
			})
			anchorState.told.keep(lying, {fresh: fresh.blocks})
			const skins = encoder.beginComputePass(
				Option.match(stampOf(clock, GpuPass.Skin), {
					onNone: Function.constUndefined,
					onSome: timestampWrites => ({timestampWrites})
				})
			)
			cast.compute(skins, {eye, mask: lists.mask, sees, zoom: Math.hypot(f32(view, 1), f32(view, 5), f32(view, 9))})
			skins.end()
			const moved = Option.match(Option.all([deferred.projectLampPipe, deferred.wipe]), {
				onNone: () => {
					frame.set([0, 0, 0], 152)
					return {changed: false, count: 0, row: -1}
				},
				onSome: () =>
					lamps.update({
						areas: stream.areas,
						eye,
						frame,
						maxLamps,
						night: hour.night,
						rain: hour.rain,
						revision: stream.revision()
					})
			})

			device.queue.writeBuffer(frameBuf, 0, frame)
			device.queue.writeBuffer(palBuf, 0, palette)
			air.update(
				encoder,
				frame,
				Option.map(clock, one => () => one.pass(GpuPass.Air))
			)
			pools.lay(
				encoder,
				eye,
				stream.areas,
				stream.revision(),
				hour.night,
				Option.map(clock, one => () => one.pass(GpuPass.Pools))
			)

			pipe(
				Option.all([deferred.farBlockPipe, deferred.farLandPipe, deferred.farTwigPipe, deferred.farOutlinePipe]),
				Option.filter(() => MutableHashMap.size(stream.areas) > 0 && !sunState.refresh),
				Option.map(farPipes => {
					const farPaint: DistancePaint = {
						areas: stream.areas,
						charts,
						faces: farFaces,
						pipes: {block: farPipes[0], land: farPipes[1], leaf: farPipes[2]},
						ranges: landRanges
					}
					distance.draw({
						encoder,
						eye,
						outlineStamp: Option.map(clock, one => () => one.pass(GpuPass.DistanceOutline)),
						paint: (pass, group, holds, at) => {
							farFrame.set(at, 48)
							paintDistance(farPaint, pass, group, holds)
							farFaces.upload(device.queue)
							landRanges.upload(device.queue)
						},
						seconds: drawOptions.time,
						stripStamp: Option.map(clock, one => () => one.pass(GpuPass.DistanceDraft)),
						version: stream.revision()
					})
				})
			)
			distance.put(frameBuf)

			prepareAreaBlocks({
				animate: options.animate,
				areas: stream.areas,
				eye,
				frame,
				fresh: fresh.blocks,
				// Choose authored prop meshes in screen points. A higher pixel density
				// sharpens their paint but does not put more trees in the street.
				heightPx: targets.h / dpr,
				ink,
				inverse,
				lying,
				mask: lists.mask,
				queue: device.queue,
				reach: lists.blocks,
				shapes,
				time: drawOptions.seconds
			})

			function drawTerrain(pass: Brush, phase: number, stamp: Option.Option<StampSlot>) {
				const terrain =
					phase === 1
						? {at: sunState.centre, group: sunState.group, part: sunState.part}
						: {at: eye, group: targets.paperGroup, part: -1}
				const ranges = phase === 0 || phase === 3 ? eyeRanges : landRanges
				pass.setBindGroup(0, terrain.group)
				for (const area of MutableHashMap.values(stream.areas)) {
					const [ox, oy, oz] = area.origin
					const localEye = Option.liftPredicate([x - ox, y - oy, z0 - oz] satisfies Vec3, () => phase === 0)
					const inside = groundView(
						area.origin,
						terrain.at,
						phase,
						stamp,
						(a, b, c, r) => lists.strokes.sees(a, b, c, r) && !lists.mask.behind(a, b, c, r)
					)
					const matchingLayers = Array.filter(area.layers, layer => {
						const nonZeroWants = phase === 3 ? layer.kind === 'pen' || layer.kind === 'spray' : layer.kind === 'land'
						return phase === 0 ? layer.kind !== 'pen' && layer.kind !== 'spray' : nonZeroWants
					})
					for (const layer of matchingLayers) {
						const paintLand = phase === 0 && layer.kind === 'land'
						const batch = {pigment: -1, start: ranges.start()}
						const nonDepthPipeline = phase === 2 ? bakeLand : (family[layer.kind] ?? soil)
						const layerPipeline = phase === 1 ? terrainDepth : nonDepthPipeline
						forRange(0, layer.draws.length, drawIdx => {
							const q = layer.draws[drawIdx]
							if (Predicate.isUndefined(q) || !(phase === 1 ? sunState.visible(q) : q.visible) || q.count <= 0) return
							const dist = MutableRef.make(0)
							if (
								!Option.match(q.c, {
									onNone: Function.constTrue,
									onSome: center => {
										const gx = ox + center[0]
										const gy = oy + center[1]
										const gz = oz + center[2]
										const r = Number.increment(q.r)
										if (!inside(center[0], center[1], center[2], r)) return false
										if (phase === 2 || phase === 1) return true
										const dx = gx - x
										const dy = gy - y
										const dz = gz - z0
										dist.current = Math.hypot(dx, dy, dz) - r
										const penCutoff = PEN_CUTOFFS[q.ring] ?? 90
										return !(
											(layer.kind === 'grass' && dist.current > 128) ||
											(layer.kind === 'pen' && dist.current > Number.min(150, penCutoff))
										)
									}
								})
							) {
								return
							}
							// GPU pipelines have no enumerable fields. Compare the packed paint number, not structural equality.
							const pigment = paintLand ? q.pigment : 0
							if (batch.pigment !== pigment) {
								const selected = pigment === 0 ? layerPipeline : (pigments.current[pigment] ?? soil)
								ranges.draw(pass, batch.start)
								batch.start = ranges.start()
								pass.setPipeline(selected)
								pass.setBindGroup(1, area.land)
								if (phase === 2) {
									Option.map(stamp, s => {
										pass.setBindGroup(2, s.bind)
									})
								}
								if (paintLand) {
									pass.setBindGroup(
										2,
										pipe(
											area.key,
											Option.flatMap(key => Record.get(hills.current, key)),
											Option.getOrElse(() => charts)
										)
									)
								}
								bindCorners(pass, layer)
								batch.pigment = pigment
							}
							if (!ranges.clip(layer, q, inside, terrain.part, localEye)) {
								emitTerrainDraw({dist: dist.current, layer, pass, q})
							}
						})
						ranges.draw(pass, batch.start)
					}
				}
			}
			function drawPieces(
				pass: Brush,
				b: ResidentBlock,
				phase: number,
				slots: readonly BlockSlot[],
				only: (type: number) => Option.Option<GPURenderPipeline>
			) {
				for (const q of slots) {
					const shape = shapes[q.mesh]
					if (q.count > 0 && Predicate.isNotUndefined(shape)) {
						const one = only(q.type)
						const at = MutableRef.make(q.begin)
						Array.forEach(
							Option.isSome(one)
								? [{count: q.count, pipe: one}]
								: runsOf(q, {
										closed: closedPrograms,
										ink,
										isWet: hour.rain > 0,
										lies: Option.isSome(lying),
										sets: inkSets
									}),
							run => {
								Option.map(run.pipe, program => {
									if (run.count === 0) return
									eyeFaces.add(program, shape, run.count, at.current)
								})
								at.current += run.count
							}
						)
					}
				}
				eyeFaces.draw(pass, b, phase, leafCastPipe)
			}

			function drawBlocks(pass: Brush, phase: number, stamp: Option.Option<StampSlot>) {
				const basic = phase === 1 || phase === 6 ? sunState.group : eyeGroup
				pass.setBindGroup(0, phase === 0 || phase === 2 || phase === 3 ? targets.paperGroup : basic)
				forEachBoundBlock(stream.areas, (_area, b, bind) => {
					pass.setBindGroup(1, bind)
					if (phase === 4) {
						drawPieces(pass, b, phase, b.regions.actors, () => Option.some(swingPipe))
					} else if (phase === 5) {
						if (Option.isSome(deferred.mirrorPipe)) {
							drawPieces(pass, b, phase, b.regions.reflection, Function.constant(deferred.mirrorPipe))
						}
					} else if (phase === 0) {
						pass.setBindGroup(2, charts)
						drawPieces(pass, b, phase, b.regions.colour, type =>
							type === SlotType.Leaves ? Option.some(leafCastPipe) : Option.none()
						)
					} else if (phase === 3) {
						drawPieces(pass, b, phase, b.regions.rims, type => Option.some(type === 1 ? shellPipe : crestPipe))
						pass.setPipeline(strokePipe)
						for (const q of b.regions.edges) {
							Option.map(shapes[q.mesh]?.edge ?? Option.none(), edgeBind => {
								if (q.count === 0) return
								pass.setBindGroup(2, edgeBind)
								pass.draw(18, q.count, 0, q.begin)
							})
						}
					} else if (phase === 2) {
						Option.map(stamp, t => {
							pass.setPipeline(bakeBlock)
							pass.setBindGroup(2, t.bind)
							faces.project(
								pass,
								b,
								{least: 0.3, sees: patch(t.x * 4 + 2, 0, t.z * 4 + 2, 2, 1e9), square: true},
								phase
							)
						})
					} else if (phase === 6) {
						pass.setPipeline(heightPipe)
						faces.project(
							pass,
							b,
							{
								least: 0.8,
								sees: patch(f32(sunState.next, 204), f32(sunState.next, 205), f32(sunState.next, 206), 16, 4),
								square: false
							},
							phase
						)
					} else {
						pass.setPipeline(depthPipe)
						faces.project(pass, b, {least: 1, sees: sunlight(sunState.matrix), square: false}, phase, 0, sunState.part)
					}
				})
			}

			submitFramePasses({
				areas: stream.areas,
				cast,
				clock,
				context,
				cubes,
				drawBlocks,
				drawTerrain,
				dustPipe: deferred.dustPipe,
				effects: options.effects,
				emitter: deferred.emitter,
				encoder,
				eye,
				eyeGroup,
				faces,
				frame,
				glass: drawOptions.glass,
				haloPipe: deferred.haloPipe,
				isWet: reflects(drawOptions, hour.rain, stream.areas, eye, sees),
				landmark,
				lightRoomDirty,
				lightRoomPipe: deferred.lightRoomPipe,
				line,
				mirrorSkyDryPipe: deferred.mirrorSkyDryPipe,
				mirrorSkyPipe: deferred.mirrorSkyPipe,
				moved,
				movingDepth,
				night: hour.night,
				palette,
				projectLampPipe: deferred.projectLampPipe,
				rain: hour.rain,
				record: () => {
					if (fresh.blocks) {
						eyeFaces.travel = lists.blocks.travel
						drawBlocks(tapes.moving.wind(), 4, Option.none())
						drawBlocks(tapes.mirror.wind(), 5, Option.none())
						drawBlocks(tapes.blocks.wind(), 0, Option.none())
						drawBlocks(tapes.rims.wind(), 3, Option.none())
						eyeFaces.upload(device.queue)
					}
					if (fresh.strokes) {
						lists.mask.look(eye, lists.strokes.travel)
						eyeRanges.begin()
						eyeRanges.travel = lists.strokes.travel
						painter.stones({group: targets.paperGroup, pass: tapes.stones.wind()})
						painter.wash({group: targets.paperGroup, pass: tapes.wash.wind()})
						painter.lines({group: targets.paperGroup, pass: tapes.lines.wind()})
						drawTerrain(tapes.land.wind(), 0, Option.none())
						drawTerrain(tapes.pens.wind(), 3, Option.none())
						painter.upload(device.queue)
						eyeRanges.upload(device.queue)
					}
					Option.map(forest, plants => {
						plants.tend([sx, sy, sz])
						if (!fresh.strokes && !plants.stale(anchor)) return
						// From where the strokes were listed, since these hold as long as those.
						lists.mask.look(lists.strokes.eye, lists.strokes.travel)
						plants.plan({
							anchor,
							areas: stream.areas,
							eye: lists.strokes.eye,
							lens: 1 / Math.tan(angle / 2) / 1.46,
							sees: (a, b, c, r) => lists.strokes.sees(a, b, c, r) && !lists.mask.behind(a, b, c, r)
						})
						lists.mask.look(eye, lists.strokes.travel)
						plants.draw({group: targets.paperGroup, pass: tapes.plants.wind()})
						plants.shadows({group: targets.paperGroup, pass: tapes.shadows.wind()})
					})
				},
				skyPipe,
				stampStage: () => {
					const dx = Option.match(anchorState.px, {onNone: Function.constant(0), onSome: prev => x - prev})
					const dz = Option.match(anchorState.pz, {onNone: Function.constant(0), onSome: prev => z0 - prev})
					const reach = 2 / Number.max(0.0001, Math.hypot(dx, dz))
					anchorState.px = Option.some(x)
					anchorState.pz = Option.some(z0)
					const ax = Math.floor((x + dx * reach) / 4)
					const az = Math.floor((z0 + dz * reach) / 4)
					const stampPass = MutableRef.make(Option.none<GPURenderPassEncoder>())
					for (const stamp of stamps) {
						Option.map(findNextStampTile({addresses, ax, az, side, x, z0}), picked => {
							const activePass = Option.getOrElse(stampPass.current, () => {
								const created = encoder.beginRenderPass({
									colorAttachments: [
										{
											clearValue: [0, 0, 0, 0],
											loadOp: anchorState.clear ? 'clear' : 'load',
											storeOp: 'store',
											view: atlas.createView()
										}
									],
									depthStencilAttachment: depthView(tileDepth, {store: false}),
									...stampSpread(stampOf(clock, GpuPass.Stamp))
								})
								anchorState.clear = false
								stampPass.current = Option.some(created)
								return created
							})
							stamp.x = picked.tx
							stamp.z = picked.tz
							const address = addresses[picked.tileIdx]
							if (Predicate.isNotUndefined(address)) {
								address.x = picked.tx
								address.z = picked.tz
							}
							stampData[0] = picked.tx * 4
							stampData[1] = picked.tz * 4
							stampData[2] = y
							stampData[3] = 0
							device.queue.writeBuffer(stamp.data, 0, stampData)
							const u = positiveMod(picked.tx, side) * tileSize
							const v = positiveMod(picked.tz, side) * tileSize
							activePass.setViewport(u, v, tileSize, tileSize, 0, 1)
							activePass.setScissorRect(u, v, tileSize, tileSize)
							drawTerrain(activePass, 2, Option.some(stamp))
							drawBlocks(activePass, 2, Option.some(stamp))
						})
					}
					Option.map(stampPass.current, pass => {
						pass.end()
					})
				},
				sun: sunState,
				sunMoved: sunState.moved,
				tapes,
				targets,
				trees: forest,
				view,
				weatherPipe: deferred.weatherPipe,
				wipe: deferred.wipe
			})
			landRanges.upload(device.queue)
			faces.upload(device.queue)
			Option.match(clock, {
				onNone: () => {
					device.queue.submit([encoder.finish()])
				},
				onSome: one => {
					one.submit(device.queue, encoder)
				}
			})
		},
		drop: stream.drop,
		fence: () =>
			Option.match(clock, {onNone: () => MutableRef.incrementAndGet(fallbackFence), onSome: one => one.fence()}),
		frameLayout: fullLayout,
		glass: {depthFormat, format, samples: mainSamples},
		hillside(keys, image) {
			const texture = device.createTexture({
				format: 'rgba8unorm',
				size: [image.width, image.height],
				usage: GPUTextureUsage.COPY_DST + GPUTextureUsage.TEXTURE_BINDING + GPUTextureUsage.RENDER_ATTACHMENT
			})
			own(texture)
			stats.addTexture(image.width * image.height * 4)
			device.queue.copyExternalImageToTexture({source: image}, {texture}, [image.width, image.height])
			image.close()
			const chart = bindSheet(texture.createView())
			hills.current = {...hills.current, ...Record.fromIterableWith(keys, key => Tuple.make(key, chart))}
		},
		init: stream.init,
		memory: () => ({
			buffers: stats.bufferBytes + stats.stretchBytes + cast.bufferBytes(),
			stretches: stats.stretches,
			textures: stats.textureBytes + cast.textureBytes()
		}),
		models,
		next: stream.next,
		noise,
		plant(record, ground) {
			trees.current = Option.some(new Trees({device, ground, layout: treeLayout, make: makeBuffer, programs, record}))
		},
		shadowLayout: basicLayout,
		stats,
		warm
	} satisfies Engine
})
