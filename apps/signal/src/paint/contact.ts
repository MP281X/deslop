// Freeze the track of the part of the blade that struck, ending at contact.
import {Cut} from './cut.ts'
import type {Sweep} from './edges.ts'
import type {Pen} from './pen.ts'

import {smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

export class Contact {
	private readonly cut = new Cut()
	private readonly last = new Vec()
	private readonly point = new Vec()
	// At most so many metres of it.
	capture(sweep: Sweep, at: Vec, dir: Vec, most: number) {
		this.cut.reset(at)
		const share = sweep.shareAt(at)
		this.last.set(at)
		const back = {left: most, started: false}
		// Ease from the moving tip into the struck part. A near-hilt hit
		// alone can have almost no travel when viewed down the blade.
		sweep.track((base, tip, ago) => {
			this.point.between(base, tip, share + (1 - share) * smaller(1, ago / 0.05))
			if (!back.started && this.point.dot(dir) - at.dot(dir) > -0.02) return true
			const distance = this.point.distance(this.last)
			if (distance < 0.02) return true
			back.started = true
			this.last.between(this.last, this.point, smaller(1, back.left / distance))
			this.cut.append(this.last)
			back.left -= distance
			return back.left > 0
		})
	}
	draw(pen: Pen, width: number) {
		this.cut.draw(pen, width)
	}
}
