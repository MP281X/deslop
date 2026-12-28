// One WebGPU renderer for terrain, blocks, cast figures, sky, reflections, ink tear and overlays (lab/style/walk/index.js).
import {
	Array,
	Effect,
	Function,
	Latch,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Faces, boxMasks, lantern, patch, sunlight} from './bundle.ts'
import type {GpuShape} from './bundle.ts'
import {createCast} from './cast.ts'
import type {CastRenderer} from './cast.ts'
import commonWgsl from './common.wgsl?raw'
import {CutSides} from './cut-sides.ts'
import {paintDistance} from './distance-paint.ts'
import type {DistancePaint} from './distance-paint.ts'
import {Distance} from './distance.ts'
import {hourOf} from './hour.ts'
import {Lists} from './lists.ts'
import lookWgsl from './look.wgsl?raw'
import {lowShapes} from './low-shapes.ts'
import {lyingOf, sidesOf} from './lying.ts'
import type {Ebb, Lying, Zone} from './lying.ts'
import {TRAVEL} from './mask.ts'
import type {Mask} from './mask.ts'
import {FIRST_WORD, SlotType} from './pack.ts'
import type {BlockLayer, BlockModel, BlockSlot, Form} from './pack.ts'
import {fillLight, makeNoiseTextureData, projectMatrix} from './palette.ts'
import {paintPaper} from './paper.ts'
import {Pools} from './pools.ts'
import {Ranges, chooseCountry, groundView} from './ranges.ts'
import shadowWgsl from './shadow.wgsl?raw'
import {Sky} from './sky.ts'
import {StillPainter} from './still-painter.ts'
import type {StillView} from './still-painter.ts'
import {WIND} from './storm.ts'
import {StreamStats, bindCorners, createStreams} from './streams.ts'
import type {ResidentBlock, ResidentSlot, StretchRenderBody} from './streams.ts'
import {STROKE_ROW} from './stroke-rows.ts'

import {atNum, clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const FLASH = [
	[0.8, 0.74, 0.98, 0.16],
	[0.55, 0.47, 0.74, 0.1],
	[0.93, 0.8, 0.88, 0.14]
] as const
const NO_ZONE: Zone = {radius: 0, wash: 0, x: 0, z: 0}
const NO_EBB: Ebb = {radius: 0, x: 0, y: 0, z: 0}
const PEN_CUTOFFS: readonly number[] = [90, 260, 700, 2600, 0, 0]
const COLOUR_PROGRAMS: readonly Option.Option<string>[] = [
	Option.some('surface'),
	Option.some('sprout'),
	Option.some('lime'),
	Option.some('slabPaint'),
	Option.none(),
	Option.some('lime'),
	Option.some('lime'),
	Option.some('timber'),
	...Array.makeBy(8, () => Option.some('lime')),
	Option.some('dryPaint'),
	Option.some('timber'),
	Option.some('timber'),
	Option.some('timber'),
	Option.some('floorDry'),
	Option.some('floorWet')
]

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
	readonly bolt?: Float32Array
	readonly cut?: Option.Option<{readonly a: number; readonly x: number; readonly y: number; readonly z: number}>
	readonly ebb?: Ebb
	readonly flip?: boolean
	readonly foe?: readonly [number, number, number, number]
	readonly gate?: number
	readonly hero?: Vec3
	readonly open?: readonly Opening[]
	readonly red?: number
	// 1 is paint, 0 ink.
	readonly style?: number
	readonly zone?: Zone
}

export type DrawOptions = {
	readonly cam: CameraTuple
	// Last thing over the picture.
	readonly glass?: (pass: GPURenderPassEncoder, viewProj: Float32Array<ArrayBuffer>) => void
	readonly line?: number
	readonly motes?: number
	readonly plane?: readonly [number, number, number, number]
	// Of the server's clock, which tells the hour and the weather.
	readonly seconds: number
	readonly state?: RenderStateOptions
	// Of the pictures.
	readonly time: number
}

export type EngineOptions = {
	readonly animate?: (body: BlockLayer, seconds: number, ink: number, eye: Vec3) => void
	readonly effects?: (pass: GPURenderPassEncoder, viewProj: Float32Array) => void
	readonly models?: readonly BlockModel[]
	readonly onDeviceLost?: (reason: string) => void
}

export type GlassPassInfo = {
	readonly depthFormat: GPUTextureFormat
	readonly format: GPUTextureFormat
	readonly samples: number
}

// Nothing open: 32 numbers of the frame.
const CLOSED = new Float32Array(32)
const NO_FLASH = new Float32Array(4)

export type Engine = {
	readonly add: (key: string, body: StretchRenderBody) => boolean
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	// Who is to be seen is written here before each picture.
	readonly cast: CastRenderer
	readonly destroy: () => void
	readonly device: GPUDevice
	readonly draw: (options: DrawOptions) => void
	readonly drop: (key: string) => void
	readonly frameLayout: GPUBindGroupLayout
	readonly glass: GlassPassInfo
	readonly init: (key: string, body: StretchRenderBody) => number
	readonly models: readonly BlockModel[]
	readonly next: (key: string, limit: number) => boolean
	readonly noise: Uint8Array
	readonly stats: StreamStats
}

type Programs = readonly Option.Option<GPURenderPipeline>[]

type InkPrograms = {readonly inked: Programs; readonly torn: Programs}

type StampSlot = {readonly bind: GPUBindGroup; readonly data: GPUBuffer; x: number; z: number}

type TileAddress = {x: number; z: number}

type ScreenTargets = {
	readonly attachments: readonly GPUTexture[]
	readonly glass: GPUTexture
	readonly glassZ: GPUTexture
	readonly h: number
	readonly mirrorGroup: GPUBindGroup
	readonly msaa: GPUTexture
	readonly paperGroup: GPUBindGroup
	readonly w: number
	readonly z: GPUTexture
}

