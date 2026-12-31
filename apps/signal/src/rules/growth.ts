// A town grows ward by ward: beside one that stands already its streets keep the same levels, above it the new ward
// begins at the top street, below it it ends at the lowest. Of what fits, the ward that needs the least digging wins.
import {Array, Number, Option, Order, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import {STOREY} from './house.ts'
import {larger, lerp} from './math.ts'
import {rowAt, Site, STREET} from './ward.ts'
import {scatter} from './watershed.ts'

type Way = {readonly x: number; readonly z: number}
export type Country = {
	// The bare land, and which way it rises.
	readonly bed: (x: number, z: number) => number
	readonly dry: (x: number, z: number) => boolean
	readonly rises: (x: number, z: number) => Way
	// Whether a place is still free and within the town's own realm.
	readonly within: (x: number, z: number) => boolean
}

export const HINGE = 9
const LENGTHS = [46, 38, 30, 24] as const
// How far along its neighbour's edge a ward may slide, in metres.
const SLIPS = [0, 12, -12, 24, -24] as const
const SIDES = ['on', 'up', 'back', 'down'] as const
type Side = (typeof SIDES)[number]

export function pegs(site: Site, margin: number) {
	return Array.flatMap([-margin, site.options.length / 2, site.options.length + margin], u =>
		Array.map([-margin, site.deep / 2, site.deep + margin], v => ({x: site.frame.east(u, v), z: site.frame.south(u, v)}))
	)
}

// Close enough together that no river slips between two of them.
function plots(site: Site) {
	const {length} = site.options
	return Array.flatMap(Array.range(0, 5), a =>
		Array.map(Array.range(0, 5), b => ({
			x: site.frame.east((length * a) / 5, (site.deep * b) / 5),
			z: site.frame.south((length * a) / 5, (site.deep * b) / 5)
		}))
	)
}

function apart(a: Site, b: Site) {
	return (
		Array.every(pegs(a, 0), at => b.beyond(at.x, at.z) > 5) && Array.every(pegs(b, 0), at => a.beyond(at.x, at.z) > 5)
	)
}

// How far the ground would have to be cut or filled, in metres.
function digging(site: Site, land: Country) {
	const {length, rise, rows, y} = site.options
	return Array.reduce(
		[
			[0.1, -4],
			[0.5, site.deep / 2],
			[0.9, -4],
			[0.1, site.deep + 4],
			[0.9, site.deep + 4]
		] as const,
		0,
		(worst, [share, v]) => {
			const u = length * share
			const want = y + (Math.min(rowAt(rows), Math.max(0, v)) / rowAt(1)) * rise * STOREY
			return larger(worst, Math.abs(land.bed(site.frame.east(u, v), site.frame.south(u, v)) - want))
		}
	)
}

type Plan = {readonly nth: number; readonly parent: Site; readonly seed: number; readonly side: Side}

// Beside, above or below a ward, turned halfway to the slope it will stand on.
type Cut = {readonly length: number; readonly rise: number; readonly rows: number; readonly slip: number}
function neighbour(plan: Plan, land: Country, {length, rise, rows, slip}: Cut) {
	const {nth, parent, seed, side} = plan
	const {frame, options} = parent
	const deep = rowAt(rows) + STREET
	const beside = side === 'on' || side === 'back'
	const u = beside ? (side === 'on' ? options.length + HINGE + length / 2 : -HINGE - length / 2) : options.length / 2 + slip
	const above = side === 'up' ? parent.deep + HINGE + deep / 2 : -HINGE - deep / 2
	const v = beside ? parent.deep / 2 + slip : above
	const x = frame.east(u, v)
	const z = frame.south(u, v)
	const local = land.rises(x, z)
	const turn = {x: lerp(options.uphill.x, local.x, 0.55), z: lerp(options.uphill.z, local.z, 0.55)}
	const long = exactHypot(turn.x, turn.z)
	// Never back to back: a ward that would turn more than about forty degrees keeps to its neighbour's lines.
	const agrees = local.x * options.uphill.x + local.z * options.uphill.z > 0.2 && long > 0.1
	const uphill = agrees ? {x: turn.x / long, z: turn.z / long} : options.uphill
	const levels = {back: options.y, down: options.y - rows * rise * STOREY, on: options.y, up: options.y + options.rows * options.rise * STOREY}
	return new Site({
		at: {x: x - (uphill.z * length) / 2 - (uphill.x * deep) / 2, z: z + (uphill.x * length) / 2 - (uphill.z * deep) / 2},
		key: [options.key[0], options.key[1], seed + nth * 100],
		landmark: nth % 3 === 2,
		length,
		rise,
		river: 'none',
		rows,
		uphill,
		y: levels[side]
	})
}

// Terraces for a slope, level streets for a plain.
const SHAPES = [
	{rise: 1, rows: 2},
	{rise: 1, rows: 3},
	{rise: 1, rows: 4},
	{rise: 0, rows: 2},
	{rise: 0, rows: 3},
	{rise: 0, rows: 1}
] as const
const byDigging = Order.mapInput(Number.Order, (one: {readonly cut: number}) => one.cut)
function best(plan: Plan, land: Country, wards: readonly Site[]) {
	const first = Math.floor(scatter(plan.seed, plan.nth, 71) * 2)
	return Array.findFirst(Array.range(0, (LENGTHS.length - first) * SLIPS.length - 1), k => {
		const length = LENGTHS[first + Math.floor(k / SLIPS.length)] ?? LENGTHS[0]
		const slip = SLIPS[k % SLIPS.length] ?? 0
		return pipe(
			Array.map(SHAPES, shape => neighbour(plan, land, {...shape, length, slip})),
			Array.filter(
				site =>
					Array.every(pegs(site, 19), at => land.within(at.x, at.z)) &&
					Array.every(plots(site), at => land.dry(at.x, at.z)) &&
					Array.every(wards, other => apart(site, other))
			),
			// Somewhat more digging is worth another row of houses.
			Array.map(site => ({cut: digging(site, land) - site.options.rows * 0.9, site})),
			Array.filter(one => one.cut < 4.5),
			Array.sort(byDigging),
			Array.head,
			Option.map(one => one.site)
		)
	})
}

export function grow(first: Site, land: Country, seed: number, most: number) {
	const wards = [first]
	// Wards found on the way are asked in their turn.
	for (const parent of wards) {
		for (const side of SIDES) {
			if (wards.length >= most) return wards
			if ((parent.options.river === 0 && side === 'back') || (parent.options.river === 1 && side === 'on')) continue
			Option.map(best({nth: wards.length, parent, seed, side}, land, wards), site => wards.push(site))
		}
	}
	return wards
}
