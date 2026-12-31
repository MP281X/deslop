// A hero who dashes or flies: hood, mantle and boots leave separate strokes. They follow the displayed joints, not the
// physical centre: a rope can carry him up, then sideways.
import {Array, Number, Option, Predicate} from 'effect'

import {bone} from './bone.ts'
import {PerBody, standingAt} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen, Point} from './pen.ts'
import {DYE, VALUES, beat} from './values.ts'

import type {ActorPose} from '#render/cast.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, f64, forRange, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const HOLD = 32

const TRAIL = VALUES.trail

type LineSpec = {
	readonly bone: number
	readonly dark: number
	readonly high: number
	readonly light: number
	readonly long: number
	readonly offset: number
	readonly width: number
}

class Line {
	private readonly history = Array.makeBy(HOLD, () => new Vec())
	private readonly difference = new Vec()
	private readonly distances = new Float64Array(HOLD)
	private readonly local = new Vec()

	note(pose: ActorPose, spec: LineSpec, index: number) {
		bone(pose.pieces, spec.bone, this.local.put(0, spec.high, 0), this.sample(index))
	}
	private sample(index: number) {
		return this.history[index % HOLD] ?? this.difference
	}
	// How far behind the head it still knows where he was.
	measure(trail: Trail) {
		const last = Number.decrement(trail.count)
		const kept = Number.decrement(smaller(trail.count, HOLD))
		const head = this.sample(last)
		forRange(0, Number.increment(kept), i => {
			this.distances[i] = this.difference.difference(head, this.sample(last - i)).dot(trail.dir)
		})
		return f64(this.distances, kept)
	}
	place(distance: number, trail: Trail, point: Vec) {
		const last = Number.decrement(trail.count)
		const range = smaller(last, Number.decrement(HOLD))
		const seek = {i: 0}
		while (seek.i < range && f64(this.distances, seek.i) < distance) seek.i = Number.increment(seek.i)
		const prev = larger(0, Number.decrement(seek.i))
		const from = f64(this.distances, seek.i)
		const to = f64(this.distances, prev)
		const u = from > to ? clamp((from - distance) / (from - to)) : 0
		point.between(this.sample(last - seek.i), this.sample(last - prev), u).add(trail.dir, -larger(0, distance - from))
	}
}

class Trail {
	readonly dir = new Vec()
	readonly lines = Array.map(VALUES.trail.lines, () => new Line())
	count = 0
	seed = 0
	speed = 0
	// No stroke goes below it.
	low = 0
	private on = false
	private end = 9
	private flight = false
	private mark = -1

	private start(hero: Fighter) {
		this.on = true
		this.count = 0
		this.end = 0
		this.seed = grain(hero.begun, 3)
		this.speed = 0
		this.low = hero.place.y + hero.ground.ride + 0.05
		const angle = hero.yaw + hero.act.dir
		this.dir.put(Math.sin(angle), 0, Math.cos(angle))
	}
	private fly(hero: Fighter) {
		const y: number = hero.vy
		const speed = Math.hypot(hero.velocity.x, y, hero.velocity.z)
		const fast = speed > VALUES.trail.flies
		if (!this.flight && fast) {
			this.start(hero)
			this.flight = true
		}
		if (!this.flight) return
		if (fast) {
			if (
				this.speed > 0 &&
				(this.dir.x * hero.velocity.x + this.dir.y * y + this.dir.z * hero.velocity.z) / speed < 0.5
			) {
				this.count = 0
			}
			this.dir.put(hero.velocity.x / speed, y / speed, hero.velocity.z / speed)
		}
		this.speed = speed
		this.low = -1e9
		this.end = 0
	}
	stop() {
		if (!this.on) return
		this.flight = false
		this.on = false
		this.end = 0
	}
	follow(hero: Fighter, pose: ActorPose, dt: number) {
		if (hero.mark !== this.mark) {
			this.mark = hero.mark
			if (hero.act.name === 'dodge' || hero.act.name === 'hop') this.start(hero)
		}
		if (hero.alt > 0 && hero.act.flies) this.fly(hero)
		else if (this.flight) this.stop()
		this.end += dt
		if (!this.on) return
		Array.forEach(VALUES.trail.lines, (spec, nth) => {
			this.lines[nth]?.note(pose, spec, this.count)
		})
		this.count = Number.increment(this.count)
		if (this.end > VALUES.trail.lasts && !this.flight) this.stop()
	}
	// How much of its tail is gone, and none once all of it is.
	get eaten() {
		const step = this.on ? 0 : beat(this.end)
		if (this.count < 3 || step >= VALUES.trail.eats.length) return Option.none()
		if (this.flight && this.speed < VALUES.trail.flies) return Option.none()
		return Option.some({share: this.on ? 0 : (VALUES.trail.eats[step] ?? 1), step})
	}
	// Longer and wider the faster he flies.
	get stretch() {
		return this.speed > 0 ? clamp(this.speed / TRAIL.speed, TRAIL.stretch.from, TRAIL.stretch.to) : 1
	}
}

