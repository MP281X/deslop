import {MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {Paving} from './paving.ts'
import type {FriendsSession} from './play.ts'

import {Drapes} from '#figure/drapes.ts'
import {ROSTER} from '#figure/roster.ts'
import type {Spot} from '#hands/lens.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {ActorPose, CastRenderer} from '#render/cast.ts'
import type {Environment} from '#render/environment.ts'
import type {Body} from '#rules/body.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, f32, f64} from '#rules/math.ts'
import type {Bone} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

// Metres from the eye where actors begin to fade out, and beyond which nobody is drawn (130 m squared).
const HORIZON = 120
const SEEN_SQ = 16_900
const NOBODY = [0, 0, 0, 0, 0, 0, 0, 0] as const

function distanceSq(a: Spot, b: Spot) {
	return (a.x - b.x) ** 2 + (a.z - b.z) ** 2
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
	// Under the feet of the Doorman nearest to him the ground is dark: place and width of both.
	readonly heavy = new Float32Array(8)
	private readonly paving: Paving
	private litSq = Infinity
	private pressedSq = Infinity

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

	// `seconds` since the last picture.
	show(
		standing: readonly Standing[],
		eye: Spot,
		seconds: number,
		line: {
			readonly calm: boolean
			readonly environment: Environment
			readonly events: readonly WireEvent[]
			readonly now: number
			readonly session: Option.Option<FriendsSession>
		}
	) {
		this.epoch = Number.increment(this.epoch)
		const hero = {current: Option.none<Standing>()}
		const stays = {gate: false}
		const clothSteps = {count: 0}
		this.cage[3] = 0
		this.heavy.set(NOBODY)
		this.litSq = Infinity
		this.pressedSq = Infinity
		for (const one of standing) {
			const farSq = distanceSq(one.at, eye)
			if (farSq < SEEN_SQ) {
				if (one.nth === 0) hero.current = Option.some(one)
				if (one.body.rig.build.weapon.gate) stays.gate = true
				const dressed = this.dress(one)
				dressed.mark = this.epoch
				clothSteps.count += dressed.drapes.advance(one.body.time - dressed.time, seconds, {
					calm: line.calm,
					far: one.nth !== 0 && farSq > 400,
					pressure: line.environment.wind(one.at.x, one.at.z, 0.085),
					time: line.environment.time
				})
				dressed.time = one.body.time
				dressed.fade = 0
				const pose = dressed.drapes.show(shiftOf(one, this.shift), line)
				pose.colour = one.colour
				pose.ink = one.ink
				pose.light *= 1 - one.ink
				this.marks(one, pose, farSq)
				this.cast.write(one.nth, ROSTER[one.body.kind.name].look, pose)
			}
		}
		const heroFound = Option.getOrUndefined(hero.current)
		if (Predicate.isNotUndefined(heroFound)) this.veilAll(standing, eye, heroFound.at)
		this.sweep(seconds, line)
		this.paving.hear(line.events, line.now / 1000)
		this.paving.show(line.now / 1000, {stays: stays.gate})
		return clothSteps.count
	}

	// What the nearest of a kind does to the ground round him.
	private marks(one: Standing, pose: ActorPose, farSq: number) {
		if (pose.light > 0 && farSq < this.litSq) {
			this.litSq = farSq
			this.shine(one, pose)
		}
		if (one.body.rig.build.weapon.gate && one.ink === 0 && farSq < this.pressedSq) {
			this.pressedSq = farSq
			this.press(pose)
		}
	}

	// Where the Doorman's two feet press, seen from bones 15 and 16: across (+/-0.36) and ahead (0.12).
	private press(pose: ActorPose) {
		this.heavy[0] = f32(pose.pieces, 180) * 0.36 + f32(pose.pieces, 182) * 0.12 + f32(pose.pieces, 183)
		this.heavy[1] = f32(pose.pieces, 184) * 0.36 + f32(pose.pieces, 186) * 0.12 + f32(pose.pieces, 187)
		this.heavy[2] = f32(pose.pieces, 188) * 0.36 + f32(pose.pieces, 190) * 0.12 + f32(pose.pieces, 191)
		this.heavy[3] = 0.9
		this.heavy[4] = f32(pose.pieces, 192) * -0.36 + f32(pose.pieces, 194) * 0.12 + f32(pose.pieces, 195)
		this.heavy[5] = f32(pose.pieces, 196) * -0.36 + f32(pose.pieces, 198) * 0.12 + f32(pose.pieces, 199)
		this.heavy[6] = f32(pose.pieces, 200) * -0.36 + f32(pose.pieces, 202) * 0.12 + f32(pose.pieces, 203)
		this.heavy[7] = 0.9
	}

	private veilAll(standing: readonly Standing[], eye: Spot, heroAt: Spot) {
		for (const one of standing) {
			const farSq = distanceSq(one.at, eye)
			if (one.nth !== 0 && farSq < SEEN_SQ) {
				const lensFade = Number.min(across(eye, heroAt, one), one.body.kind.foe ? 0.6 : 1)
				const horizonFade = clamp((Math.sqrt(farSq) - HORIZON) / 10)
				this.veil(one, Number.max(lensFade, horizonFade))
			}
		}
	}

	private sweep(seconds: number, line: {readonly now: number; readonly session: Option.Option<FriendsSession>}) {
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

	private veil(one: Standing, share: number) {
		if (share <= 0) return
		Option.map(this.cast.read(one.nth), slot => {
			slot.fade(share)
		})
	}

	private shine(one: Standing, pose: ActorPose) {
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
	private leaves(
		nth: number,
		one: Dressed,
		seconds: number,
		line: {readonly now: number; readonly session: Option.Option<FriendsSession>}
	) {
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
