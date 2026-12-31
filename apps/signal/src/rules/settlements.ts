// What people built, one record each: which structures stand where round its middle, and who lives there. The very same
// foundations go to the renderer and to whoever walks there.
import {Array, Function, Option, Schema, Struct} from 'effect'

import type {Biome} from './biome.ts'
import {cloister, market, weir} from './courts.ts'
import type {Encounter} from './encounter.ts'
import {exactCos, exactSin} from './exact.ts'
import {gripOn} from './land.ts'
import {Facing, Frame} from './mason.ts'
import type {Style} from './mason.ts'
import {larger} from './math.ts'
import {makeBox} from './solid.ts'
import {STRUCTURES} from './structures.ts'
import type {Feature, StructureName} from './structures.ts'
import {ascent, BALCONY, BASE, CROWN, sanctuary} from './trials.ts'
import {Vec} from './vector.ts'
import {HAMLET, hamlet} from './ward.ts'
import type {Site} from './watershed.ts'
import {Yard} from './yard.ts'

// Metres from the middle, before the whole settlement is turned.
type Placement = {
	readonly at: readonly [number, number]
	// From the ground to its foot.
	readonly bottom: number
	// For what the hook takes hold of: where that sets him down.
	readonly lands: Option.Option<readonly [number, number]>
	readonly name: typeof StructureName.Type
	readonly size: readonly [number, number, number]
	readonly turn: number
}
type Settlement = {
	// Radians its axis may lean to either side of north.
	readonly lean: number
	readonly plan: (seed: number) => readonly Placement[]
	// One guard and a seal to break, else a whole garrison.
	readonly trial: Option.Option<{
		// Metres from the court up to the foot of its altar.
		readonly altar: number
		// Whether the seal breaks when the guard falls. Else only at the altar.
		readonly byBlade: boolean
	}>
	// What is built of many parts.
	readonly works: (m: Yard, y: number) => void
}

function put(
	name: typeof StructureName.Type,
	at: Placement['at'],
	size: Placement['size'],
	options: {readonly bottom?: number; readonly lands?: Placement['lands']; readonly turn?: number} = {}
) {
	return {at, bottom: 0, lands: Option.none(), name, size, turn: 0, ...options} satisfies Placement
}
function lights(x: number, z: number) {
	return Array.map([-1, 1], sign => put('lantern', [sign * x, z], [0.9, 2.4, 0.9]))
}
// A clear way through the middle of each, with buildings stepping round the sides.
export const SETTLEMENTS = {
	aqueduct: {
		lean: 0.16,
		plan: seed => [
			put('tower', [-8, 7], [6, 21 + seed * 8, 6]),
			...Array.map([-12, -4, 4, 12], x => put('pier', [x, -4], [1.8, 9, 2])),
			...Array.map([-8, 0, 8], x => put('arcade', [x, -4], [8, 13, 2], {bottom: 9})),
			put('pier', [10, 7], [2, 4.4, 2]),
			...lights(4, 2.4)
		],
		trial: Option.none(),
		works: Function.constVoid
	},
	ascent: {
		lean: 0,
		plan: () => [
			put('altar', [0, 0.2], [2.6, CROWN + 0.9, 2.6], {bottom: CROWN}),
			// The first hoop saves the stair, the second the ledges up to the balcony.
			put('anchor', [-4.2, 4.2], [0.62, BASE + 1.96, 0.62], {bottom: BASE - 0.4, lands: Option.some([-3.7, 2.6])}),
			put('anchor', [-4.75, 0], [0.62, BALCONY + 1.96, 0.62], {bottom: BALCONY - 0.4, lands: Option.some([-3.6, 0])}),
			...lights(6.4, 8)
		],
		trial: Option.some({altar: CROWN, byBlade: false}),
		works: ascent
	},
	cloister: {lean: 0.1, plan: () => lights(3.4, 12.4), trial: Option.none(), works: cloister},
	market: {lean: 0.1, plan: () => [...lights(3.6, -11.8), ...lights(3.6, 11.8)], trial: Option.none(), works: market},
	sanctuary: {
		lean: 0,
		plan: () => [put('altar', [0, 0], [3, 0.9, 3]), ...lights(3.4, 10.4), ...lights(2.6, -2.6)],
		trial: Option.some({altar: 0, byBlade: false}),
		works: sanctuary
	},
	shrine: {
		lean: 0,
		plan: seed => [
			put('altar', [0, 0], [3, 0.9, 3]),
			put('vigil', [0, -5.8], [2.8, 4, 2.8]),
			...Array.flatMap([-1, 1], sign => [
				put('stele', [sign * 3.9, -4], [2.4, 14, 2.4]),
				put('stele', [sign * (7 + seed * 2), 6], [1.55, 5 + seed * 4, 1.55])
			]),
			put('arcade', [0, -4], [8.7, 16.65, 1.36], {bottom: 12.65}),
			...lights(4, 2.45),
			...lights(5.5, 10),
			// Both hoops face the approach and land beside the altar. A clean
			// throw can complete the trial without defeating the guard.
			...Array.map([-1, 1], sign =>
				put('anchor', [sign * 3.85, -1], [0.62, 2, 0.62], {bottom: -1.6, lands: Option.some([sign * 1.95, -1])})
			)
		],
		trial: Option.some({altar: 0, byBlade: true}),
		works: Function.constVoid
	},
	tower: {
		lean: 0.16,
		plan: seed => [
			put('tower', [-7, -7], [6.6, 21 + seed * 9, 6.6]),
			put('abbey', [7, -7], [5.6, 7.5, 5]),
			put('pier', [-8, 6], [2.1, 8, 2]),
			put('pier', [8, 6], [2.1, 8, 2]),
			put('stele', [-11, 9], [1.6, 13, 1.6]),
			...lights(4, 3)
		],
		trial: Option.none(),
		works: Function.constVoid
	},
	// Three houses round a green, each with a door on either side and no two of one shape. In most the tallest is a tower,
	// climbed inside.
	village: {
		lean: 0.07,
		plan: () => [...lights(3.6, -11), ...lights(3.6, 11)],
		trial: Option.none(),
		works: (m, y) => {
			const hand = m.roll() < 0.5 ? -1 : 1
			const end = m.roll() < 0.5 ? -1 : 1
			const plots = [
				{landmark: m.roll() < 0.6, u: -8.7, v: 3.2, width: 7.4},
				{landmark: false, u: 8.7, v: -7.7, width: 7.4},
				{landmark: false, u: 8.5, v: 6.9, width: 7.8}
			]
			hamlet(
				m,
				y + 0.12,
				Array.map(plots, plot => ({...plot, u: plot.u * hand - plot.width / 2, v: plot.v * end - HAMLET / 2}))
			)
			m.thing('basin', {u: -8 * hand, v: -7 * end, y}, Facing.Down, [2.4, 1.1, 2.4])
		}
	},
	weir: {lean: 0.1, plan: () => lights(3.2, -11.6), trial: Option.none(), works: weir}
} as const satisfies Record<string, Settlement>
export const SettlementName = Schema.Literals(Struct.keys(SETTLEMENTS))

