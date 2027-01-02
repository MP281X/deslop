// Fixed to the spill. Even a late arrival sees the remaining burn, not a new spark.
import {Option, Predicate} from 'effect'

import {WithKit} from './effect.ts'
import type {Picture} from './effect.ts'
import {grain, ink, MARK} from './pen.ts'
import {DYE} from './values.ts'

import {heroOf} from '#hands/subject.ts'
import {clamp, forRange} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'
import type {Scar} from '#rules/wreckage.ts'

export class Fire extends WithKit {
	draw(frame: Picture) {
		const wreck = Option.getOrUndefined(Option.flatMap(heroOf(frame.standing), hero => hero.body.land.breakage))
		if (Predicate.isUndefined(wreck)) return
		for (const scar of wreck.active) {
			if (
				scar.fire > 0 &&
				scar.out > wreck.tick &&
				(this.kit.pen.eye.x - scar.x) ** 2 + (this.kit.pen.eye.z - scar.z) ** 2 < 32 ** 2
			) {
				const time = (wreck.tick - scar.fire) / HZ
				const strength = clamp(time * 8) * clamp((scar.out - wreck.tick) / 35)
				this.burn(scar, frame.calm ? 0.3 : time, strength)
			}
		}
	}
	private burn(s: Scar, time: number, strength: number) {
		const seed = grain(s.x, s.z)
		forRange(0, 7, i => {
			const r = grain(seed, i)
			const phase = time * (5 + r * 3) + i
			const reach = s.length === -1 ? 1.18 : 0.82
			const x = s.x + Math.sin(i * 2.39) * r * reach
			const z = s.z + Math.cos(i * 2.39) * r * reach
			const height = strength * reach * (1.34 - 0.54 * r + 0.21 * Math.sin(phase * 1.7))
			this.kit.pen.choose(ink(MARK.fire, DYE.amber, DYE.red), r, 0.022)
			this.kit.pen.strip(8, (tip, t) => {
				tip.put(
					x + t * (0.21 + 0.11 * Math.sin(t * 6 - phase)),
					s.ground + 0.018 + t * height,
					z + t * 0.15 * Math.sin(phase - t * 4)
				)
				tip.setTip(strength * reach * (1 - t) * (0.26 + 0.083 * Math.sin(t * 8 + phase)))
			})
		})
	}
}