function positiveMod(value: number, mod: number) {
	return ((value % mod) + mod) % mod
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

// Its pen lines, from where they are listed.
function appendPens(order: ResidentBlock['drawOrder'], strokes: Uint32Array, from: number) {
	if (from <= 0) return
	const slot = atNum(strokes, from)
	forRange(from + 2, atNum(strokes, Number.increment(from)), nth => {
		order.append(slot, atNum(strokes, nth))
	})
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
	readonly regions: ResidentBlock['regions']
	readonly rx: number
	readonly ry: number
}
function reflectActor(options: Cull, j: number, x: number, y: number, z: number, r: number) {
	const w = options.a3 * x + options.a11 * z
	const w0 = Math.abs(x * options.a0 + z * options.a8)
	const w1 = x * options.a1 + z * options.a9
	const p = j * 4
	const radius = r + TRAVEL
	const mirSlot = atNum(options.regions.meta, Number.increment(p))
	const m = w + (options.floorOffset - y) * options.a7
	const mirInFrustum =
		!options.level ||
		(y + options.ey + r > options.floorY + 0.05 &&
			m + radius > 0.1 &&
			w0 < m + options.rx * radius &&
			Math.abs(w1 + (options.floorOffset - y) * options.a5) < m + options.ry * radius)
	if (
		mirSlot > 0 &&
		((r > 2.8 && options.inland[j] !== 1) || options.isWet) &&
		x * x + y * y + z * z < (30 + r) ** 2 &&
		mirInFrustum
	) {
		options.order.append(Number.decrement(mirSlot), j)
	}
}
function appendActor(options: Cull, j: number, r: number, distSq: number) {
	const regions: ResidentBlock['regions'] = options.regions
	const size = atNum(regions.big, j)
	if (size > 0 && size * size * options.lens < 4 * distSq) return
	const p = j * 4
	const small = atNum(regions.tiny, j) * options.lens < distSq ? 1 : 0
	const tiny = small > 0 && atNum(regions.least, 2 * j) > 0 && atNum(regions.tiny2, j) * options.lens < distSq ? 1 : 0
	function choose(i: number, whole: number) {
		return slotFrom(tiny * atNum(regions.least, i), slotFrom(small * atNum(regions.less, i), whole))
	}
	options.order.append(Number.decrement(choose(j * 2, Number.increment(atNum(regions.meta, p)))), j)
	const rimSlot = choose(Number.increment(j * 2), atNum(regions.meta, p + 2))
	const isShell = options.regions.slots[Number.decrement(rimSlot)]?.type === 1
	if (rimSlot > 0 && distSq < (rimReach(r, {isShell}) + r) ** 2) {
		options.order.append(Number.decrement(rimSlot), j)
	}
	if (distSq < penReach(r) ** 2) appendPens(options.order, options.regions.strokes, atNum(options.regions.meta, p + 3))
}

function cullBlockActor(j: number, options: Cull) {
	const p = j * 4
	const x = atNum(options.regions.rays, p) - options.ex
	const y = atNum(options.regions.rays, Number.increment(p)) - options.ey
	const z = atNum(options.regions.rays, p + 2) - options.ez
	const r = atNum(options.regions.rays, p + 3)
	const radius = r + TRAVEL
	const w = options.a3 * x + options.a11 * z
	const w0 = Math.abs(x * options.a0 + z * options.a8)
	const w1 = x * options.a1 + z * options.a9
	if (options.mir) reflectActor(options, j, x, y, z, r)
	const d = w + options.a7 * y
	if (
		!options.main ||
		d > 105 + r ||
		(d > 48 + r && r < 1.6) ||
		d + radius < 0.1 ||
		w0 > d + options.rx * radius ||
		Math.abs(w1 + options.a5 * y) > d + options.ry * radius
	) {
		return
	}
	if (!options.open && options.mask.behind(x, y, z, r)) return
	appendActor(options, j, r, x * x + y * y + z * z)
}
// Whether anything wet lies near by; without it the mirror holds only the sky.
function reflects(
	drawing: DrawOptions,
	rain: number,
	areas: MutableHashMap.MutableHashMap<string, ResidentSlot>,
	eye: Vec3,
	sees: StillView['sees']
) {
	if (rain > 0) return true
	if (Predicate.isUndefined(drawing.plane)) return false
	for (const area of MutableHashMap.values(areas)) {
		const draws = pipe(
			area.layers,
			Array.filter(layer => layer.kind === 'water'),
			Array.flatMap(Struct.get('draws'))
		)
		for (const draw of draws) {
			const r = Number.increment(draw.r)
			if (
				Option.match(draw.c, {
					onNone: Function.constTrue,
					onSome: centre => {
						const dx = area.origin[0] + centre[0] - eye[0]
						const dy = area.origin[1] + centre[1] - eye[1]
						const dz = area.origin[2] + centre[2] - eye[2]
						return Math.hypot(dx, dy, dz) - r < 40 && sees(dx, dy, dz, r)
					}
				})
			) {
				return true
			}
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
	const dpr = atNum(options.frame, 54)
	return Array.flatMap(options.block.regions.edges, slot => {
		if (slot.mesh !== 0 || slot.count <= 0) return Array.empty<CloseEdgeMark>()
		const first = slot.begin - FIRST_WORD
		return pipe(
			slot.count,
			Array.makeBy(offset => first + offset),
			Array.filterMap(p => {
				const packed = atNum(options.out, p)
				const i = Math.floor(packed / 256) * 20
				const e = (packed % 256) * 16
				const kind = atNum(b, i + 3)
				const fam = atNum(b, i + 15)
				if (
					(fam !== 1 && kind !== 22 && kind !== 21 && kind !== 27) ||
					atNum(b, i + 7) >= 10 ||
					Math.abs(atNum(edges, Number.increment(e)) - atNum(edges, e + 5)) < 0.98
				) {
					return Result.failVoid
				}
				const u = atNum(edges, e)
				const w = atNum(edges, e + 2)
				const x = atNum(b, i + 12) + atNum(b, i) * u + atNum(b, i + 8) * w - options.eyeX
				const z = atNum(b, i + 14) + atNum(b, i + 2) * u + atNum(b, i + 10) * w - options.eyeZ
				const d = Math.hypot(x, z)
				if (!Number.between(d, {maximum: 7, minimum: 0.12})) return Result.failVoid
				const front = (x * atNum(b, i + 8) + z * atNum(b, i + 10)) * w < 0
				const side = (x * atNum(b, i) + z * atNum(b, i + 2)) * u < 0
				if (fam === 1 ? !front || (side && kind !== 33) : !front && !side) return Result.failVoid
				if ((Math.hypot(atNum(b, i + 8), atNum(b, i + 9), atNum(b, i + 10)) / (options.angle * d)) * dpr <= 12) {
					return Result.failVoid
				}
				const height = Math.abs(atNum(b, i + 5))
				const y = atNum(b, i + 13) - options.eyeY
				const bearing = Math.atan2(
					x * atNum(options.view, 0) + z * atNum(options.view, 8),
					(x * atNum(options.view, 3) + z * atNum(options.view, 11)) *
						Math.hypot(atNum(options.view, 0), atNum(options.view, 8))
				)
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
		((2 * atNum(options.frame, 54)) / Number.max(1, options.heightPx)) *
		Math.hypot(atNum(options.inverse, 4), atNum(options.inverse, 5), atNum(options.inverse, 6))
	const marks = collectCloseEdgeMarks({
		angle,
		block: options.block,
		eyeX: atNum(options.frame, 48) - options.block.origin[0],
		eyeY: atNum(options.frame, 49) - options.block.origin[1],
		eyeZ: atNum(options.frame, 50) - options.block.origin[2],
		frame: options.frame,
		out: options.out,
		shapes: options.shapes,
		view: options.view
	})
	if (marks.length < 2) return
	const sorted = Array.sortWith(marks, Struct.get('score'), Order.flip(Order.Number))
	const changed = MutableRef.make(false)
	forRange(1, sorted.length, i => {
		const m = sorted[i]
		if (Predicate.isUndefined(m)) return
		forRange(0, i, j => {
			const t = sorted[j]
			if (Predicate.isUndefined(t) || options.out[m.p] === 4_294_967_295) return
			if (options.out[t.p] === 4_294_967_295 || Math.abs(t.bearing - m.bearing) > angle * 7.1) return
			if (Number.min(m.hi, t.hi) - Number.max(m.lo, t.lo) < 0.4 * Number.min(m.hi - m.lo, t.hi - t.lo)) return
			options.out.set([4_294_967_295], m.p)
			changed.current = true
		})
	})
	if (!changed.current) return
	for (const slot of options.block.regions.edges) {
		if (slot.mesh === 0) {
			const first = slot.begin - FIRST_WORD
			const write = MutableRef.make(first)
			forRange(first, first + slot.count, i => {
				const val = atNum(options.out, i)
				if (val !== 4_294_967_295) {
					options.out.set([val], write.current)
					MutableRef.increment(write)
				}
			})
			slot.count = write.current - first
			slot.pen = slot.count
		}
	}
}

function looseShadows(block: ResidentBlock, ex: number, ey: number, ez: number) {
	const regions: ResidentBlock['regions'] = block.regions
	for (const item of regions.loose) {
		const j = item[0]
		const p = j * 4
		const r = atNum(regions.rays, p + 3)
		const dx = atNum(regions.rays, p) - ex
		const dy = atNum(regions.rays, Number.increment(p)) - ey
		const dz = atNum(regions.rays, p + 2) - ez
		if (dx * dx + dy * dy + dz * dz < (9 + r) ** 2) block.drawOrder.append(item[1], j)
	}
}
// A few isolated coarse pieces cost less in their full mesh's existing draw.
// Every possible piece already has a place reserved there.
function joinRuns(block: ResidentBlock, shapes: readonly GpuShape[]) {
	const regions: ResidentBlock['regions'] = block.regions
	for (const pair of regions.ups) {
		const [i, up] = pair
		const from = regions.slots[i]
		const into = regions.slots[up]
		if (Predicate.isNotUndefined(from) && Predicate.isNotUndefined(into)) {
			const a = from.first - FIRST_WORD
			const end = atNum(regions.ends, i)
			const b = atNum(regions.ends, up)
			const extra = (shapes[into.mesh]?.n ?? 0) - (shapes[from.mesh]?.n ?? 0)
			if (end > a && (end - a) * extra < (b > into.first - FIRST_WORD ? 1500 : 0)) {
				block.drawOrder.words.copyWithin(b, a, end)
				regions.ends[up] = b + (end - a)
				regions.ends[i] = a
			}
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
	readonly shapes: readonly GpuShape[]
	readonly view: Float32Array
}) {
	const regions: ResidentBlock['regions'] = options.block.regions
	const out: Uint32Array<ArrayBuffer> = options.block.drawOrder.words
	const ex = atNum(options.frame, 48) - options.block.origin[0]
	const ey = atNum(options.frame, 49) - options.block.origin[1]
	const ez = atNum(options.frame, 50) - options.block.origin[2]
	const level = atNum(options.frame, 157) > 0.9999
	const floorY = -atNum(options.frame, 159) - options.block.origin[1]
	forRange(0, regions.slots.length, i => {
		regions.ends[i] = (regions.slots[i]?.first ?? FIRST_WORD) - FIRST_WORD
	})
	looseShadows(options.block, ex, ey, ez)
	const a0 = atNum(options.view, 0)
	const a1 = atNum(options.view, 1)
	const a3 = atNum(options.view, 3)
	const a5 = atNum(options.view, 5)
	const a7 = atNum(options.view, 7)
	const a8 = atNum(options.view, 8)
	const a9 = atNum(options.view, 9)
	const a11 = atNum(options.view, 11)
	const floorOffset = 2 * (floorY - ey)
	const lens =
		(options.heightPx / 2) ** 2 *
		(atNum(options.frame, 1) ** 2 + atNum(options.frame, 5) ** 2 + atNum(options.frame, 9) ** 2)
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
		isWet: atNum(options.frame, 57) > 0,
		lens,
		level,
		main: false,
		mask: options.mask,
		mir: false,
		open: false,
		order: options.block.drawOrder,
		regions,
		rx,
		ry
	}
	for (const cell of regions.bins) {
		const radius = cell.side + TRAVEL
		const cx = cell.x - ex
		const cy = cell.y - ey
		const cz = cell.z - ez
		const depth = cx * a3 + cy * a7 + cz * a11
		const xProj = Math.abs(cx * a0 + cz * a8)
		const main =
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
			for (const j of cell.ids) cullBlockActor(j, cull)
		}
	}
	joinRuns(options.block, options.shapes)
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
		const eye: Vec3 = [atNum(options.frame, 48), atNum(options.frame, 49), atNum(options.frame, 50)]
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
		view: options.view
	})
	if (offset.current > 0) {
		options.queue.writeBuffer(options.block.raw, options.block.order.offset, out, 0, offset.current)
	}
}

function orientWallIndices(model: Form, id: number) {
	if (id !== 0 && id !== 4) return model.i
	const indices = Uint16Array.from(model.i)
	const v = model.v
	forRange(0, Math.floor(indices.length / 3), tri => {
		const j = tri * 3
		const a = 8 * atNum(indices, j)
		const b = 8 * atNum(indices, Number.increment(j))
		const c = 8 * atNum(indices, j + 2)
		const x = atNum(v, b) - atNum(v, a)
		const y = atNum(v, Number.increment(b)) - atNum(v, Number.increment(a))
		const z = atNum(v, b + 2) - atNum(v, a + 2)
		const gx = atNum(v, c) - atNum(v, a)
		const gy = atNum(v, Number.increment(c)) - atNum(v, Number.increment(a))
		const gz = atNum(v, c + 2) - atNum(v, a + 2)
		if (
			(y * gz - z * gy) * atNum(v, a + 3) + (z * gx - x * gz) * atNum(v, a + 4) + (x * gy - y * gx) * atNum(v, a + 5) <
			0
		) {
			const swap = atNum(indices, Number.increment(j))
			indices[Number.increment(j)] = atNum(indices, j + 2)
			indices[j + 2] = swap
		}
	})
	return indices
}

function emitFoliageDraw(
	pass: GPURenderPassEncoder,
	kind: string,
	q: ResidentSlot['layers'][number]['draws'][number],
	dist: number
) {
	if (kind === 'grass') {
		const num = Math.ceil(q.count * 0.55 * Number.min(1, Number.max(0.1, 1.25 - Number.max(0, dist) / 26) + 0.02))
		if (dist < 9) {
			pass.draw(11, num, 100, q.first)
			return 9 * num
		}
		if (dist < 34) {
			pass.draw(7, num, 0, q.first)
			return 5 * num
		}
		pass.draw(5, num, 200, q.first)
		return 3 * num
	}
	const leaves = Math.ceil(q.count * 0.55)
	if (!q.far && dist < 12) {
		pass.draw(78, leaves, 0, q.first)
		return 26 * leaves
	}
	if (!q.far && dist < 34) {
		pass.draw(42, leaves, 100, q.first)
		return 14 * leaves
	}
	pass.draw(18, leaves, 200, q.first)
	return 6 * leaves
}

function emitTerrainDraw(options: {
	readonly dist: number
	readonly layer: ResidentSlot['layers'][number]
	readonly pass: GPURenderPassEncoder
	readonly q: ResidentSlot['layers'][number]['draws'][number]
}) {
	if (Option.isSome(options.layer.index)) {
		options.pass.drawIndexed(options.q.count, 1, options.q.first)
		return options.q.count / 3
	}
	if (options.layer.kind === 'grass' || options.layer.kind === 'leaf') {
		return emitFoliageDraw(options.pass, options.layer.kind, options.q, options.dist)
	}
	if (options.layer.kind === 'pen') {
		const verts = options.dist > 28 ? 8 : 18
		options.pass.draw(verts, options.q.count, options.dist > 28 ? 18 : 0, options.q.first)
		return (options.dist > 28 ? 6 : 16) * options.q.count
	}
	if (options.layer.kind === 'spray') {
		options.pass.draw(4, options.q.count, 0, options.q.first)
		return options.q.count * 2
	}
	options.pass.draw(options.q.count, 1, options.q.first)
	return options.q.count / 3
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
				atNum(frame, o) === Math.fround(lamp.x) &&
				atNum(frame, Number.increment(o)) === Math.fround(lamp.y) &&
				atNum(frame, o + 2) === Math.fround(lamp.z)
			)
		})
	}
	private seat(frame: Float32Array, wanted: readonly NearLamp[], revision: number) {
		const previous = atNum(frame, 152)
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
							const lamps = Option.getOrUndefined(Option.flatMap(area.block, b => b.body.lamps))
							if (Predicate.isUndefined(lamps) || lamps.length < 4) return Array.empty<NearLamp>()
							return pipe(
								Math.floor(lamps.length / 4),
								Array.makeBy(idx => idx * 4),
								Array.filterMap(j => {
									const lx = atNum(lamps, j) + area.origin[0]
									const ly = atNum(lamps, Number.increment(j)) + area.origin[1]
									const lz = atNum(lamps, j + 2) + area.origin[2]
									const d = (lx - options.eye[0]) ** 2 + (ly - options.eye[1]) ** 2 + (lz - options.eye[2]) ** 2
									return d < 625
										? Result.succeed<NearLamp>({d, p: atNum(lamps, j + 3), x: lx, y: ly, z: lz})
										: Result.failVoid
								})
							)
						}),
						Array.sortWith(Struct.get('d'), Order.Number)
					)
				: Array.empty<NearLamp>()
		const change = this.seat(options.frame, Array.take(sorted, 8), options.revision)
		options.frame.set([change.count, glow, Math.sin(Math.PI * options.night) ** 2], 152)
		const clampedGlow = clamp(glow)
		forRange(0, change.count, i => {
			options.frame.set([1, 0.51, 0.22, clampedGlow], 116 + i * 4)
		})
		return change
	}
}

