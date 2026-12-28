// Block spatial binning and facade pigment-run packing (lab/style/walk/pack.js).
import {Array, MutableHashMap, MutableRef, Number, Option, Predicate, Result, Struct, Tuple, pipe} from 'effect'

import {lowShapes} from './low-shapes.ts'
import type {Occluder} from './mask.ts'
import {Mosaics} from './mosaic.ts'
import {StillHand} from './still-lines.ts'
import type {StillInk} from './still-lines.ts'

import {atNum, forRange, larger, mostOf} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const WALL_KINDS: readonly number[] = [20, 21, 22, 25, 27, 32]
// Paving that is painted without puddles on a dry day.
const PAVING_KINDS: readonly number[] = [2, 29, 40]
const TIMBER_KINDS: readonly number[] = [0, 3, 6, 14, 16, 26, 28, 46, 47, 48, 49, 50, 51, 52]
const PLANK_KINDS: readonly number[] = [0, 3, 26, 51]
const RIM_KINDS: readonly number[] = [24, 35, 36, 28]
// Materials whose outline is never drawn round the whole piece.
const BARE_KINDS: readonly number[] = [2, 7, 15, 23, 29, 38, 40]
// The number of a block's first piece when it is read through the order it is drawn in.
export const FIRST_WORD = 2_097_152

// Slots that are drawn by a program of their own, or not at all.
export const SlotType = {DryFloor: 20, DryPaving: 16, Leaves: 4, Paving: 3, WetFloor: 21} as const

export type BlockModel = Form & {readonly levels: readonly (Form & {readonly px: number})[]}
export type Form = {
	readonly edges: Float32Array<ArrayBuffer>
	readonly i: Uint16Array<ArrayBuffer>
	readonly v: Float32Array<ArrayBuffer>
}

// `low` is the shape with fewer corners that stands for it when it is small on the glass.
export type Variant = {readonly id: number; readonly px: number}
export type BlockShapeInfo = {
	readonly count: number
	readonly edges: Float32Array<ArrayBuffer>
	readonly id: number
	readonly least: Option.Option<Variant>
	readonly low: Option.Option<Variant>
	readonly pad: number
}

export type BlockDrip = {
	readonly at: Vec3
	readonly h: number
	readonly house: number
	readonly kind: string
	readonly n: readonly [number, number]
	readonly u: number
	readonly w: number
}

// How many of a slot's pieces are paint, lie across the rim of the ink that lies there, and are ink.
export type BlockSides = {readonly across: number; readonly ink: number; readonly paint: number}

export type BlockSlot = {
	begin: number
	bytes: number
	count: number
	first: number
	readonly mesh: number
	near: number
	pen: number
	readonly pos: number
	sides: BlockSides
	readonly type: number
}

export type BlockCell = {
	readonly ids: Uint32Array<ArrayBuffer>
	readonly reflect: boolean
	readonly side: number
	readonly x: number
	readonly y: number
	readonly z: number
}

export type BlockRegions = {
	readonly actors: readonly BlockSlot[]
	readonly big: Float32Array<ArrayBuffer>
	readonly bins: readonly BlockCell[]
	readonly capacity: number
	readonly colour: readonly BlockSlot[]
	readonly edges: readonly BlockSlot[]
	readonly ends: Uint32Array<ArrayBuffer>
	// Of every piece, its slot and that of its rim with fewer corners, one more than the number.
	readonly least: Uint32Array<ArrayBuffer>
	readonly less: Uint32Array<ArrayBuffer>
	readonly loose: readonly (readonly [number, number])[]
	readonly meta: Uint32Array<ArrayBuffer>
	readonly rays: Float32Array<ArrayBuffer>
	readonly reflection: readonly BlockSlot[]
	readonly rims: readonly BlockSlot[]
	readonly slots: readonly BlockSlot[]
	readonly strokes: Uint32Array<ArrayBuffer>
	// Of every piece, how far it is small enough for fewer corners: squared metres, for a lens of one pixel.
	readonly tiny: Float32Array<ArrayBuffer>
	readonly tiny2: Float32Array<ArrayBuffer>
	readonly ups: readonly (readonly [number, number])[]
	readonly walls: readonly Occluder[]
}

