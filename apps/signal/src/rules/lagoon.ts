// The single-buffer, interleaved KHR_mesh_quantization profile written by lagoon.py.
import {Array, Effect, Function, MutableRef, Number, Option, Schema, Struct, Tuple, pipe} from 'effect'

import {Country} from './country.ts'
import {exactAtan2} from './exact.ts'
import {GlbAccessor, GlbBufferView, GlbPrimitive, openGlb} from './glb.ts'
import {openSaddle, outside} from './saddle.ts'

import type {Land} from '#rules/land.ts'
import {gripOn, STEP_HEIGHT} from '#rules/land.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import {makeBox, makePost} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

// The stone arch over the start, which the chart leaves out: round bodies side by side, their middle, foot, top and radius.
const ARCH = [
	[6.6, 5.2, 2.7, 7.2, 2.3],
	[5.9, 8.1, 3.3, 7.4, 2],
	[3.6, 9.6, 3.5, 7.6, 1.8],
	[1.9, 11.7, -1, 7.8, 1.6],
	[3.9, 11.6, 2.9, 7.6, 1.2]
] as const

const N = Schema.Finite
class Chart extends Schema.Class<Chart, {readonly brand: unique symbol}>('Signal/Chart')({
	beds: Schema.Array(N),
	posts: Schema.Array(Schema.Tuple([N, N, N, N, N])),
	rails: Schema.Array(Schema.Tuple([N, N, N, N])),
	ridges: Schema.Struct({count: N, edges: N, weld: N}),
	shore: N,
	steps: Schema.Array(N)
}) {}
class Image extends Schema.Class<Image, {readonly brand: unique symbol}>('Signal/Image')({bufferView: N}) {}
const Document = Schema.fromJsonString(
	Schema.Struct({
		accessors: Schema.Array(GlbAccessor),
		bufferViews: Schema.Array(GlbBufferView),
		extras: Chart,
		images: Schema.Tuple([Image]),
		meshes: Schema.Tuple([Schema.Struct({primitives: Schema.Tuple([GlbPrimitive, GlbPrimitive, GlbPrimitive])})])
	})
)

export function shoreOf(grid: Int16Array) {
	function height(i: number, j: number) {
		return (grid[Number.increment((i + j * 51) * 10)] ?? 0) / 512
	}
	return function sand(x: number, z: number) {
		const u = clamp(x / 0.8 + 25, 0, 50)
		const v = clamp(z / 0.8 + 25, 0, 50)
		const i = smaller(49, Math.floor(u))
		const j = smaller(49, Math.floor(v))
		const a = u - i
		const b = v - j
		return (
			height(i, j) * (1 - larger(a, b)) +
			height(Number.increment(i), Number.increment(j)) * smaller(a, b) +
			Math.abs(a - b) * (a > b ? height(Number.increment(i), j) : height(i, Number.increment(j)))
		)
	}
}

