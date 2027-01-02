// What of the land the hook can bite: the boughs of a tree, the edge of a roof, a wall or a rock, the lip of a steep bank.
// It follows from what stands there, so nothing is placed for it, and server and page find the same ones.
import {Array, MutableHashMap, Number, Option, Struct, pipe} from 'effect'

import {MovingStone} from './carriage.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import {Grip} from './grip.ts'
import type {Land} from './land.ts'
import {clamp, larger} from './math.ts'
import type {Flat} from './math.ts'
import type {Solid} from './solid.ts'
import {structureOf} from './structures.ts'
import {Vec} from './vector.ts'
import {FLAGS} from './wire.ts'

// Metres of air a hold needs under it, and over the boots of who throws.
const AIR = 1.2
// From one to the next along an edge, and over bare ground.
const APART = {bare: 3, edge: 2.4}
// The steps of a place on the wire, and how many until they begin again: 64 metres each way.
const ACROSS = {count: 256, size: 0.25}
const UPWARD = {count: 128, size: 0.5}
// How far what was asked for may lie from what is there.
const MEANT = 1
// A bough reaches so far from its trunk.
const BOUGH = 8
const ROUND = Array.makeBy(6, nth => ({x: exactCos((nth * Math.PI) / 3), z: exactSin((nth * Math.PI) / 3)}))

export type Hold = {
	readonly at: Vec
	// Nothing but ground.
	readonly bare: boolean
	// Which way it looks. None for what can be bitten from all round.
	readonly out: Option.Option<Flat>
}

function hangs(land: Land, at: Vec, x: number, z: number) {
	const floor = land.floor(at.x + x, at.z + z, at.y - AIR)
	return floor < Infinity && at.y - larger(floor, land.water(at.x + x, at.z + z)) >= AIR
}

// Out in a crown, where the rope hangs clear of the trunk, and round the top of a post.
function round(post: Solid) {
	const high = post.y1 - post.y0
	const isTree = structureOf(post).sort === 'tree'
	const far = isTree ? high * 0.24 : post.radius + 0.1
	const y = isTree ? post.y0 + high * 0.84 : post.y1 - 0.12
	return Array.map(ROUND, way => ({
		at: new Vec(post.centre.x + way.x * far, y, post.centre.z + way.z * far),
		bare: false,
		out: isTree ? Option.none() : Option.some(way)
	}))
}

// What is less than half a metre wide on a side is no edge to throw at.
function holdsOf(solid: Solid) {
	if (solid instanceof MovingStone || !structureOf(solid).hides) return []
	if (solid.radius > 0) return round(solid)
	const up = solid.axes[1]
	return Array.flatMap(solid.outline, edge => {
		if (edge.length <= 0.5) return []
		const count = Math.ceil(edge.length / APART.edge)
		return Array.makeBy(count, nth => {
			const far = ((nth + 0.5) / count) * edge.length
			const x = edge.x - edge.nz * far
			const z = edge.z + edge.nx * far
			// How high the top lies there, however it leans.
			const over = (solid.half.y - (x - solid.centre.x) * up.x - (z - solid.centre.z) * up.z) / larger(up.y, 0.1)
			const y = clamp(solid.centre.y + over, solid.y0, solid.y1) - 0.12
			return {
				at: new Vec(x + edge.nx * 0.1, y, z + edge.nz * 0.1),
				bare: false,
				out: Option.some<Flat>({x: edge.nx, z: edge.nz})
			}
		})
	})
}

// Ground that rises by two metres in five or more.
function bank(land: Land, x: number, z: number) {
	const y = land.ground(x, z)
	const dx = (land.ground(Number.decrement(x), z) - land.ground(Number.increment(x), z)) / 2
	const dz = (land.ground(x, Number.decrement(z)) - land.ground(x, Number.increment(z))) / 2
	const steep = exactHypot(dx, dz)
	if (steep < 0.42 || land.floor(x, z, Number.increment(y)) > y + 0.1 || land.water(x, z) > y) {
		return Option.none<Hold>()
	}
	return Option.some<Hold>({at: new Vec(x, y + 0.05, z), bare: true, out: Option.some({x: dx / steep, z: dz / steep})})
}

