// A finger on what the hook would take, on its button or on an enemy. Held there it throws the hook, tapped on an enemy it
// locks on: one finger may still do either until it is lifted, moves away or was held for long enough. The button keeps its
// thumb wherever it slides.
import {Array, Option, Predicate, pipe} from 'effect'

import {feel} from './feel.ts'
import type {Landing, Point} from './finger.ts'
import {GrabHit} from './grab.ts'
import type {Grab} from './grab.ts'
import {Press} from './presses.ts'
import type {Change, Ending} from './presses.ts'

export type Tip = Point & {readonly id: number}
type Grip = Landing & {readonly on: number; readonly throws: boolean}

function stays(from: Landing, to: Tip) {
	return Math.hypot(to.x - from.x, to.y - from.y) <= feel.hook.slop
}

// Where the thumb on the rope flicks as it lifts: radians right of up, nothing if it only lets go.
function flicked(points: readonly Tip[], to: Tip) {
	const from = pipe(
		points,
		Array.findFirst(one => to.at - one.at <= feel.hook.flick.within),
		Option.getOrElse(() => to)
	)
	const far = Math.hypot(to.x - from.x, to.y - from.y)
	return far >= feel.hook.flick.far && to.y - from.y < far * 0.5
		? Option.some(Math.atan2(to.x - from.x, from.y - to.y))
		: Option.none<number>()
}

export class Taps {
	private points: readonly Tip[] = []
	private readonly grab: Grab
	private grip = Option.none<Grip>()
	private enemy = Option.none<Landing & {readonly slot: number}>()
	private readonly on: (change: Change) => void
	private readonly pick: (slot: number) => void

	constructor(options: {
		readonly grab: Grab
		readonly on: (change: Change) => void
		readonly pick: (slot: number) => void
	}) {
		this.grab = options.grab
		this.on = options.on
		this.pick = options.pick
	}

	// `enemy` is who stands under it, asked only where nothing else takes the finger.
	land(finger: Landing, enemy: () => Option.Option<number>) {
		const hit = Option.isNone(this.grip) ? this.grab.touch(finger) : GrabHit.None
		if (hit !== GrabHit.None) {
			this.grip = Option.some({...finger, on: hit, throws: false})
			this.points = [finger]
		}
		if (hit !== GrabHit.Button && Option.isNone(this.enemy)) {
			this.enemy = Option.map(enemy(), slot => ({...finger, slot}))
		}
	}

	move(to: Tip) {
		if (Option.exists(this.grip, grip => grip.id === to.id)) {
			this.points = [...Array.filter(this.points, one => to.at - one.at <= feel.hook.flick.within), to]
		}
		if (
			Option.exists(
				this.grip,
				grip => grip.id === to.id && grip.on === GrabHit.Target && !grip.throws && !stays(grip, to)
			)
		) {
			this.grip = Option.none()
			this.grab.leave()
		}
		this.enemy = Option.filter(this.enemy, enemy => enemy.id !== to.id || stays(enemy, to))
	}

	lift(to: Tip, ending: typeof Ending.Type) {
		const grip = Option.getOrUndefined(this.grip)
		if (grip?.id === to.id) this.letGo(grip, to, ending)
		const enemy = Option.getOrUndefined(this.enemy)
		if (enemy?.id !== to.id) return
		this.enemy = Option.none()
		if (ending === 'released' && stays(enemy, to) && to.at - enemy.at < feel.hook.held.target) this.pick(enemy.slot)
	}

	private letGo(grip: Grip, to: Tip, ending: typeof Ending.Type) {
		this.grip = Option.none()
		const flick = ending === 'released' ? flicked(this.points, to) : Option.none<number>()
		const long = grip.on === GrabHit.Button || (to.at - grip.at >= feel.hook.held.target && stays(grip, to))
		if (!grip.throws && long && ending === 'released' && Option.isNone(flick)) this.throw(to.at)
		this.on({at: to.at, flick, hold: ending, press: Press.Hook})
	}

	// Once a picture. `down` tells whether a finger is still on the glass: one whose end was lost throws nothing.
	tick(at: number, down: (id: number) => boolean) {
		const grip = Option.getOrUndefined(this.grip)
		if (Predicate.isNotUndefined(grip) && !down(grip.id)) this.letGo(grip, {...grip, at}, 'taken')
		this.enemy = Option.filter(this.enemy, enemy => down(enemy.id))
		this.grip = Option.map(this.grip, one => {
			const held = one.on === GrabHit.Target ? feel.hook.held.target : feel.hook.held.button
			const last = Option.getOrElse(Array.last(this.points), () => one)
			// On its way to a flick it throws nothing yet. One that goes on longer only slides.
			const flicks = at - one.at < held + feel.hook.flick.within && Option.isSome(flicked(this.points, {...last, at}))
			if (one.throws || at - one.at < held || flicks) return one
			this.enemy = Option.filter(this.enemy, enemy => enemy.id !== one.id)
			this.throw(at)
			return {...one, throws: true}
		})
	}

	private throw(at: number) {
		this.on({at, flick: Option.none(), hold: 'pressed', press: Press.Hook})
	}

	release() {
		this.grip = Option.none()
		this.enemy = Option.none()
		this.grab.clear()
	}
}
