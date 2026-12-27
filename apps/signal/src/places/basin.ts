import {Array, MutableList, Number, Order, Option, Predicate, Struct, Result, pipe} from 'effect'

import {AREA, cell, east, mm, N, neighbours, random, relief, south} from './relief.ts'
import type {Relief} from './relief.ts'
import {dist, district, Router, terrace} from './roads.ts'
import type {Link, Site, Station} from './roads.ts'

import {clamp, forRange, lerp} from '#rules/math.ts'

function slope(heights: Float32Array, i: number) {
	return (
		Math.abs((heights[Number.decrement(i)] ?? 0) - (heights[Number.increment(i)] ?? 0)) +
		Math.abs((heights[i - N] ?? 0) - (heights[i + N] ?? 0))
	)
}
// First join the islands by the cheapest tree, then close circuits and span the valleys.
function connect(land: Relief, sites: Site[]) {
	const links = Array.empty<Link>()
	const router = new Router(land)
	const groups = Array.map(sites, (_, i) => i)
	const degree = new Uint8Array(sites.length)

	const edges = pipe(
		sites,
		Array.flatMap((p, a) =>
			a === 0
				? []
				: Array.makeBy(a, b => {
						const q = sites[b] ?? p
						const edge = {a, b, cost: dist(p, q) + Math.abs(p.y - q.y) * 0.86}
						forRange(1, 12, i => {
							const k = cell(lerp(p.x, q.x, i / 12), lerp(p.z, q.z, i / 12))
							edge.cost += slope(land.H, k) * 0.35 + ((land.H[k] ?? 0) < 0 ? 4 : 0)
						})
						return edge
					})
		),
		Array.sortWith(Struct.get('cost'), Order.Number)
	)
	function join(a: number, b: number, limit: number) {
		const p = sites[a]
		const q = sites[b]
		if (Predicate.isUndefined(p) || Predicate.isUndefined(q)) return
		const high = dist(p, q) > limit && links.length % 2 === 0
		links[links.length] = {a, b, high, path: router.route(p, q, {high})}
		degree[a] = Number.increment(degree[a] ?? 0)
		degree[b] = Number.increment(degree[b] ?? 0)
	}
	for (const entry of edges) {
		const to = groups[entry.b]
		if (groups[entry.a] !== to) {
			Array.forEach(groups, (g, i) => {
				if (g === to) groups[i] = groups[entry.a] ?? entry.a
			})
			join(entry.a, entry.b, Infinity)
		}
	}
	for (const edge of edges) {
		if (links.length >= sites.length * 1.45 || edge.cost >= 351) break
		if (
			(degree[edge.a] ?? 0) < 4 &&
			(degree[edge.b] ?? 0) < 4 &&
			!Array.some(links, link =>
				Array.some([edge.a, edge.b], i => {
					const p = sites[i]
					const r = sites[i === edge.a ? edge.b : edge.a]
					if (Predicate.isUndefined(p) || Predicate.isUndefined(r) || !(link.a === i || link.b === i)) return false
					const q = sites[link.a === i ? link.b : link.a] ?? p
					return (q.x - p.x) * (r.x - p.x) + (q.z - p.z) * (r.z - p.z) > 0.72 * dist(q, p) * dist(r, p)
				})
			)
		) {
			join(edge.a, edge.b, 163)
		}
	}
	terrace(links, sites)
	return links
}

function clear(land: Relief, links: Link[], sites: Site[], gate: Site) {
	const clearance = new Float32Array(AREA)
	forRange(0, AREA, i => {
		clearance[i] = 1000
	})
	const H = land.H
	function cut(p: Site, w: number, radius: number) {
		const k = cell(p.x, p.z)
		forRange(-radius, Number.increment(radius), i => {
			forRange(-radius, Number.increment(radius), j => {
				const t = k + i + j * N
				const d = Math.hypot(p.x - east(t), p.z - south(t)) - w
				clearance[t] = Number.min(clearance[t] ?? 0, d)
				if (d < 6) H[t] = Number.min(H[t] ?? 0, p.y - 0.18 + Number.max(0, d - 3) * 0.34)
			})
		})
	}
	for (const entry of links) for (const p of entry.path) cut(p, p.w, 5)
	for (const p of sites) cut(p, 14, 8)
	forRange(0, 5, () => {
		forRange(Number.increment(N), AREA - N, i => {
			const d = clearance[i] ?? 0
			if (d < 3) return
			const low = Array.reduce(neighbours, H[i] ?? 0, (y, j) => Number.min(y, H[i + j] ?? Infinity))
			H[i] = Number.min(H[i] ?? 0, low + 4.4 + Number.max(0, d - 10) * 0.22)
		})
	})
	// Keep the least crowded spoke of each market for a stepped climb to a working roof.
	const roofs = Array.filterMap(sites, p => {
		const score = {space: 7, turn: 0}
		forRange(0, 24, j => {
			const angle = (j * Math.PI) / 12
			const x = p.x + Math.sin(angle) * 36
			const z = p.z + Math.cos(angle) * 36
			const room = clearance[cell(x, z)] ?? 0
			if (room > score.space && z > gate.z + 5 && Math.abs(z) < 470 && Math.abs(x) < 470) {
				score.space = room
				score.turn = angle
			}
		})
		if (score.space > 7) {
			const u = mm(Math.cos(score.turn))
			const v = mm(-Math.sin(score.turn))
			const rise = 4.4 + p.d * 0.8

			return Result.succeed(
				Array.makeBy(43, j => ({
					...p,
					u,
					v,
					w: 2.55 + Number.max(0, j - 30) * 0.28,
					x: mm(p.x - j * v),
					y: mm(p.y + rise * clamp((j - 12) / 20)),
					z: mm(p.z + j * u)
				}))
			)
		}
		return Result.failVoid
	})
	for (const roof of roofs) for (const p of roof) cut(p, p.w, 5)
	return {clearance, roofs}
}

