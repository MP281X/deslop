// What a room is for shows in what stands in it: one thing that says it from the door, the rest along the walls, the
// middle and the ways through left open.
import {Array, Number, Option, Schema, pipe} from 'effect'

import {Facing} from './mason.ts'
import type {Mason} from './mason.ts'
import {forRange} from './math.ts'

// What is taller than a sill would stand before a window.
const SILL = 1.05
const SETTINGS: Readonly<Record<Use, Setting>> = {
	armoury: {hung: ['tapestry'], laid: false, mark: 'none', middle: 'anvil', walls: ['rack', 'crates', 'rack', 'bench']},
	bakery: {
		hung: ['herbs'],
		laid: false,
		mark: 'hearth',
		middle: 'table',
		walls: ['loaves', 'sacks', 'barrels', 'bench']
	},
	bedroom: {
		hung: ['tapestry'],
		laid: true,
		mark: 'bed',
		middle: 'none',
		walls: ['cupboard', 'cradle', 'bench', 'candles']
	},
	cellar: {hung: ['herbs'], laid: false, mark: 'vats', middle: 'none', walls: ['crates', 'barrels', 'shelf', 'sacks']},
	chapel: {
		hung: ['tapestry'],
		laid: true,
		mark: 'altar_niche',
		middle: 'none',
		walls: ['candles', 'bench', 'bench', 'candles']
	},
	dyer: {hung: ['herbs'], laid: false, mark: 'none', middle: 'cauldron', walls: ['cloths', 'vats', 'cloths', 'shelf']},
	forge: {hung: [], laid: false, mark: 'hearth', middle: 'anvil', walls: ['rack', 'barrels', 'crates', 'bench']},
	home: {
		hung: ['herbs'],
		laid: true,
		mark: 'hearth',
		middle: 'table',
		walls: ['cupboard', 'bench', 'cauldron', 'shelf']
	},
	// Between two flights of stairs, like the next three.
	landing: {hung: ['tapestry'], laid: true, mark: 'none', middle: 'table', walls: ['cupboard', 'bench', 'candles']},
	library: {
		hung: ['tapestry'],
		laid: true,
		mark: 'none',
		middle: 'desk',
		walls: ['bookcase', 'bookcase', 'candles', 'bench']
	},
	loft: {hung: ['herbs'], laid: false, mark: 'none', middle: 'crates', walls: ['sacks', 'shelf', 'barrels', 'sacks']},
	mill: {hung: [], laid: false, mark: 'gear', middle: 'millstone', walls: ['sacks', 'crates', 'sacks', 'bench']},
	nook: {hung: ['tapestry'], laid: true, mark: 'none', middle: 'none', walls: ['bed', 'bookcase', 'cradle', 'candles']},
	pantry: {hung: ['herbs'], laid: false, mark: 'none', middle: 'none', walls: ['loaves', 'vats', 'cupboard', 'shelf']},
	shrine: {
		hung: ['tapestry'],
		laid: true,
		mark: 'none',
		middle: 'none',
		walls: ['altar_niche', 'candles', 'bench', 'candles']
	},
	store: {hung: ['herbs'], laid: false, mark: 'counter', middle: 'none', walls: ['shelf', 'crates', 'barrels', 'vats']},
	study: {
		hung: ['tapestry'],
		laid: true,
		mark: 'bookcase',
		middle: 'table',
		walls: ['desk', 'candles', 'shelf', 'bench']
	},
	tavern: {
		hung: ['tapestry'],
		laid: false,
		mark: 'counter',
		middle: 'table',
		walls: ['vats', 'bench', 'barrels', 'bench']
	},
	weaver: {hung: ['tapestry'], laid: true, mark: 'loom', middle: 'none', walls: ['cloths', 'shelf', 'cloths', 'bench']},
	workroom: {hung: ['herbs'], laid: false, mark: 'none', middle: 'table', walls: ['loom', 'cloths', 'bench', 'sacks']}
}
export const CEILING = 3.06
export const THINGS: Readonly<Record<Thing, Size>> = {
	altar_niche: [1.6, 2.4, 0.6],
	anvil: [1.4, 1.1, 0.9],
	barrels: [1.5, 1.2, 1.2],
	bed: [2.1, 0.9, 1.1],
	bench: [2, 0.5, 0.45],
	bookcase: [2, 2.4, 0.5],
	candles: [0.5, 1.5, 0.5],
	cauldron: [1.2, 1.4, 1.2],
	cloths: [2, 2, 0.6],
	counter: [2.6, 1.1, 0.8],
	cradle: [0.9, 0.8, 0.6],
	crates: [1.7, 1.5, 1.2],
	cupboard: [1.6, 2.2, 0.6],
	desk: [1.8, 1.2, 0.9],
	gear: [1.8, 2.6, 0.7],
	hearth: [1.8, 2.6, 0.8],
	loaves: [2, 1.8, 0.5],
	loom: [1.8, 2, 1.2],
	millstone: [1.9, 1.3, 1.9],
	rack: [2, 1.9, 0.4],
	sacks: [1.3, 0.9, 1],
	shelf: [2, 2.1, 0.45],
	table: [2.2, 0.85, 1],
	vats: [2.4, 1.3, 1.2]
}