function renderLampProbes(options: {
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly cubes: GPUTexture
	readonly emitter: GPUBindGroup
	readonly encoder: GPUCommandEncoder
	readonly eyeGroup: GPUBindGroup
	readonly faces: Faces
	readonly frame: Float32Array
	readonly lightRoomPipe: GPUComputePipeline
	readonly projectLampPipe: GPURenderPipeline
	readonly row: number
	readonly wipe: GPURenderPipeline
}) {
	if (options.row >= 0) {
		const pass = options.encoder.beginRenderPass({
			colorAttachments: [],
			depthStencilAttachment: {depthLoadOp: 'load', depthStoreOp: 'store', view: options.cubes.createView()}
		})
		pass.setPipeline(options.wipe)
		pass.setBindGroup(0, options.eyeGroup)
		pass.setViewport(0, options.row * 64, 384, 64, 0, 1)
		pass.setScissorRect(0, options.row * 64, 384, 64)
		pass.draw(3)
		pass.setPipeline(options.projectLampPipe)
		forEachBoundBlock(options.areas, (_area, b, bind) => {
			pass.setBindGroup(1, bind)

			forRange(0, 6, face => {
				pass.setViewport(face * 64, options.row * 64, 64, 64, 0, 1)
				pass.setScissorRect(face * 64, options.row * 64, 64, 64)
				options.faces.project(
					pass,
					b,
					{least: 0.15, sees: lantern(options.frame, options.row, face), square: true},
					7,
					(options.row * 6 + face) * 4_194_304
				)
			})
		})
		pass.end()
	}
	const lightPass = options.encoder.beginComputePass()
	lightPass.setPipeline(options.lightRoomPipe)
	lightPass.setBindGroup(0, options.emitter)
	lightPass.dispatchWorkgroups(12, 6, 12)
	lightPass.end()
}

