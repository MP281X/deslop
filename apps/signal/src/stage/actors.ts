import {Array, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import type {Friends} from './friends.ts'
import {Paving} from './paving.ts'

import {Drapes} from '#figure/drapes.ts'
import type {Pose} from '#figure/pose.ts'
import {ROSTER} from '#figure/roster.ts'
import {heroOf, shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import {bone} from '#paint/bone.ts'
import type {Cast} from '#render/cast.ts'
import type {Environment} from '#render/environment.ts'
import type {Body} from '#rules/body.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, f64} from '#rules/math.ts'
import type {Spot} from '#rules/math.ts'
import type {Quat} from '#rules/vector.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

// Metres from the eye where actors begin to fade out, and beyond which nobody is drawn (130 m).
const HORIZON = 120
// Metres from the eye to his chest under which his back is torn open.
const BACK = 2.1

function distanceSq(a: Spot, b: Spot) {
	return (a.x - b.x) ** 2 + (a.z - b.z) ** 2
}

export type Line = {
	readonly calm: boolean
	readonly environment: Environment
	readonly events: readonly WireEvent[]
	// 0 to 1: he is locked on to somebody.
	readonly fights: number
	readonly now: number
	readonly session: Option.Option<Friends>
}

type Dressed = {readonly body: Body; readonly drapes: Drapes; fade: number; mark: number; time: number}

// Let the local silhouette show through a body crossing the lens. Project
// its middle onto the finite eye-to-chest segment, not the infinite sight line.
function across(eye: Spot, hero: Spot, part: {readonly at: Spot; readonly deep: number; readonly size: number}) {
	const dx = hero.x - eye.x
	const dy = hero.y + 1.15 - eye.y
	const dz = hero.z - eye.z
	const x = part.at.x - eye.x
	const y = part.at.y - eye.y
	const z = part.at.z - eye.z
	const length = Math.hypot(dx, dy, dz)
	// A shoulder or sword can already cross the near plane while its centre is behind it.
	const near = clamp((2.3 * part.size - Math.hypot(x, y, z)) / 0.9)
	const t = (x * dx + y * dy + z * dz) / Number.max(0.01, length * length)
	const before = (1 - t) * length + part.deep
	if (t < -0.2 || before <= 0) return near
	const gap = Math.hypot(x - dx * t, (y - dy * t) * 0.55, z - dz * t)
	return Number.max(near, 0.95 * clamp((1.13 * part.size - gap) / 0.42) * clamp(before / 0.4))
}

// How far he is torn open. A door he swings can cross the view alone. In a fight with no room behind him his own back is
// before the lens, and would hide who he fights. With the lens at his hood there is nothing of him to see but its inside.
function opens(eye: Spot, hero: Spot, actor: Standing, fights: number) {
	if (actor.nth === 0) {
		const far = Math.hypot(hero.x - eye.x, hero.y + 1.15 - eye.y, hero.z - eye.z)
		return Number.max(fights * clamp((BACK - far) / 0.8), clamp((0.95 - far) / 0.35))
	}
	// A boss may stand behind him and still hold a paw or a fist before him.
	const large: number = ROSTER[actor.body.kind.name].size
	const size = Number.max(large, actor.body.rig.build.k / 1.14)
	const body = across(eye, hero, {
		at: {x: actor.at.x, y: actor.at.y + 1.1 * size, z: actor.at.z},
		deep: 2 * Number.decrement(large),
		size
	})
	if (!actor.body.rig.build.weapon.gate) return body
	return Number.max(body, across(eye, hero, {at: shiftOf(actor).add(actor.body.rig.weapon.at), deep: 0, size: 1.2}))
}

export class Actors {
	private readonly cast: Cast
	private readonly dressed = MutableHashMap.empty<number, Dressed>()
	private readonly shift = new Vec()
	private readonly lamp = new Vec()
	private readonly stale: number[] = []
	private epoch = 0
	// The light in the cage nearest to him: place, strength and turn.
	readonly cage = new Float32Array(8)
	private readonly paving: Paving
	private litSq = Infinity

	constructor(cast: Cast) {
		this.cast = cast
		this.paving = new Paving(cast)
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

	// `seconds` since the last picture. How many steps the cloth took.
	show(standing: readonly Standing[], eye: Spot, seconds: number, line: Line) {
		this.epoch = Number.increment(this.epoch)
		this.cage[3] = 0
		this.litSq = Infinity
		const near = Array.filter(standing, one => distanceSq(one.at, eye) < 130 ** 2)
		const steps = Number.sumAll(Array.map(near, one => this.place(one, distanceSq(one.at, eye), seconds, line)))
		Option.map(heroOf(near), hero => {
			this.veilAll(near, eye, hero.at, line.fights)
		})
		this.sweep(seconds, line)
		this.paving.hear(line.events, line.now / 1000)
		this.paving.show(line.now / 1000, {stays: Array.some(near, one => one.body.rig.build.weapon.gate)})
		return steps
	}

	private place(one: Standing, farSq: number, seconds: number, line: Line) {
		const dressed = this.dress(one)
		const far = one.nth !== 0 && farSq > 400
		const steps = dressed.drapes.advance(one.body.time - dressed.time, seconds, {
			calm: line.calm,
			defer: far && (one.nth + this.epoch) % 2 === 1,
			far,
			pressure: line.environment.wind(one.at.x, one.at.z, 0.085),
			time: line.environment.time
		})
		dressed.mark = this.epoch
		dressed.time = one.body.time
		dressed.fade = 0
		const pose = dressed.drapes.show(shiftOf(one, this.shift), line)
		pose.colour = one.colour
		pose.ink = one.ink
		pose.shine(pose.light * (1 - one.ink))
		// Only the nearest of a kind lights the ground round him.
		if (pose.light > 0 && farSq < this.litSq) {
			this.litSq = farSq
			this.shine(one, pose)
		}
		this.cast.write(one.nth, ROSTER[one.body.kind.name].look, pose)
		return steps
	}

	private veilAll(near: readonly Standing[], eye: Spot, heroAt: Spot, fights: number) {
		for (const one of near) {
			const open = opens(eye, heroAt, one, fights)
			const far = clamp((Math.sqrt(distanceSq(one.at, eye)) - HORIZON) / 10)
			Option.map(this.cast.read(one.nth), slot => {
				if (far > 0) slot.fade(far)
				else if (open > 0) slot.tear(open)
			})
		}
	}

	private sweep(seconds: number, line: Line) {
		this.stale.length = 0
		for (const entry of this.dressed) {
			if (entry[1].mark !== this.epoch && !this.leaves(entry[0], entry[1], seconds, line)) {
				this.stale[this.stale.length] = entry[0]
			}
		}
		for (const nth of this.stale) {
			MutableHashMap.remove(this.dressed, nth)
			this.cast.hide(nth)
		}
	}

	private shine(one: Standing, pose: Pose) {
		const at = Option.getOrUndefined(ROSTER[one.body.kind.name].look.cage)
		if (Predicate.isUndefined(at)) return
		const [x, y, z] = at
		// The light hangs in his chest.
		const spot = bone(pose.pieces, 2, this.lamp.put(x, y, z), this.lamp)
		const turn: Quat = one.body.rig.chest.turn
		this.cage.set([spot.x, spot.y, spot.z, pose.light, turn.x, turn.y, turn.z, turn.w])
	}

	// A departing friend's last pose is only a drawing: no target, life bar, movement or collision.
	private leaves(nth: number, one: Dressed, seconds: number, line: Line) {
		if (nth === 0 || nth > FRIENDS) return false
		const waiting = Option.exists(line.session, session => f64(session.link.away, Number.decrement(nth)) > line.now)
		const next = one
		next.fade = Number.min(waiting ? 0.76 : 1, next.fade + seconds * 3.6)
		if (next.fade >= 1) return false
		Option.map(this.cast.read(nth), slot => {
			slot.fade(next.fade)
		})
		return true
	}

	private dress(one: Standing) {
		const before = Option.getOrUndefined(MutableHashMap.get(this.dressed, one.nth))
		if (Predicate.isNotUndefined(before) && before.body === one.body) return before
		// He himself keeps his clothes when the server's copy of him takes over.
		const drapes =
			Predicate.isNotUndefined(before) && one.nth === 0 ? before.drapes.wornBy(one.body) : new Drapes(one.body)
		const dressed: Dressed = {body: one.body, drapes, fade: 0, mark: this.epoch, time: one.body.time}
		MutableHashMap.set(this.dressed, one.nth, dressed)
		return dressed
	}
}
