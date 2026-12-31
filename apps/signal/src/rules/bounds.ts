// The room a body takes, with a little to spare: what is outside of it needs no closer look.
import {larger, smaller} from './math.ts'
import type {Part} from './skeleton.ts'
import type {Room} from './solid.ts'
import type {Vec} from './vector.ts'

// Metres by which the bounds of a body are wider than it is.
export const MARGIN = 0.12

export class Bounds implements Room {
	x0 = 0
	x1 = 0
	y0 = 0
	y1 = 0
	z0 = 0
	z1 = 0

	start() {
		this.x0 = 1e9
		this.x1 = -1e9
		this.y0 = 1e9
		this.y1 = -1e9
		this.z0 = 1e9
		this.z1 = -1e9
	}

	add(part: Part, radius: number) {
		this.reach(part.a, radius)
		this.reach(part.b, radius)
	}

	private reach(place: Vec, radius: number) {
		this.x0 = smaller(this.x0, place.x - radius)
		this.x1 = larger(this.x1, place.x + radius)
		this.y0 = smaller(this.y0, place.y - radius)
		this.y1 = larger(this.y1, place.y + radius)
		this.z0 = smaller(this.z0, place.z - radius)
		this.z1 = larger(this.z1, place.z + radius)
	}

	// Two bodies whose bounds keep apart by both their margins touch nowhere.
	apart(other: Room, by = 0) {
		return (
			other.x0 + by > this.x1 ||
			other.x1 - by < this.x0 ||
			other.y0 + by > this.y1 ||
			other.y1 - by < this.y0 ||
			other.z0 + by > this.z1 ||
			other.z1 - by < this.z0
		)
	}

	// Some of a part may lie in it.
	holds(part: Part) {
		const by = part.radius - MARGIN
		return (
			smaller(part.a.x, part.b.x) - by <= this.x1 &&
			larger(part.a.x, part.b.x) + by >= this.x0 &&
			smaller(part.a.y, part.b.y) - by <= this.y1 &&
			larger(part.a.y, part.b.y) + by >= this.y0 &&
			smaller(part.a.z, part.b.z) - by <= this.z1 &&
			larger(part.a.z, part.b.z) + by >= this.z0
		)
	}
}