export class Trails implements FightEffect {
	private readonly pen: Pen
	private readonly trails = new PerBody(() => new Trail())
	constructor(kit: Kit) {
		this.pen = kit.pen
	}
	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'dashend') return
		Option.map(standingAt(frame, event.source), one => {
			this.trails.of(one.body).stop()
		})
	}
	draw(frame: Picture) {
		for (const one of frame.standing) {
			if (!one.body.kind.foe) {
				this.pen.dip(one.colour)
				Option.map(frame.pose(one.nth), pose => {
					const trail = this.trails.of(one.body)
					trail.follow(one.body, pose, frame.seconds)
					this.paint(trail)
				})
			}
		}
	}
	private paint(trail: Trail) {
		Option.map(trail.eaten, eaten => {
			Array.forEach(VALUES.trail.lines, (spec, nth) => {
				const line = trail.lines[nth]
				if (Predicate.isUndefined(line)) return
				const gap = VALUES.trail.gap.first + VALUES.trail.gap.each * nth
				const far = line.measure(trail)
				if (far < gap + 0.25) return
				const from = lerp(smaller(far + 0.25, spec.long * trail.stretch + gap), gap, eaten.share)
				const seed = trail.seed + nth * 0.13
				this.pen.choose(ink(MARK.line, DYE.ink), seed, VALUES.trail.lift.edge)
				this.pen.fade(eaten.step * VALUES.trail.wear.edge)
				this.stroke(trail, line, spec, {from, rim: VALUES.trail.pixels.edge, to: gap})
				this.pen.choose(ink(MARK.brush, spec.light, spec.dark), seed, VALUES.trail.lift.paint)
				this.pen.fade(eaten.step * VALUES.trail.wear.paint)
				this.stroke(trail, line, spec, {from, rim: 0, to: gap})
			})
		})
	}
	private stroke(
		trail: Trail,
		line: Line,
		spec: LineSpec,
		part: {readonly from: number; readonly rim: number; readonly to: number}
	) {
		const wide = VALUES.trail.pixels.paint * larger(1, trail.stretch * 0.75)
		this.pen.strip(16, (point: Point, t, i) => {
			line.place(lerp(part.from, part.to, t), trail, point)
			point.put(point.x, larger(trail.low, point.y + spec.offset), point.z)
			const half =
				smaller(spec.width * trail.stretch, this.pen.wide(wide, point)) * Math.sin(Math.PI * t ** 1.35) ** 0.8 + 0.001
			const rim = part.rim === 0 ? 0 : this.pen.wide(part.rim, point) * Math.sin((Math.PI * (i + 0.5)) / 16)
			point.setTip(half + rim, larger((1 - t) ** 1.5 * 0.6, smooth(t, 0.72, 1) * 0.5))
		})
	}
}
