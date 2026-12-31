// The two fights only Dev opens, on ground the country already has: dry, nearly level, and far beyond where anybody
// arrives. They stand in for the arenas the country will lay out itself.
import {Array, Number, Option, Schema, pipe} from 'effect'

import {stone} from './cliffs.ts'
import type {Encounter} from './encounter.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {gripOn} from './land.ts'
import type {SpawnPoint} from './land.ts'
import {clamp, smaller} from './math.ts'
import {makeBox} from './solid.ts'
import type {Feature} from './structures.ts'
import {Vec} from './vector.ts'
import type {Watershed} from './watershed.ts'
import {FIELD, fieldKey, SADDLE, WORLD_SEED} from './watershed.ts'

// Metres of floor round the middle that nothing stands on, and how far off the way in begins: beyond the leash of a boss.
const FLOOR = 12
const AWAY = 28
// Half the width of the way in.
const LANE = 4

export type ArenaName = typeof ArenaName.Type
const ArenaName = Schema.Literals(['sentinel', 'stalker'])

// Where something stands: radians on from the way in, metres from the middle, then half its width, depth and height.
type Standing = readonly [number, number, number, number, number]
type Ground = {
	readonly boss: ArenaName
	// Cliff rock to pass behind.
	readonly fins: readonly Standing[]
	readonly i: number
	readonly j: number
	// Masonry with a hoop on it, each with a dry landing at its foot.
	readonly pillars: readonly Standing[]
	// Which way the way in lies from the middle.
	readonly way: number
}

const GROUNDS: readonly Ground[] = [
	// A shelf above a river, 45 m from a fall.
	{
		boss: 'sentinel',
		fins: [],
		i: 164,
		j: -137,
		pillars: [
			[2.3, 13.8, 1.05, 1.05, 3.6],
			[-2.3, 13.8, 1.05, 1.05, 3.6]
		],
		way: Math.PI
	},
	// A level saddle in the snow.
	{
		boss: 'stalker',
		fins: [
			[0.69, 14.5, 3.6, 1.3, 2.9],
			[-2.18, 14.6, 2.7, 1.6, 3.5],
			[-0.69, 14.45, 3.2, 1.2, 2.5]
		],
		i: SADDLE.i,
		j: SADDLE.j,
		pillars: [],
		way: (3 * Math.PI) / 8
	}
]

function middle(ground: Ground) {
	return {x: ground.i * FIELD + FIELD / 2, z: ground.j * FIELD + FIELD / 2}
}

// A spot on the ground that far from the middle, looking back at it.
function spotOf(land: Watershed, ground: Ground, turn: number, far: number) {
	const at = middle(ground)
	const dx = exactSin(ground.way + turn)
	const dz = exactCos(ground.way + turn)
	const x = at.x + dx * far
	const z = at.z + dz * far
	return {x, y: land.read(x, z, 'bed'), yaw: exactAtan2(-dx, -dz), z} satisfies SpawnPoint
}

// What an arena puts into its own field.
export function arenaIn(land: Watershed, plot: {readonly i: number; readonly j: number}) {
	return pipe(
		GROUNDS,
		Array.findFirst(one => one.i === plot.i && one.j === plot.j),
		Option.filter(() => land.seed === WORLD_SEED),
		Option.map(ground => {
			const at = middle(ground)
			return {
				cliffs: Array.map(ground.fins, one => {
					const [turn, far, hx, hz, half] = one
					const spot = spotOf(land, ground, turn, far)
					const front = new Vec(exactSin(spot.yaw), 0, exactCos(spot.yaw))
					// Rooted below the lowest ground it covers.
					const foot = Array.reduce([-hx, hx], spot.y - 1.2, (low, side) =>
						smaller(low, land.read(spot.x + side * front.z, spot.z - side * front.x, 'bed') - 1.2)
					)
					const top = spot.y + half * 2
					const centre = new Vec(spot.x, (top + foot) / 2, spot.z)
					return {
						ring: Option.none(),
						seed: clamp(turn / 5 + 0.5),
						solid: stone('buttress', centre, new Vec(hx, (top - foot) / 2, hz), front)
					} satisfies Feature
				}),
				features: Array.map(ground.pillars, one => {
					const [turn, far, hx, hz, half] = one
					const spot = spotOf(land, ground, turn, far)
					const solid = makeBox({
						a: -spot.yaw,
						hx,
						hz,
						name: 'pier',
						x: spot.x,
						y0: Number.decrement(spot.y),
						y1: spot.y + half * 2,
						z: spot.z
					})
					// Leave the view back across the arena clear after the rope lets go.
					const foot = spotOf(land, ground, turn, far - 4.8)
					const out = new Vec(foot.x - spot.x, 0, foot.z - spot.z).unit()
					return {
						ring: Option.some({at: gripOn(solid, out), out, to: new Vec(foot.x, foot.y, foot.z)}),
						seed: clamp(turn / 5 + 0.5),
						solid
					} satisfies Feature
				}),
				fight: {
					arena: Option.some({
						approach: spotOf(land, ground, 0, AWAY),
						fins: Array.map([...ground.pillars, ...ground.fins], one => spotOf(land, ground, one[0], one[1]))
					}),
					at: {...at, y: land.read(at.x, at.z, 'bed'), yaw: ground.way},
					clear: 0,
					height: Infinity,
					key: fieldKey(ground.i, ground.j),
					population: [ground.boss],
					radius: FLOOR,
					site: Option.none(),
					// Nobody wakes them by walking up.
					wakes: 0
				} satisfies Encounter
			}
		})
	)
}

// Whether a circle keeps off the floor and the way in, for the field of an arena and those next to it.
export function besideArena(land: Watershed, plot: {readonly i: number; readonly j: number}) {
	return pipe(
		GROUNDS,
		Array.findFirst(one => Math.abs(one.i - plot.i) <= 1 && Math.abs(one.j - plot.j) <= 1),
		Option.filter(() => land.seed === WORLD_SEED),
		Option.map(ground => {
			const at = middle(ground)
			const clear = ground.boss === 'stalker' ? 25 : FLOOR + 5
			const dx = exactSin(ground.way)
			const dz = exactCos(ground.way)
			return (x: number, z: number, r: number) => {
				const u = x - at.x
				const v = z - at.z
				const along = clamp((u * dx + v * dz) / AWAY) * AWAY
				return exactHypot(u, v) > clear + r && exactHypot(u - along * dx, v - along * dz) > LANE + r
			}
		})
	)
}

export function arenaKey(boss: ArenaName) {
	return pipe(
		GROUNDS,
		Array.findFirst(one => one.boss === boss),
		Option.map(one => fieldKey(one.i, one.j))
	)
}