export type Trade = typeof Trade.Type
export const Trade = Schema.Literals(['bakery', 'chapel', 'forge', 'home', 'mill', 'store', 'tavern', 'weaver'])
export type Use = typeof Use.Type
const Use = Schema.Literals([
	...Trade.literals,
	'armoury',
	'bedroom',
	'cellar',
	'dyer',
	'landing',
	'library',
	'loft',
	'nook',
	'pantry',
	'shrine',
	'study',
	'workroom'
])
export type Rect = {readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number}
// A bare wall takes anything, one with windows only what stays below them, an open side nothing.
export type Side = typeof Side.Type
export const Side = Schema.Literals(['bare', 'open', 'windows'])
export type Room = Rect & {
	readonly keep: readonly Rect[]
	readonly sides: Readonly<Record<Facing, Side>>
	readonly use: Use
	readonly y: number
}

export type Size = readonly [width: number, height: number, depth: number]
export type Thing = typeof Thing.Type
const Thing = Schema.Literals([
	'altar_niche',
	'anvil',
	'barrels',
	'bed',
	'bench',
	'bookcase',
	'candles',
	'cauldron',
	'cloths',
	'counter',
	'cradle',
	'crates',
	'cupboard',
	'desk',
	'gear',
	'hearth',
	'loaves',
	'loom',
	'millstone',
	'rack',
	'sacks',
	'shelf',
	'table',
	'vats'
])
const Piece = Schema.Literals([...Thing.literals, 'none'])
const Hanging = Schema.Literals(['herbs', 'tapestry'])
type Setting = {
	// Hung on a bare stretch of wall, overhead or laid on the floor.
	readonly hung: readonly (typeof Hanging.Type)[]
	readonly laid: boolean
	readonly mark: typeof Piece.Type
	readonly middle: typeof Piece.Type
	readonly walls: readonly Thing[]
}
function meets(a: Rect, b: Rect, gap: number) {
	return a.u0 < b.u1 + gap && a.u1 > b.u0 - gap && a.v0 < b.v1 + gap && a.v1 > b.v0 - gap
}

// A stretch of one wall, `share` of the way along, as deep as the thing that stands there with its back to it.
function against(room: Room, facing: Facing, share: number, size: Size) {
	const [width, , depth] = size
	if (facing === Facing.Down || facing === Facing.Up) {
		const u0 = room.u0 + share * (room.u1 - room.u0 - width)
		return facing === Facing.Down
			? ({u0, u1: u0 + width, v0: room.v1 - depth, v1: room.v1} satisfies Rect)
			: ({u0, u1: u0 + width, v0: room.v0, v1: room.v0 + depth} satisfies Rect)
	}
	const v0 = room.v0 + share * (room.v1 - room.v0 - width)
	return facing === Facing.On
		? ({u0: room.u0, u1: room.u0 + depth, v0, v1: v0 + width} satisfies Rect)
		: ({u0: room.u1 - depth, u1: room.u1, v0, v1: v0 + width} satisfies Rect)
}

function within(room: Rect, a: Rect) {
	return a.u0 >= room.u0 - 0.001 && a.u1 <= room.u1 + 0.001 && a.v0 >= room.v0 - 0.001 && a.v1 <= room.v1 + 0.001
}

