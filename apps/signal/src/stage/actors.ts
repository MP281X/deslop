// Everybody who is to be seen, in his cloth, where the picture has him.
import {Array, HashSet, MutableHashMap, Number, Option, Struct, pipe} from 'effect'

import {Drapes} from '#figure/drapes.ts'
import {lookOf} from '#figure/looks.ts'
import type {CastRenderer} from '#render/cast.ts'
import type {Body} from '#rules/body.ts'
import {clamp} from '#rules/math.ts'

// Metres from the eye beyond which nobody is drawn.
const SEEN = 120

export type Spot = {readonly x: number; readonly y: number; readonly z: number}

export type Standing = {
	// Where he is shown, which is not always where his body is.
	readonly at: Spot
	readonly body: Body
	// 0 is who plays here.
	readonly nth: number
}

type Dressed = {readonly body: Body; readonly drapes: Drapes; time: number}

export class Actors {
	private readonly cast: CastRenderer
	private readonly dressed = MutableHashMap.empty<number, Dressed>()

	constructor(cast: CastRenderer) {
		this.cast = cast
	}

	// `seconds` since the last picture. Cloth goes as fast as its body, and never quite stops.
	show(standing: readonly Standing[], eye: Spot, seconds: number) {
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
			this.cast.write(
				one.nth,
				lookOf(one.body),
				dressed.drapes.show({
					x: one.at.x - one.body.place.x,
					y: one.at.y - one.body.place.y,
					z: one.at.z - one.body.place.z
				})
			)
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
