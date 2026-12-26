// Where the lens looks and how close it cuts: whole bodies in the picture, both of them in a fight.
import {Number, Option, pipe} from 'effect'

import type {Lens} from './camera-lens.ts'
import {isDone} from './camera-shot.ts'
import type {Shot} from './camera-shot.ts'

import type {Act, Body, FoeView} from '#rules/body.ts'
import {clamp, damp, soft, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'

export type Moment = {
	readonly along: number
	readonly dt: number
	readonly eye: Vec3
	readonly isManual: boolean
	readonly lean: number
	// Radians the arm is lifted, metres the floor pushed it up, and the share of it that is free.
	readonly lift: number
	readonly raised: number
	readonly share: number
}

// One fighter as the lens sees them: the way to them, how far, and how much higher the lens is than their middle.
type Seen = {readonly angle: number; readonly far: number; readonly over: number}

// How far the look gives in to where the body really is.
function overOf(shot: Shot, now: Moment, reframe: number) {
	const long = Math.hypot(shot.dx, shot.dy, shot.dz) * now.share
	const extra = Math.abs(shot.extra)
	return pipe(
		soft(now.raised, 0, 0.73),
		Number.max(soft(Math.abs(now.lift), 0.001, 0.18)),
		Number.max(1 - now.share),
		Number.max(soft(3.84 - long, 0.03, 1.27) * soft(extra, 0.21, 0.56)),
		Number.max(soft(extra, 0.26, 0.91)),
		Number.max(shot.view.body.isFighting ? 0 : 0.84 * reframe)
	)
}

export class Frame {
	pitch = 0
	yaw = 0

	// How much a blow under way opens the picture, and how much a parry's or a heavy blow's arc does.
	private drop = 0
	private readonly lens: Lens
	private readonly place: Place
	private sweep = 0
	private wide = 1

	constructor(lens: Lens, place: Place) {
		this.lens = lens
		this.place = place
	}

	reset() {
		this.drop = 0
		this.sweep = 0
		this.wide = 1
	}

	aim(shot: Shot, now: Moment) {
		this.yaw = shot.yaw
		this.centre(shot, now)
		this.open(shot, now)
		this.lead(shot, now)
		this.cut(shot, now)
		this.tilt(shot, now)
		if (shot.view.focus > 0.001 && shot.view.body.isFighting && !now.isManual) this.fitBoth(shot, now)
	}

	// The middle between the two as the lens sees them: a shorter arm or a step aside moves it.
	private centre(shot: Shot, now: Moment) {
		const focus: number = shot.view.focus
		const isSeeking = !isDone(shot.view) && !shot.view.isWithdrawn && !now.isManual
		// The last part of a metre before the fight no longer turns it.
		const near = soft(now.along, this.place.lens.seeksFrom, Math.floor(this.place.lens.seeksTo))
		const invite = isSeeking ? near * soft(1 - this.lens.aspect, 0, 0.32) : 0
		if (focus <= 0.001 && invite <= 0.001) return
		const straight = Math.atan2(now.eye[0] - shot.x, now.eye[2] - shot.z)
		const foe: FoeView = shot.view.foe
		const one = wrap(straight - this.yaw)
		const two = wrap(Math.atan2(now.eye[0] - foe.at[0], now.eye[2] - foe.at[2]) - this.yaw)
		const share = Number.max(soft(focus, 0.2, 0.91), invite * 0.51)
		if (Math.abs(two - one) < 1.9) this.yaw += (0.5 * (one + two) - 0.005 * focus * shot.fold) * share
		const off = wrap(this.yaw - straight)
		const half = Math.atan(0.579 * this.lens.across)
		this.yaw += clamp(off, -half, half) - off
	}

	// Long strides leave their air above the touch marks, and an arc of a blade has room.
	private open(shot: Shot, now: Moment) {
		const act: Act = shot.view.body.act
		const foe: FoeView = shot.view.foe
		const isTurned = foe.action === 'deflect' && !foe.isGuarding
		const isReplying = act.kind === 'heavy' && act.phase !== 'recover'
		const reply = isReplying ? 0.69 : 0
		const arc = isTurned ? 1 : reply
		this.sweep = damp(this.sweep, arc, arc > this.sweep ? 19 : 8, now.dt)
		const isWide =
			isReplying ||
			act.kind === 'dodge' ||
			act.kind === 'deflect' ||
			foe.action === 'deflect' ||
			foe.action === 'fall' ||
			Option.contains(foe.sign, 'red')
		this.drop = damp(this.drop, isWide ? 1 : 0, isWide ? 12 : 4.7, now.dt)
	}

	private lead(shot: Shot, now: Moment) {
		const focus: number = shot.view.focus
		const fold: number = shot.fold
		const isOver = isDone(shot.view)
		const stride = (0.012 + 0.022 * soft(now.along, 6, 13)) * now.lean
		this.yaw += fold * (1 - focus) * (stride + (isOver ? 0.482 * focus : 0))
		this.yaw += isOver ? 0 : 0.033 * fold * soft(focus, 0.22, 0.426) * (1 - soft(focus, 0.48, 0.665))
		this.yaw += (0.039 + 0.011 * this.sweep - 0.069 * soft(shot.view.foe.fallen, 0, 0.49)) * focus * fold
	}

	// Walls that push the lens closer widen it instead of cutting off the far hand.
	private cut(shot: Shot, now: Moment) {
		const fold: number = shot.fold
		const long = Math.hypot(shot.dx, shot.dy, shot.dz) * now.share
		const tight =
			(1 -
				(0.143 + 0.024 * this.drop + 0.127 * this.sweep) * fold -
				(0.109 + 0.116 * this.drop + 0.078 * this.sweep) * (1 - fold)) *
			now.share ** 0.82
		const zoom = 1 - shot.view.focus * (1 - tight)
		const wanted = Number.min(zoom, ((1 - 0.24 * fold) * long) / Number.max(1.7, 2.23 - 0.63 * fold))
		this.wide = Number.min(wanted, damp(this.wide, 1, 9.3, now.dt))
		this.lens.zoom = pipe(zoom, Number.min(this.wide), Number.max(0.43))
	}

	private tilt(shot: Shot, now: Moment) {
		const body: Body = shot.view.body
		const focus: number = shot.view.focus
		const fold: number = shot.fold
		const flat = Math.hypot(shot.dx, shot.dz) * now.share
		const high = shot.dy * now.share
		const down = -Math.atan2(high + 0.155, flat)
		const straight = Math.atan2(shot.dx, shot.dz)
		const wished =
			body.tilt +
			0.267 * shot.opening -
			shot.elevation +
			0.068 * this.drop * focus * (1 - fold) -
			0.014 * focus * fold -
			0.093 * (1 - now.share) -
			(0.27 * fold + 0.023) * (1 - focus)
		const reframe = this.reframeOf(shot, down)
		const over = overOf(shot, now, reframe)
		this.pitch = wished + (down - wished) * over
		this.yaw += wrap(straight - this.yaw) * over * (1 - focus * 0.82)
		if (!body.isFighting) {
			const half = Math.atan((0.4 * this.lens.across) / this.lens.zoom)
			this.yaw = straight + clamp(wrap(this.yaw - straight), -half, half)
		}
		const far = flat * Math.cos(wrap(straight - this.yaw))
		if (far <= 0.09) return
		this.keepChest(high, far, down)
		if (!body.isFighting && this.place.isRoad) this.keepWhole(shot, {far, high, lean: now.lean, reframe})
	}

	// A cart, a wall or a ledge that drove the lens up also turns it down, and steep drops and cornering dashes do.
	private reframeOf(shot: Shot, down: number) {
		if (!this.place.isRoad) return 0
		return Number.max(
			soft(Math.abs(shot.drift), 0.07, 0.62),
			Number.max(soft(shot.crowdLift, 0, 0.92), soft(Math.abs(down), 0.52, 1.08))
		)
	}

	// The body stays inside the picture through a jump, a low look and a corner, not just its middle.
	private keepChest(high: number, far: number, down: number) {
		const half = Math.atan((0.928 * this.lens.up) / this.lens.zoom)
		const low = -Math.atan2(high - 0.929, far) - half
		const top = -Math.atan2(high + 1.316, far) + half
		this.pitch = low < top ? clamp(this.pitch, low, top) : down
	}

	// From above a body needs more room: the near and the far side of its outline, not a stick in its middle.
	private keepWhole(
		shot: Shot,
		seen: {readonly far: number; readonly high: number; readonly lean: number; readonly reframe: number}
	) {
		const wide = 0.32 + 0.298 * seen.lean + (shot.view.body.air > 0 ? 0.115 : 0)
		const leg = Number.min(
			-Math.atan2(seen.high + 1.258, seen.far),
			Number.min(
				-Math.atan2(seen.high + 0.974, Number.max(seen.far - wide, 0.02)),
				-Math.atan2(seen.high + 0.974, seen.far + wide)
			)
		)
		const brow = Number.max(
			-Math.atan2(seen.high - 0.892, seen.far),
			Number.max(
				-Math.atan2(seen.high - 0.689, seen.far + 0.43),
				-Math.atan2(seen.high - 0.689, Number.max(0.02, seen.far - 0.43))
			)
		)
		const room = (0.905 - 0.117 * seen.reframe) * this.lens.up
		const half = (brow - leg) * 0.5
		if (half > Math.atan(room / this.lens.zoom)) {
			this.lens.zoom = pipe(room / Math.tan(Number.min(1.33, half)), Number.min(this.lens.zoom), Number.max(0.33))
			this.wide = Number.min(this.wide, this.lens.zoom)
		}
		const opening = Math.atan(room / this.lens.zoom)
		this.pitch = clamp(this.pitch, brow - opening, leg + opening)
	}

	// A long dodge can swap who is near and who is far within one swing, so the last cut is made from both outlines.
	private fitBoth(shot: Shot, now: Moment) {
		const foe: FoeView = shot.view.foe
		const x = now.eye[0] - foe.at[0]
		const z = now.eye[2] - foe.at[2]
		const straight = Math.atan2(shot.dx, shot.dz)
		const split = wrap(Math.atan2(x, z) - straight)
		const middle = straight + split * 0.5
		const side = Math.atan(this.lens.across / this.lens.zoom)
		const up = Math.atan(this.lens.up / this.lens.zoom)
		const off = Math.abs(wrap(this.yaw - middle)) + Math.abs(split) * 0.5
		this.yaw += wrap(middle - this.yaw) * soft(off, 0.619 * side, 0.86 * side)
		const mine: Seen = {
			angle: straight,
			far: Math.hypot(shot.dx, shot.dz) * now.share,
			over: now.eye[1] - shot.view.body.y - 0.948
		}
		const other: Seen = {
			angle: straight + split,
			far: Math.hypot(x, z),
			over: now.eye[1] - foe.at[1] - (foe.kind === 'doorman' ? 1.97 : 0.948)
		}
		const toMe = this.pitchTo(mine)
		const toFoe = this.pitchTo(other)
		const need = Number.max(Math.abs(this.pitch - toMe), Math.abs(this.pitch - toFoe))
		this.pitch += (0.5 * (toMe + toFoe) - this.pitch) * soft(need, 0.4 * up, 0.84 * up)
		const zoom = pipe(
			this.zoomFor(mine),
			Number.min(this.zoomFor(other)),
			Number.max(0.27),
			Number.min(this.zoomForEnd(other, 0.29)),
			Number.min(this.zoomForEnd(other, foe.kind === 'doorman' ? -2.65 : -1.42)),
			Number.min(this.zoomForEnd(mine, 0.97)),
			Number.min(this.zoomForEnd(mine, -1.15))
		)
		if (zoom >= this.lens.zoom) return
		this.wide = Number.min(this.wide, zoom)
		this.lens.zoom = zoom
	}

	private pitchTo(one: Seen) {
		return -Math.atan2(one.over, one.far * Number.max(0.001, Math.cos(one.angle - this.yaw)))
	}

	// The closest cut that still holds a whole fighter, from the feet to the crown.
	private zoomFor(one: Seen) {
		const ahead = Math.cos(one.angle - this.yaw) * one.far
		const aside = Math.abs(Math.sin(one.angle - this.yaw)) * one.far
		const cos = Math.cos(this.pitch)
		const sin = Math.sin(this.pitch)
		const near = cos * ahead - sin * one.over
		if (near < 0.27) return 0.36
		const height = Math.abs(sin * ahead + cos * one.over) + 0.97 * Math.abs(cos)
		return Number.min((0.88 * this.lens.across * near) / (aside + 0.289), (0.912 * this.lens.up * near) / height)
	}

	// The same for one end of a fighter, so much lower than their middle.
	private zoomForEnd(one: Seen, lower: number) {
		const ahead = one.far * Math.cos(one.angle - this.yaw)
		const over = one.over + lower
		const near = Math.cos(this.pitch) * ahead - Math.sin(this.pitch) * over
		const height = Math.abs(Math.sin(this.pitch) * ahead + Math.cos(this.pitch) * over)
		return Number.max(0.25, (0.912 * this.lens.up * near) / Number.max(0.03, height))
	}
}
