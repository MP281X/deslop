// What feet leave on a boss's ground: prints that show which way everybody went, the rakes of its claws before it runs, and
// where both hind feet dug in for a leap.
import {Array, Number, Option, Predicate} from 'effect'

import {PerBody, Recent, standingAt} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import {Lies} from './floor.ts'
import {MARK, grain, ink} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'
import type {Beat} from './values.ts'

// What the feet of a boss leave on the ground: prints that show which way it went, the rakes of its claws before it runs,
// and where both hind feet dug in for a leap.
import {ROSTER} from '#figure/roster.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {WireEvent} from '#rules/frame.ts'
import {forRange, larger, lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// How far apart the ground is looked up to find how it slopes.
const SLOPE = 0.3

const TRACKS = VALUES.tracks

type Sole = {readonly claws: number; readonly long: number; readonly wide: number}

class Track extends Lies {
	// How much longer than a print, and the slope ahead and aside.
	drag = 1
	rise = {ahead: 0, aside: 0}
	sole: Sole = {claws: 0, long: 0, wide: 0}
}
// How far the move that is on has been watched.
class Watch {
	mark = -1
	t = 0
}

export class Tracks implements FightEffect {
	private readonly kit: Kit
	private readonly prints = new Recent(TRACKS.many, () => new Track())
	private readonly watches = new PerBody(() => new Watch())
	private readonly from = new Vec()
	constructor(kit: Kit) {
		this.kit = kit
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'step' || !Array.some(frame.standing, one => one.body.carved)) return
		Option.map(standingAt(frame, event.source), one => {
			this.lay(one, this.from.put(event.x, event.y, event.z), 1, frame.wall)
		})
	}

	step(frame: Picture) {
		for (const one of frame.standing) {
			const beats = TRACKS.beats[one.body.act.name]
			if (Option.isSome(ROSTER[one.body.kind.name].track) && Predicate.isNotUndefined(beats)) {
				this.watch(one, beats, frame.wall)
			}
		}
	}
	// A correction can take a move back a little: no beat is laid twice.
	private watch(one: Standing, beats: readonly Beat[], wall: number) {
		const watch = this.watches.of(one.body)
		const t: number = one.body.act.t
		if (watch.mark !== one.body.mark) {
			watch.mark = one.body.mark
			watch.t = 0
		}
		for (const beat of beats) if (watch.t < beat.at && t >= beat.at) this.dig(one, beat, wall)
		watch.t = larger(watch.t, t)
	}
	private dig(one: Standing, beat: Beat, wall: number) {
		const feet =
			beat.limb === 'fore' ? [one.body.rig.arms[1].hand] : [one.body.rig.legs[0].toe, one.body.rig.legs[1].toe]
		for (const foot of feet) {
			this.lay(one, shiftOf(one, this.from).add(foot.at), TRACKS.rake[beat.limb], wall)
		}
	}

	private lay(one: Standing, at: Vec, drag: number, wall: number) {
		Option.map(ROSTER[one.body.kind.name].track, sole => {
			const track = this.prints.next()
			track.ahead.put(Math.sin(one.body.yaw), 0, Math.cos(one.body.yaw))
			track.at.put(at.x, this.kit.floor.height(at.x, at.z, one.at.y), at.z)
			const ahead = this.kit.floor.lay(track, SLOPE, 0, 0).y
			const aside = this.kit.floor.lay(track, 0, SLOPE, 0).y
			track.rise = {ahead: (ahead - track.at.y) / SLOPE, aside: (aside - track.at.y) / SLOPE}
			track.start = wall
			track.drag = drag
			track.seed = grain(0.73, this.prints.count)
			track.sole = sole
		})
	}

	draw(frame: Picture) {
		for (const track of this.prints.all) {
			const share = (frame.wall - track.start) / TRACKS.lasts
			if (share < 1 && track.at.distance(this.kit.pen.eye) < TRACKS.far) this.print(track, share)
		}
	}
	private print(track: Track, share: number) {
		this.kit.pen.choose(ink(MARK.brush, DYE.ink), track.seed, TRACKS.lift)
		this.kit.pen.fade(within(TRACKS.wear, share * share))
		// Dragged, only the claws reach the ground. A boot leaves its ball and its heel, and the wind closes both.
		const left = 1 - 0.7 * share
		if (track.drag === 1 && track.sole.claws === 0) {
			this.stroke(track, {aside: 0, from: -track.sole.long * 0.25, to: track.sole.long, width: track.sole.wide * left})
			this.stroke(track, {
				aside: 0,
				from: -track.sole.long,
				to: -track.sole.long * 0.45,
				width: track.sole.wide * 0.8 * left
			})
		} else if (track.drag === 1) {
			this.stroke(track, {aside: 0, from: -track.sole.long, to: track.sole.long, width: track.sole.wide * left})
		}
		const claw = TRACKS.claw
		forRange(0, track.sole.claws, nth => {
			const aside = (nth - Number.decrement(track.sole.claws) / 2) * claw.apart
			const from = track.drag === 1 ? track.sole.long * 1.15 : track.sole.long
			this.stroke(track, {aside, from, to: from + claw.long * track.drag, width: claw.width * left})
		})
	}
	private stroke(
		track: Track,
		line: {readonly aside: number; readonly from: number; readonly to: number; readonly width: number}
	) {
		this.kit.pen.lie()
		this.kit.pen.strip(5, (point, u) => {
			const ahead = lerp(line.from, line.to, u)
			// Claws spread as they go.
			const aside = line.aside * (1 + 0.5 * u)
			point.put(
				track.at.x + track.ahead.x * ahead + track.ahead.z * aside,
				track.at.y + TRACKS.up + track.rise.ahead * ahead + track.rise.aside * aside,
				track.at.z + track.ahead.z * ahead - track.ahead.x * aside
			)
			point.setTip(line.width * Math.sin(Math.PI * lerp(0.14, 0.9, u)) ** 0.6)
		})
	}
}
