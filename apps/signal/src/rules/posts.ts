// Who stands watch in a town: along its streets, never two on one stretch, and always one where the lowest street begins.
// And who holds the two great fighting grounds: the bowl under a fall and the one behind a ridge of slate.
import {Array, Number, Option, Schema, pipe} from 'effect'

import type {Encounter} from './encounter.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {STOREY} from './house.ts'
import type {Flat} from './math.ts'
import {FIELD, fieldKey, scatter} from './survey.ts'
import {wardsAt} from './town.ts'
import type {Town} from './town.ts'
import {rowAt, STREET, streets} from './ward.ts'
import type {Watershed} from './watershed.ts'
import {sentry} from './wilds.ts'

// Metres round the middle that a boss holds. He goes twelve further for whoever he hunts.
const HOLD = 12
// Metres from the middle to where he is met: beyond his reach.
const EDGE = 28
// Metres round it that nobody else holds: none walks in on whoever is met there.
const ALONE = 50

export type ArenaName = typeof ArenaName.Type
const ArenaName = Schema.Literals(['sentinel', 'stalker'])

type Point = {readonly x: number; readonly y: number; readonly z: number}
// The floor, which way out of it leads down, and the stones that stand on it.
type Ground = {readonly at: Point; readonly fins: readonly Flat[]; readonly out: Flat}
function groundOf(land: Watershed, name: ArenaName, x: number, z: number) {
	if (name === 'stalker') {
		return Option.map(land.cirqueAt(x, z), bowl => ({at: bowl.at, fins: bowl.fins, out: bowl.down}) satisfies Ground)
	}
	return Option.map(
		Option.fromUndefinedOr(land.townAt(x, z)?.falls),
		falls =>
			({
				at: falls.arena.at,
				fins: Array.map(falls.arena.anchors, one => ({
					x: falls.turned.frame.east(one.u, one.v),
					z: falls.turned.frame.south(one.u, one.v)
				})),
				out: falls.fall.down
			}) satisfies Ground
	)
}

function keyOf(ground: Ground) {
	return fieldKey(Math.floor(ground.at.x / FIELD), Math.floor(ground.at.z / FIELD))
}

function lair(land: Watershed, name: ArenaName, ground: Ground) {
	// He is met at the dry and even spot nearest to the way out.
	const spots = Array.makeBy(25, k => {
		const turn = (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 0.22
		const dx = ground.out.x * exactCos(turn) - ground.out.z * exactSin(turn)
		const dz = ground.out.x * exactSin(turn) + ground.out.z * exactCos(turn)
		const x = ground.at.x + EDGE * dx
		const z = ground.at.z + EDGE * dz
		return {x, y: land.read(x, z, 'bed'), yaw: exactAtan2(-dx, -dz), z}
	})
	const approach = pipe(
		spots,
		Array.findFirst(
			spot =>
				Math.abs(spot.y - ground.at.y) < 5 &&
				land.clear(spot.x, spot.z, 2) &&
				// No stone stands in the way in.
				!Array.some(ground.fins, fin => {
					const u = (fin.x - ground.at.x) * exactSin(spot.yaw) + (fin.z - ground.at.z) * exactCos(spot.yaw)
					const v = (fin.x - ground.at.x) * exactCos(spot.yaw) - (fin.z - ground.at.z) * exactSin(spot.yaw)
					return u < 0 && Math.abs(v) < 6
				})
		),
		Option.getOrElse(() => spots[0])
	)
	return {
		arena: Option.some({approach, fins: Array.map(ground.fins, fin => ({x: fin.x, y: ground.at.y, yaw: 0, z: fin.z}))}),
		at: {...ground.at, yaw: approach.yaw + Math.PI},
		beat: [],
		clear: 0,
		height: 12,
		key: keyOf(ground),
		population: [name],
		radius: HOLD,
		site: Option.none(),
		wakes: 32
	} satisfies Encounter
}

// The great fight of that name in the realm somebody stands in.
export function arenaIn(land: Watershed, name: ArenaName, x: number, z: number) {
	return Option.map(groundOf(land, name, x, z), ground => lair(land, name, ground))
}
export function arenaOf(land: Watershed, i: number, j: number) {
	return Array.findFirst(ArenaName.literals, name =>
		pipe(
			groundOf(land, name, i * FIELD + 20, j * FIELD + 20),
			Option.filter(ground => keyOf(ground) === fieldKey(i, j)),
			Option.map(ground => lair(land, name, ground))
		)
	)
}

// Whether whoever is met there stays out of the great fights.
export function isAlone(land: Watershed, at: Flat) {
	return !Array.some(ArenaName.literals, name =>
		Option.exists(
			groundOf(land, name, at.x, at.z),
			ground => exactHypot(ground.at.x - at.x, ground.at.z - at.z) < ALONE
		)
	)
}

// The first of a town's watch whose stretch of street lies in this field.
export function watchOf(land: Watershed, town: Town, i: number, j: number) {
	return pipe(
		wardsAt(town, i, j),
		Array.flatMap(site => {
			const [a, b, key] = site.options.key
			const ways = streets(site.options)
			return Array.makeBy(Number.increment(site.options.rows), nth => {
				const row = (nth + Math.floor(Number.increment(site.options.rows) / 2)) % Number.increment(site.options.rows)
				const way = ways[row] ?? Array.lastNonEmpty(ways)
				const share = row === 0 ? 0.12 : 0.2 + 0.6 * scatter(a + row, b, key + 31)
				const turn = share < 0.5 ? 0 : Math.PI
				const u = nth === 0 ? way.u + way.width * 0.62 : site.options.length * share
				const v = rowAt(row) + STREET / 2
				return {
					x: site.frame.east(u, v),
					y: site.options.y + row * site.options.rise * STOREY,
					// Looking down the climb or down the longer stretch of the street.
					yaw: nth === 0 ? exactAtan2(-site.frame.vx, -site.frame.vz) : exactAtan2(site.frame.ux, site.frame.uz) + turn,
					z: site.frame.south(u, v)
				}
			})
		}),
		Array.findFirst(post => Math.floor(post.x / FIELD) === i && Math.floor(post.z / FIELD) === j),
		// Those on the street below or above hear nothing of him.
		Option.map(post => ({...sentry(land, {i, j}, post), height: STOREY * 0.8}) satisfies Encounter)
	)
}
