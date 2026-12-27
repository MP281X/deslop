import {Array, MutableList, Number, Struct, Predicate} from 'effect'

import type {Survey} from './basin.ts'
import {cell, mm, N, random} from './relief.ts'
import type {Station, Site} from './roads.ts'

import {forRange} from '#rules/math.ts'

export type Plot = Site & {h: number; kind: string; r: number; side: number}

// Keep the exits of every court unobstructed. The same list supplies the deck furniture and collision boxes.
function furniture(b: Survey) {
	const draw = random(b.seed + 937)
	const lanes = Array.makeBy(b.H.length, () => Array.empty<Station>())
	const walks = [...Array.map(b.links, Struct.get('path')), ...b.roofs]
	for (const path of walks) {
		for (const p of path) {
			const row = lanes[cell(p.x, p.z)]
			if (Predicate.isNotUndefined(row)) row[row.length] = p
		}
	}
	const goods = MutableList.make<Plot>()
	function stand(p: Station, side: number, kind: string) {
		const by = side * (p.w + 0.24)
		const x = mm(p.x + by * p.u)
		const z = mm(p.z + by * p.v)
		const k = cell(x, z)
		for (const i of [-1, 0, 1]) {
			for (const j of [-1, 0, 1]) {
				if (Array.some(lanes[k + i + j * N] ?? [], q => (x - q.x) ** 2 + (z - q.z) ** 2 < 2.58 ** 2)) return
			}
		}
		const r = kind === 'brazier' ? 0.64 : 0.82
		const h = kind === 'stall' ? 3.45 : 1.28
		MutableList.append(goods, {d: p.d, h, kind, r, side, x, y: p.y, z})
	}
	for (const e of b.links) {
		const out = (b.costs[e.a] ?? 0) < (b.costs[e.b] ?? 0) ? e.path[Number.subtract(e.path.length, 13)] : e.path[12]
		if (Predicate.isNotUndefined(out)) {
			stand(out, 1, 'brazier')
			stand(out, -1, 'stall')
		}
		Array.forEach(e.path, (p, i) => {
			if (!Number.between(i, {maximum: e.path.length - 20, minimum: 19}) || i % 12 !== 3) return
			const sign = draw() > 0.5 ? 1 : -1
			stand(p, sign, ['ore', 'cart', 'brazier', 'stall'][Math.floor(draw() * 4)] ?? 'ore')
			if (draw() < 0.32) stand(p, -sign, 'brazier')
		})
	}
	return MutableList.toArray(goods)
}

export function plots(b: Survey) {
	const draw = random(b.seed + 17)
	const built = MutableList.make<Plot>()
	const room = new Float32Array(b.clearance)
	function claim(p: Site, r: number) {
		const k = cell(p.x, p.z)
		const n = Math.ceil((r + 12) / 4)
		forRange(-n, Number.increment(n), i => {
			forRange(-n, Number.increment(n), j => {
				const t = k + i + j * N
				room[t] = Number.min(room[t] ?? 0, Math.hypot(i, j) * 4 - r)
			})
		})
	}
	for (const rows of b.roofs) for (const p of rows) claim(p, p.w)
	const center = b.sites[0] ?? b.gate
	const best = {score: -Infinity, x: center.x, z: center.z}
	// A mill needs room for both towers. Try farther shores when the nearest hill is built up.
	const feet = b.type === 0 ? [-23, 0, 23] : [0]
	forRange(0, 320, i => {
		const radius = 49 + Math.floor(i / 40) * 14
		const angle = (i * Math.PI) / 20
		const x = mm(center.x + Math.cos(angle) * radius)
		const z = mm(center.z + Math.sin(angle) * radius)
		const d = Array.reduce(feet, 40, (space, dx) => Number.min(space, room[cell(x + dx, z)] ?? 0)) - radius * 0.048
		if (d > best.score) {
			best.score = d
			best.x = x
			best.z = z
		}
	})
	const landmark = {...center, x: best.x, z: best.z}
	const foundations = Array.map(feet, dx => {
		const r = dx === 0 ? ([2, 10, 17][b.type] ?? 2) : 12
		const base = {...landmark, h: 160, kind: 'monument', r, side: 0, x: landmark.x + dx}
		claim(base, r + 5)
		return base
	})

	function add(plot: Plot) {
		MutableList.append(built, plot)
		claim(plot, plot.r)
	}
	function street(p: Site, x: number, z: number, side: number) {
		const k = cell(x, z)
		const y = b.H[k] ?? 0
		if ((room[k] ?? 0) < 7.8 || y > p.y + 8) return
		const roll = draw()
		const r = 3.24 + draw() * 0.9
		const height = 3 * (1 + Math.floor(draw() * (p.d === 0 ? 5 : 3)))
		const lot = {...p, h: height, r, side, x: mm(x), z: mm(z)}
		if (b.type === 2 && y < 0) add({...lot, h: 12 + draw() * 13, kind: 'sail', y: 1})
		else if (b.type === 0 && roll < 0.36) add({...lot, h: 10, kind: 'forge', r: 3.3})
		else if (b.type === 1 && roll < 0.42) add({...lot, h: 9 + 8 * draw(), kind: 'tree', r: 1, y})
		else if (b.type === 2 && roll < 0.16) add({...lot, h: 21, kind: 'beacon'})
		else add({...lot, kind: 'house'})
	}
	for (const p of b.sites) {
		forRange(0, 24, i => {
			const a = i * 2.399 + draw()
			const r = 23 + draw() * 19
			street(p, p.x + r * Math.cos(a), p.z + r * Math.sin(a), Math.cos(a) < 0 ? -1 : 1)
		})
	}
	for (const entry of b.links) {
		Array.forEach(entry.path, (p, i) => {
			if (i < 21 || i >= entry.path.length - 20) return
			if (i % ([16, 23, 29][p.d] ?? 21) === 8) {
				for (const t of [-1, 1]) {
					const by = (p.w + 10 + draw() * 4) * t
					const q = {x: mm(p.x + by * p.u), z: mm(p.z + by * p.v)}
					street(p, q.x, q.z, q.x < p.x ? -1 : 1)
				}
			}
		})
	}
	return {foundations, goods: furniture(b), landmark, lots: MutableList.toArray(built), room}
}
