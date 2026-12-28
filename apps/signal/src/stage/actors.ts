// Everybody who is to be seen, in his cloth, where the picture has him.
import {Array, HashSet, MutableHashMap, Number, Option, Struct, pipe} from 'effect'

import {Drapes} from '#figure/drapes.ts'
import {lookOf} from '#figure/looks.ts'
import type {Arrival} from '#figure/settle.ts'
import type {Spot} from '#hands/lens.ts'
import type {Standing} from '#hands/marks.ts'
import type {CastRenderer} from '#render/cast.ts'
import type {Body} from '#rules/body.ts'
import {clamp} from '#rules/math.ts'

// Metres from the eye beyond which nobody is drawn.
const SEEN = 120

type Dressed = {readonly body: Body; readonly drapes: Drapes; time: number}

export class Actors {
	private readonly cast: CastRenderer
	private readonly dressed = MutableHashMap.empty<number, Dressed>()

	constructor(cast: CastRenderer) {
		this.cast = cast
	}

	// Exact pose given to the renderer, including cloth and network offsets.
	pose(nth: number) {
		return pipe(
			this.dressed,
			MutableHashMap.get(nth),
			Option.map(one => one.drapes.pose)
		)
	}

	// `seconds` since the last picture. Cloth goes as fast as its body, and never quite stops.
	show(standing: readonly Standing[], eye: Spot, seconds: number, arrival: Arrival) {
		const seen = Array.filter(standing, one => Math.hypot(one.at.x - eye.x, one.at.z - eye.z) < SEEN)
		const still = HashSet.fromIterable(Array.map(seen, Struct.get('nth')))
		for (const nth of Array.fromIterable(MutableHashMap.keys(this.dressed))) {
			if (!HashSet.has(still, nth)) {
				MutableHashMap.remove(this.dressed, nth)
				this.cast.hide(nth)
			}
		}
		for (const one of seen) {
			const dressed = this.dress(one)
			const gone = clamp(Number.max(one.body.time - dressed.time, 0.3 * seconds), 0, 0.05)
			dressed.time = one.body.time
			dressed.drapes.step(gone)
			const pose = dressed.drapes.show({
				x: one.at.x - one.body.place.x,
				y: one.at.y - one.body.place.y,
				z: one.at.z - one.body.place.z
			})
			pose.ink = one.body.ink
			this.cast.write(one.nth, lookOf(one.body), one.nth === 0 ? arrival.settle(pose) : pose)
		}
	}

	private dress(one: Standing) {
		return pipe(
			MutableHashMap.get(this.dressed, one.nth),
			Option.filter(dressed => dressed.body === one.body),
			Option.getOrElse(() => {
				const dressed: Dressed = {body: one.body, drapes: new Drapes(one.body, one.nth), time: one.body.time}
				MutableHashMap.set(this.dressed, one.nth, dressed)
				return dressed
			})
		)
	}
}
