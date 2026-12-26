// The stones of the square: they crack, tilt and sink with the ground of the rules, and are laid again when it moves.
import {Array, Number, Option, Tuple, pipe} from 'effect'

import {Model} from './model.ts'

import type {Ground, Stub, Tile} from '#places/place.ts'
import {N, SIDE} from '#places/place.ts'
import {forRange, mul} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Chance} from '#shape/chance.ts'
import {Pile} from '#shape/pile.ts'

// How deep the sides of the square go where no stone stands next.
const LOW = -6.4
const UP: Vec3 = [0, 1, 0]
const POST: Vec3 = [0.92, 0.9, 0.9]
const EARTH: Vec3 = [0.62, 0.56, 0.58]
const SIDES: readonly Side[] = [
	{a: [1, -1], b: [1, 1], di: 1, dj: 0, n: [1, 0, 0]},
	{a: [-1, 1], b: [-1, -1], di: -1, dj: 0, n: [-1, 0, 0]},
	{a: [1, 1], b: [-1, 1], di: 0, dj: 1, n: [0, 0, 1]},
	{a: [-1, -1], b: [1, -1], di: 0, dj: -1, n: [0, 0, -1]}
]
const HALF_TILE = SIDE / 2

// One edge of a stone: its two ends, the neighbour beyond it and which way it looks.
type Side = {
	readonly a: readonly [number, number]
	readonly b: readonly [number, number]
	readonly di: number
	readonly dj: number
	readonly n: Vec3
}

function heightOf(tile: Tile, x: number, z: number) {
	return tile.y + tile.gx * (x - tile.x) + tile.gz * (z - tile.z)
}

// Just above the stone, so that the stroke is seen.
function lifted(tile: Tile, a: number, b: number) {
	return Tuple.make(tile.x + a, heightOf(tile, tile.x + a, tile.z + b) + 0.012, tile.z + b)
}

function cracks(pile: Pile, tile: Tile) {
	if (tile.state !== 'cracked' && tile.state !== 'tilted') return
	const c = new Chance(Number.increment(tile.id))
	forRange(0, 6, 1, i => {
		const way = (i / 6) * Math.PI * 2 + c.r(0, 0.8)
		Array.reduce(Array.range(0, 5), Tuple.make(c.r(-0.4, 0.4), c.r(-0.4, 0.4), way), (p, j) => {
			const d = p[2] + c.r(-0.6, 0.6)
			const l = c.r(0.3, 0.65)
			const x = Number.clamp(p[0] + Math.cos(d) * l, {maximum: 2.42, minimum: -2.42})
			const z = Number.clamp(p[1] + Math.sin(d) * l, {maximum: 2.42, minimum: -2.42})
			pile.line(lifted(tile, p[0], p[1]), lifted(tile, x, z), UP, UP, 3.4 - j * 0.4)
			return Tuple.make(x, z, d)
		})
	})
}

// The posts one may stand on and he may break: a pillar with a cap, or what is left of it.
function post(pile: Pile, stub: Stub) {
	const w = stub.w * 2
	if (stub.tall < 1) {
		pile.box(stub.x, stub.y + stub.tall / 2 - 0.1, stub.z, w, stub.tall + 0.2, w, {bevel: 0.12, tint: POST})
		return
	}
	const top = stub.y + stub.tall
	pile.box(stub.x, stub.y + (stub.tall - 0.3) / 2 - 0.1, stub.z, w - 0.3, stub.tall - 0.1, w - 0.3, {
		bevel: 0.07,
		tint: POST
	})
	pile.box(stub.x, stub.y + 0.16, stub.z, w - 0.06, 0.52, w - 0.06, {bevel: 0.06, tint: POST})
	pile.box(stub.x, top - 0.15, stub.z, w, 0.3, w, {bevel: 0.06, tint: POST})
}

// A corner of a stone, each way -1 or 1 from its middle.
function cornerOf(tile: Tile, x: number, z: number) {
	return Tuple.make(
		tile.x + x * HALF_TILE,
		heightOf(tile, tile.x + x * HALF_TILE, tile.z + z * HALF_TILE),
		tile.z + z * HALF_TILE
	)
}

function slanted(p: Vec3) {
	return Tuple.make(p[0] + p[2], p[1])
}

// Bare earth over two low corners, as high as `tops`.
function wall(earth: Pile, a: Vec3, b: Vec3, tops: readonly [number, number], n: Vec3) {
	const c: Vec3 = [b[0], tops[1], b[2]]
	const d: Vec3 = [a[0], tops[0], a[2]]
	earth.tri([a, c, b], n, slanted, EARTH)
	earth.tri([a, d, c], n, slanted, EARTH)
	earth.line(c, d, UP, n)
}

function side(earth: Pile, ground: Ground, tile: Tile, toward: Side) {
	const i = tile.i + toward.di
	const j = tile.j + toward.dj
	const other = i < 0 || j < 0 || i >= N || j >= N ? Option.none() : Option.fromUndefinedOr(ground.list[j * N + i])
	function point(k: readonly [number, number]) {
		return Tuple.make(tile.x + k[0] * HALF_TILE, tile.z + k[1] * HALF_TILE)
	}
	const a = point(toward.a)
	const b = point(toward.b)
	function low(p: readonly [number, number]) {
		return Option.match(other, {onNone: () => LOW, onSome: next => heightOf(next, p[0], p[1])})
	}
	const topA = heightOf(tile, a[0], a[1])
	const topB = heightOf(tile, b[0], b[1])
	// Sunk beside the street, which stays where it is: its earth shows, looking in.
	if (Option.isNone(other) && Number.min(topA, topB) < -0.01) {
		wall(earth, [b[0], Number.min(topB, 0), b[1]], [a[0], Number.min(topA, 0), a[1]], [0, 0], mul(toward.n, -1))
	}
	if (topA - low(a) < 0.01 && topB - low(b) < 0.01) return
	wall(earth, [a[0], Number.min(low(a), topA), a[1]], [b[0], Number.min(low(b), topB), b[1]], [topA, topB], toward.n)
}

export class Floor {
	readonly stones: Model
	readonly earth: Model
	private seen = ''
	private under: Option.Option<Ground> = Option.none()

	constructor(gl: WebGL2RenderingContext) {
		this.stones = new Model(gl)
		this.earth = new Model(gl)
	}

	// True when it was laid anew.
	follow(ground: Ground, stubs: readonly Stub[]) {
		const now = `${ground.v}/${pipe(
			stubs,
			Array.map(stub => `${stub.tall}`),
			Array.join(' ')
		)}`
		// A fight begun anew has a floor of its own.
		if (now === this.seen && Option.contains(this.under, ground)) return false
		this.seen = now
		this.under = Option.some(ground)
		const chance = new Chance(3)
		const stones = new Pile(chance)
		const earth = new Pile(chance)
		for (const tile of ground.list) {
			const n: Vec3 = [-tile.gx, 1, -tile.gz]
			stones.tri([cornerOf(tile, -1, -1), cornerOf(tile, -1, 1), cornerOf(tile, 1, 1)], n, p => Tuple.make(p[0], p[2]))
			stones.tri([cornerOf(tile, -1, -1), cornerOf(tile, 1, 1), cornerOf(tile, 1, -1)], n, p => Tuple.make(p[0], p[2]))
			cracks(stones, tile)
			for (const toward of SIDES) side(earth, ground, tile, toward)
		}
		for (const stub of stubs) post(earth, stub)
		this.stones.send(stones)
		this.earth.send(earth)
		return true
	}

	dispose() {
		this.stones.dispose()
		this.earth.dispose()
	}
}