// The glowing iron seams always lead downhill in travel cost, even at a junction off the main route.
function directions(links: Link[], sites: Site[], end: number) {
	const costs = new Float64Array(sites.length)
	forRange(0, sites.length, i => {
		costs[i] = Infinity
	})
	costs[end] = 0
	forRange(0, sites.length, () => {
		for (const entry of links) {
			costs[entry.a] = Number.min(costs[entry.a] ?? Infinity, (costs[entry.b] ?? Infinity) + entry.path.length)
			costs[entry.b] = Number.min(costs[entry.b] ?? Infinity, (costs[entry.a] ?? Infinity) + entry.path.length)
		}
	})
	const start = Array.reduce(sites, 0, (best, _, i) =>
		Math.abs((costs[i] ?? 0) - 948) < Math.abs((costs[best] ?? 0) - 948) ? i : best
	)
	const route = MutableList.make<Station>()
	const cursor = {at: start}
	while (cursor.at !== end) {
		const here = cursor.at
		const road = Array.findFirst(
			links,
			e =>
				(e.a === here || e.b === here) && (costs[here] ?? 0) === (costs[e.a === here ? e.b : e.a] ?? 0) + e.path.length
		)
		if (Option.isNone(road)) break

		MutableList.appendAll(
			route,
			Array.dropRight(road.value.a === here ? road.value.path : Array.reverse(road.value.path), 1)
		)
		cursor.at = road.value.a === here ? road.value.b : road.value.a
	}
	return {costs, route: MutableList.toArray(route)}
}

export function basin(seed: number) {
	const land = relief(seed)

	const draw = random(land.seed)
	const sites = Array.empty<Site>()
	// The first court faces the landmark. The others compete for flat, well-drained shelves and shore.
	forRange(0, 35, j => {
		const best = {score: -Infinity, winner: 0}
		forRange(0, 520, () => {
			const x = Math.floor((draw() - 0.5) * 222 + 0.5) * 4
			const z = Math.floor((draw() - 0.5) * 222 + 0.5) * 4
			const i = cell(x, z)
			const y = land.H[i] ?? 0
			if (!Number.between(y, {maximum: 115, minimum: 1.6})) return
			const near = Array.reduce(sites, 1000, (d, q) => Number.min(d, dist(q, {x, z})))
			if (near < 64) return
			const score =
				(j > 0 ? Number.min(near, 155) : -Math.hypot(x, z)) -
				slope(land.H, i) * 3.2 -
				Math.abs(y - (j % 4 === 0 ? 54 : 9)) * 0.23 +
				Number.min(12, Math.sqrt(land.wet[i] ?? 0)) * 1.6 +
				draw() * 7
			if (score > best.score) {
				best.score = score
				best.winner = i
			}
		})
		const x = east(best.winner)
		const z = south(best.winner)
		if (best.winner > 0) {
			sites[sites.length] = {d: district(land.type, x, z), x, y: mm((land.H[best.winner] ?? 0) + 0.56), z}
		}
	})

	const links = connect(land, sites)
	const end = Array.reduce(sites, 0, (i, p, j) => (p.z < (sites[i]?.z ?? 0) ? j : i))
	const gate = sites[end] ?? {d: 0, x: 0, y: 0, z: 0}
	const streets = clear(land, links, sites, gate)
	const way = directions(links, sites, end)
	// Sink the outlet into a gorge beneath the last bridge. Its origin is the Doorman's floor.
	forRange(0, AREA, i => {
		const dx = Math.abs(east(i) - gate.x)
		const dz = gate.z - south(i)
		if (dz > 13 && dx < 49 && dz > dx * 0.69) {
			land.H[i] = Number.min(land.H[i] ?? 0, gate.y - 0.6 - Number.min(32, (dz - 13) * 1.33))
			streets.clearance[i] = 0
		}
	})
	return {...land, ...streets, costs: way.costs, gate, links, route: way.route, sites}
}
export type Survey = ReturnType<typeof basin>
