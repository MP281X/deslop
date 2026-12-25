// A place: the breakable ground and outer pieces that belong to the rules. Another place is one file and one line in list.ts.
import {Array, MutableRef, Number, Option, Predicate, Schema, Tuple, pipe} from 'effect'

import type {TileState, WeaponId} from '#room/shared.ts'
import {clamp} from '#rules/math.ts'

const DIRS: readonly (readonly [number, number])[] = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1]
]

export const SIDE = 5
export const N = 6
export const HALF = 15
// Nobody stands further out than this, whatever their machine says.
export const EDGE = 60
export const DEEP = -2.6
export const LIFT = 2.6

export type TilePlane = {readonly gx: number; readonly gz: number; readonly y: number}

export type Tile = {
	from: TilePlane
	gx: number
	gz: number
	readonly i: number
	readonly id: number
	readonly initialY: number
	readonly j: number
	moving: number
	state: TileState
	to: TilePlane
	top: number
	readonly x: number
	y: number
	readonly z: number
}

export type TileSnapshot = {
	readonly gx: number
	readonly gz: number
	readonly id: number
	readonly moving: number
	readonly state: TileState
	readonly toGx: number
	readonly toGz: number
	readonly toY: number
	readonly top: number
	readonly y: number
}

export type Stub = {
	h: number
	readonly i: number
	keep: number
	low: number
	show: number
	tall: number
	readonly w: number
	readonly x: number
	y: number
	readonly z: number
}

export type SitePieceHow = typeof SitePieceHow.Type
const SitePieceHow = Schema.Literals(['fall', 'ramp'])

export type SitePieceUse = typeof SitePieceUse.Type
const SitePieceUse = Schema.Literals(['floor', 'rail', 'stair', 'wall'])

export type SitePiece = {
	readonly d: number
	readonly h: number
	readonly how: Option.Option<SitePieceHow>
	readonly id: string
	readonly use: SitePieceUse
	readonly w: number
	readonly x: number
	readonly y: number
	readonly z: number
}

export type MapCell = typeof MapCell.Type
const MapCell = Schema.Union([Schema.Finite, Schema.Literals(['n', 'w'])])

export type PlaceSpec = {
	readonly homes: readonly (readonly [number, number])[]
	readonly id: string
	readonly items: readonly (readonly [WeaponId, number, number])[]
	readonly map: readonly (readonly MapCell[])[]
	readonly name: string
	readonly site: readonly SitePiece[]
	readonly stubs: readonly (readonly [number, number])[]
}

type InitialPlane = {
	readonly gx: number
	readonly gz: number
	readonly state: TileState
	readonly top: number
	readonly y: number
}

function initialTilePlane(cell: MapCell) {
	if (cell === 'n') {
		return {gx: 0, gz: -LIFT / SIDE, state: 'ramp', top: LIFT, y: LIFT / 2} satisfies InitialPlane
	}
	if (cell === 'w') {
		return {gx: DEEP / SIDE, gz: 0, state: 'ramp', top: 0, y: DEEP / 2} satisfies InitialPlane
	}
	return {gx: 0, gz: 0, state: 'whole', top: cell, y: cell} satisfies InitialPlane
}

function scoreTiltDirection(tiles: readonly Tile[], tile: Tile, dir: readonly [number, number], x: number, z: number) {
	const ni = tile.i + dir[0]
	const nj = tile.j + dir[1]
	if (ni < 0 || ni >= N || nj < 0 || nj >= N) return Option.none()
	const other = tiles[nj * N + ni]
	if (Predicate.isUndefined(other) || other.state === 'ramp' || other.state === 'tilted') return Option.none()
	if (Math.abs(other.to.y - tile.top) >= 0.1) return Option.some({dir, score: 0})
	const awayPenalty = (x - tile.x) * dir[0] + (z - tile.z) * dir[1] > 0 ? 1.5 : 0
	if (Math.abs(x - tile.x) > Math.abs(z - tile.z)) {
		return Option.some({dir, score: 2 + (dir[0] === 0 ? 0 : 1) - awayPenalty})
	}
	return Option.some({dir, score: 2 + (dir[1] === 0 ? 0 : 1) - awayPenalty})
}

function beganAt(now: number, to: number, way: number) {
	return way < 0.99 ? (now - to * way) / (1 - way) : now
}

function snapshotDiffers(tile: Tile, snap: TileSnapshot) {
	return (
		tile.state !== snap.state ||
		Math.abs(tile.y - snap.y) > 0.01 ||
		Math.abs(tile.gx - snap.gx) > 0.01 ||
		Math.abs(tile.gz - snap.gz) > 0.01 ||
		Math.abs(tile.top - snap.top) > 0.01
	)
}

export class Ground {
	readonly list: readonly Tile[]
	v = 0

