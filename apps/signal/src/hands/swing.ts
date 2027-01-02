// How the camera gives as he moves: wider and further back at speed, ahead of him, down as he lands, along a slope. It
// comes to rest while he is locked on to somebody, and leaves the slope alone while a hand turns the view.
import {feel} from './feel.ts'
import type {Framed} from './subject.ts'

import {RAD, clamp, larger, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// How much of the way to its target something goes in this time.
export function share(dt: number, rate: number) {
	return 1 - Math.exp(-dt * rate)
}

function led(speed: number) {
	return clamp(speed * feel.camera.ahead.share, -feel.camera.ahead.most, feel.camera.ahead.most)
}

export class Swing {
	readonly ahead = new Vec()
	// Metres.
	back = 0
	dip = 0
	// Radians.
	fov = 0
	pitch = 0
	// Metres it is ahead of him on his way up.
	lift = 0

	private airborne = false
	private dipSpeed = 0
	private fall = 0

	// Somewhere else at once.
	cut(hero: Framed) {
		this.ahead.put(0, 0, 0)
		this.back = 0
		this.dip = 0
		this.fov = 0
		this.lift = 0
		this.pitch = 0
		this.airborne = hero.alt > 0
		this.dipSpeed = 0
		this.fall = 0
	}

	rest(hero: Framed, dt: number) {
		const left = 1 - share(dt, feel.camera.rests)
		this.ahead.scale(left)
		this.back *= left
		this.fov *= left
		this.lift *= left
		this.pitch *= left
		this.land(hero, dt, 0)
	}

	step(hero: Framed, dt: number, options: {readonly calm: boolean; readonly manual: boolean}) {
		const motion = options.calm ? feel.camera.calm : 1
		const speed = Math.hypot(hero.velocity.x, hero.velocity.z)
		this.widen(hero, speed, dt, motion)
		this.land(hero, dt, motion)
		if (options.calm) {
			this.ahead.put(0, 0, 0)
			this.pitch = 0
			this.lift -= this.lift * share(dt, feel.camera.slope.rate)
			return
		}
		const lead = share(dt, feel.camera.ahead.rate)
		this.ahead.x += (led(hero.velocity.x) - this.ahead.x) * lead
		this.ahead.z += (led(hero.velocity.z) - this.ahead.z) * lead
		if (!options.manual) this.climb(hero, speed, dt)
	}

	private widen(hero: Framed, speed: number, dt: number, motion: number) {
		const runs = smooth(speed, feel.camera.speed.from, feel.camera.speed.to)
		const dash = hero.act.def.dash && hero.act.t < 0.22 ? feel.camera.fov.dash * RAD : 0
		const hangs = hero.act.name === 'swing'
		// On a rope it opens with his speed, so that the bottom of the swing is the widest.
		const rush = hangs ? smooth(speed, feel.camera.rope.from, feel.camera.rope.to) : 1
		const flight = hero.act.flies ? feel.camera.fov.flies * RAD * rush : 0
		const fov = larger(feel.camera.fov.runs * RAD * runs, larger(dash, flight)) * motion
		this.fov += (fov - this.fov) * share(dt, fov > this.fov ? feel.camera.fov.in : feel.camera.fov.out)
		const far = hangs ? feel.camera.rope.pull : feel.camera.pull.flies
		const back = larger(feel.camera.pull.runs * runs, hero.act.flies ? far : 0) * motion
		this.back += (back - this.back) * share(dt, feel.camera.pull.rate)
	}

	private land(hero: Framed, dt: number, motion: number) {
		const airborne = hero.alt > 0
		if (airborne) {
			this.fall = larger(this.fall, -hero.vy)
		} else if (this.airborne) {
			const hard = clamp(this.fall * feel.camera.dip.share, feel.camera.dip.softest, feel.camera.dip.hardest)
			this.dipSpeed -= hard * motion
			this.fall = 0
		}
		this.airborne = airborne
		this.dipSpeed += (-this.dip * feel.camera.dip.spring - this.dipSpeed * feel.camera.dip.drag) * dt
		this.dip = clamp(this.dip + this.dipSpeed * dt, feel.camera.dip.low, feel.camera.dip.high)
	}

	private climb(hero: Framed, speed: number, dt: number) {
		const grade =
			hero.alt <= 0 && speed > 1.2
				? clamp((hero.velocity.x * hero.ground.rail.x + hero.velocity.z * hero.ground.rail.z) / speed, -0.6, 0.6)
				: 0
		const pitch = -grade * (grade >= 0 ? feel.camera.slope.up : feel.camera.slope.down) * RAD * smooth(speed, 1.5, 5.5)
		// In a long fall it looks for the ground he comes down on.
		const falls = smooth(-hero.vy, feel.camera.slope.falls.from, feel.camera.slope.falls.to)
		const swings = hero.act.name === 'swing'
		// With the rope it nods: down into the swing, up out of it, where the next hold is.
		const nods = clamp(-hero.vy / feel.camera.rope.to, -1, 1) * feel.camera.rope.nods * RAD
		const air = swings ? nods : falls * feel.camera.slope.falls.most * RAD
		const down = hero.alt > 0 ? air : pitch
		this.pitch += (down - this.pitch) * share(dt, swings ? feel.camera.rope.rate : feel.camera.slope.rate)
		const lift = clamp(grade * speed * feel.camera.height.climbs, 0, 0.45)
		this.lift += (lift - this.lift) * share(dt, feel.camera.slope.rate)
	}
}