function refreshSunProjection(options: {
	readonly addresses: readonly TileAddress[]
	readonly anchor: Option.Option<readonly [number, number, number, number, number, number]>
	readonly areaCount: number
	readonly eye: Vec3
	readonly previous: number
	readonly sun: Vec3
	readonly sunView: Float32Array
}) {
	const [x, y, z0] = options.eye
	const [sx, sy, sz] = options.sun
	const relight = Option.exists(options.anchor, prev => Math.hypot(sx - prev[3], sy - prev[4], sz - prev[5]) > 0.028)
	if (!(
		Option.match(options.anchor, {
			onNone: Function.constTrue,
			onSome: prev => Math.hypot(x - prev[0], y - prev[1], z0 - prev[2]) > 6
		}) ||
		relight ||
		options.areaCount !== options.previous
	)) {
		return {anchor: options.anchor, previous: options.previous, refresh: false}
	}
	if (relight || Option.isNone(options.anchor) || options.areaCount !== options.previous) {
		for (const tile of options.addresses) tile.x = Infinity
	}
	projectMatrix({
		aspect: 1,
		eye: [x + sx * 110, y + sy * 110, z0 + sz * 110],
		fov: 0,
		out: options.sunView,
		pitch: -Math.asin(clamp(sy, -1, 1)),
		span: 29,
		yaw: Math.atan2(-sx, -sz)
	})
	return {anchor: Option.some(Tuple.make(x, y, z0, sx, sy, sz)), previous: options.areaCount, refresh: true}
}

function submitFramePasses(options: {
	readonly ao: GPUTexture
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly cast: CastRenderer
	readonly context: GPUCanvasContext
	readonly cubes: GPUTexture
	// Something opened or closed: its shadow does too.
	readonly door: boolean
	readonly drawBlocks: (pass: GPURenderPassEncoder, phase: number, stamp: Option.Option<StampSlot>) => void
	readonly drawTerrain: (pass: GPURenderPassEncoder, phase: number, stamp: Option.Option<StampSlot>) => void
	readonly dustPipe: GPURenderPipeline
	readonly effects?: ((pass: GPURenderPassEncoder, viewProj: Float32Array) => void) | undefined
	readonly emitter: GPUBindGroup
	readonly encoder: GPUCommandEncoder
	readonly eye: Vec3
	readonly eyeGroup: GPUBindGroup
	readonly faces: Faces
	readonly frame: Float32Array
	readonly glass?: ((pass: GPURenderPassEncoder, viewProj: Float32Array<ArrayBuffer>) => void) | undefined
	readonly haloPipe: GPURenderPipeline
	readonly isWet: boolean
	readonly lightRoomPipe: GPUComputePipeline
	readonly line: number
	readonly mirrorSkyPipe: GPURenderPipeline
	readonly moved: ReturnType<Lanterns['update']>
	readonly movingDepth: GPUTexture
	readonly night: number
	readonly painter: StillPainter
	readonly palette: Float32Array
	readonly projectLampPipe: GPURenderPipeline
	readonly rain: number
	readonly refresh: boolean
	readonly sees: StillView['sees']
	readonly shadow: GPUTexture
	readonly skyPipe: GPURenderPipeline
	readonly stampStage: () => void
	readonly stats: StreamStats
	readonly targets: ScreenTargets
	readonly view: Float32Array<ArrayBuffer>
	readonly weatherPipe: GPURenderPipeline
	readonly wipe: GPURenderPipeline
}) {
	if (options.refresh || options.door) {
		const pass = options.encoder.beginRenderPass({
			colorAttachments: [],
			depthStencilAttachment: depthView(options.shadow, {store: true})
		})
		options.drawTerrain(pass, 1, Option.none())
		options.drawBlocks(pass, 1, Option.none())
		pass.end()
		const contact = options.encoder.beginRenderPass({
			colorAttachments: [],
			depthStencilAttachment: depthView(options.ao, {store: true})
		})
		options.drawBlocks(contact, 6, Option.none())
		contact.end()
	}

	const motionPass = options.encoder.beginRenderPass({
		colorAttachments: [],
		depthStencilAttachment: depthView(options.movingDepth, {store: true})
	})
	options.drawBlocks(motionPass, 4, Option.none())
	motionPass.setBindGroup(0, options.eyeGroup)
	options.cast.shadow(motionPass)
	motionPass.end()

	if (atNum(options.frame, 152) > 0 && (options.moved.changed || options.refresh)) {
		renderLampProbes({
			areas: options.areas,
			cubes: options.cubes,
			emitter: options.emitter,
			encoder: options.encoder,
			eyeGroup: options.eyeGroup,
			faces: options.faces,
			frame: options.frame,
			lightRoomPipe: options.lightRoomPipe,
			projectLampPipe: options.projectLampPipe,
			row: options.moved.row,
			wipe: options.wipe
		})
	}

	const mirrorPass = options.encoder.beginRenderPass({
		colorAttachments: [
			{
				clearValue: [atNum(options.palette, 4), atNum(options.palette, 5), atNum(options.palette, 6), 1],
				loadOp: 'clear',
				storeOp: 'store',
				view: options.targets.glass.createView()
			}
		],
		depthStencilAttachment: depthView(options.targets.glassZ, {store: false})
	})
	if (options.isWet) {
		options.drawBlocks(mirrorPass, 5, Option.none())
		mirrorPass.setBindGroup(0, options.targets.mirrorGroup)
		options.cast.mirror(mirrorPass)
	}
	mirrorPass.setBindGroup(0, options.targets.mirrorGroup)
	mirrorPass.setPipeline(options.mirrorSkyPipe)
	mirrorPass.draw(3)
	mirrorPass.end()

	options.stampStage()

	const mainPass = options.encoder.beginRenderPass({
		colorAttachments: [
			{
				loadOp: 'clear',
				resolveTarget: options.context.getCurrentTexture().createView(),
				storeOp: 'discard',
				view: options.targets.msaa.createView()
			}
		],
		depthStencilAttachment: depthView(options.targets.z, {store: false})
	})
	mainPass.setBindGroup(0, options.targets.paperGroup)
	options.cast.draw(mainPass, options.line)
	const still = {eye: options.eye, group: options.targets.paperGroup, pass: mainPass, sees: options.sees}
	options.painter.stones(still)
	options.drawBlocks(mainPass, 0, Option.none())
	options.drawTerrain(mainPass, 0, Option.none())
	mainPass.setBindGroup(0, options.targets.paperGroup)
	mainPass.setPipeline(options.skyPipe)
	mainPass.draw(3)
	options.painter.wash(still)
	options.drawBlocks(mainPass, 3, Option.none())
	options.painter.lines(still)
	options.drawTerrain(mainPass, 3, Option.none())
	mainPass.setBindGroup(0, options.targets.paperGroup)
	options.cast.lines(mainPass)
	const lampCount = atNum(options.frame, 152)
	if (lampCount > 0) {
		mainPass.setBindGroup(0, options.targets.paperGroup)
		mainPass.setPipeline(options.haloPipe)
		mainPass.draw(4, lampCount)
	}
	if (atNum(options.frame, 155) > 0) {
		mainPass.setBindGroup(0, options.targets.paperGroup)
		mainPass.setPipeline(options.dustPipe)
		mainPass.draw(4, options.night === 1 ? 396 : 1188)
	}
	if (options.rain > 0) {
		mainPass.setBindGroup(0, options.targets.paperGroup)
		mainPass.setPipeline(options.weatherPipe)
		mainPass.draw(4, 1400)
	}
	if (Predicate.isNotUndefined(options.effects)) {
		mainPass.setBindGroup(0, options.targets.paperGroup)
		options.effects(mainPass, options.view)
	}
	if (Predicate.isNotUndefined(options.glass)) options.glass(mainPass, options.view)
	mainPass.end()
}