// What is worked out once about a block, before it is sent to the device.
export type BlockDrawing = {
	// Some of it is water.
	readonly ink: StillInk
	readonly marks: Float32Array<ArrayBuffer>
	readonly regions: BlockRegions
}

export type MotionRow = {readonly name: string; readonly row: Float64Array; readonly street: boolean}
export type BlockLayer = {
	readonly actors: Option.Option<readonly MotionRow[]>
	readonly chunks: ArrayBuffer
	readonly drawing: Option.Option<BlockDrawing>
	readonly drips: Option.Option<readonly BlockDrip[]>
	readonly inland: Uint8Array<ArrayBuffer>
	readonly instances: Float32Array<ArrayBuffer>
	readonly kind: 'block'
	readonly lamps: Option.Option<Float32Array<ArrayBuffer>>
	readonly poses: Option.Option<Float32Array<ArrayBuffer>>
}

type WallGroup = {readonly leaks: readonly BlockDrip[]; readonly wall: BlockDrip}

export function shapeInfoOf(models: readonly BlockModel[]): readonly BlockShapeInfo[] {
	const lows = lowShapes(models)
	const all = [...models, ...lows]
	function variant(id: number, level: number) {
		return pipe(
			lows,
			Array.findFirstWithIndex(low => low.of === id && low.level === level),
			Option.map(found => ({
				id: pipe(
					all,
					Array.findFirstIndex(m => m.v === found[0].v),
					Option.getOrElse(() => models.length + found[1])
				),
				px: found[0].px
			}))
		)
	}
	return Array.map(all, (model, id) => ({
		count: Math.floor(model.edges.length / 16),
		edges: model.edges,
		id,
		least: variant(id, 1),
		low: variant(id, 0),
		pad: Array.reduce(Array.fromIterable(model.v), 0.5, (pad, value, nth) =>
			nth % 8 < 3 ? larger(pad, Math.abs(value)) : pad
		)
	}))
}

function matchWallGroup(walls: readonly WallGroup[], x: number, z: number, u: number) {
	const bestScore = MutableRef.make(0.24)
	const matched = MutableRef.make(Option.none<WallGroup>())
	for (const candidate of walls) {
		if (Math.abs(candidate.wall.u - u) <= candidate.wall.w * 0.5 + 0.02) {
			const dx = x - candidate.wall.at[0]
			const dz = z - candidate.wall.at[2]
			const du = u - candidate.wall.u - dx * candidate.wall.n[1] + dz * candidate.wall.n[0]
			const off = dx * candidate.wall.n[0] + dz * candidate.wall.n[1]
			if (Math.abs(du) <= 0.012 && off <= 0.025 && Math.abs(off) < bestScore.current) {
				matched.current = Option.some(candidate)
				bestScore.current = Math.abs(off)
			}
		}
	}
	return matched.current
}