	constructor(map: readonly (readonly MapCell[])[]) {
		this.list = Array.flatMap(Array.range(0, Number.decrement(N)), j =>
			Array.map(Array.range(0, Number.decrement(N)), i => {
				const init = initialTilePlane(map[j]?.[i] ?? 0)
				const to: TilePlane = {gx: init.gx, gz: init.gz, y: init.y}
				return {
					from: to,
					gx: init.gx,
					gz: init.gz,
					i,
					id: j * N + i,
					initialY: init.y,
					j,
					moving: 0,
					state: init.state,
					to,
					top: init.top,
					x: (i - Number.decrement(N) / 2) * SIDE,
					y: init.y,
					z: (j - Number.decrement(N) / 2) * SIDE
				} satisfies Tile
			})
		)
	}

	tile(x: number, z: number) {
		const i = clamp(Math.floor(x / SIDE + N / 2), 0, Number.decrement(N))
		const j = clamp(Math.floor(z / SIDE + N / 2), 0, Number.decrement(N))
		const found = this.list[j * N + i] ?? this.list[0]
		if (Predicate.isUndefined(found)) throw new RangeError('Ground has no tiles')
		return found
	}

	at(x: number, z: number) {
		const t = this.tile(x, z)
		return t.y + t.gx * (x - t.x) + t.gz * (z - t.z)
	}

	// A heavy blow: first it cracks, then one side falls and it is a ramp, then it lies a level lower.
	strike(x: number, z: number) {
		const t = this.tile(x, z)
		if (t.moving > 0) return Option.none<Tile>()
		if (t.state === 'whole') {
			t.state = 'cracked'
			this.v += 1
			return Option.some(t)
		}
		if (t.top - LIFT < DEEP - 0.1) return Option.none<Tile>()
		if (t.state === 'cracked') {
			const fallback: {readonly dir: readonly [number, number]; readonly score: number} = {
				dir: Tuple.make(0, -1),
				score: -1
			}
			const best = pipe(
				DIRS,
				Array.map(dir => scoreTiltDirection(this.list, t, dir, x, z)),
				Array.getSomes,
				Array.reduce(fallback, (winner, candidate) => (candidate.score > winner.score ? candidate : winner))
			).dir
			t.state = 'tilted'
			t.to = {gx: (best[0] * LIFT) / SIDE, gz: (best[1] * LIFT) / SIDE, y: t.top - LIFT / 2}
		} else {
			t.top -= LIFT
			t.state = t.top <= DEEP + 0.1 ? 'sunk' : 'whole'
			t.to = {gx: 0, gz: 0, y: t.top}
		}
		t.moving = 0.4
		t.from = {gx: t.gx, gz: t.gz, y: t.y}
		this.v += 1
		return Option.some(t)
	}

	step(dt: number) {
		for (const t of this.list) {
			if (t.moving > 0) {
				t.moving -= dt
				const k = clamp(1 - t.moving / 0.4)
				const e = k * k
				t.y = t.from.y + (t.to.y - t.from.y) * e
				t.gx = t.from.gx + (t.to.gx - t.from.gx) * e
				t.gz = t.from.gz + (t.to.gz - t.from.gz) * e
				if (t.moving <= 0) {
					t.moving = 0
					t.y = t.to.y
					t.gx = t.to.gx
					t.gz = t.to.gz
				}
				this.v += 1
			}
		}
	}

	snapshot() {
		return Array.flatMap(this.list, t =>
			t.state === 'whole' && t.moving === 0 && t.gx === 0 && t.gz === 0 && Math.abs(t.y - t.initialY) < 0.01
				? []
				: [
						{
							gx: t.gx,
							gz: t.gz,
							id: t.id,
							moving: t.moving,
							state: t.state,
							toGx: t.to.gx,
							toGz: t.to.gz,
							toY: t.to.y,
							top: t.top,
							y: t.y
						} satisfies TileSnapshot
					]
		)
	}

	apply(snapshots: readonly TileSnapshot[]) {
		const changed = MutableRef.make(false)
		for (const snap of snapshots) {
			const t = this.list[snap.id]
			if (Predicate.isNotUndefined(t)) {
				if (snapshotDiffers(t, snap)) MutableRef.set(changed, true)
				t.state = snap.state
				t.top = snap.top
				t.y = snap.y
				t.gx = snap.gx
				t.gz = snap.gz
				t.moving = snap.moving
				t.to = {gx: snap.toGx, gz: snap.toGz, y: snap.toY}
				// Where it began, so it falls on as it fell there.
				const way = snap.moving > 0 ? clamp(1 - snap.moving / 0.4) ** 2 : 0
				t.from = {
					gx: beganAt(snap.gx, snap.toGx, way),
					gz: beganAt(snap.gz, snap.toGz, way),
					y: beganAt(snap.y, snap.toY, way)
				}
			}
		}
		if (MutableRef.get(changed)) this.v += 1
	}
}
