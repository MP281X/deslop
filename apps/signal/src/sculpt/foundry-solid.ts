// Everything that stands in the foundry, less what its road and its pours are drawn over, and what shines in it.
import {Array, HashSet, MutableHashMap, MutableRef, Number, Option, Order, Record, Struct, pipe} from 'effect'

import {Chain} from './foundry-chain.ts'
import {Clay, WEAR} from './foundry-clay.ts'
import type {Spots} from './foundry-clay.ts'
import {addGuards, edgesOf, outlineOf} from './foundry-decks.ts'
import {nearest} from './foundry-faces.ts'
import {buildPot, buildWheel} from './foundry-forge.ts'
import {Kit} from './foundry-kit.ts'
import {Line} from './foundry-line.ts'
import {raiseMasonry} from './foundry-masonry.ts'
import type {Yard} from './foundry-masonry.ts'
import {Mass, PIECE} from './foundry-mass.ts'
import {bridgeOf, buildPieces, fixedPieces} from './foundry-pieces.ts'
import {distance, frame, scaled} from './vectors.ts'

import {UP, add, cross, unit} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const WHEEL_YAW = -0.276
// How many triangles a pour has: the page draws those itself.
const POURS = [56, 196]
const LANES = 8
const NOWHERE: Spots = [
	[0, 0],
	[0, 0],
	[0, 0],
	[0, 0]
]
// The even skin leaves out the way through the gate, whose own stones stay.
const SKINS = [
	[0, 33.6],
	[40.6, -1]
] as const

export type Lamp = readonly [number, number, number, number]

function hoistOf(yard: Yard) {
	const cut = yard.lane[26] ?? yard.lane[0]
	const yaw = cut.angle + 0.236
	return {at: frame(cut.at, yaw)(-5.65, 6.22, 0.54), yaw}
}

// Dark coal where the fight is, and slabs the skin covers, whole or up to their edges.
function isCovered(mass: Mass, line: Line, triangle: number) {
	const first = mass.corner(triangle)
	const piece = mass.piece(first)
	if (piece !== PIECE.kit && piece !== PIECE.tools) return false
	const wear = mass.wear(first)
	const places = mass.places(triangle)
	const middle = scaled(add(add(places[0], places[1]), places[2]), 1 / 3)
	const near = line.near(middle[0], middle[2])
	if (piece === PIECE.tools) return wear === WEAR.iron && near.far > 20 && near.far < 33 && near.away < 5.4
	if (Number.between(near.far, {maximum: 41, minimum: 33.2})) return false
	const above = middle[1] - near.height
	if (wear === WEAR.road && near.away < line.width(near.far) && above > -0.5 && above < 0.3) return true
	if (near.away >= line.width(near.far) - 0.05) return false
	const heights = Array.map(places, at => at[1] - line.near(at[0], at[2]).height)
	const isStone = wear === WEAR.brick || wear === WEAR.rock || wear === WEAR.kerb
	return Array.min(heights, Order.Number) > -0.9 && Array.max(heights, Order.Number) < (isStone ? 0.12 : 0.045)
}

function spotOnSkin(line: Line, far: number, lane: number) {
	const aside = Number.decrement((lane / LANES) * 2) * line.width(far) * (far > 41 ? 0.92 : 1)
	return add(line.spot(far, aside), UP, 0.02)
}

// The road as one even skin; its slabs are painted.
function layRoad(clay: Clay, line: Line) {
	for (const pair of SKINS) {
		const long = (pair[1] < 0 ? line.end - 0.02 : pair[1]) - pair[0]
		const steps = Math.ceil(long / 0.8)
		forRange(0, steps, step => {
			const near = pair[0] + (long * step) / steps
			const far = pair[0] + (long * Number.increment(step)) / steps
			forRange(0, LANES, lane => {
				const corners = [
					spotOnSkin(line, near, lane),
					spotOnSkin(line, near, Number.increment(lane)),
					spotOnSkin(line, far, Number.increment(lane)),
					spotOnSkin(line, far, lane)
				] as const
				const normal = unit(cross(add(corners[1], corners[0], -1), add(corners[3], corners[0], -1)))
				clay.put(corners, normal[1] < 0 ? scaled(normal, -1) : normal, WEAR.road, NOWHERE)
			})
		})
	}
}

// The name of a place in cells so many metres wide.
function cellOf(at: Vec3, size: number) {
	return pipe(
		at,
		Array.map(value => `${nearest(value / size)}`),
		Array.join(',')
	)
}

type Light = {readonly at: Vec3; readonly size: number}

function joined(one: Light, other: Light) {
	const size = one.size + other.size
	return {at: scaled(add(scaled(one.at, one.size), other.at, other.size), 1 / size), size} satisfies Light
}

