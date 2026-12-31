import {Array, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {Paving} from './paving.ts'
import type {FriendsSession} from './play.ts'

import {Drapes} from '#figure/drapes.ts'
import type {Pose} from '#figure/pose.ts'
import {ROSTER} from '#figure/roster.ts'
import type {Spot} from '#hands/lens.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {CastRenderer} from '#render/cast.ts'
import type {Environment} from '#render/environment.ts'
import type {Body} from '#rules/body.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, f32, f64} from '#rules/math.ts'
import type {Bone} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

// Metres from the eye where actors begin to fade out, and beyond which nobody is drawn (130 m).
const HORIZON = 120

function distanceSq(a: Spot, b: Spot) {
	return (a.x - b.x) ** 2 + (a.z - b.z) ** 2
}

export type Line = {
	readonly calm: boolean
	readonly environment: Environment
	readonly events: readonly WireEvent[]
	readonly now: number
	readonly session: Option.Option<FriendsSession>
}

type Dressed = {readonly body: Body; readonly drapes: Drapes; fade: number; mark: number; time: number}

// Let the local silhouette show through a body crossing the lens. Project
// the pelvis onto the finite eye-to-chest segment, not the infinite sight line.
function across(eye: Spot, hero: Spot, actor: Standing) {
	if (actor.nth === 0) return 0
	const dx = hero.x - eye.x
	const dy = hero.y + 1.15 - eye.y
	const dz = hero.z - eye.z
	const size = Number.max(1, actor.body.rig.build.k / 1.14)
	const x = actor.at.x - eye.x
	const y = actor.at.y + 1.1 * size - eye.y
	const z = actor.at.z - eye.z
	const length = Math.hypot(dx, dy, dz)
	// A shoulder or sword can already cross the near plane while its centre is behind it.
	const near = clamp((2.3 * size - Math.hypot(x, y, z)) / 0.9)
	const t = (x * dx + y * dy + z * dz) / Number.max(0.01, length * length)
	if (t < -0.2 || t >= 1) return near
	const gap = Math.hypot(x - dx * t, (y - dy * t) * 0.55, z - dz * t)
	return Number.max(near, 0.95 * clamp((1.13 * size - gap) / 0.42) * clamp(((1 - t) * length) / 0.4))
}

export class Actors {
	private readonly cast: CastRenderer
	private readonly dressed = MutableHashMap.empty<number, Dressed>()
	private readonly shift = new Vec()
	private readonly stale: number[] = []
	private epoch = 0
	// The light in the cage nearest to him: place, strength and turn.
	readonly cage = new Float32Array(8)
	private readonly paving: Paving
	private litSq = Infinity

	constructor(cast: CastRenderer) {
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
		pipe(
			near,
			Array.findFirst(one => one.nth === 0),
			Option.map(hero => {
				this.veilAll(near, eye, hero.at)
			})
		)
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

	private veilAll(near: readonly Standing[], eye: Spot, heroAt: Spot) {
		for (const one of near) {
			const lensFade = Number.min(across(eye, heroAt, one), one.body.kind.foe ? 0.6 : 1)
			const horizonFade = clamp((Math.sqrt(distanceSq(one.at, eye)) - HORIZON) / 10)
			const share = one.nth === 0 ? 0 : Number.max(lensFade, horizonFade)
			if (share > 0) Option.map(this.cast.read(one.nth), slot => slot.fade(share))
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
		// From the chest's row of the pose, and the way it is turned.
		this.cage[0] = f32(pose.pieces, 24) * x + f32(pose.pieces, 25) * y + f32(pose.pieces, 26) * z + f32(pose.pieces, 27)
		this.cage[1] = f32(pose.pieces, 28) * x + f32(pose.pieces, 29) * y + f32(pose.pieces, 30) * z + f32(pose.pieces, 31)
		this.cage[2] = f32(pose.pieces, 32) * x + f32(pose.pieces, 33) * y + f32(pose.pieces, 34) * z + f32(pose.pieces, 35)
		const chest: Bone = one.body.rig.chest
		this.cage[3] = pose.light
		this.cage[4] = chest.turn.x
		this.cage[5] = chest.turn.y
		this.cage[6] = chest.turn.z
		this.cage[7] = chest.turn.w
	}

	// A departing friend's last pose is only a drawing: no target, life bar, movement or collision.
	private leaves(nth: number, one: Dressed, seconds: number, line: Line) {
		if (nth === 0 || nth > FRIENDS) return false
		const waiting = Option.exists(line.session, session => f64(session.away, Number.decrement(nth)) > line.now)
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
