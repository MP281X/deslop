import {Array, Effect, Option, Predicate, Result} from 'effect'

import type {Controls} from './controls.ts'
import {feel} from './feel.ts'
import {Press} from './presses.ts'
import type {Ending, Hold} from './presses.ts'
import {coalesced} from './waiting.ts'

const BUTTONS = [
	{mask: 1, press: Press.Cut},
	{mask: 2, press: Press.Parry},
	{mask: 4, press: Press.Lock}
] as const

class PointerLockError {
	readonly _tag = 'PointerLockError'
	readonly cause: unknown
	constructor(options: {readonly cause: unknown}) {
		this.cause = options.cause
	}
}

function holds(buttons: number, mask: number) {
	return Math.floor(buttons / mask) % 2 === 1
}

// What changed between two sets of buttons, and how those that are up again ended.
export function clicks(was: number, now: number, ending: typeof Ending.Type) {
	return Array.filterMap(BUTTONS, one => {
		const pressed = holds(now, one.mask)
		const hold: typeof Hold.Type = pressed ? 'pressed' : ending
		return pressed === holds(was, one.mask)
			? Result.failVoid
			: Result.succeed({flick: Option.none<number>(), hold, press: one.press})
	})
}

export class Mouse {
	private buttons = 0
	private readonly canvas: HTMLCanvasElement
	private readonly controls: Controls
	private readonly run: (effect: Effect.Effect<void>) => void

	constructor(options: {
		readonly canvas: HTMLCanvasElement
		readonly controls: Controls
		readonly run: (effect: Effect.Effect<void>) => void
	}) {
		this.canvas = options.canvas
		this.controls = options.controls
		this.run = options.run
	}

	private get locked() {
		return document.pointerLockElement === this.canvas
	}

	lock() {
		if (this.locked || !Predicate.hasProperty(this.canvas, 'requestPointerLock')) return
		this.run(
			Effect.ignore(
				Effect.tryPromise({catch: cause => new PointerLockError({cause}), try: () => this.canvas.requestPointerLock()}),
				{log: 'Debug', message: 'The mouse stays free'}
			)
		)
	}

	press(buttons: number, at: number, ending: typeof Ending.Type) {
		for (const one of clicks(this.buttons, buttons, ending)) this.controls.change({...one, at})
		this.buttons = buttons
	}

	move(event: PointerEvent, options: {readonly turns: boolean}) {
		// Only the first button sends pointerdown and the last sends pointerup: holding strike and tapping parry comes here.
		if (this.buttons !== 0) this.press(event.buttons, event.timeStamp, 'released')
		if (!options.turns || !this.locked) return
		// Leave out a jump of the pointer, not the other points of this picture.
		const points = coalesced(event)
		for (const point of Array.isArrayNonEmpty(points) ? points : [event]) {
			if (Math.hypot(point.movementX, point.movementY) <= feel.mouse.warp) {
				this.controls.turn(point.movementX, point.movementY)
			}
		}
	}

	release() {
		this.buttons = 0
	}
}
