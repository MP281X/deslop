// The camera behind a knight: it leads them down the road, stands beside a fight and stays out of the walls.
import {Array, Function, Number, Option} from 'effect'

import type {PerspectiveCamera} from 'three'

import {Arm} from './camera-arm.ts'
import {Frame} from './camera-frame.ts'
import {Lens} from './camera-lens.ts'
import {isDone, Shot} from './camera-shot.ts'
import type {View} from './camera-shot.ts'
import type {Stage} from './drawing.ts'
import type {Sight} from './sight.ts'

import {Happening} from '#rules/body.ts'
import type {Body} from '#rules/body.ts'
import type {Slab} from '#rules/ground.ts'
import {clamp, damp, soft, wrap} from '#rules/math.ts'
import type {Place, Site} from '#rules/place.ts'
import type {Steer} from '#rules/walker.ts'

// Seconds a turn by hand holds before the road and the fight steer the view again.
const HELD = 2.07
// Seconds a push of a blow takes to fade to a third.
const PUSH_FADES = 0.14
const NO_PUSH = {x: 0, y: 0, z: 0}

export class Follow {
	private along = 0
	private angle: number
	private readonly arm: Arm
	private readonly camera: PerspectiveCamera
	private readonly crates: readonly Slab[]
	private readonly frame: Frame
	// Where the view is asked to look; `angle` is on its way there.
	private heading: number
	private isFighting = false
	private lean = 0
	private readonly lens: Lens
	private manual = 0
	// The step whose end has not been looked at yet, in seconds.
	private owed = 0
	private readonly place: Place
	private push = NO_PUSH
	private raise: number
	private shoulder = 1.14
	private tilt = -0.083

	constructor(options: {readonly place: Place; readonly sight: Sight; readonly stage: Stage}) {
		this.camera = options.stage.camera
		this.place = options.place
		this.lens = new Lens(this.camera)
		this.arm = new Arm(options.sight)
		this.frame = new Frame(this.lens, this.place)
		this.crates = Array.filter(this.place.ground.slabs, slab => slab.kind === 'freight')
		this.raise = this.place.start[1]
		this.heading = this.place.start[3]
		this.angle = this.heading
	}

	// A thumb, a mouse or a stick turned the view, in radians.
	turn(dx: number, dy: number) {
		this.manual = HELD
		this.heading -= dx
		this.tilt = clamp(this.tilt - dy, -0.99, 0.64)
	}

	// Straight behind somebody who was set down somewhere.
	reset(body: Body) {
		this.heading = body.aim
		this.angle = body.aim
		this.tilt = body.tilt
		this.raise = body.y
		this.manual = 0
		this.along = 0
		this.lean = 0
		this.shoulder = 1.14
		this.arm.reset()
		this.frame.reset()
	}

	// A blow I dealt or took nudges the view its way. In the fight only: hot metal hurts without one.
	feel(happening: Happening) {
		if (!this.isFighting) return
		Happening.match(happening, {
			Blocked: blow => {
				this.nudge(-blow.dx, -blow.dz, {by: 0.16, up: 0.02})
			},
			Died: blow => {
				this.nudge(blow.dx, blow.dz, {by: 0.32, up: -0.05})
			},
			Dodged: Function.constVoid,
			Evaded: Function.constVoid,
			Felled: blow => {
				this.nudge(blow.dx, blow.dz, blow.isHeavy ? {by: 0.42, up: 0.06} : {by: 0.24, up: 0.03})
			},
			Hurt: blow => {
				this.nudge(blow.dx, blow.dz, {by: blow.isCrushed ? 0.44 : 0.32, up: -0.05})
			},
			Landed: blow => {
				this.nudge(blow.dx, blow.dz, blow.isHeavy ? {by: 0.42, up: 0.06} : {by: 0.24, up: 0.03})
			},
			Missed: Function.constVoid,
			Parried: blow => {
				this.nudge(blow.dx, blow.dz, {by: 0.34, up: 0.08})
			},
			Swung: Function.constVoid
		})
	}

	private nudge(dx: number, dz: number, force: {readonly by: number; readonly up: number}) {
		const site: Site = this.place.site
		const sin = Math.sin(site.yaw)
		const cos = Math.cos(site.yaw)
		const by = force.by / Number.max(Math.hypot(dx, dz), 1e-9)
		this.push = {x: (-sin * dx - cos * dz) * by, y: force.up, z: (cos * dx - sin * dz) * by}
	}

	// Once a step, before the rules: where the eyes look and how the road bends the stick.
	steer(dt: number, u: number, v: number, view: View) {
		this.catchUp(view)
		this.manual -= dt
		const body: Body = view.body
		const near = this.place.line.closest(body.x, body.z)
		const guide = this.guideOf(near, {u, v}, view)
		if (body.isFighting) {
			const fade = Math.exp(-dt / PUSH_FADES)
			this.push = {x: this.push.x * fade, y: this.push.y * fade, z: this.push.z * fade}
		}
		if (body.isFighting && this.manual <= 0) this.besideFight(view, dt)
		else if (guide > 0.001) this.downRoad(near.along, guide, dt)
		this.angle += wrap(this.heading - this.angle) * (1 - Math.exp(-dt * (this.manual > 0 ? 32 : 10.1)))
		this.isFighting = body.isFighting
		this.along = near.along
		this.owed = dt
		const road = this.place.line.angle(near.along, 0.39, 1.24)
		const turn = wrap(road + clamp(near.aside * 0.32, -0.37, 0.37) - this.angle) * guide
		return {
			aim: this.angle,
			tilt: damp(body.tilt, this.tilt, this.manual > 0 ? 27 : 11, dt),
			turn,
			u,
			v
		} satisfies Steer
	}