function leanOf(site: Site) {
	return (site.seed - 0.5) * 2 * SETTLEMENTS[site.kind].lean
}

export function buildings(site: Site) {
	const settlement: Settlement = SETTLEMENTS[site.kind]
	const yaw = leanOf(site)
	const cos = exactCos(yaw)
	const sin = exactSin(yaw)
	// Half of them the other way round. The hoops of a trial are where its walls are.
	const hand = Option.isNone(settlement.trial) && (site.seed * 37) % 1 < 0.5 ? -1 : 1
	function spot(at: Placement['at']) {
		const u = at[0] * hand
		return {x: site.x + u * cos - at[1] * sin, z: site.z + u * sin + at[1] * cos}
	}
	return Array.map(settlement.plan(site.seed), one => {
		const solid = makeBox({
			...spot(one.at),
			a: yaw + one.turn,
			hx: one.size[0] / 2,
			hz: one.size[2] / 2,
			name: one.name,
			stand: STRUCTURES[one.name].tread !== 'none',
			y0: site.y + one.bottom,
			y1: site.y + one.size[1]
		})
		return {
			ring: Option.map(one.lands, at => {
				const to = spot(at)
				const out = new Vec(to.x - solid.centre.x, 0, to.z - solid.centre.z).unit()
				return {at: gripOn(solid, out), out, to: new Vec(to.x, site.y + larger(0, one.bottom + 0.4), to.z)}
			}),
			seed: site.seed,
			solid
		} satisfies Feature
	})
}

export function worksOf(site: Site, seed: number, style: Style) {
	const settlement: Settlement = SETTLEMENTS[site.kind]
	const yaw = leanOf(site)
	const m = new Yard(
		new Frame(site, {x: -exactSin(yaw), z: exactCos(yaw)}),
		[Math.floor(site.x), Math.floor(site.z), seed + 800],
		style
	)
	settlement.works(m, site.y)
	return {solids: m.solids, stamps: m.stamps}
}

// A trial has one guard, any other place eight to ten.
export function garrison(site: Site, folk: Biome['folk']) {
	const trial = Option.isSome(SETTLEMENTS[site.kind].trial)
	const first = Math.floor(site.seed * folk.length)
	const step = site.seed < 0.5 ? 1 : 3
	return {
		arena: Option.none(),
		at: site.at,
		beat: [],
		clear: trial ? 8 : 0,
		height: Infinity,
		key: site.key,
		population: Array.makeBy(
			trial ? 1 : 8 + Math.floor(site.seed * 3),
			nth => folk[(first + nth * step) % folk.length] ?? folk[0]
		),
		radius: 24,
		site: Option.some(site),
		wakes: trial ? 26 : 32
	} satisfies Encounter
}
