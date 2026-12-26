// Everything set down along the road and round it, in the order it is drawn, and which houses and cranes stand in nobody's way.
import {Array, Function, HashSet, Number, Option, Struct, pipe} from 'effect'

import {skip} from './foundry-clay.ts'
import type {Clay} from './foundry-clay.ts'
import type {Decks, Edges} from './foundry-decks.ts'
import {buildAnvil, buildCrane, buildHearth, buildHouse, buildKeep, buildPot, buildRib} from './foundry-forge.ts'
import type {HouseOptions} from './foundry-forge.ts'
import {Kit} from './foundry-kit.ts'
import type {SpotOptions} from './foundry-kit.ts'
import {buildGatehouse, buildRoad} from './foundry-lane.ts'
import type {Yard} from './foundry-masonry.ts'
import {
	buildButtresses,
	buildFreight,
	buildGantry,
	buildHoist,
	buildLanding,
	buildPier,
	buildTowers
} from './foundry-quay.ts'
import {Dice, frame} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import type {PackedSlab} from '#rules/ground.ts'
import {clamp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// A rail from end to end.
const EVERYWHERE = [0, 999] as const
// Slabs nobody walks on: a house may stand in them.
const NO_WAY = HashSet.make('bench', 'furnace', 'gate', 'guard', 'rail', 'rim', 'skirt', 'smith', 'vat', 'wall')

export type Piece = {
	readonly build: (kit: Kit) => void
	// What is known of a house, for the smoke from its chimneys.
	readonly house: Option.Option<HouseOptions>
	readonly spot: SpotOptions
	readonly tall: number
}

export type Standing = {readonly house: HouseOptions; readonly spot: SpotOptions}

function pieceAt(spot: SpotOptions, build: (kit: Kit) => void) {
	return {build, house: Option.none(), spot, tall: 0} satisfies Piece
}

function houseAt(spot: SpotOptions, house: HouseOptions) {
	return {
		build: kit => {
			buildHouse(kit, house)
		},
		house: Option.some(house),
		spot,
		tall: 0
	} satisfies Piece
}

function craneAt(spot: SpotOptions, size: number, hand: number) {
	return {
		build: kit => {
			buildCrane(kit, size * hand)
		},
		house: Option.none(),
		spot,
		tall: size
	} satisfies Piece
}

function stackAt(decks: Decks, spot: Required<Omit<SpotOptions, 'isCompact'>>, rows: number, seed: number) {
	decks.freight(spot.at, {rows, scale: spot.scale, seed, yaw: spot.yaw})
	return pieceAt(spot, kit => {
		buildFreight(kit, rows, seed)
	})
}

export type Bridge = readonly {readonly at: Vec3; readonly half: number}[]

// The bridge behind the gate: its points, each a metre on, and how wide it is there.
export function bridgeOf(mouth: Vec3, angle: number) {
	const spot = frame(mouth, angle)
	return [
		{at: mouth, half: 3.31},
		...Array.map(Array.range(1, 26), index => {
			const bend = Number.max(0, index - 7)
			return {
				at: spot(-0.032 * bend * bend, 0.47 * soft(bend, 0, 14), -index),
				half: index < 7 ? 3.29 : 2.79 + 1.01 * soft(bend, 7, 17)
			}
		})
	] satisfies Bridge
}

function atGate(decks: Decks, yard: Yard, bridge: Bridge) {
	const spot = frame(yard.mouth, yard.angle)
	pipe(
		bridge,
		Array.zip(Array.drop(bridge, 1)),
		Array.forEach((one, index) => {
			const [last, next] = one
			const angle = Math.atan2(last.at[0] - next.at[0], last.at[2] - next.at[2])
			decks.span(last.at, next.at, 2 * next.half, 0.89, 'bridge')
			if (index < 6) return
			for (const side of [-1, 1]) {
				const x = side * (next.half - 0.11)
				decks.span(frame(last.at, angle)(x, 0.81), frame(next.at, angle)(x, 0.81), 0.24, 1.07, 'rail')
			}
		})
	)
	const pillars = Array.flatMap([-1, 1], side => {
		decks.add(spot(side * 3.55, 5.51, -3.21), [3.29, 6.69, 5.61], 'gate', yard.angle)
		return Array.map([-5.24, -10.48], y =>
			houseAt({at: spot(side * 3.84, y, 0.13), scale: 0.873, yaw: yard.angle}, {seed: 1, trade: 0})
		)
	})
	const ends = Array.takeRight(bridge, 2)
	const end = ends[1]?.at ?? yard.mouth
	const before = ends[0]?.at ?? yard.mouth
	const yaw = Math.atan2(before[0] - end[0], before[2] - end[2])
	decks.add(frame(end, yaw)(0, 5, -0.35), [12, 1.43, 6], 'gate', yaw)
	for (const side of [-1, 1]) {
		// oxlint-disable-next-line oxc/approx-constant -- A measured place, not a logarithm.
		decks.add(spot(side * 3.71, 4.414, 1.443), [1.399, 2.867, 4.91], 'gate', yard.angle)
	}
	return [
		pieceAt({at: [0, 0, 0]}, kit => {
			buildRoad(kit, {
				arches: [3, 7],
				points: Array.map(bridge, Struct.get('at')),
				rails: [
					[6, 26],
					[6, 26]
				],
				seed: Option.some(134),
				widths: Array.map(bridge, (one, index) => (index === 0 ? 6.62 : one.half * 2))
			})
		}),
		...pillars,
		pieceAt({at: end, scale: 1.074, yaw}, kit => {
			buildGatehouse(kit, {isOpen: false})
		}),
		pieceAt({at: yard.mouth, yaw: yard.angle}, buildTowers),
		pieceAt({at: yard.mouth, yaw: yard.angle}, buildButtresses),
		pieceAt({at: spot(5.58, -0.093, 1.23), yaw: yard.angle}, kit => {
			buildLanding(kit, {deep: 3.86, hasRail: true, wide: 3.595})
		}),
		...pipe(
			yard.landings,
			Array.drop(1),
			Array.map((at, index) =>
				pieceAt({at}, kit => {
					buildLanding(kit, {deep: 2.79, hasLamp: index === 1, hasRail: index >= 1, wide: 2.79})
				})
			)
		)
	]
}

function alongLane(decks: Decks, yard: Yard) {
	const gantry = yard.lane[18] ?? yard.lane[0]
	const hoist = yard.lane[26] ?? yard.lane[0]
	const shop = yard.lane[24] ?? yard.lane[0]
	const gantryYaw = gantry.angle - 0.148
	const shopYaw = shop.angle + Math.PI / 2
	const shopAt = shop.spot(-5.542, 0.014)
	const piers = Array.map([-5.54, 4.29], x => {
		const at = frame(gantry.at, gantryYaw)(x, 0, Math.sign(x) * 0.47)
		decks.add(add(at, UP, 4.32), [1.86, 3.019, 5.76], x < 0 ? 'wall' : 'skirt', gantryYaw)
		return pieceAt({at, yaw: gantryYaw}, kit => {
			buildPier(kit, {deep: 2.933, high: 4.372, wide: 1.829})
		})
	})
	decks.add(add(shopAt, UP, 1.011), [3.76, 1.373, 1.34], 'furnace', shopYaw)
	return [
		...piers,
		pieceAt({at: gantry.at, yaw: gantryYaw}, kit => {
			buildGantry(kit, 6.62)
		}),
		pieceAt({at: hoist.at, yaw: hoist.angle + 0.236}, buildHoist),
		pieceAt({at: shopAt, scale: 0.91, yaw: shopYaw}, buildHearth),
		...Array.map(
			[
				[19, 3.54, -0.22, 1],
				[21, 5.63, 0.37, 1],
				[27, 5.35, 0.17, 1],
				[28, 4.49, 0.22, 2],
				[29, -3.98, 0.11, 1],
				[22, -4.12, -0.29, 1],
				[11, -3.15, 0.121, 1]
			] as const,
			one => {
				const [index, x, turn, rows] = one
				const cut = yard.lane[index] ?? yard.lane[0]
				return stackAt(decks, {at: cut.spot(x, 0.043), scale: 0.91, yaw: cut.angle + turn}, rows, 625 + index)
			}
		)
	]
}

// What is set down from here on, each with dice of its own.
class Town {
	private readonly dice: Dice
	pieces: readonly Piece[] = []

	constructor(seed: number) {
		this.dice = new Dice(seed)
	}

	seed() {
		return Math.floor(this.dice.roll() * 65_536)
	}

	place(piece: Piece) {
		this.pieces = [...this.pieces, piece]
	}

	put(spot: SpotOptions, build: (kit: Kit) => void) {
		skip(this.dice, 1)
		this.place(pieceAt(spot, build))
	}

	crane(spot: SpotOptions, size: number, hand: number) {
		skip(this.dice, 1)
		this.place(craneAt(spot, size, hand))
	}

	house(spot: SpotOptions, options: {readonly hasChimneys: boolean; readonly isFar: boolean}) {
		const seed = this.seed()
		this.place(houseAt(spot, {...options, seed, trade: seed % 5}))
	}
}

function addYard(town: Town, yard: Yard, edges: Edges) {
	const roadSeed = town.seed()
	const road = pieceAt({at: [0, 0, 0]}, kit => {
		buildRoad(kit, {
			arches: [13, 7],
			points: Array.map(yard.lane, Struct.get('at')),
			rails: [[13, 38], EVERYWHERE],
			rims: edges.rims,
			rises: [30, 36],
			seed: Option.some(roadSeed),
			widths: Array.map(yard.lane, cut => 2 * cut.width),
			yaws: Array.map(yard.lane, Struct.get('angle'))
		})
	})
	town.place(road)
	town.put({at: yard.mouth, isCompact: true, scale: 0.8085, yaw: yard.angle}, kit => {
		buildGatehouse(kit, {isOpen: true})
	})
	town.put({at: [-6.48, 4.35, -8.51]}, kit => {
		buildPot(kit, {chain: 9, fall: 4.35 - 1.15, isCaught: true, radius: 0.79, tip: 0})
	})
	town.put({at: [-8.35, 5.87, -21.8]}, kit => {
		buildPot(kit, {chain: 10, fall: 5.87 + 21, radius: 1.59, tip: 0.86})
	})
	town.put({at: [-7.16, 0.015, -8.81]}, buildHearth)
	town.put({at: [-3.63, 0.022, -7.77], yaw: 0.29}, buildAnvil)
	for (const index of Array.range(0, 4)) {
		town.put({at: [-8.48 - index * 0.46, 2.59, -4 - index * 2.79]}, kit => {
			buildRib(kit, {deep: 1.08 + index * 0.13, high: 5.84 + index * 0.29, wide: 7.42 - index * 0.16})
		})
	}
	// The wheel turns, so it is built apart, but its dice are thrown here.
	town.seed()
	town.put({at: add(yard.cap, UP, -37 * 0.819), scale: 0.819}, buildKeep)
	for (const crane of yard.cranes) town.crane({at: crane.at, yaw: crane.yaw}, crane.size, crane.hand)
	for (const ward of yard.wards) {
		const scale = clamp(ward.wide / 9.3, 0.59, 1.43)
		const layers = clamp(Math.ceil(ward.high / (scale * 6)), 1, 4)
		const spot = frame(ward.at, ward.yaw)
		for (const layer of Array.range(1, layers)) {
			town.house(
				{at: spot(0, -scale * 6 * layer, 0.09), scale, yaw: ward.yaw},
				{hasChimneys: layer === 1, isFar: ward.at[2] < -39}
			)
		}
	}
}

// Rows of houses far down on the right, one bank behind the other.
function addBanks(town: Town) {
	for (const index of Array.range(0, 7)) {
		const x = 29.2 + index * 2.6
		const y = -9 + index * 3.93
		const z = -35.6 - 4.3 * index
		town.house({at: [x, y, z], scale: 1.03, yaw: -0.74}, {hasChimneys: true, isFar: false})
		town.house({at: [x + 0.08, y - 6.12, z], scale: 1.02, yaw: -0.74}, {hasChimneys: false, isFar: false})
		if (index % 3 === 0) town.crane({at: [x - 1.6, y + 6.16, Number.decrement(z)], yaw: -0.47}, 3.71, -1)
	}
	for (const index of Array.range(0, 6)) {
		for (const row of Array.range(0, 3)) {
			town.house(
				{
					at: [28.7 + index * 1.9 + 0.16 * row, 5 + index * 0.98 - row * 5.31, -35 - index * 3.23 - 0.13 * row],
					scale: 0.91,
					yaw: -0.76 - 0.043 * index
				},
				{hasChimneys: row === 0, isFar: false}
			)
		}
	}
	for (const index of Array.range(0, 6)) {
		const x = 34.55 + index * 2.43
		const y = 8.87 + index * 1.38
		const z = -34.7 - index * 4.34
		for (const row of Array.range(0, 3)) {
			town.house(
				{at: [x + 0.1 * row, y - row * 5.96, z + 0.21 * row], scale: 0.993, yaw: -1.19},
				{hasChimneys: row === 0, isFar: true}
			)
		}
		if (index % 2 === 0) town.crane({at: [x - 1.6, y + 5.88, z], yaw: -0.34}, 2.86, -1)
	}
}

// A place somebody walks, and the room they need there.
type Way = {readonly at: Vec3; readonly room: number}

function isInWay(piece: Piece, way: Way) {
	const [x, y, z] = piece.spot.at
	if (Option.isNone(piece.house)) {
		return (
			piece.tall > 0 &&
			Math.abs(way.at[0] - x) < way.room + 1.1 &&
			Math.abs(way.at[2] - z) < way.room + 1.1 &&
			way.at[1] + 2.35 >= y &&
			way.at[1] < y + piece.tall
		)
	}
	const scale = piece.spot.scale ?? 1
	if (way.at[1] > y + scale * 9.38 || way.at[1] + 3.5 < y) return false
	const cos = Math.cos(piece.spot.yaw ?? 0)
	const sin = Math.sin(piece.spot.yaw ?? 0)
	const across = (way.at[0] - x) * cos - (way.at[2] - z) * sin
	const before = (way.at[0] - x) * sin + (way.at[2] - z) * cos
	return Math.abs(across) < scale * 4.86 + way.room && before > -7.4 * scale - way.room && before < way.room + 1.23
}

// What has its place whatever is in its way, by the road and at both of its ends.
export function fixedPieces(decks: Decks, yard: Yard, bridge: Bridge) {
	const ahead = [...atGate(decks, yard, bridge), ...alongLane(decks, yard)]
	const behind = frame([-2, 0, 3.98], Math.PI)
	const dice = new Dice(113)
	decks.add(behind(0, 6, 0.47), [13.11, 1.39, 7], 'gate', Math.PI)
	const gate = pieceAt({at: behind(), scale: 1.04, yaw: Math.PI}, kit => {
		buildGatehouse(kit, {isOpen: false})
	})
	const cliffs = Array.flatMap([-1, 1], side =>
		Array.map(Array.range(0, 4), index =>
			houseAt(
				{at: [-2 + side * 5.31, -7.43 - 7.28 * index, 4.36 + 0.15 * index], scale: 1.229, yaw: Math.PI},
				{isFar: true, seed: index * 3 + 12, trade: (index * 3 + 12) % 5}
			)
		)
	)
	// The houses either side of where the traveller comes in, with crates before them.
	const flanks = Array.flatMap([0, 1], side => {
		const at: Vec3 = [-9.2 + 13.66 * side, 0.05, 1.12]
		const yaw = side === 1 ? -Math.PI * 0.5 : Math.PI * 0.5
		const spot = frame(at, yaw)
		decks.add(spot(0, 6), [6.08, 1.39, 7], 'skirt', yaw)
		return [
			houseAt({at: spot(0, -0.038, -0.427), scale: 0.641, yaw}, {seed: 42 + side, trade: side === 1 ? 2 : 4}),
			houseAt(
				{at: spot(0, 3.78, -0.435), scale: 0.645, yaw},
				{hasChimneys: true, seed: 78 + side, trade: side === 1 ? 3 : 1}
			),
			stackAt(decks, {at: spot(-1.06, 0.08, 1.255), scale: 0.757, yaw: yaw + 0.101}, 1 + side, 106 + side)
		]
	})
	decks.add([-9.143, 4.35, -5.03], [7.17, 0.92, 5], 'skirt', Math.PI * 0.5)
	const terraces = Array.flatMap(Array.range(0, 7), index => {
		const x = 14.1 + index * 3.93
		const z = 3.12 - index * 5.01
		const scale = 0.881 + dice.roll() * 0.331
		const drop = 6 * scale
		const top = -0.47 + dice.roll() * 6.97 + (index === 5 ? 4.7 : 0)
		const houses = Array.map(Array.range(0, 4), row =>
			houseAt(
				{at: [x + row * 0.054, top - drop * row, z], scale, yaw: -1.945 - 0.212 * Math.sin(index * 0.777)},
				{hasChimneys: row === 0, isFar: true, seed: 97 + 6 * index + row, trade: (97 + 6 * index + row) % 5}
			)
		)
		if (index % 3 !== 0) return houses
		return [...houses, craneAt({at: [x - 1.42, top + drop - 0.096, z], yaw: -0.205}, 6.14, -1)]
	})
	const arc = Array.makeBy(
		15,
		index => [1.829 + index * 2.99, -4.42 + index * 0.103, 3.66 - index * 2.21] satisfies Vec3
	)
	return [
		...ahead,
		gate,
		...cliffs,
		...flanks,
		houseAt({at: [-9.14, -0.146, -5.02], scale: 0.745, yaw: Math.PI * 0.5}, {seed: 1, trade: 2}),
		...terraces,
		pieceAt({at: [0, 0, 0]}, kit => {
			buildRoad(kit, {
				arches: [0, 3],
				detail: 2,
				points: arc,
				rails: [EVERYWHERE, EVERYWHERE],
				seed: Option.none(),
				widths: Array.map(arc, Function.constant(3.36))
			})
		}),
		...Array.flatMap(Array.range(0, 3), index =>
			Array.map(Array.range(0, 2), row =>
				houseAt(
					{
						at: [10 + index * 8.46, 10.18 + index * 3.14 - 7.03 * row, 10.63 - 0.43 * index],
						scale: 1.182,
						yaw: Math.PI - 0.176
					},
					{hasChimneys: row === 0, isFar: true, seed: 21 + 11 * index + row, trade: (21 + 11 * index + row) % 5}
				)
			)
		)
	]
}

export function buildPieces(
	clay: Clay,
	yard: Yard,
	ground: {readonly edges: Edges; readonly fixed: readonly Piece[]; readonly slabs: readonly PackedSlab[]}
) {
	const town = new Town(1048)
	addYard(town, yard, ground.edges)
	addBanks(town)
	// A walkable volume, not one slice of height: points along every way, each with the room it needs.
	const ways = pipe(
		ground.slabs,
		Array.filter(slab => !HashSet.has(NO_WAY, slab[8])),
		Array.flatMap(slab => {
			const half = slab[4] / 2
			return Array.makeBy(Math.ceil((2 * half + 0.6) / 0.73), step => {
				const z = -half + step * 0.73
				return {
					at: [slab[0] + Math.sin(slab[6]) * z, slab[1] + slab[7] * z, slab[2] + Math.cos(slab[6]) * z],
					room: Number.min(1.46, slab[3] / 2)
				} satisfies Way
			})
		})
	)
	const free = Array.filter(town.pieces, piece => !Array.some(ways, way => isInWay(piece, way)))
	const pieces = [...ground.fixed, ...free]
	for (const piece of pieces) piece.build(new Kit(clay, piece.spot))
	return Array.flatMap(pieces, piece =>
		Array.map(Option.toArray(piece.house), house => ({house, spot: piece.spot}) satisfies Standing)
	)
}