function prepareAreaBlocks(options: {
	readonly animate?: ((body: BlockLayer, seconds: number, ink: number, eye: Vec3) => void) | undefined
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
	readonly shapes: readonly GpuShape[]
	readonly time: number
	readonly view: Float32Array
}) {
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
				options.animate(areaBlock.body, options.time, options.ink, [
					options.eye[0] - area.origin[0],
					options.eye[1] - area.origin[1],
					options.eye[2] - area.origin[2]
				])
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
					shapes: options.shapes,
					view: options.view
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
				atNum(options.view, 4 * j) * invX,
				atNum(options.view, Number.increment(4 * j)) * invY,
				-atNum(options.view, 4 * j + 3)
			],
			4 * j
		)
	})
	Option.map(options.cut, cut => {
		const w = Number.max(
			1e-5,
			atNum(options.view, 3) * cut.x +
				atNum(options.view, 7) * cut.y +
				atNum(options.view, 11) * cut.z +
				atNum(options.view, 15)
		)
		const cx =
			((atNum(options.view, 0) * cut.x +
				atNum(options.view, 4) * cut.y +
				atNum(options.view, 8) * cut.z +
				atNum(options.view, 12)) /
				w) *
			invY *
			options.aspect
		const cy =
			((atNum(options.view, 1) * cut.x +
				atNum(options.view, 5) * cut.y +
				atNum(options.view, 9) * cut.z +
				atNum(options.view, 13)) /
				w) *
			invY
		const ang = 0.97 - cut.a
		const cosA = Math.cos(ang)
		const sinA = Math.sin(ang)
		forRange(0, 4, col => {
			const j = col * 4
			const sz = atNum(options.strike, j + 2)
			const sx = atNum(options.strike, j) + cx * sz
			const sy = atNum(options.strike, Number.increment(j)) + cy * sz
			options.strike.set([cosA * sx - sinA * sy + (0.01 / 7) * sz, sinA * sx + cosA * sy + (1 / 7) * sz], j)
		})
	})
	options.strike.set([options.red], 3)
	options.strike.set([options.flip ? -1 : 1], 15)
	options.queue.writeBuffer(options.bladeBuf, 0, options.strike)
}

