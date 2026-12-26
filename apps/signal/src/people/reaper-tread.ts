// The feet of the reaper while he walks or circles: each stands where it stood in the world and leaves that place only when it is its turn.
import {Array, Number, Option, Schema, pipe} from 'effect'

import {minus, mix} from './vectors.ts'

import type {FoeAction} from '#rules/body.ts'
import {lerp, soft, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const Foot = Schema.Literals([0, 1])

// In his own metres, and how much of a walk it is.
export type Footing = {readonly energy: number; readonly feet: readonly [Vec3, Vec3]}

export type Stance = {readonly x: number; readonly yaw: number; readonly z: number}

type Step = {readonly foot: typeof Foot.Type; readonly from: Vec3; readonly lasts: number; readonly since: number}

type Track = {
	readonly clock: number
	readonly energy: number
	readonly feet: readonly [Vec3, Vec3]
	readonly stance: Stance
	readonly step: Option.Option<Step>
	readonly turn: typeof Foot.Type
}

export class Tread {
	private readonly size: number
	private track = Option.none<Track>()

	constructor(size: number) {
		this.size = size
	}

	reset() {
		this.track = Option.none()
	}

	// His left is the world's right: he is drawn mirrored.
	private toWorld(stance: Stance, x: number, z: number) {
		const cos = Math.cos(stance.yaw)
		const sin = Math.sin(stance.yaw)
		return [stance.x + this.size * (-cos * x + sin * z), 0, stance.z + this.size * (sin * x + cos * z)] satisfies Vec3
	}

	private toBody(stance: Stance, at: Vec3) {
		const cos = Math.cos(stance.yaw)
		const sin = Math.sin(stance.yaw)
		const x = at[0] - stance.x
		const z = at[2] - stance.z
		return [(-cos * x + sin * z) / this.size, at[1], (sin * x + cos * z) / this.size] satisfies Vec3
	}

	// Where a foot belongs: further under him the more he walks.
	private wish(stance: Stance, foot: typeof Foot.Type, energy: number) {
		const side = 1 - foot * 2
		return this.toWorld(stance, side * (0.599 - 0.196 * energy), side * (0.339 - 0.253 * energy) + 0.022)
	}

	private begin(track: Track, moving: number) {
		const off = (foot: typeof Foot.Type) => {
			const way = minus(this.wish(track.stance, foot, track.energy), track.feet[foot])
			return Math.hypot(way[0], way[2]) / this.size
		}
		const other = track.turn === 0 ? 1 : 0
		const foot = off(other) > off(track.turn) + 0.193 ? other : track.turn
		const far = off(foot)
		if (far <= 0.043 && (track.energy >= 0.12 || far <= 0.013)) return track
		const step = {
			foot,
			from: track.feet[foot],
			lasts: lerp(0.227, 0.143, Number.max(track.energy, moving)),
			since: track.clock
		} satisfies Step
		return {...track, step: Option.some(step), turn: foot === 0 ? 1 : 0} satisfies Track
	}

	// It lands half a step ahead of him, so that the other leg can take the weight.
	private stepOn(track: Track, step: Step, went: Vec3, speed: number) {
		const share = Number.min(1, (track.clock - step.since) / step.lasts)
		const far = Math.hypot(went[0], went[2])
		const lead = Number.min(this.size * 0.278, speed * this.size * (1.46 - share) * step.lasts)
		const wish = this.wish(track.stance, step.foot, track.energy)
		const to: Vec3 = far > 1e-7 ? [wish[0] + (lead * went[0]) / far, 0, wish[2] + (lead * went[2]) / far] : wish
		const at = mix(step.from, to, soft(share))
		const lift = Math.sin(Math.PI * soft(share)) * (0.086 + 0.069 * track.energy)
		// Once the sole touches, a late turn mustn't drag the planted boot along with it.
		const last = track.feet[step.foot]
		const landing = lift < 0.001 && last[1] < 0.001 ? last : at
		const foot: Vec3 = [landing[0], lift, landing[2]]
		return {
			...track,
			feet: step.foot === 0 ? [foot, track.feet[1]] : [track.feet[0], foot],
			step: share >= 1 ? Option.none() : Option.some(step)
		} satisfies Track
	}

	private follow(track: Track, clock: number, stance: Stance) {
		const dt = Number.max(0.00001, clock - track.clock)
		const went: Vec3 = [stance.x - track.stance.x, 0, stance.z - track.stance.z]
		const far = Math.hypot(went[0], went[2])
		const speed = Number.min(3.2, far / (dt * this.size))
		const spin = Math.abs(wrap(stance.yaw - track.stance.yaw) / dt)
		const moving = soft(speed + 0.38 * spin, 0.02, 1.9)
		const next: Track = {...track, clock, energy: lerp(track.energy, moving, Number.min(1, dt * 11)), stance}
		if (next.energy < 0.001 && Option.isNone(next.step) && far < 1e-8 && spin < 0.01) {
			return {isResting: true, track: next}
		}
		const begun = Option.isNone(next.step) ? this.begin(next, moving) : next
		return {
			isResting: false,
			track: Option.match(begun.step, {onNone: () => begun, onSome: step => this.stepOn(begun, step, went, speed)})
		}
	}

	step(clock: number, stance: Stance, action: FoeAction, progress: number, options: {readonly keepPlanted: boolean}) {
		if (action !== 'idle' && action !== 'warn') {
			this.track = Option.none()
			return Option.none<Footing>()
		}
		const followed = pipe(
			this.track,
			Option.filter(
				track =>
					Number.between(clock, {maximum: track.clock + 0.16, minimum: track.clock}) &&
					Math.hypot(stance.x - track.stance.x, stance.z - track.stance.z) <= this.size * 0.8
			),
			Option.map(track => this.follow(track, clock, stance))
		)
		this.track = Option.some(
			Option.match(followed, {
				onNone: () =>
					({
						clock,
						energy: 0,
						feet: [this.wish(stance, 0, 0), this.wish(stance, 1, 0)],
						stance,
						step: Option.none(),
						turn: 0
					}) satisfies Track,
				onSome: one => one.track
			})
		)
		return pipe(
			followed,
			Option.filter(one => options.keepPlanted || !one.isResting),
			Option.map(one => this.footingOf(one.track, action === 'warn' ? 1 - soft(progress, 0.563, 0.897) : 1))
		)
	}

	// `stay` is how much of the walk is left while he winds up.
	private footingOf(track: Track, stay: number) {
		const feet = Array.map(Foot.literals, foot => {
			const side = 1 - foot * 2
			const at = this.toBody(track.stance, track.feet[foot])
			return mix([side * 0.599, 0.093, side * 0.339 + 0.022], [at[0], at[1] + 0.093, at[2]], stay)
		})
		return {energy: track.energy * stay, feet: [feet[0], feet[1] ?? feet[0]]} satisfies Footing
	}
}