// Everything that glows by the road, gathered into a few lamps, the largest first.
function lampsOf(mass: Mass, line: Line, hook: Vec3) {
	const cells = MutableHashMap.empty<string, Light>()
	forRange(0, mass.count, triangle => {
		if (mass.wear(mass.corner(triangle)) !== WEAR.glow) return
		const [a, b, c] = mass.places(triangle)
		const at = scaled(add(add(a, b), c), 1 / 3)
		if (at[1] < -5 || !Array.some(line.points, one => Math.hypot(one[0] - at[0], one[2] - at[2]) < 40)) return
		const key = cellOf(at, 1.6)
		const own: Light = {at, size: Math.hypot(...cross(add(b, a, -1), add(c, a, -1))) / 2}
		MutableHashMap.set(
			cells,
			key,
			cells.pipe(MutableHashMap.get(key), Option.match({onNone: () => own, onSome: sofar => joined(sofar, own)}))
		)
	})
	const lights = pipe(
		cells,
		MutableHashMap.values,
		Array.fromIterable,
		Array.filter(light => light.size > 0.03),
		Array.sortWith(Struct.get('size'), Order.flip(Order.Number))
	)
	const lamps = MutableRef.make<Array.NonEmptyReadonlyArray<Light>>([{at: hook, size: 3.2}])
	for (const light of lights) {
		lamps.current = pipe(
			lamps.current,
			Array.findFirstIndex(lamp => distance(lamp.at, light.at) < 1.3),
			Option.match({
				onNone: () => Array.append(lamps.current, light),
				onSome: index => Array.map(lamps.current, (lamp, place) => (place === index ? joined(lamp, light) : lamp))
			})
		)
	}
	return Array.map(
		lamps.current,
		lamp =>
			[
				Number.round(lamp.at[0], 3),
				Number.round(lamp.at[1], 3),
				Number.round(lamp.at[2], 3),
				Number.round(lamp.size, 3)
			] satisfies Lamp
	)
}

export function raiseFoundry() {
	const ground = raiseMasonry()
	const bridge = bridgeOf(ground.yard.mouth, ground.yard.angle)
	const points = [
		...Array.map(ground.yard.lane, Struct.get('at')),
		...pipe(bridge, Array.drop(1), Array.map(Struct.get('at')))
	]
	const line = new Line(points, ground.yard.lane)
	const fixed = fixedPieces(ground.decks, ground.yard, bridge)
	const edges = edgesOf(ground.yard.lane, points)
	addGuards(ground.decks, {angle: ground.yard.angle, edges, lane: ground.yard.lane, mouth: ground.yard.mouth, points})
	const kit = new Clay()
	const houses = buildPieces(kit, ground.yard, {edges, fixed, slabs: ground.decks.slabs})
	const wheel = new Clay()
	buildWheel(new Kit(wheel, {at: ground.yard.wheel, scale: 20.73 / 29.6, yaw: WHEEL_YAW}, 0))
	const hoist = hoistOf(ground.yard)
	const pot = new Clay()
	buildPot(new Kit(pot, {at: frame(hoist.at, hoist.yaw)(0.396, -3.19, 0.06), yaw: hoist.yaw}), {
		chain: 1.22,
		fall: 5.16 - 3.19,
		radius: 0.829,
		tip: 0.29
	})
	const road = new Clay()
	layRoad(road, line)
	const mass = Mass.of([
		{clay: ground.sets.masonry, piece: PIECE.ground},
		{clay: ground.sets.tools, piece: PIECE.tools},
		{clay: ground.sets.forecourt, piece: PIECE.yard},
		{clay: ground.sets.rock, piece: PIECE.ground},
		{clay: ground.sets.cave, piece: PIECE.ground},
		{clay: ground.sets.river, piece: PIECE.ground},
		{clay: kit, piece: PIECE.kit},
		{clay: wheel, piece: PIECE.wheel},
		{clay: pot, piece: PIECE.hoist},
		{clay: road, piece: PIECE.kit}
	])
	const skin = mass.count - road.triangles.length / 3
	const open = mass.filter(triangle => triangle >= skin || !isCovered(mass, line, triangle))
	// Shining triangles by the pours, in groups that touch.
	const chain = new Chain<string>()
	const pours = pipe(
		Array.range(0, Number.decrement(open.count)),
		Array.filter(triangle => {
			const corner = open.corner(triangle)
			const at = open.place(corner)
			return (
				open.wear(corner) === WEAR.glow &&
				Array.some(ground.yard.fires, fire => Math.hypot(fire[0] - at[0], fire[2] - at[2]) < 3.6)
			)
		}),
		Array.map(triangle => {
			const names = Array.map(open.places(triangle), at => cellOf(at, 0.025))
			for (const name of names) chain.join(name, names[0])
			return {name: names[0], triangle}
		}),
		Array.groupBy(one => chain.root(one.name)),
		Record.values,
		Array.filter(group => Array.contains(POURS, group.length)),
		Array.flatten,
		Array.map(Struct.get('triangle')),
		HashSet.fromIterable
	)
	return {
		hoist,
		houses,
		lamps: lampsOf(
			open,
			line,
			frame((ground.yard.lane[26] ?? ground.yard.lane[0]).at, hoist.yaw)(-5.65 + 0.396, 1.9, 0.6)
		),
		line,
		outline: outlineOf(edges),
		slabs: ground.decks.slabs,
		solid: Mass.rough(open.filter(triangle => !HashSet.has(pours, triangle))),
		wheel: {at: ground.yard.wheel, yaw: WHEEL_YAW},
		yard: ground.yard
	}
}
