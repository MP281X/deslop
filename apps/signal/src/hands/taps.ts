// A finger on what the hook would take, on its button or on an enemy. Held there it throws the hook, tapped on an enemy it
// locks on: one finger may still do either until it is lifted, moves away or was held for long enough.
import {Option} from 'effect'

import {feel} from './feel.ts'
import type {Landing, Point} from './finger.ts'
import {GrabHit} from './grab.ts'
import type {Grab} from './grab.ts'
import {Press} from './presses.ts'
import type {Change, Ending} from './presses.ts'

type Lifted = Point & {readonly id: number}

function stays(from: Landing, to: Lifted) {
	return Math.hypot(to.x - from.x, to.y - from.y) <= feel.hook.slop
}

export class Taps {
	private readonly grab: Grab
	private grip = Option.none<Landing & {readonly on: number; readonly throws: boolean}>()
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
		if (hit !== GrabHit.None) this.grip = Option.some({...finger, on: hit, throws: false})
		if (hit !== GrabHit.Button && Option.isNone(this.enemy)) {
			this.enemy = Option.map(enemy(), slot => ({...finger, slot}))
		}
	}

	move(to: Lifted) {
		if (Option.exists(this.grip, grip => grip.id === to.id && !grip.throws && !stays(grip, to))) {
			this.grip = Option.none()
			this.grab.leave()
		}
		this.enemy = Option.filter(this.enemy, enemy => enemy.id !== to.id || stays(enemy, to))
	}

	lift(to: Lifted, ending: typeof Ending.Type) {
		const grip = Option.getOrUndefined(this.grip)
		if (grip?.id === to.id) {
			this.grip = Option.none()
			const long = grip.on === GrabHit.Button || to.at - grip.at >= feel.hook.held.target
			if (!grip.throws && long && ending === 'released' && stays(grip, to)) this.throw(to.at)
			this.on({at: to.at, hold: ending, press: Press.Hook})
		}
		const enemy = Option.getOrUndefined(this.enemy)
		if (enemy?.id === to.id) {
			this.enemy = Option.none()
			if (ending === 'released' && stays(enemy, to) && to.at - enemy.at < feel.hook.held.target) this.pick(enemy.slot)
		}
	}

	// Once a picture.
	tick(at: number) {
		this.grip = Option.map(this.grip, grip => {
			const held = grip.on === GrabHit.Target ? feel.hook.held.target : feel.hook.held.button
			if (grip.throws || at - grip.at < held) return grip
			this.enemy = Option.filter(this.enemy, enemy => enemy.id !== grip.id)
			this.throw(at)
			return {...grip, throws: true}
		})
	}

	private throw(at: number) {
		this.on({at, hold: 'pressed', press: Press.Hook})
	}

	release() {
		this.grip = Option.none()
		this.enemy = Option.none()
		this.grab.clear()
	}
}