// Where bare ground is looked at, so far round.
function nodesIn(at: Flat, reach: number) {
	const from = {i: Math.ceil((at.x - reach) / APART.bare), j: Math.ceil((at.z - reach) / APART.bare)}
	const to = {i: Math.floor((at.x + reach) / APART.bare), j: Math.floor((at.z + reach) / APART.bare)}
	if (from.i > to.i || from.j > to.j) return []
	return pipe(
		Array.range(from.i, to.i),
		Array.cartesianWith(Array.range(from.j, to.j), (i, j) => ({x: i * APART.bare, z: j * APART.bare})),
		Array.filter(node => exactHypot(node.x - at.x, node.z - at.z) <= reach)
	)
}

// It is an edge, with air under it for somebody to hang in.
export function isOpen(land: Land, hold: Hold) {
	if (hold.bare) return true
	return Option.match(hold.out, {
		onNone: () => hangs(land, hold.at, 0, 0),
		onSome: out => {
			const x = hold.at.x - out.x * 0.35
			const z = hold.at.z - out.z * 0.35
			return (
				hangs(land, hold.at, out.x * 1.2, out.z * 1.2) &&
				// Where the wall goes on over it, it is only a joint in a house front.
				!Array.some(
					land.near(x, z, 0),
					solid => solid.y0 < hold.at.y + 0.5 && solid.y1 > hold.at.y + 0.8 && solid.covers(x, z)
				)
			)
		}
	})
}

function step(value: number, by: typeof ACROSS) {
	return ((Number.round(value / by.size, 0) % by.count) + by.count) % by.count
}

// Nearest to where he is: only the last metres travel.
function back(nth: number, by: typeof ACROSS, near: number) {
	const whole = by.size * by.count
	const at = (nth % by.count) * by.size
	return at + Number.round((near - at) / whole, 0) * whole
}

export function codeOf(at: Vec) {
	return (step(at.x, ACROSS) * ACROSS.count + step(at.z, ACROSS)) * UPWARD.count + step(at.y, UPWARD)
}

// The hold that was meant, as the land has it. It is there wherever he has come to since.
export function holdAt(land: Land, from: Vec, code: number, on: (solid: Solid) => readonly Hold[] = holdsOf) {
	if (code >= FLAGS) {
		return Option.flatMap(land.fort, fort => (fort.active ? Array.get(fort.grips, code - FLAGS) : Option.none()))
	}
	const flat = Math.floor(code / UPWARD.count)
	const meant = new Vec(
		back(Math.floor(flat / ACROSS.count), ACROSS, from.x),
		back(code, UPWARD, from.y),
		back(flat, ACROSS, from.z)
	)
	return pipe(
		land.near(meant.x, meant.z, BOUGH),
		Array.filter(
			solid =>
				solid.y1 > meant.y - 2 * MEANT &&
				solid.beside(meant.x, meant.z, structureOf(solid).sort === 'tree' ? BOUGH : 2 * MEANT)
		),
		Array.flatMap(on),
		Array.appendAll(Array.getSomes(Array.map(nodesIn(meant, MEANT), node => bank(land, node.x, node.z)))),
		Array.filter(one => one.at.distance(meant) < MEANT),
		Array.sortWith(one => one.at.distance(meant), Number.Order),
		Array.findFirst(one => isOpen(land, one))
	)
}

// A hold as it is asked for, and what the land answers to that: looked for once.
export class Offer {
	readonly code: number
	readonly hold: Hold
	private known = Option.none<Option.Option<Hold>>()
	private open = Option.none<boolean>()
	private readonly land: Land
	private readonly on: (solid: Solid) => readonly Hold[]