function flashSky(frame: Float32Array, drawOptions: DrawOptions) {
	const bolt = drawOptions.state?.bolt ?? NO_FLASH
	frame.set([0], 295)
	if (atNum(bolt, 3) === 0) return
	frame.set(bolt, 292)
	Array.forEach(FLASH, (colour, row) => {
		forRange(0, 3, j => {
			const n = 68 + 4 * row + j
			const from = atNum(frame, n)
			frame.set([from + (atNum(colour, j) - from) * colour[3] * atNum(bolt, 3)], n)
		})
	})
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
	options.frame.set([...(options.drawOptions.state?.hero ?? options.eye), 0], 80)
	options.frame.set([0, options.line, options.anchor[1] - 1.66, options.atlasPixels], 148)
	options.frame.set([options.motes * (1 - options.rain) * (1 - options.night * 0.72)], 155)
	options.frame.set(options.drawOptions.plane ?? [0, 1, 0, 1.66 - y], 156)
	options.frame.set([options.anchor[0], options.anchor[1] - 1.66, options.anchor[2], options.drawOptions.seconds], 204)
	options.frame.set(CLOSED, 208)
	options.frame.set(Array.flatten(options.open), 208)
	options.frame.set(options.soles, 244)
	const zone = options.drawOptions.state?.zone ?? NO_ZONE
	const ebb = options.drawOptions.state?.ebb ?? NO_EBB
	options.frame.set([zone.x, zone.z, zone.radius, zone.wash, ebb.x, ebb.y, ebb.z, ebb.radius], 260)
	if (Predicate.isNotUndefined(options.drawOptions.state?.foe)) options.frame.set(options.drawOptions.state.foe, 240)
	const tear = styleValue > 0 && styleValue < 1
	const cut = options.drawOptions.state?.cut ?? Option.none()
	if (tear && (!options.wasCut || Option.isSome(cut))) {
		writeTearStrike({
			angle: options.angle,
			aspect: options.aspect,
			bladeBuf: options.bladeBuf,
			cut,
			flip: options.drawOptions.state?.flip === true,
			queue: options.queue,
			red: options.drawOptions.state?.red ?? 0,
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
		readonly sets: Option.Option<InkPrograms>
	}
) {
	const floor = q.type === SlotType.DryFloor && style.isWet ? SlotType.WetFloor : q.type
	const type = q.type === SlotType.DryPaving && style.isWet ? SlotType.Paving : floor
	return pipe(
		style.sets,
		Option.filter(() => style.ink >= 1 || style.lies),
		Option.match({
			onNone: () => [{count: q.count, pipe: style.closed[type] ?? Option.none()}],
			onSome: sets =>
				style.ink >= 1
					? [{count: q.count, pipe: sets.inked[type] ?? Option.none()}]
					: [
							{count: q.sides.paint, pipe: style.closed[type] ?? Option.none()},
							{count: q.sides.across, pipe: sets.torn[type] ?? Option.none()},
							{count: q.sides.ink, pipe: sets.inked[type] ?? Option.none()}
						]
		})
	)
}

export const createEngine = Effect.fn('Render.createEngine')(function* (
	canvas: HTMLCanvasElement,
	options: EngineOptions = {}
) {
	if (Predicate.isUndefined(navigator.gpu)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU is unavailable in this browser'}))
	}
	const gpu = navigator.gpu
	const adapter = yield* Effect.tryPromise({
		catch: cause => new RenderError({cause, message: 'Could not request WebGPU adapter'}),
		try: () => gpu.requestAdapter({powerPreference: 'high-performance'})
	})
	if (Predicate.isNull(adapter)) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU adapter unavailable'}))
	}

	const hasAstc = adapter.features.has('texture-compression-astc')
	if (!adapter.features.has('shader-f16')) {
		return yield* Effect.fail(new RenderError({cause: undefined, message: 'WebGPU shader-f16 feature unavailable'}))
	}
	const requiredFeatures: GPUFeatureName[] = hasAstc ? ['texture-compression-astc', 'shader-f16'] : ['shader-f16']
	const device = yield* Effect.tryPromise({
		catch: cause => new RenderError({cause, message: 'Could not request WebGPU device'}),
		try: () => adapter.requestDevice({requiredFeatures})
	})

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

	const module = device.createShaderModule({code: lookWgsl, label: 'Settled city'})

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
			{binding: 2, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.FRAGMENT},
			{binding: 3, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX},
			{binding: 5, buffer: {type: 'uniform'}, visibility: VF},
			{binding: 6, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}
		]
	})
	const edgeLayout = device.createBindGroupLayout({
		entries: [{binding: 0, buffer: {type: 'read-only-storage'}, visibility: GPUShaderStage.VERTEX}]
	})
	const bakeLayout = device.createBindGroupLayout({
		entries: [{binding: 1, texture: {}, visibility: GPUShaderStage.FRAGMENT}]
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

	const alphaBlend: GPUBlendState = {
		alpha: {dstFactor: 'one', srcFactor: 'zero'},
		color: {dstFactor: 'one-minus-src-alpha', srcFactor: 'src-alpha'}
	}
	const additiveBlend: GPUBlendState = {
		alpha: {dstFactor: 'one', srcFactor: 'zero'},
		color: {dstFactor: 'one', srcFactor: 'src-alpha'}
	}

	const compile = Effect.fnUntraced(function* (spec: {
		readonly blend?: typeof alphaBlend
		readonly buffers?: GPUVertexBufferLayout[]
		readonly constants?: Readonly<Record<string, number>>
		readonly cull?: boolean
		readonly depth?: Option.Option<GPUTextureFormat>
		readonly frag?: string
		readonly layout: GPUPipelineLayout
		readonly samples?: number
		readonly target?: GPUTextureFormat
		readonly vert: string
	}) {
		const isStrip =
			spec.vert === 'sward' ||
			(Predicate.isNotUndefined(spec.blend) && !Array.contains(['crest', 'leafCast', 'pebble', 'shell'], spec.vert))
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
			? {fragment: {constants: {...spec.constants}, entryPoint: spec.frag, module, targets: [target]}}
			: {}
		return yield* Effect.tryPromise({
			catch: cause => new RenderError({cause, message: `Shader pipeline failed: ${spec.vert}`}),
			try: () =>
				device.createRenderPipelineAsync({
					...Option.match(depth, {onNone: Record.empty, onSome: depthStencil => ({depthStencil})}),
					...fragmentPart,
					label: `City ${spec.vert}`,
					layout: spec.layout,
					multisample: {count: spec.samples ?? 4},
					primitive: {
						cullMode: spec.cull === true ? 'back' : 'none',
						frontFace: 'ccw',
						topology: isStrip ? 'triangle-strip' : 'triangle-list'
					},
					vertex: {buffers: spec.buffers ?? [], entryPoint: spec.vert, module}
				})
		})
	})

	// For the pictures of the painted distance.
	const far = {constants: {paintOnly: 1}, depth: Option.some(depthFormat), samples: 1, target: 'rgba8unorm'} as const

	const programsFor = Effect.fnUntraced(function* (only: Readonly<Record<string, number>>) {
		return yield* Effect.all(
			Array.map(COLOUR_PROGRAMS, (entry, index) =>
				Option.match(entry, {
					onNone: () => Effect.succeed(Option.none<GPURenderPipeline>()),
					onSome: frag => {
						const wood = index > 16 ? index - 16 : 0
						const fallbackWall = index === 5 || index === 6 ? index + 16 : wood
						const runs = Math.floor(index / 2) - 5
						return Effect.asSome(
							compile({
								constants: {
									...only,
									runs: index >= 8 && index < 16 ? runs : 99,
									washCode: index >= 8 && index < 16 ? 21 + (index % 2) : fallbackWall
								},
								cull: index > 1 && index !== 7 && !Number.between(index, {maximum: 19, minimum: 17}),
								frag,
								layout: shadeLayout,
								vert: 'world'
							})
						)
					}
				})
			),
			{concurrency: 'unbounded'}
		)
	})
	const closed = yield* programsFor({paintOnly: 1})
	// Ink alone and the torn edge are built behind the first picture, long before a blow can ask for them.
	const shown = yield* Latch.make()
	const inkPrograms = MutableRef.make(Option.none<InkPrograms>())
	yield* shown.await.pipe(
		Effect.andThen(Effect.all({inked: programsFor({inkOnly: 1}), torn: programsFor({})}, {concurrency: 'unbounded'})),
		Effect.map(built => {
			inkPrograms.current = Option.some(built)
		}),
		Effect.ignore({log: 'Error', message: 'Ink could not be built'}),
		Effect.forkScoped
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
		mirrorPipe,
		strokePipe,
		heightPipe,
		projectLampPipe,
		wipe,
		skyPipe,
		mirrorSkyPipe,
		haloPipe,
		leafCastPipe,
		crestPipe,
		shellPipe,
		farBlockPipe,
		farLandPipe,
		farTwigPipe,
		farOutlinePipe,
		weatherPipe,
		dustPipe,
		lightRoomPipe,
		reedPipe,
		footPipe,
		tuftPipe,
		pebblePipe,
		bedPipe
	] = yield* Effect.all(
		[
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
			compile({
				depth: Option.some(depthFormat),
				frag: 'mirrorInk',
				layout: simpleLayout,
				samples: 1,
				vert: 'mirrorWorld'
			}),
			compile({blend: alphaBlend, buffers: [], frag: 'outline', layout: linesLayout, vert: 'stroke'}),
			compile({layout: simpleLayout, samples: 1, vert: 'height'}),
			compile({layout: simpleLayout, samples: 1, vert: 'projection'}),
			compile({buffers: [], layout: pl(basicLayout), samples: 1, vert: 'wipe'}),
			compile({buffers: [], frag: 'sky', layout: soloLayout, vert: 'tri'}),
			compile({
				buffers: [],
				depth: Option.some(depthFormat),
				frag: 'mirrorSky',
				layout: soloLayout,
				samples: 1,
				vert: 'tri'
			}),
			compile({blend: additiveBlend, buffers: [], frag: 'halo', layout: soloLayout, vert: 'lampCard'}),
			compile({blend: alphaBlend, frag: 'leafContact', layout: stageLayout, vert: 'leafCast'}),
			compile({blend: alphaBlend, frag: 'outline', layout: stageLayout, vert: 'crest'}),
			compile({blend: alphaBlend, frag: 'shellInk', layout: stageLayout, vert: 'shell'}),
			compile({...far, frag: 'farBlock', layout: shadeLayout, vert: 'world'}),
			compile({...far, buffers: corner, frag: 'farLand', layout: landLayout, vert: 'terrain'}),
			compile({...far, buffers: plant, frag: 'farTwig', layout: countryLayout, vert: 'twig'}),
			compile({
				...far,
				buffers: [],
				depth: Option.none(),
				frag: 'farOutline',
				layout: pl(fullLayout, draftLayout),
				vert: 'tri'
			}),
			compile({blend: alphaBlend, buffers: [], frag: 'rainInk', layout: soloLayout, vert: 'rainVertex'}),
			compile({blend: alphaBlend, buffers: [], frag: 'rainInk', layout: soloLayout, vert: 'dustVertex'}),
			Effect.tryPromise({
				catch: cause => new RenderError({cause, message: 'Compute pipeline failed: lightRoom'}),
				try: () =>
					device.createComputePipelineAsync({
						compute: {entryPoint: 'lightRoom', module},
						label: 'Incident light',
						layout: 'auto'
					})
			}),
			compile({blend: alphaBlend, buffers: strokeRow, frag: 'reedInk', layout: stageLayout, vert: 'reed'}),
			compile({blend: alphaBlend, buffers: strokeRow, frag: 'footWash', layout: stageLayout, vert: 'foot'}),
			compile({buffers: strokeRow, frag: 'tuftPaint', layout: stageLayout, vert: 'tuft'}),
			compile({buffers: stoneRow, frag: 'pebblePaint', layout: shadeLayout, vert: 'pebble'}),
			compile({blend: alphaBlend, buffers: stoneRow, frag: 'pebblePaint', layout: shadeLayout, vert: 'pebble'})
		],
		{concurrency: 'unbounded'}
	)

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

	const models = options.models ?? []
	const forms = [...models, ...lowShapes(models)]
	const points = new Float32Array(Number.sumAll(Array.map(forms, form => form.v.length)))
	const written = MutableRef.make(0)
	const shapes: readonly GpuShape[] = Array.map(forms, (model, id) => {
		const indices = orientWallIndices(model, id)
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
			faces: indices,
			i: makeBuffer(GPUBufferUsage.INDEX, indices),
			n: indices.length,
			source: model.v
		}
	})

	const lists = new Lists(models)
	const frame = new Float32Array(300)
	const masks = shapes[0]?.n === 36 ? boxMasks(shapes[0]) : []
	const faces = new Faces(frame, shapes, stats, masks, makeBuffer)
	const farFrame = new Float32Array(51)
	const farFaces = new Faces(farFrame, shapes, stats, masks, makeBuffer)
	const book = makeBuffer(GPUBufferUsage.STORAGE, points)
	const palette = new Float32Array(24)
	const strike = new Float32Array(16)
	const frameBuf = makeBuffer(GPUBufferUsage.UNIFORM, frame.byteLength)
	const palBuf = makeBuffer(GPUBufferUsage.UNIFORM, 96)
	const bladeBuf = makeBuffer(GPUBufferUsage.UNIFORM, 64)
	const eyeGroup = device.createBindGroup({entries: [{binding: 0, resource: {buffer: frameBuf}}], layout: basicLayout})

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
	const paper = paintPaper(device, random, wrap)
	own(paper)
	const pools = new Pools(device)
	own(pools.sheet)
	const sky = new Sky(device, random, wrap)
	const warmth = device.createTexture({
		dimension: '3d',
		format: 'rgba8unorm',
		label: 'Lamp probes',
		size: [48, 24, 288],
		usage: GPUTextureUsage.STORAGE_BINDING + GPUTextureUsage.TEXTURE_BINDING
	})
	const depthBinding: number = GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
	const shadow = makeTexture(2048, 2048, 'depth16unorm', 1, depthBinding)
	const movingDepth = makeTexture(2048, 2048, 'depth16unorm', 1, depthBinding)
	const ao = makeTexture(1024, 1024, 'depth16unorm', 1, depthBinding)
	const cubes = makeTexture(384, 512, 'depth16unorm', 1, depthBinding)
	own(warmth)
	own(shadow)
	own(movingDepth)
	own(ao)
	own(cubes)

	const emitter = device.createBindGroup({
		entries: [
			{binding: 0, resource: {buffer: frameBuf}},
			{binding: 5, resource: compare},
			{binding: 21, resource: cubes.createView()},
			{binding: 22, resource: warmth.createView()}
		],
		layout: lightRoomPipe.getBindGroupLayout(0)
	})

	const cast = yield* createCast({
		common: commonWgsl,
		depthFormat,
		device,
		format,
		frameLayout: fullLayout,
		samples: 4,
		shadowCommon: shadowWgsl,
		shadowDepthFormat: 'depth16unorm',
		shadowLayout: basicLayout
	})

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

	const charts = device.createBindGroup({entries: [{binding: 1, resource: atlas.createView()}], layout: bakeLayout})
	const stamps: readonly StampSlot[] = Array.makeBy(1, () => {
		const buffer = makeBuffer(GPUBufferUsage.UNIFORM, 16)
		return {
			bind: device.createBindGroup({entries: [{binding: 2, resource: {buffer}}], layout: stampLayout}),
			data: buffer,
			x: 0,
			z: 0
		}
	})
	const addresses: readonly TileAddress[] = Array.makeBy(side * side, () => ({x: Infinity, z: Infinity}))

	const view = frame.subarray(0, 16)
	const sunView = frame.subarray(16, 32)
	const inverse = frame.subarray(32, 48)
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
		outline: farOutlinePipe,
		own
	})
	const landRanges = new Ranges(makeBuffer)
	const paint: DistancePaint = {
		areas: stream.areas,
		charts,
		faces: farFaces,
		pipes: {block: farBlockPipe, land: farLandPipe, leaf: farTwigPipe},
		ranges: landRanges
	}

	const cutSides = new CutSides(strike, noise)
	const painter = new StillPainter(
		makeBuffer,
		lists.mask,
		stream.areas,
		charts,
		{bed: bedPipe, lines: reedPipe, stones: pebblePipe, tufts: tuftPipe, wash: footPipe},
		stats
	)

	const lamps = new Lanterns()
	const anchorState = {
		anchor: Option.none<readonly [number, number, number, number, number, number]>(),
		clear: true,
		open: '',
		previous: -1,
		px: Option.none<number>(),
		pz: Option.none<number>(),
		wasCut: false
	}

	return {
		add: stream.add,
		areas: stream.areas,
		cast,
		destroy() {
			cast.destroy()
			Option.map(screenTargets.current, targets => {
				for (const tex of targets.attachments) tex.destroy()
			})
			for (const item of owned) item.destroy()
			sky.destroy()
			context.unconfigure()
			device.destroy()
		},
		device,
		draw(drawOptions: DrawOptions) {
			const hour = hourOf(drawOptions.seconds)
			const line = drawOptions.line ?? 2
			const ink = 1 - (drawOptions.state?.style ?? 1)
			const targets = pipe(
				screenTargets.current,
				Option.filter(existing => existing.w === canvas.width && existing.h === canvas.height),
				Option.getOrElse(() => {
					Option.map(screenTargets.current, prev => {
						for (const tex of prev.attachments) tex.destroy()
					})
					const safeW = Number.max(1, canvas.width)
					const safeH = Number.max(1, canvas.height)
					const msaa = makeTexture(safeW, safeH, format, 4)
					const zTex = makeTexture(safeW, safeH, depthFormat, 4)
					const mw = Number.max(1, Math.ceil(safeW * 0.32))
					const mh = Number.max(1, Math.ceil(safeH * 0.32))
					const glassTex = makeTexture(
						mw,
						mh,
						format,
						1,
						GPUTextureUsage.RENDER_ATTACHMENT + GPUTextureUsage.TEXTURE_BINDING
					)
					const glassZ = makeTexture(mw, mh, depthFormat)
					const nextTargets: ScreenTargets = {
						attachments: [msaa, zTex, glassTex, glassZ],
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
					stats.cast = cast.bytes()
					return nextTargets
				})
			)

			const [x, y, z0, yaw, pitch, camFov] = drawOptions.cam
			const eye: Vec3 = [x, y, z0]
			landRanges.begin()
			chooseCountry(stream.areas, eye)
			const angle = camFov > 0 ? camFov : Number.clamp((1.2 * targets.h) / targets.w, {maximum: 1.39, minimum: 1.04})
			const aspect = targets.w / targets.h
			const mx = Math.hypot(1, 1 / (Math.tan(angle * 0.5) * aspect))
			const my = Math.hypot(1, 1 / Math.tan(angle * 0.5))
			projectMatrix({aspect, eye, fov: angle, gate: drawOptions.state?.gate ?? 0, inv: inverse, out: view, pitch, yaw})
			fillLight({...hour, frame, palette})
			sky.step(drawOptions.seconds)
			flashSky(frame, drawOptions)
			frame.set([WIND.x, WIND.z, 0.34, 0], 296)
			if (hour.night > 0.6) pools.lay(eye, stream.areas, stream.revision())

			const sx = atNum(frame, 60)
			const sy = frame[61] ?? 1
			const sz = atNum(frame, 62)
			const sunState = refreshSunProjection({
				addresses,
				anchor: anchorState.anchor,
				areaCount: stream.revision(),
				eye,
				previous: anchorState.previous,
				sun: [sx, sy, sz],
				sunView
			})
			anchorState.anchor = sunState.anchor
			anchorState.previous = sunState.previous

			const anchor = Option.getOrElse(anchorState.anchor, () => Tuple.make(x, y, z0, sx, sy, sz))
			const dpr = targets.w / (canvas.clientWidth > 0 ? canvas.clientWidth : targets.w)
			const motes = drawOptions.motes ?? 0.45
			const encoder = device.createCommandEncoder()
			// Whether a ball, from the eye, is in the picture.
			function sees(dx: number, dy: number, dz: number, r: number) {
				const depth = atNum(view, 3) * dx + atNum(view, 7) * dy + atNum(view, 11) * dz
				return (
					depth + r > 0.1 &&
					Math.abs(atNum(view, 0) * dx + atNum(view, 8) * dz) < depth + mx * r &&
					Math.abs(atNum(view, 1) * dx + atNum(view, 5) * dy + atNum(view, 9) * dz) < depth + my * r
				)
			}

			// The camera ranks the four openings, including grouped foliage and awnings.
			const open = drawOptions.state?.open ?? []
			const doors = pipe(
				open,
				Array.filter(box => box[7] > 0.5),
				Array.map(box => `${Number.round(box[0] * 4, 0)},${Number.round(box[1] * 4, 0)}`),
				Array.join(';')
			)
			const door = doors !== anchorState.open
			anchorState.open = doors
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
			const cut = Option.filter(Option.some(cutSides), () => anchorState.wasCut && Option.isSome(inkPrograms.current))
			Option.map(cut, sides => {
				sides.read(1 - ink)
			})
			const lying =
				ink < 1 && Option.isSome(inkPrograms.current)
					? lyingOf(
							Option.fromUndefinedOr(drawOptions.state?.zone),
							Option.fromUndefinedOr(drawOptions.state?.ebb),
							cut
						)
					: Option.none<Lying>()
			const fresh = lists.refresh({
				angle,
				areas: stream.areas,
				aspect,
				door: door || sunState.refresh,
				eye,
				frame,
				height: targets.h,
				revision: stream.revision(),
				split: Option.isSome(lying),
				view
			})
			const skins = encoder.beginComputePass()
			cast.compute(skins, {
				eye,
				mask: lists.mask,
				sees,
				zoom: Math.hypot(atNum(view, 1), atNum(view, 5), atNum(view, 9))
			})
			skins.end()
			const moved = lamps.update({
				areas: stream.areas,
				eye,
				frame,
				night: hour.night,
				rain: hour.rain,
				revision: stream.revision()
			})

			stats.begin({depth: sunState.refresh})
			device.queue.writeBuffer(frameBuf, 0, frame)
			device.queue.writeBuffer(palBuf, 0, palette)

			if (MutableHashMap.size(stream.areas) > 0) {
				distance.draw({
					encoder,
					eye,
					paint: (pass, group, holds, at) => {
						farFrame.set(at, 48)
						paintDistance(paint, pass, group, holds)
						farFaces.upload(device.queue)
						landRanges.upload(device.queue)
					},
					seconds: drawOptions.time,
					version: stream.revision()
				})
				distance.put(frameBuf)
			}

			prepareAreaBlocks({
				animate: options.animate,
				areas: stream.areas,
				eye,
				frame,
				fresh,
				heightPx: targets.h,
				ink,
				inverse,
				lying,
				mask: lists.mask,
				queue: device.queue,
				shapes,
				time: drawOptions.seconds,
				view: lists.wide
			})

			function drawTerrain(pass: GPURenderPassEncoder, phase: number, stamp: Option.Option<StampSlot>) {
				pass.setBindGroup(0, phase === 1 ? eyeGroup : targets.paperGroup)
				for (const area of MutableHashMap.values(stream.areas)) {
					const [ox, oy, oz] = area.origin
					const inside = groundView(area.origin, eye, phase, stamp, sees)
					const matchingLayers = Array.filter(area.layers, layer => {
						const nonZeroWants = phase === 3 ? layer.kind === 'pen' || layer.kind === 'spray' : layer.kind === 'land'
						return phase === 0 ? layer.kind !== 'pen' && layer.kind !== 'spray' : nonZeroWants
					})
					for (const layer of matchingLayers) {
						const start = landRanges.start()
						const bound = MutableRef.make(false)
						const nonDepthPipeline = phase === 2 ? bakeLand : (family[layer.kind] ?? soil)
						const layerPipeline = phase === 1 ? terrainDepth : nonDepthPipeline
						forRange(0, layer.draws.length, drawIdx => {
							const q = layer.draws[drawIdx]
							if (Predicate.isUndefined(q) || !q.visible || q.count <= 0) return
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
							if (!bound.current) {
								pass.setPipeline(layerPipeline)
								pass.setBindGroup(1, area.land)
								if (phase === 2) {
									Option.map(stamp, s => {
										pass.setBindGroup(2, s.bind)
									})
								}
								if (phase === 0 && layer.kind === 'land') pass.setBindGroup(2, charts)
								bindCorners(pass, layer)
								bound.current = true
							}
							if (!landRanges.clip(layer, q, inside)) {
								stats.drew(1, emitTerrainDraw({dist: dist.current, layer, pass, q}))
							}
						})
						const amount = landRanges.draw(pass, start)
						if (amount > 0) stats.drew(1, amount)
					}
				}
			}
			function drawPieces(
				pass: GPURenderPassEncoder,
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
								: runsOf(q, {closed, ink, isWet: hour.rain > 0, lies: Option.isSome(lying), sets: inkPrograms.current}),
							run => {
								Option.map(run.pipe, program => {
									if (run.count === 0) return
									faces.add(program, shape, run.count, at.current)
								})
								at.current += run.count
							}
						)
					}
				}
				faces.draw(pass, b, phase, leafCastPipe)
			}

			function drawBlocks(pass: GPURenderPassEncoder, phase: number, stamp: Option.Option<StampSlot>) {
				pass.setBindGroup(0, phase === 1 || phase === 4 || phase === 5 || phase === 6 ? eyeGroup : targets.paperGroup)
				forEachBoundBlock(stream.areas, (_area, b, bind) => {
					pass.setBindGroup(1, bind)
					if (phase === 4) {
						drawPieces(pass, b, phase, b.regions.actors, () => Option.some(swingPipe))
					} else if (phase === 5) {
						drawPieces(pass, b, phase, b.regions.reflection, () => Option.some(mirrorPipe))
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
								stats.drew(1, 16 * q.count)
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
							{least: 0.8, sees: patch(atNum(frame, 204), atNum(frame, 205), atNum(frame, 206), 16, 4), square: false},
							phase
						)
					} else {
						pass.setPipeline(depthPipe)
						faces.project(pass, b, {least: 1, sees: sunlight(sunView), square: false}, phase)
					}
				})
			}

			submitFramePasses({
				ao,
				areas: stream.areas,
				cast,
				context,
				cubes,
				door,
				drawBlocks,
				drawTerrain,
				dustPipe,
				effects: options.effects,
				emitter,
				encoder,
				eye,
				eyeGroup,
				faces,
				frame,
				glass: drawOptions.glass,
				haloPipe,
				isWet: reflects(drawOptions, hour.rain, stream.areas, eye, sees),
				lightRoomPipe,
				line,
				mirrorSkyPipe,
				moved,
				movingDepth,
				night: hour.night,
				painter,
				palette,
				projectLampPipe,
				rain: hour.rain,
				refresh: sunState.refresh,
				sees,
				shadow,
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
									depthStencilAttachment: depthView(tileDepth, {store: false})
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
							device.queue.writeBuffer(stamp.data, 0, new Float32Array([picked.tx * 4, picked.tz * 4, y, 0]))
							const u = positiveMod(picked.tx, side) * tileSize
							const v = positiveMod(picked.tz, side) * tileSize
							activePass.setViewport(u, v, tileSize, tileSize, 0, 1)
							activePass.setScissorRect(u, v, tileSize, tileSize)
							drawTerrain(activePass, 2, Option.some(stamp))
							drawBlocks(activePass, 2, Option.some(stamp))
							stats.tiles = Number.increment(stats.tiles)
						})
					}
					Option.map(stampPass.current, pass => {
						pass.end()
					})
				},
				stats,
				targets,
				view,
				weatherPipe,
				wipe
			})
			painter.upload(device.queue)
			landRanges.upload(device.queue)
			faces.upload(device.queue)
			device.queue.submit([encoder.finish()])
			shown.openUnsafe()
		},
		drop: stream.drop,
		frameLayout: fullLayout,
		glass: {depthFormat, format, samples: 4},
		init: stream.init,
		models,
		next: stream.next,
		noise,
		stats
	} satisfies Engine
})