// Prunes wall/sill/pipe drips to each wall piece and writes the pigment-run offset into instances[i + 19].
function packMarks(layer: BlockLayer) {
	const instances = layer.instances
	const drips = Option.getOrElse(layer.drips, () => Array.empty<BlockDrip>())
	if (Array.isReadonlyArrayEmpty(drips)) return new Float32Array(8)
	const walls: readonly WallGroup[] = pipe(
		drips,
		Array.filter(drip => drip.kind === 'wall'),
		Array.map(wall => ({
			leaks: Array.filter(
				drips,
				drip =>
					drip.kind !== 'wall' &&
					wall.house === drip.house &&
					Math.abs(drip.u - wall.u) < wall.w * 0.5 + 0.01 &&
					wall.n[0] * drip.n[0] + wall.n[1] * drip.n[1] > 0.9999
			),
			wall
		}))
	)

	const words = [0, 0, 0, 0, 0, 0, 0, 0]
	const count = Math.floor(instances.length / 20)
	forRange(0, count, index => {
		const i = index * 20
		const rule = instances[i + 15] ?? 0
		const mat = instances[i + 3] ?? 0
		if (rule !== 1 || !Array.contains(WALL_KINDS, mat)) return
		const x = instances[i + 12] ?? 0
		const y = instances[i + 13] ?? 0
		const z = instances[i + 14] ?? 0
		const u = instances[i + 11] ?? 0
		Option.map(matchWallGroup(walls, x, z, u), found => {
			const half = 0.5 * Math.hypot(instances[i] ?? 0, instances[i + 2] ?? 0)
			const height = 0.5 * Math.abs((instances[i + 5] ?? 0) === 0 ? (instances[i + 9] ?? 0) : (instances[i + 5] ?? 0))
			instances.set([words.length / 4], i + 19)
			const salt = ((Math.trunc(found.wall.house) * 0x04_59_ca_f5) % 4_294_967_296) / 4_294_967_296
			const keptLeaks = Array.filter(
				found.leaks,
				drip =>
					Math.abs(drip.u - u) <= half + drip.w * 0.5 + 0.61 &&
					(drip.kind !== 'sill' || Number.between(drip.at[1], {maximum: y + height + 2.25, minimum: y - height - 0.04}))
			)
			const leakWords = Array.flatMap(keptLeaks, drip => [drip.u, drip.at[1], drip.w * 0.5, drip.h])
			const nextWords = [
				found.wall.u,
				found.wall.at[1],
				found.wall.w,
				found.wall.h,
				salt,
				keptLeaks.length,
				found.wall.n[0],
				found.wall.n[1],
				...leakWords
			]
			forRange(0, nextWords.length, offset => {
				words[words.length] = nextWords[offset] ?? 0
			})
		})
	})
	return Float32Array.from(words)
}

function reflects(mesh: number, kind: number, type: number) {
	return (
		mesh !== 23 &&
		mesh !== 7 &&
		kind !== 15 &&
		type !== SlotType.Paving &&
		type !== SlotType.DryPaving &&
		(type !== SlotType.DryFloor || kind === 58)
	)
}

function classifyWood(kind: number, mesh: number) {
	if (kind === 52) return 18
	if (kind === 6) return 19
	return mesh === 0 && Array.contains(PLANK_KINDS, kind) ? 17 : 7
}

function classifyMaterial(kind: number, mesh: number, rule: number) {
	if (Number.between(kind, {maximum: 59, minimum: 53})) return SlotType.DryFloor
	if (kind === 41 || kind === 42) return 1
	if (kind === 21) return 5
	if (kind === 22) return 6
	if (kind === 20 || kind === 27 || kind === 32 || kind === 25) return 2
	if (Array.contains(PAVING_KINDS, kind) || (kind === 23 && Math.abs(rule) !== 4)) return SlotType.DryPaving
	if (kind === 38 || kind === 23 || kind === 7) return SlotType.Paving
	if (kind === 45) return SlotType.Leaves
	return Array.contains(TIMBER_KINDS, kind) ? classifyWood(kind, mesh) : 0
}

type MutableCell = {
	readonly ids: number[]
	reflect: boolean
	side: number
	readonly x: number
	readonly y: number
	readonly z: number
}

function resolveMaterialType(instances: Float32Array, i: number, mesh: number, signs: Float32Array) {
	const baseType = classifyMaterial(Math.trunc(atNum(instances, i + 3)), mesh, atNum(instances, i + 15))
	if (baseType !== 5 && baseType !== 6) return baseType
	const markKey = instances[i + 19] ?? 0
	const leaks = markKey < 2 ? -1 : signs[markKey * 4 + 5]
	return Predicate.isNotUndefined(leaks) && leaks <= 2 ? 8 + Number.increment(leaks) * 2 + (baseType - 5) : baseType
}

