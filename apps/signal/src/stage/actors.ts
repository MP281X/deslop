// Everybody who is to be seen, in his cloth, where the picture has him.
import {Array, HashSet, MutableHashMap, Number, Option, Predicate, Struct, pipe} from 'effect'

import type {FriendsSession} from './play.ts'

import {Drapes} from '#figure/drapes.ts'
import {lookOf} from '#figure/looks.ts'
import type {Arrival} from '#figure/settle.ts'
import type {Spot} from '#hands/lens.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {CastRenderer} from '#render/cast.ts'
import type {Body} from '#rules/body.ts'
import {clamp, f64, smooth} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

// Metres from the eye beyond which nobody is drawn.
const SEEN = 120

type Dressed = {readonly body: Body; readonly drapes: Drapes; fade: number; time: number}

// Let the local silhouette show through a body crossing the lens. Project
// the pelvis onto the finite eye-to-chest segment, not the infinite sight line.
function across(eye: Spot, hero: Spot, actor: Standing, gate: number) {
	// In a narrow space let the camera pass through the player, not the wall.
	if (actor.nth === 0) {
		return (1 - gate) * smooth(Math.hypot(actor.at.x - eye.x, actor.at.y + 1.25 - eye.y, actor.at.z - eye.z), 2.1, 1.05)
	}
	const dx = hero.x - eye.x
	const dy = hero.y + 1.15 - eye.y
	const dz = hero.z - eye.z
	const x = actor.at.x - eye.x
	const y = actor.at.y + 1.1 - eye.y
	const z = actor.at.z - eye.z
	const length = Math.hypot(dx, dy, dz)
	// A shoulder or sword can already cross the near plane while its centre is behind it.
	const near = clamp((2.3 - Math.hypot(x, y, z)) / 0.9)
	const t = (x * dx + y * dy + z * dz) / Number.max(0.01, length * length)
	if (t < -0.2 || t >= 1) return near
	const gap = Math.hypot(x - dx * t, (y - dy * t) * 0.55, z - dz * t)
	return Number.max(near, 0.95 * clamp((1.13 - gap) / 0.42) * clamp(((1 - t) * length) / 0.4))
}

export class Actors {
	private readonly cast: CastRenderer
	private readonly dressed = MutableHashMap.empty<number, Dressed>()

	constructor(cast: CastRenderer) {
		this.cast = cast
	}

	// Read after culling, in the same pass that draws the life strokes.
	drawn(nth: number) {
		return Option.exists(this.cast.read(nth), slot => slot.visible && slot.inView)
	}

	// Exact pose given to the renderer, including cloth and network offsets.
	pose(nth: number) {
		return pipe(
			this.dressed,
			MutableHashMap.get(nth),
			Option.map(one => one.drapes.pose)
		)
	}

	// `seconds` since the last picture.
	show(
		standing: readonly Standing[],
		eye: Spot,
		seconds: number,
		arrival: Arrival,
		line: {readonly now: number; readonly session: Option.Option<FriendsSession>}
	) {
		const seen = Array.filter(standing, one => Math.hypot(one.at.x - eye.x, one.at.z - eye.z) < SEEN)
		const hero = Option.getOrUndefined(Array.findFirst(seen, one => one.nth === 0))
		const still = HashSet.fromIterable(Array.map(seen, Struct.get('nth')))
		for (const nth of Array.fromIterable(MutableHashMap.keys(this.dressed))) {
			if (!HashSet.has(still, nth) && !this.leaves(nth, seconds, line)) {
				MutableHashMap.remove(this.dressed, nth)
				this.cast.hide(nth)
			}
		}
		for (const one of seen) {
			const dressed = this.dress(one)
			dressed.drapes.advance(one.body.time - dressed.time, seconds)
			dressed.time = one.body.time
			dressed.fade = 0
			const pose = dressed.drapes.show(shiftOf(one))
			pose.ink = one.ink
			this.cast.write(one.nth, lookOf(one.body), one.nth === 0 ? arrival.settle(pose) : pose)
			if (Predicate.isNotUndefined(hero)) {
				const veil = across(eye, hero.at, one, arrival.gate)
				if (veil > 0) {
					Option.map(this.cast.read(one.nth), slot => {
						slot.fade(veil)
					})
				}
			}
		}
	}

	// A departing friend's last pose is only a drawing: no target, life bar, movement or collision.
	private leaves(
		nth: number,
		seconds: number,
		line: {readonly now: number; readonly session: Option.Option<FriendsSession>}
	) {
		if (nth === 0 || nth > FRIENDS) return false
		const one = Option.getOrUndefined(MutableHashMap.get(this.dressed, nth))
		if (Predicate.isUndefined(one)) return false
		const waiting = Option.exists(line.session, session => f64(session.away, Number.decrement(nth)) > line.now)
		one.fade = Number.min(waiting ? 0.76 : 1, one.fade + seconds * 3.6)
		if (one.fade >= 1) return false
		Option.map(this.cast.read(nth), slot => {
			slot.fade(one.fade)
		})
		return true
	}

	private dress(one: Standing) {
		const before = Option.getOrUndefined(MutableHashMap.get(this.dressed, one.nth))
		if (Predicate.isNotUndefined(before) && before.body === one.body) return before
		// He himself keeps his clothes when the server's copy of him takes over.
		const drapes =
			Predicate.isNotUndefined(before) && one.nth === 0 ? before.drapes.wornBy(one.body) : new Drapes(one.body, one.nth)
		const dressed: Dressed = {body: one.body, drapes, fade: 0, time: one.body.time}
		MutableHashMap.set(this.dressed, one.nth, dressed)
		return dressed
	}
}