export const readLagoon = Effect.fn('Lagoon.readLagoon')(function* (bytes: ArrayBuffer) {
	const glb = openGlb(bytes)
	const doc = yield* Schema.decodeEffect(Document)(glb.json)
	const reader = glb.reader(doc)
	const [stone, foliage, falls] = doc.meshes[0].primitives
	const terrain = yield* reader.part(stone)
	const image = yield* reader.view(doc.images[0].bufferView)
	const vertices: Uint8Array<ArrayBuffer> = terrain.vertices
	const chart = doc.extras
	// Interpolate the actual two triangles, not a smoothed height field. The mesh begins
	// with 51 rows of 51 vertices, ten shorts per vertex, at intervals of 80 cm.

	const grid = new Int16Array(vertices.buffer, vertices.byteOffset, vertices.length / 2)
	// Each shelf starts with its eight rim vertices, wound around the flat cap.
	const shelves = Array.map(chart.beds, start => {
		const points = Array.makeBy(8, i => {
			const offset = (start + i) * 10
			return {x: (grid[offset] ?? 0) / 512, z: (grid[offset + 2] ?? 0) / 512}
		})
		const edges = Array.map(points, (p, i) => {
			const q = points[Number.increment(i) % 8] ?? p
			return {dx: q.x - p.x, dz: q.z - p.z, x: p.x, z: p.z}
		})
		const zs = Array.map(points, Struct.get('z'))
		return {
			contains(x: number, z: number) {
				const inside = MutableRef.make(false)
				for (const e of edges) {
					if (e.z > z !== e.z + e.dz > z && x < e.x + (e.dx * (z - e.z)) / e.dz) inside.current = !inside.current
				}
				return inside.current
			},
			high: Array.max(zs, Number.Order),
			low: Array.min(zs, Number.Order),
			y: (grid[Number.increment(start * 10)] ?? 0) / 512
		}
	})
	const sand = shoreOf(grid)
	function ground(x: number, z: number) {
		const level = MutableRef.make(sand(x, z))
		for (const shelf of shelves) {
			if (level.current < shelf.y && z >= shelf.low && z <= shelf.high && shelf.contains(x, z)) {
				level.current = shelf.y
			}
		}
		return level.current
	}
	function floor(x: number, z: number, y: number) {
		if (Math.abs(x) > 20 || Math.abs(z) > 20) return -Infinity
		const base = ground(x, z)
		const ceiling = y + STEP_HEIGHT
		if (Math.abs(x + 1.85) < 1.15 && Math.abs(z) < 6) {
			const index = Math.floor((z + 6) / 0.3)
			const mid = (index - 19.5) * 0.3
			const deck = (chart.steps[index] ?? 0) - mid * 0.0533 * (z - mid)
			if (deck <= ceiling) return larger(deck, base)
		}
		return base > ceiling ? Infinity : base
	}
	const solids = [
		...pipe(
			[...chart.posts, ...ARCH],
			Array.filter(p => !outside(p[0], p[1])),
			Array.map(post => {
				const [x, z, y0, y1, r] = post
				return makePost({r, x, y0, y1, z})
			})
		),
		...Array.map(chart.rails, rail => {
			const [x, z, y0, y1] = rail
			return makeBox({hx: 0.066, hz: 0.76, name: 'rail', stand: false, x, y0, y1, z})
		})
	]
	function place(name: string, x: number, z: number, yaw: number) {
		return {name, spot: {x, y: floor(x, z, Infinity), yaw, z}}
	}
	const places = Tuple.make(
		place('COVE', 3.35, 9, -2.295),
		place('BRIDGE', -1.85, 0, 2.65),
		place('SHORE', 0.69, 7.12, -2.02),
		place('FALLS', -2.25, -7, -0.42)
	)
	const boss = place('Doorman', 1, -10, 0).spot
	const cove = places[0].spot
	// Wake the Doorman at the far end of the bridge; keep the cove outside his leash.
	const land: Land = {
		breakage: Option.none(),
		country: Option.none(),
		encounters: [
			{
				arena: Option.some({approach: {...cove, yaw: exactAtan2(boss.x - cove.x, boss.z - cove.z)}, fins: []}),
				at: boss,
				beat: [],
				clear: 0,
				height: 1.4,
				key: 0,
				population: ['doorman'],
				radius: 5,
				site: Option.none(),
				wakes: 7
			}
		],
		exposure: Function.constant(0),
		floor,
		ground,
		near: (x, z, r) => Array.filter(solids, s => s.x0 < x + r && s.x1 > x - r && s.z0 < z + r && s.z1 > z - r),
		places,
		rain: Function.constant(0),
		// The tall posts of the bridge, held on their outer side. Land on the deck.
		rings: Array.flatMap(solids, post => {
			const x: number = post.centre.x
			const z: number = post.centre.z
			if (post.radius === 0 || Math.abs(z) > 1.5 || Math.abs(x + 1.85) >= 1.1 || post.y1 <= 3) return []
			const out = new Vec(x + 1.85, 0, 0).unit()
			return [{at: gripOn(post, out), out, to: new Vec(-1.85, floor(-1.85, z, Infinity), z)}]
		}),
		roof: Function.constant(Infinity),
		start: {foe: boss, hero: cove},
		surface: Function.constant('stone'),
		water: Function.constant(0),
		wind: Function.constant(0.35)
	}
	const curtain = yield* reader.part(falls)
	const cards = yield* reader.part(foliage)
	openSaddle(terrain, 51 * 51)
	openSaddle(cards, 0)
	const country = new Country(sand)
	const edges = yield* reader.view(chart.ridges.edges)
	const weld = yield* reader.view(chart.ridges.weld)
	return {
		country,
		falls: curtain,
		foliage: cards,
		image,
		land: {...country.land(land), places, solids},
		ridges: {count: chart.ridges.count, edges, weld},
		sand,
		shore: chart.shore,
		terrain
	}
})