function isTinyWallMeshEdge(options: {
	readonly along: boolean
	readonly ey: number
	readonly ez: number
	readonly isWall: boolean
	readonly mesh: number
	readonly moving: boolean
	readonly sizeX: number
	readonly sizeY: number
	readonly sizeZ: number
}) {
	if (options.moving || options.mesh !== 0) return false
	if (options.isWall && options.ez === 0) return true
	if (Number.max(options.sizeX, Number.max(options.sizeY, options.sizeZ)) <= 0.096) return true
	const crossSize = options.ey === 0 ? options.sizeY : options.sizeZ
	return (options.along ? options.sizeX : crossSize) < 0.095
}

function shouldKeepEdge(options: {
	readonly base: number
	readonly edgeData: Float32Array
	readonly isSlab: boolean
	readonly isTread: boolean
	readonly isWall: boolean
	readonly mesh: number
	readonly moving: boolean
	readonly rule: number
	readonly sizeX: number
	readonly sizeY: number
	readonly sizeZ: number
}) {
	const along = Math.abs(atNum(options.edgeData, options.base) - atNum(options.edgeData, options.base + 4)) > 0.8
	const ey = (atNum(options.edgeData, Number.increment(options.base)) + atNum(options.edgeData, options.base + 5)) * 0.5
	const ez = (atNum(options.edgeData, options.base + 2) + atNum(options.edgeData, options.base + 6)) * 0.5
	if (options.isSlab && (!along || ey >= 0 || options.sizeZ <= 0.12 || options.sizeY <= 0.076)) return false
	const treadDir = options.rule < 0 ? -1 : 1
	if (options.isTread && (!along || ey <= 0 || ez * treadDir >= 0 || options.sizeX <= 1.3 || options.sizeY >= 0.52)) {
		return false
	}
	return !isTinyWallMeshEdge({
		along,
		ey,
		ez,
		isWall: options.isWall,
		mesh: options.mesh,
		moving: options.moving,
		sizeX: options.sizeX,
		sizeY: options.sizeY,
		sizeZ: options.sizeZ
	})
}

function collectInstanceEdges(options: {
	readonly i: number
	readonly instances: Float32Array
	readonly j: number
	readonly k: number
	readonly mesh: number
	readonly moving: boolean
	readonly rule: number
	readonly shape: BlockShapeInfo
	readonly strokes: number[]
	readonly team: (id: number, bytes: number, type: number, mesh: number) => number
}) {
	const sizeX = Math.hypot(
		options.instances[options.i] ?? 0,
		options.instances[Number.increment(options.i)] ?? 0,
		options.instances[options.i + 2] ?? 0
	)
	const sizeY = Math.hypot(
		options.instances[options.i + 4] ?? 0,
		options.instances[options.i + 5] ?? 0,
		options.instances[options.i + 6] ?? 0
	)
	const sizeZ = Math.hypot(
		options.instances[options.i + 8] ?? 0,
		options.instances[options.i + 9] ?? 0,
		options.instances[options.i + 10] ?? 0
	)
	const isWall = options.rule === 1
	const isTread = options.k === 38 || options.k === 23
	const isSlab = isWall && sizeY < 0.51 && sizeX > 0.66
	const mark: number = options.strokes.length
	const edges = Array.filterMap(Array.range(0, Number.decrement(options.shape.count)), edge =>
		shouldKeepEdge({
			base: edge * 16,
			edgeData: options.shape.edges,
			isSlab,
			isTread,
			isWall,
			mesh: options.mesh,
			moving: options.moving,
			rule: options.rule,
			sizeX,
			sizeY,
			sizeZ
		})
			? Result.succeed(options.j * 256 + edge)
			: Result.failVoid
	)
	if (Array.isArrayEmpty(edges)) return 0
	const slot = options.team(4, edges.length, 0, options.mesh)
	const end = mark + 2 + edges.length
	const out: number[] = options.strokes
	out[out.length] = slot
	out[out.length] = end
	forRange(0, edges.length, idx => {
		out[out.length] = edges[idx] ?? 0
	})
	return mark
}