	// How much the road leads somebody who runs ahead on it, from 0 to 1.
	private guideOf(
		near: {readonly along: number; readonly far: number},
		stick: {readonly u: number; readonly v: number},
		view: View
	) {
		const ahead = this.place.line.angle(near.along, 1.42, 3.54)
		if (Math.abs(wrap(ahead - this.heading)) > 1.32 && !isDone(view)) return 0
		return (
			(1 - soft(near.far, 2.1, 3.61)) *
			soft(-stick.v, 0.31, 0.89) *
			(1 - soft(Math.abs(stick.u), 0.16, 0.65)) *
			soft(-this.manual, 0, 0.443)
		)
	}

	// Nearer to the line between the two on the way in, so both fit on a narrow phone.
	private besideFight(view: View, dt: number) {
		const site: Site = this.place.site
		const x = view.foe.at[0] - view.body.x
		const z = view.foe.at[2] - view.body.z
		const sin = Math.sin(site.yaw)
		const cos = Math.cos(site.yaw)
		const twist = Math.atan2(cos * x - sin * z, -sin * x - cos * z)
		const angle =
			view.foe.kind === 'doorman'
				? Math.atan2(-x, -z) - 0.56
				: site.yaw +
					1.098 -
					0.187 * soft(1.12 - this.lens.aspect, 0, 0.49) -
					clamp(twist, -1.23, 1.22) * 0.785 -
					0.06 * soft(view.foe.fallen, 0.42, 0.911)
		this.heading += wrap(angle - this.heading) * (1 - Math.exp(-dt * 6.7))
		this.tilt = damp(this.tilt, -0.109 - 0.071 * soft(Math.hypot(x, z), 3.55, 7.11), 6.4, dt)
	}

	// The lens looks across a bend without pulling the feet over the kerb.
	private downRoad(along: number, guide: number, dt: number) {
		const gate: number = this.place.lens.gate
		const end = soft(along, gate + 9, gate + 20)
		const angle = this.place.line.angle(along, 3.1, 8.52) * soft(along, 2.91, 14.4) + end * 0.052
		this.heading += wrap(angle - this.heading) * (1 - Math.exp(-dt * 6.2 * guide))
		this.tilt = damp(this.tilt, -0.098 + 0.093 * soft(along, gate + 1.6, gate + 12) - 0.03 * end, 3.5 * guide, dt)
	}

	// What the rules made of the last step.
	private catchUp(view: View) {
		if (this.owed <= 0) return
		const dt: number = this.owed
		const along: number = this.along
		const body: Body = view.body
		this.owed = 0
		if (Option.contains(body.passage, 'back') && body.act.kind === 'rise') this.reset(body)
		this.along = along
		const gate: number = this.place.lens.gate
		const narrow = soft(along, gate - 5, gate + 1.5) * (1 - soft(along, gate + 8, gate + 14))
		// Off the bounce of the feet, but with a real jump.
		this.raise = damp(this.raise, body.y, body.air > 0 ? 9.8 : 17, dt)
		this.shoulder = damp(this.shoulder, 1.07 - 0.52 * narrow, 5.7, dt)
		this.lean = damp(this.lean, Number.min(1, body.pace / 6.7), 6.2, dt)
	}

	// Once a picture, after its steps: puts the lens there.
	position(dt: number, view: View) {
		this.catchUp(view)
		const isManual = this.manual > 0
		const eye = this.camera.position
		const shot = new Shot(
			view,
			{along: this.along, isManual, lean: this.lean, push: this.push, raise: this.raise, shoulder: this.shoulder},
			this.place,
			this.lens
		)
		shot.passGate(this.place, this.along)
		shot.clearCrates(this.crates)
		this.arm.stayUp(shot, shot.lowest(this.place, this.along), dt)
		shot.clearCrowd()
		this.arm.fit(shot, dt)
		this.arm.walk(shot, [eye.x, eye.y, eye.z], {dt, isManual})
		const share: number = this.arm.share
		eye.set(shot.x + shot.dx * share, shot.y + shot.dy * share, shot.z + shot.dz * share)
		this.frame.aim(shot, {
			along: this.along,
			dt,
			eye: [eye.x, eye.y, eye.z],
			isManual,
			lean: this.lean,
			lift: this.arm.lift,
			raised: this.arm.raised,
			share
		})
		this.camera.rotation.set(this.frame.pitch, this.frame.yaw, 0, 'YXZ')
		this.camera.updateMatrixWorld()
	}
}
