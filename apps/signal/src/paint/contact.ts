// Freeze the track of the part of the blade that struck, ending at contact.
import {Cut} from './cut.ts'
import {DYE, MARK, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import type {Sweep} from './sweep.ts'

import {clamp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const DRY = [0, 0.13, 0.35, 0.62, 0.86, 0.94]

export class Contact {
	private readonly cut = new Cut()
	private readonly last = new Vec()
	private readonly point = new Vec()
	capture(sweep: Sweep, at: Vec, dir: Vec, weight: number) {
		this.cut.reset(at)
		const blade = this.last.difference(sweep.tip, sweep.base)
		const size = blade.dot(blade)
		const share = clamp(this.point.difference(at, sweep.base).dot(blade) / (size === 0 ? 1 : size))
		this.last.set(at)
		const back = {left: [1.95, 2.35, 2.3][weight] ?? 2.35, started: false}
		// Ease from the moving tip into the struck part. A near-hilt hit
		// alone can have almost no travel when viewed down the blade.
		sweep.contact((base, tip, ago) => {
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
	heavy(pen: Pen, scale: number, k: number, seed: number, options: {readonly calm: boolean}) {
		pen.choose(ink(MARK.contact, DYE.paper, DYE.red), seed, 2, 0.72)
		this.cut.draw(pen, options.calm ? 0.09 : 0.17 * scale, DRY[k] ?? 1)
	}
	draw(pen: Pen, width: number, k: number, core: number, seed: number) {
		pen.choose(ink(MARK.contact, core, DYE.ink), seed, 2, 1)
		this.cut.draw(pen, width * 1.25, DRY[k] ?? 1)
	}
}
