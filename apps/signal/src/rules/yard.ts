// A mason who sets single things down on open ground, each with the box a body meets there.
import {Number} from 'effect'

import {Facing, Mason} from './mason.ts'
import type {Mark, PartName, Stamp} from './mason.ts'

const BAY = 2.8

export class Yard extends Mason {
	// By its half sizes round a middle.
	box(at: Mark, half: readonly [u: number, v: number], level: readonly [low: number, high: number], name = 'wall') {
		this.solid(
			{u0: at.u - half[0], u1: at.u + half[0], v0: at.v - half[1], v1: at.v + half[1], y0: level[0], y1: level[1]},
			name
		)
	}
	thing(part: PartName, at: Mark & {readonly y: number}, facing: Facing, size: Stamp['size']) {
		this.put(part, at, facing, size)
		const along = facing === Facing.Up || facing === Facing.Down
		this.box(at, [(along ? size[0] : size[2]) / 2, (along ? size[2] : size[0]) / 2], [at.y - 0.6, at.y + size[1]], part)
	}
	// Open bays in a row, by their numbers from the middle.
	arcade(middle: Mark, facing: Facing, y: number, bays: readonly number[]) {
		const way =
			facing === Facing.Up || facing === Facing.Down
				? ({beam: [BAY / 2, 0.33], jamb: [0.2, 0.33], u: 1, v: 0} as const)
				: ({beam: [0.33, BAY / 2], jamb: [0.33, 0.2], u: 0, v: 1} as const)
		function shifted(from: Mark, by: number) {
			return {u: from.u + by * way.u, v: from.v + by * way.v}
		}
		for (const k of bays) {
			const at = shifted(middle, k * BAY)
			this.put(this.roll() < 0.35 ? 'cloister_ivy' : 'cloister', {...at, y: y - 0.1}, facing, [BAY, 4.2, 0.7])
			for (const side of [-1.2, 1.2]) {
				this.box(shifted(at, side), way.jamb, [y - 0.6, y + 3.2])
			}
			this.box(at, way.beam, [y + 3.1, y + 4.1], 'perch')
		}
	}
	stall(at: Mark, facing: Facing, y: number) {
		this.put('stall', {...at, y}, facing, [2.8, 2.6, 2])
		this.box(at, facing === Facing.Down ? [1.35, 0.95] : [0.95, 1.35], [y - 0.4, Number.increment(y)], 'counter')
	}
	horn(at: Mark, y: number) {
		this.put('horn_post', {...at, y}, Facing.Down, [1.6, 5.2, 1.6])
		this.box(at, [0.3, 0.3], [y - 0.6, y + 4.4], 'column')
	}
}