	constructor(land: Land, hold: Hold, on: (solid: Solid) => readonly Hold[]) {
		this.code = hold instanceof Grip ? hold.code : codeOf(hold.at)
		this.hold = hold
		this.land = land
		this.on = on
	}

	get answer() {
		if (this.hold instanceof Grip) return Option.some(this.hold)
		const answer = Option.getOrElse(this.known, () => holdAt(this.land, this.hold.at, this.code, this.on))
		this.known = Option.some(answer)
		return answer
	}

	get isOpen() {
		if (this.hold instanceof Grip) return true
		const open = Option.getOrElse(this.open, () => isOpen(this.land, this.hold))
		this.open = Option.some(open)
		return open
	}
}

// What the land offers to somebody who goes through it. Of what is new to him only so much is looked at in one go: what is
// left comes with the next.
export class Offers {
	all: readonly Offer[] = []
	// There is more that it has not looked at yet.
	lacks = false
	private banks = MutableHashMap.empty<string, readonly Offer[]>()
	private readonly land: Land
	private left = 0
	private readonly moving: readonly Offer[]
	// By the solid itself: a hash would read all of it, and every vector of the game would be slower from then on.
	private readonly solids = new WeakMap<Solid, readonly Offer[]>()

	constructor(land: Land) {
		this.land = land
		this.moving = Array.map(Option.getOrUndefined(land.fort)?.grips ?? [], grip => new Offer(land, grip, this.on))
	}

	private readonly on = (solid: Solid) =>
		Option.match(Option.fromUndefinedOr(this.solids.get(solid)), {
			onNone: () => holdsOf(solid),
			onSome: Array.map(Struct.get('hold'))
		})

	// Everything within `reach` of his boots that looks at him. Whether a rope gets there is another question.
	look(from: Vec, options: {readonly most: number; readonly reach: number}) {
		const above = from.y + AIR
		this.left = options.most
		this.lacks = false
		const banks = MutableHashMap.empty<string, readonly Offer[]>()
		const near = [
			Option.getOrUndefined(this.land.fort)?.carriage.nearby(from.x, from.z, options.reach) === true ? this.moving : [],
			...Array.map(this.land.near(from.x, from.z, options.reach), solid =>
				this.known(Option.fromUndefinedOr(this.solids.get(solid)), {
					find: () => holdsOf(solid),
					keep: offers => {
						this.solids.set(solid, offers)
					}
				})
			),
			...Array.map(nodesIn(from, options.reach), node => {
				const key = `${node.x} ${node.z}`
				return this.known(MutableHashMap.get(this.banks, key), {
					find: () => Option.toArray(bank(this.land, node.x, node.z)),
					keep: offers => {
						MutableHashMap.set(banks, key, offers)
					}
				})
			})
		]
		this.banks = banks
		this.all = Array.filter(Array.flatten(near), offer => {
			const at: Vec = offer.hold.at
			if (at.y < above || at.distance(from) >= options.reach) return false
			return !Option.exists(offer.hold.out, out => (from.x - at.x) * out.x + (from.z - at.z) * out.z < 0.1)
		})
	}

	private known(
		before: Option.Option<readonly Offer[]>,
		options: {readonly find: () => readonly Hold[]; readonly keep: (offers: readonly Offer[]) => void}
	) {
		if (Option.isNone(before) && this.left <= 0) {
			this.lacks = true
			return []
		}
		const offers = Option.getOrElse(before, () => {
			this.left -= 1
			return Array.map(options.find(), hold => new Offer(this.land, hold, this.on))
		})
		options.keep(offers)
		return offers
	}
}

// All of them at once.
export function holdsNear(land: Land, from: Vec, reach: number) {
	const offers = new Offers(land)
	offers.look(from, {most: Infinity, reach})
	return Array.map(offers.all, Struct.get('hold'))
}
