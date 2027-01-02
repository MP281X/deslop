// A loose object can move with the ground. A group that cannot stand
// without tall masonry has to try the next shoulder as a whole.
import {Number} from 'effect'

import {Facing} from './mason.ts'
import type {Mark, PartName, Stamp} from './mason.ts'
import {forRange, larger, smaller} from './math.ts'
import {PITCH} from './survey.ts'
import type {Watershed} from './watershed.ts'
import {footprint, Yard} from './yard.ts'

// The extrema of a rectangle on a triangular bed are at its corners,
// enclosed knots and intersections with the three families of edges.
function relief(
	land: Watershed,
	foot: {readonly at: Stamp['at']; readonly size: Stamp['size']; readonly turn: Stamp['turn']}
) {
	const [x, , z] = foot.at
	const [c, s] = foot.turn
	const a = foot.size[0] / 2
	const b = foot.size[2] / 2
	const range = {high: -Infinity, low: Infinity}
	function touch(u: number, v: number) {
		const y = land.read(u, v, 'bed')
		range.low = smaller(range.low, y)
		range.high = larger(range.high, y)
	}
	function edge(u: number, v: number, dx: number, dz: number) {
		function cross(from: number, delta: number) {
			const first = Math.floor(smaller(from, from + delta) / PITCH)
			const last = Math.ceil(larger(from, from + delta) / PITCH)
			forRange(Number.increment(first), last, k => {
				const t = (k * PITCH - from) / delta
				touch(u + t * dx, v + t * dz)
			})
		}
		cross(u, dx)
		cross(v, dz)
		cross(u - v, dx - dz)
	}
	for (const hand of [-1, 1]) {
		touch(x + hand * a * c + b * s, z + hand * a * s - b * c)
		touch(x + hand * a * c - b * s, z + hand * a * s + b * c)
		edge(x - a * c - hand * b * s, z - a * s + hand * b * c, 2 * a * c, 2 * a * s)
		edge(x + hand * a * c + b * s, z + hand * a * s - b * c, -2 * b * s, 2 * b * c)
	}
	const width = Math.abs(a * c) + Math.abs(b * s)
	const depth = Math.abs(a * s) + Math.abs(b * c)
	forRange(Math.ceil((x - width) / PITCH), Math.ceil((x + width) / PITCH), i => {
		forRange(Math.ceil((z - depth) / PITCH), Math.ceil((z + depth) / PITCH), j => {
			const u = i * PITCH - x
			const v = j * PITCH - z
			if (Math.abs(u * c + v * s) <= a && Math.abs(v * c - u * s) <= b) touch(i * PITCH, j * PITCH)
		})
	})
	return range
}

export class Bank extends Yard {
	private readonly land: Watershed
	fits = true
	constructor(land: Watershed, frame: Yard['frame'], key: readonly [number, number, number]) {
		super(frame, key, land.biomeAt(frame.x, frame.z).style)
		this.land = land
	}

	// A through-house needs both thresholds flush with the ground,
	// not just a flat patch at the middle of the floor.
	hasFloor(width: number, depth: number, y: number) {
		const range = relief(this.land, {...this.locate({u: 0, v: 0, y}, Facing.Down), size: [width, 0, depth]})
		return range.high - y < 0.13 && y - range.low < 0.05
	}

	// Even a deep drop can leave a whole shaft overhead. In that case
	// try the next shoulder rather than stretching the arch over the void.
	override pillar(at: Mark, half: readonly [number, number], level: readonly [number, number]) {
		const foot = this.locate({...at, y: level[0]}, Facing.Down)
		if (relief(this.land, {...foot, size: [half[0] * 2, 0, half[1] * 2]}).low < level[0]) this.fits = false
		super.pillar(at, half, level)
	}

	// Broken masonry has a fixed crown, not a loose base. Run the existing
	// shaft down to the bank, without moving the ledge or adding a plinth.
	override embed(part: PartName, at: Mark & {readonly y: number}, facing: Facing, size: Stamp['size']) {
		const base = relief(this.land, {...this.locate(at, facing), size})
		const y = smaller(at.y, base.low - 0.02)
		this.put(part, {...at, y}, facing, [size[0], size[1] + (at.y - y), size[2]])
	}

	override readonly footing = (
		at: Mark & {readonly y: number},
		facing: Facing,
		size: Stamp['size'],
		options: {readonly passage: boolean}
	) => {
		const foot = {...this.locate(at, facing), size}
		const range = relief(this.land, foot)
		const seat = range.high - range.low < 0.126 ? range.low - 0.01 : range.high - 0.08
		const bottom = range.low - 0.025
		if (seat - bottom > 0.4 || Math.abs(seat - at.y) > 0.45) this.fits = false
		if (seat - bottom > 0.04) {
			this.put('flags', {...at, y: bottom}, facing, [size[0], seat - bottom, size[2]])
			if (options.passage) this.box(at, footprint(facing, size), [bottom, seat], 'slab')
		}
		return seat
	}
}
