// Who stands watch in a town: along its streets, never two on one stretch, and always one where the lowest street begins.
// And who holds the two great fighting grounds: the bowl under a fall and the one behind a ridge of slate.
import {Array, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {Encounter} from './encounter.ts'
import {exactAtan2, exactHypot} from './exact.ts'
import {FLOOR_AT, east, south} from './falls.ts'
import {STOREY} from './house.ts'
import type {EnemyName} from './kinds.ts'
import {FIELD, fieldKey, scatter} from './survey.ts'
import {wardsAt} from './town.ts'
import type {Town} from './town.ts'
import {rowAt, STREET} from './ward.ts'
import type {Watershed} from './watershed.ts'
import {sentry} from './wilds.ts'

// Metres from the middle of a fighting ground to where one sets foot in it.
const EDGE = 9
// Who holds each of them.
const LORDS = {sentinel: 'first', stalker: 'torn'} as const satisfies Record<string, typeof EnemyName.Type>

export type ArenaName = typeof ArenaName.Type
const ArenaName = Schema.Literals(Struct.keys(LORDS))

type Spot = {readonly x: number; readonly z: number}
type Point = Spot & {readonly y: number}
function lair(
	name: ArenaName,
	at: Point,
	ground: {readonly approach: Spot; readonly fins: readonly Spot[]; readonly radius: number}
) {
	const yaw = exactAtan2(at.x - ground.approach.x, at.z - ground.approach.z)
	return {
		arena: Option.some({
			approach: {...ground.approach, y: at.y, yaw},
			fins: Array.map(ground.fins, fin => ({x: fin.x, y: at.y, yaw: 0, z: fin.z}))
		}),
		at: {...at, yaw: yaw + Math.PI},
		beat: [],
		clear: 0,
		height: 6,
		key: fieldKey(Math.floor(at.x / FIELD), Math.floor(at.z / FIELD)),
		population: [LORDS[name]],
		radius: ground.radius,
		site: Option.none(),
		wakes: ground.radius
	} satisfies Encounter
}

// The great fight of that name in the realm somebody stands in.
export function arenaIn(land: Watershed, name: ArenaName, x: number, z: number) {
	if (name === 'stalker') {
		return Option.map(land.cirqueAt(x, z), bowl =>
			lair(name, bowl.at, {
				approach: {x: bowl.at.x + EDGE * bowl.down.x, z: bowl.at.z + EDGE * bowl.down.z},
				fins: bowl.fins,
				radius: bowl.radius
			})
		)
	}
	return Option.map(Option.fromUndefinedOr(land.townAt(x, z)?.falls), falls =>
		lair(name, falls.arena.at, {
			approach: {
				x: east(falls.turned, FLOOR_AT.u, FLOOR_AT.v - EDGE),
				z: south(falls.turned, FLOOR_AT.u, FLOOR_AT.v - EDGE)
			},
			fins: [],
			radius: falls.arena.radius
		})
	)
}
export function arenaOf(land: Watershed, i: number, j: number) {
	return Array.findFirst(ArenaName.literals, name =>
		Option.filter(arenaIn(land, name, i * FIELD + 20, j * FIELD + 20), one => one.key === fieldKey(i, j))
	)
}

// The first of a town's watch whose stretch of street lies in this field.
export function watchOf(land: Watershed, town: Town, i: number, j: number) {
	const bowl = town.falls?.arena
	return pipe(
		wardsAt(town, i, j),
		Array.flatMap(site => {
			const [a, b, key] = site.options.key
			return Array.makeBy(Number.increment(site.options.rows), row => {
				const share = row === 0 ? 0.12 : 0.2 + 0.6 * scatter(a + row, b, key + 31)
				const u = site.options.length * share
				const v = rowAt(row) + STREET / 2
				return {
					x: site.frame.east(u, v),
					y: site.options.y + row * site.options.rise * STOREY,
					// Looking down the longer stretch of the street.
					yaw: share < 0.5 ? site.frame.angle : site.frame.angle + Math.PI,
					z: site.frame.south(u, v)
				}
			})
		}),
		Array.findFirst(
			post =>
				Math.floor(post.x / FIELD) === i &&
				Math.floor(post.z / FIELD) === j &&
				// Nobody walks in on the great fight below.
				(Predicate.isUndefined(bowl) || exactHypot(post.x - bowl.at.x, post.z - bowl.at.z) > bowl.radius + 8)
		),
		// Those on the street below or above hear nothing of him.
		Option.map(post => ({...sentry(land, {i, j}, post), height: STOREY * 0.8}) satisfies Encounter)
	)
}