function isRimPiece(k: number, rule: number) {
	return (
		Array.contains(RIM_KINDS, k) ||
		(rule === 1 && (k === 0 || (Number.between(k, {maximum: 37, minimum: 20}) && k !== 23)))
	)
}

// Pieces without pen edges get their own broken silhouette.
function isShellPiece(k: number, mesh: number, span: number) {
	return (
		(mesh <= 8 || mesh >= 26) &&
		!Number.between(k, {maximum: 45, minimum: 41}) &&
		(k < 53 || k === 58 || k > 59) &&
		!Array.contains(BARE_KINDS, k) &&
		span > 0.083
	)
}

function computeBoundRadius(instances: Float32Array, i: number, motion: number, pad: number) {
	const dx = Math.abs(atNum(instances, i)) + Math.abs(atNum(instances, i + 4)) + Math.abs(atNum(instances, i + 8))
	const dy =
		Math.abs(atNum(instances, Number.increment(i))) +
		Math.abs(atNum(instances, i + 5)) +
		Math.abs(atNum(instances, i + 9))
	const dz = Math.abs(atNum(instances, i + 2)) + Math.abs(atNum(instances, i + 6)) + Math.abs(atNum(instances, i + 10))
	const moving = motion > 0 && (motion < 7 || motion >= 10)
	const movingPad = motion === 5 || (motion >= 3 && motion < 4) ? 20 : 7
	return {
		moving,
		radius: (moving ? movingPad : 0.095) + pad * Math.hypot(dx, dy, dz),
		span: moving ? Infinity : Number.max(dx, Number.max(dy, dz))
	}
}

function square(instances: Float32Array, at: number) {
	return atNum(instances, at) ** 2 + atNum(instances, Number.increment(at)) ** 2 + atNum(instances, at + 2) ** 2
}

function getOrCreateCell(
	cells: MutableHashMap.MutableHashMap<number, MutableCell>,
	x: number,
	y: number,
	z: number,
	radius: number
) {
	const mediumSize = radius > 2 ? 8 : 4
	const cellSize = radius > 8 ? 32 : mediumSize
	const cellKey =
		Math.floor(x / cellSize) +
		1024 +
		2048 * (Math.floor(z / cellSize) + 1024) +
		4_194_304 * (Math.floor(y / cellSize) + 1024) +
		8_589_934_592 * cellSize
	const cell = pipe(
		cells,
		MutableHashMap.get(cellKey),
		Option.getOrElse(() => {
			const created: MutableCell = {
				ids: Array.empty(),
				reflect: false,
				side: 0,
				x: (Math.floor(x / cellSize) + 0.5) * cellSize,
				y: (Math.floor(y / cellSize) + 0.5) * cellSize,
				z: (Math.floor(z / cellSize) + 0.5) * cellSize
			}
			MutableHashMap.set(cells, cellKey, created)
			return created
		})
	)
	cell.side = Number.max(cell.side, radius + 0.87 * cellSize)
	return cell
}

// Only fixed, broad opaque boxes may cover another piece. Kept in the worker's result.
function wallOf(instances: Float32Array, i: number, mesh: number, k: number, bound: {readonly moving: boolean}) {
	if ((mesh !== 0 && mesh !== 4) || bound.moving || k === 7 || k === 15) return Option.none<Occluder>()
	function point(offset: number) {
		const at = i + offset
		return Tuple.make(atNum(instances, at), atNum(instances, Number.increment(at)), atNum(instances, at + 2))
	}
	const axis = [point(0), point(4), point(8)] as const
	const sizes = pipe(
		axis,
		Array.map(v => Math.hypot(...v)),
		Array.sort(Number.Order)
	)
	const size = atNum(sizes, 2) * atNum(sizes, 1)
	if (atNum(sizes, 1) < 1.2 || size < 4) return Option.none<Occluder>()
	return Option.some<Occluder>({
		at: point(12),
		axis,
		mesh,
		radius: Math.fround(Math.hypot(...sizes) / 2),
		size: Math.fround(size)
	})
}

