// Who settled in a realm: a city beside its fall where the river steps down, up to three smaller places wherever the land
// is dry and lies well. Everything about them is read from the land alone, so it is the same from every side.
import {Array, Option, Predicate, Struct, pipe} from 'effect'

import {biomeAt} from './biomes.ts'
import {hollows, wears} from './blackcomb.ts'
import type {Cirque} from './blackcomb.ts'
import {exactHypot} from './exact.ts'
import {carve, clearing, outsideFalls, path, settleFalls} from './falls.ts'
import type {Ground} from './falls.ts'
import {found, grow, HINGE} from './growth.ts'
import type {Country} from './growth.ts'
import type {Stamp} from './mason.ts'
import {larger, smaller} from './math.ts'
import type {Solid} from './solid.ts'
import {FIELD, REALM, scatter, survey} from './survey.ts'
import type {WardOptions} from './ward.ts'
import {grade, Site, STREET} from './ward.ts'

export type Town = {
	readonly falls: ReturnType<typeof settleFalls>
	readonly places: readonly (readonly Site[])[]
	readonly wards: readonly Site[]
}
export type Bare = {
	// The bowl of this realm: nobody settles there.
	readonly bowl: Option.Option<Cirque>
	readonly plan: Option.Option<readonly (readonly WardOptions[])[]>
	readonly read: (x: number, z: number) => {readonly bed: number; readonly fall: number; readonly water: number}
}
// Far enough apart to be two places.
const APART = 90

function laidOut(falls: Town['falls'], places: Town['places']) {
	return Array.isReadonlyArrayNonEmpty(places)
		? Option.some<Town>({falls, places, wards: Array.flatten(places)})
		: Option.none<Town>()
}

// Pauses between any two pieces of the work.
export function* settle(i: number, j: number, seed: number, bare: Bare) {
	const falls = settleFalls(i, j, seed)
	yield
	// Only the winning lots are cached. Build their streets, houses and collisions exactly as on the server.
	const plan = Option.getOrUndefined(bare.plan)
	if (Predicate.isNotUndefined(plan)) {
		return laidOut(
			falls,
			Array.map(plan, place => Array.map(place, options => new Site(options)))
		)
	}
	const land = {
		bed: (x, z) => bare.read(x, z).bed,
		dry: (x, z) => {
			if (Math.abs(survey(x, z, seed).axis) < 8 || larger(Math.abs(x), Math.abs(z)) < 130) return false
			const here = bare.read(x, z)
			return (
				here.fall === 0 &&
				here.bed > here.water + 0.6 &&
				!Option.exists(bare.bowl, bowl => hollows(bowl, x, z, 14)) &&
				!(Predicate.isNotUndefined(falls) && clearing(falls, x, z))
			)
		},
		rises: (x, z) => {
			const dx = survey(x + 12, z, seed).continent - survey(x - 12, z, seed).continent
			const dz = survey(x, z + 12, seed).continent - survey(x, z - 12, seed).continent
			const steep = larger(1e-6, exactHypot(dx, dz))
			return {x: dx / steep, z: dz / steep}
		},
		wears: (x, z) => wears(x, z, seed),
		within: (x, z) => Math.floor(x / REALM) === i && Math.floor(z / REALM) === j
	} satisfies Country
	const town = {places: Array.empty<readonly Site[]>()}
	if (Predicate.isNotUndefined(falls)) town.places = [yield* grow(falls.homes, land, 7)]
	for (const nth of Array.range(Predicate.isUndefined(falls) ? 0 : 1, 2)) {
		const standing = Array.flatten(town.places)
		const open = {
			...land,
			dry: (x: number, z: number) => Array.every(standing, site => site.beyond(x, z) > APART) && land.dry(x, z)
		}
		for (const first of Option.toArray(yield* found({i, j, seed}, nth, (x, z) => biomeAt(x, z, seed).style, open))) {
			// The first place of a realm may be a hill town, the others are hamlets.
			const roll = scatter(i, j, seed + 7000 + nth)
			const most = nth === 0 ? 2 + Math.floor(roll * 4) : 1 + Math.floor(roll * 2)
			town.places = [...town.places, yield* grow(first, open, most)]
		}
	}
	return laidOut(falls, town.places)
}

// What one field holds of a town: every solid and every drawn part whose middle lies there, and all that reaches in.
type Built = {readonly solids: readonly Solid[]; readonly stamps: readonly Stamp[]}
export function wardsAt(town: Town, i: number, j: number) {
	return Array.filter(town.wards, site => site.beyond((i + 0.5) * FIELD, (j + 0.5) * FIELD) < FIELD * 0.75 + 5)
}
export function holding(town: Town, i: number, j: number) {
	const x = i * FIELD
	const z = j * FIELD
	const built: readonly Built[] = [
		...(Predicate.isUndefined(town.falls) ? [] : [town.falls.works]),
		...Array.map(wardsAt(town, i, j), Struct.get('ward'))
	]
	const near = Array.flatMap(built, one =>
		Array.filter(one.solids, s => s.x1 >= x && s.x0 < x + FIELD && s.z1 >= z && s.z0 < z + FIELD)
	)
	return {
		near,
		solids: Array.filter(near, s => Math.floor(s.centre.x / FIELD) === i && Math.floor(s.centre.z / FIELD) === j),
		stamps: Array.flatMap(built, one =>
			Array.filter(one.stamps, s => Math.floor(s.at[0] / FIELD) === i && Math.floor(s.at[2] / FIELD) === j)
		)
	}
}

// Shape the land to the plan. Everything fades out before the realm ends.
export function shape(town: Town, x: number, z: number, ground: Ground & {readonly axis: number}) {
	const carved = Predicate.isUndefined(town.falls) ? ground : carve(town.falls, x, z, ground)
	const graded = grade(town.wards, x, z, carved)
	return Predicate.isUndefined(town.falls) ? graded : path(town.falls, x, z, graded)
}

// Where a road may reach a settlement: the open ends of the lowest street of each of its wards.
export function gatesOf(town: Town, place: readonly Site[]) {
	return Array.flatMap(place, site =>
		pipe(
			[
				{out: -1, u: 0},
				{out: 1, u: site.options.length}
			],
			Array.map(end => ({
				at: {
					x: site.frame.east(end.u - end.out, STREET / 2),
					y: site.options.y,
					z: site.frame.south(end.u - end.out, STREET / 2)
				},
				out: {x: site.options.uphill.z * end.out, z: -site.options.uphill.x * end.out},
				side: end.out
			})),
			Array.filter(gate => {
				const x = gate.at.x + gate.out.x * 13
				const z = gate.at.z + gate.out.z * 13
				return (
					site.options.river !== (gate.side < 0 ? 0 : 1) &&
					Array.every(town.wards, other => other === site || other.beyond(x, z) > 7) &&
					(Predicate.isUndefined(town.falls) || !clearing(town.falls, x, z))
				)
			})
		)
	)
}

// Metres outside the ground a town keeps for itself, the slopes between two wards included.
export function outside(town: Town, x: number, z: number) {
	const best = {near: Infinity, next: Infinity}
	for (const site of town.wards) {
		const away = site.beyond(x, z)
		best.next = smaller(best.next, larger(best.near, away))
		best.near = smaller(best.near, away)
	}
	const wards = smaller(best.near, best.near + best.next - HINGE * 2)
	return Predicate.isUndefined(town.falls) ? wards : smaller(wards, outsideFalls(town.falls, x, z))
}