class Furnisher {
	readonly m: Mason
	readonly room: Room
	private readonly taken: Rect[]
	constructor(m: Mason, room: Room) {
		this.m = m
		this.room = room
		this.taken = [...room.keep]
	}
	private free(spot: Rect, gap: number) {
		return within(this.room, spot) && !Array.some(this.taken, one => meets(one, spot, gap))
	}
	private stand(part: Thing, spot: Rect, facing: Facing) {
		const size = THINGS[part]
		this.m.put(part, {u: (spot.u0 + spot.u1) / 2, v: (spot.v0 + spot.v1) / 2, y: this.room.y}, facing, size)
		this.m.solid({...spot, y0: this.room.y, y1: this.room.y + size[1]}, part)
		this.taken[this.taken.length] = spot
	}
	// The first of these walls with room for it. Corners first, for what stands in a corner leaves the wall usable.
	along(part: Thing, facings: readonly Facing[]) {
		const size = THINGS[part]
		const first = this.m.roll() < 0.5 ? 0 : 1
		pipe(
			facings,
			Array.findFirst(facing => {
				if (this.room.sides[facing] === 'open' || (this.room.sides[facing] === 'windows' && size[1] > SILL)) {
					return Option.none()
				}
				return Array.findFirst([first, 1 - first, 0.5, 0.25, 0.75], share => {
					const spot = against(this.room, facing, share, size)
					return this.free(spot, 0.05) ? Option.some({facing, spot}) : Option.none()
				})
			}),
			Option.map(one => this.stand(part, one.spot, one.facing))
		)
	}
	// Something to walk round, only where a body passes on every side.
	centre(part: Thing) {
		const [width, , depth] = THINGS[part]
		const across = this.room.u1 - this.room.u0 > this.room.v1 - this.room.v0
		const u = (this.room.u0 + this.room.u1) / 2
		const v = (this.room.v0 + this.room.v1) / 2
		const wide = (across ? width : depth) / 2
		const deep = (across ? depth : width) / 2
		const spot = {u0: u - wide, u1: u + wide, v0: v - deep, v1: v + deep}
		if (
			within({u0: this.room.u0 + 0.9, u1: this.room.u1 - 0.9, v0: this.room.v0 + 0.9, v1: this.room.v1 - 0.9}, spot) &&
			this.free(spot, 0.8)
		) {
			this.stand(part, spot, across ? Facing.Down : Facing.Back)
		}
	}
	hang(part: typeof Hanging.Type) {
		const size: Size = part === 'herbs' ? [1.8, 0.8, 0.4] : [1.9, 2.1, 0.12]
		pipe(
			[Facing.Back, Facing.On, Facing.Down, Facing.Up],
			Array.findFirst(facing => {
				if (this.room.sides[facing] !== 'bare') return Option.none()
				return Array.findFirst([0.5, 0.2, 0.8], share => {
					const spot = against(this.room, facing, share, size)
					return within(this.room, spot) && (part === 'herbs' || this.free(spot, 0.05))
						? Option.some({facing, spot})
						: Option.none()
				})
			}),
			Option.map(one =>
				this.m.put(
					part,
					{
						u: (one.spot.u0 + one.spot.u1) / 2,
						v: (one.spot.v0 + one.spot.v1) / 2,
						y: this.room.y + (part === 'herbs' ? CEILING - 0.8 : 0.75)
					},
					one.facing,
					size
				)
			)
		)
	}
}

export function furnish(m: Mason, room: Room) {
	const setting = SETTINGS[room.use]
	const f = new Furnisher(m, room)
	const party = room.sides[Facing.Back] === 'open' ? Facing.On : Facing.Back
	if (setting.mark !== 'none') f.along(setting.mark, [Facing.Down, party, Facing.Up])
	if (setting.middle !== 'none') f.centre(setting.middle)
	Array.forEach(setting.walls, (part, k) =>
		f.along(part, k % 2 === 0 ? [party, Facing.Up, Facing.Down] : [Facing.Up, party, Facing.Down])
	)
	for (const part of setting.hung) f.hang(part)
	const u = (room.u0 + room.u1) / 2
	const v = (room.v0 + room.v1) / 2
	if (setting.laid) m.put('rug', {u, v, y: room.y}, m.roll() < 0.5 ? Facing.Down : Facing.Back, [2.4, 0.03, 1.7])
	m.put('lamp', {u, v, y: Number.decrement(room.y + CEILING)}, Facing.Down, [0.6, 1, 0.6])
}

// A timber wall between two rooms.
export function partition(
	m: Mason,
	at: {readonly u0: number; readonly u1: number; readonly v: number; readonly y: number}
) {
	const n = Math.ceil((at.u1 - at.u0) / 3.3)
	const width = (at.u1 - at.u0) / n
	const part = m.roll() < 0.35 ? 'lattice' : 'partition'
	m.solid({u0: at.u0, u1: at.u1, v0: at.v - 0.1, v1: at.v + 0.1, y0: at.y, y1: at.y + CEILING}, 'partition', {
		stand: false
	})
	forRange(0, n, k => m.put(part, {u: at.u0 + (k + 0.5) * width, v: at.v, y: at.y}, Facing.Down, [width, CEILING, 0.2]))
}