export function prepareCells(
	instances: Float32Array,
	runs: Uint32Array,
	shapes: readonly BlockShapeInfo[],
	signs: Float32Array,
	drawn: Uint8Array
): BlockRegions {
	const count = Math.floor(instances.length / 20)
	const walls = Array.empty<Occluder>()
	const cells = MutableHashMap.empty<number, MutableCell>()
	const groups = MutableHashMap.empty<number, BlockSlot>()
	const loose = Array.empty<readonly [number, number]>()
	const strokes = [0]
	const rays = new Float32Array(count * 4)
	const less = new Uint32Array(count * 2)
	const least = new Uint32Array(count * 2)
	const tiny2 = new Float32Array(count)
	const big = new Float32Array(count)
	const ups = MutableHashMap.empty<number, number>()
	function up(from: number, to: number) {
		if (from !== to) {
			MutableHashMap.set(
				ups,
				from,
				pipe(
					ups,
					MutableHashMap.get(from),
					Option.exists(v => v !== to)
				)
					? -1
					: to
			)
		}
		return Number.increment(from)
	}
	const tiny = new Float32Array(count)
	const meta = new Uint32Array(count * 4)
	const colour = Array.empty<BlockSlot>()
	const edges = Array.empty<BlockSlot>()
	const actors = Array.empty<BlockSlot>()
	const rims = Array.empty<BlockSlot>()
	const reflection = Array.empty<BlockSlot>()
	const buckets = [colour, actors, reflection, rims, edges] as const
	const shapeCount = Number.max(1, shapes.length)

	function team(id: number, bytes: number, type: number, mesh: number) {
		// Use the full mesh table so reflected high IDs never alias low-ID rims (lab/kept/89-renderer/pack.js).
		const key = (id * shapeCount + mesh) * 32 + type
		const slot = pipe(
			groups,
			MutableHashMap.get(key),
			Option.getOrElse(
				() =>
					({
						begin: 0,
						bytes: 0,
						count: 0,
						first: 0,
						mesh,
						near: 0,
						pen: 0,
						pos: MutableHashMap.size(groups),
						sides: {across: 0, ink: 0, paint: 0},
						type
					}) satisfies BlockSlot
			)
		)
		slot.bytes += bytes
		if (!MutableHashMap.has(groups, key)) {
			const bucket = buckets[id]
			if (Predicate.isNotUndefined(bucket)) bucket[bucket.length] = slot
			MutableHashMap.set(groups, key, slot)
		}
		return slot.pos
	}

	forRange(0, Math.floor(runs.length / 8), runIndex => {
		const ix = runIndex * 8
		const mesh = runs[ix + 4] ?? 0
		const start = runs[ix + 5] ?? 0
		const end = start + (runs[ix + 6] ?? 0)
		const pen = start + (runs[ix + 7] ?? 0)
		const shape = shapes[mesh]
		if (Predicate.isUndefined(shape)) return
		forRange(start, end, j => {
			const i = 20 * j
			const k = Math.trunc(atNum(instances, i + 3))
			const x = atNum(instances, i + 12)
			const y = atNum(instances, i + 13)
			const z = atNum(instances, i + 14)
			const bound = computeBoundRadius(instances, i, atNum(instances, i + 7), shape.pad)
			rays.set([x, y, z, bound.radius], j * 4)
			Option.map(wallOf(instances, i, mesh, k, bound), box => {
				walls[walls.length] = box
			})
			const cell = getOrCreateCell(cells, x, y, z, bound.radius)
			cell.ids[cell.ids.length] = j

			const type = resolveMaterialType(instances, i, mesh, signs)
			const low = shape.low
			const length2 = mostOf([square(instances, i), square(instances, i + 4), square(instances, i + 8)])
			if (!bound.moving) big[j] = Math.sqrt(length2)
			const p = j * 4
			meta[p] = team(0, 1, type, mesh)
			const last = Option.getOrUndefined(shape.least)
			Option.map(low, small => {
				const slot = team(0, 1, type, small.id)
				less[2 * j] = up(slot, atNum(meta, p))
				tiny[j] = (0.25 * length2) / small.px ** 2
				if (Predicate.isNotUndefined(last)) {
					least[2 * j] = up(team(0, 1, type, last.id), slot)
					tiny2[j] = atNum(tiny, j) * (small.px / last.px) ** 2
				}
			})
			const mirrored = Option.match(low, {onNone: () => mesh, onSome: Struct.get('id')})
			if (bound.moving) loose[loose.length] = [j, team(1, 1, 0, mirrored)]
			if (reflects(mesh, k, type)) {
				meta[Number.increment(p)] = Number.increment(team(2, 1, 0, mirrored))
				cell.reflect = true
			}
			// Its edges are among the hand's own lines.
			if (drawn[j] === 1) return
			const rule = atNum(instances, i + 15)
			function rim(kind: number) {
				meta[p + 2] = Number.increment(team(3, 1, kind, mesh))
				Option.map(low, small => {
					const slot = team(3, 1, kind, small.id)
					less[Number.increment(2 * j)] = up(slot, Number.decrement(atNum(meta, p + 2)))
					if (Predicate.isNotUndefined(last)) {
						least[Number.increment(2 * j)] = up(team(3, 1, kind, last.id), slot)
					}
				})
			}
			if (isRimPiece(k, rule)) rim(0)
			if (rule !== 1 && (shape.count === 0 || j >= pen) && isShellPiece(k, mesh, bound.span)) rim(1)
			if (j < pen && shape.count > 0) {
				const mark = collectInstanceEdges({i, instances, j, k, mesh, moving: bound.moving, rule, shape, strokes, team})
				if (mark > 0) meta[p + 3] = mark
			}
		})
	})

	const slots = Array.fromIterable(MutableHashMap.values(groups))
	const ends = new Uint32Array(slots.length)
	const offset = MutableRef.make(0)
	for (const slot of slots) {
		slot.first = FIRST_WORD + offset.current
		offset.current += slot.bytes
	}
	return {
		actors,
		big,
		bins: pipe(
			MutableHashMap.values(cells),
			Array.fromIterable,
			Array.map(cell => ({
				ids: Uint32Array.from(cell.ids),
				reflect: cell.reflect,
				side: cell.side,
				x: cell.x,
				y: cell.y,
				z: cell.z
			}))
		),
		capacity: Number.max(16, offset.current),
		colour,
		edges,
		ends,
		least,
		less,
		loose,
		meta,
		rays,
		reflection,
		rims,
		slots,
		strokes: Uint32Array.from(strokes),
		tiny,
		tiny2,
		ups: pipe(
			ups,

			Array.fromIterable,
			Array.filter(pair => pair[1] >= 0)
		),
		walls
	}
}

// Also lays the mosaics, which changes the pieces they are made from.
export function drawBlock(layer: BlockLayer, models: readonly BlockModel[]) {
	const marks = packMarks(layer)
	const stones = new Mosaics(layer.instances, models).lay(layer.chunks)
	const ink = new StillHand(layer.instances, layer.chunks, models).draw(stones)
	const runs = new Uint32Array(layer.chunks)
	return {
		ink,
		marks,
		regions: prepareCells(layer.instances, runs, shapeInfoOf(models), marks, ink.drawn)
	} satisfies BlockDrawing
}
