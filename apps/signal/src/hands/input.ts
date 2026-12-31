// The page's events, each handed to the device it came from.
import type {Effect} from 'effect'
import {Array, Option} from 'effect'

import {Controls} from './controls.ts'
import {Phase} from './finger.ts'
import type {Grab} from './grab.ts'
import {Keyboard, waits} from './keyboard.ts'
import {Mouse} from './mouse.ts'
import {Pad} from './pad.ts'
import type {Change, Ending} from './presses.ts'
import type {Dot} from './strokes.ts'
import {Taps} from './taps.ts'
import type {Touch} from './touch.ts'
import {capture, coalesced, shortcut} from './waiting.ts'
import type {Waiting} from './waiting.ts'

import {hand} from '#menu/settings.ts'

// Nothing the system makes of a touch is meant.
const REFUSED = [
	'touchstart',
	'touchmove',
	'touchend',
	'gesturestart',
	'gesturechange',
	'contextmenu',
	'dblclick',
	'selectstart'
] as const

type Heard = DocumentEventMap & HTMLElementEventMap & WindowEventMap

function hearing(options: AddEventListenerOptions) {
	return function hear<K extends keyof Heard>(
		target: {
			readonly addEventListener: (name: K, listener: (event: Heard[K]) => void, how: AddEventListenerOptions) => void
		},
		names: readonly K[],
		listener: (event: Heard[K]) => void
	) {
		for (const name of names) target.addEventListener(name, listener, options)
	}
}

export class Input {
	readonly controls: Controls
	readonly mouse: Mouse
	private readonly canvas: HTMLCanvasElement
	private focus = true
	private readonly keyboard: Keyboard
	private readonly pad: Pad
	private readonly pickEnemy: (at: Dot) => Option.Option<number>
	private readonly taps: Taps
	private readonly touch: Touch

	constructor(options: {
		readonly canvas: HTMLCanvasElement
		readonly grab: Grab
		readonly on: (change: Change) => void
		readonly pickEnemy: (at: Dot) => Option.Option<number>
		readonly run: (effect: Effect.Effect<void>) => void
		readonly signal: AbortSignal
		readonly touch: Touch
	}) {
		this.canvas = options.canvas
		this.pickEnemy = options.pickEnemy
		this.touch = options.touch
		this.controls = new Controls(options.touch, options.on)
		this.keyboard = new Keyboard(this.controls)
		this.mouse = new Mouse({canvas: options.canvas, controls: this.controls, run: options.run})
		this.pad = new Pad(this.controls)
		this.taps = new Taps({
			grab: options.grab,
			on: options.on,
			pick: slot => {
				this.controls.pick(slot)
			}
		})
		const quick = {capture: true, passive: false, signal: options.signal}
		this.hearPointers(quick)
		this.hearKeys(quick)
		this.hearPage(quick)
	}

	private hearPointers(quick: AddEventListenerOptions) {
		const hear = hearing(quick)
		hear(this.canvas, ['pointerdown'], event => {
			this.land(event)
		})
		hear(window, ['pointermove'], event => {
			this.move(event)
		})
		hear(window, ['pointerup'], event => {
			this.lift(event, 'released')
		})
		hear(window, ['pointercancel'], event => {
			this.lift(event, 'taken')
		})
		hear(this.canvas, ['lostpointercapture'], event => {
			this.lift(event, 'taken')
		})
		hear(window, ['touchend', 'touchcancel'], event => {
			if (Array.isReadonlyArrayEmpty(Array.fromIterable(event.touches))) this.touch.empty(event.timeStamp)
		})
		for (const name of REFUSED) {
			this.canvas.addEventListener(
				name,
				event => {
					event.preventDefault()
				},
				quick
			)
		}
	}

	private hearKeys(quick: AddEventListenerOptions) {
		const hear = hearing(quick)
		hear(window, ['keydown', 'keyup'], event => {
			if (!hand.atlas || event.type === 'keyup') this.key(event)
		})
		hear(this.canvas, ['wheel'], event => {
			if (hand.open || event.deltaY === 0) return
			event.preventDefault()
			this.controls.wheel(Math.sign(event.deltaY))
			this.controls.device = 'keys'
		})
	}

	// Whatever takes the page away takes all that is held with it.
	private hearPage(quick: AddEventListenerOptions) {
		const hear = hearing(quick)
		hear(window, ['focus'], () => {
			this.focus = true
		})
		hear(window, ['blur', 'pagehide'], () => {
			this.focus = false
			this.release()
		})
		hear(document, ['visibilitychange'], () => {
			this.focus = !document.hidden && document.hasFocus()
			if (!this.focus) this.release()
		})
		hear(document, ['pointerlockchange'], () => {
			if (!hand.atlas && document.pointerLockElement !== this.canvas) this.release()
		})
		hear(window, ['gamepaddisconnected'], () => {
			this.pad.drop(performance.now())
		})
	}

	adopt(waiting: Waiting) {
		const pending = waiting()
		// Shift last: it dashes the way he already walks.
		for (const key of [
			...Array.filter(pending.keys, waits),
			...Array.filter(pending.keys, one => one.key === 'Shift')
		]) {
			this.key(key)
		}
		for (const finger of pending.fingers) {
			if (Option.isNone(this.touch.find(finger.down.pointerId))) this.land(finger.down)
			if (finger.latest !== finger.down) this.move(finger.latest)
		}
	}

	private key(event: KeyboardEvent) {
		if (shortcut(event)) {
			this.release()
			return
		}
		// Opening the menu already released every held control. Its keyups
		// must not switch devices, toggle sprint or eat a button's Space.
		const presses = event.code === 'Space' && event.target instanceof HTMLButtonElement && event.type === 'keydown'
		if (!hand.open && !presses) this.keyboard.key(event)
	}

	private land(event: PointerEvent) {
		event.preventDefault()
		if (hand.open || hand.atlas) return
		if (event.pointerType === 'mouse') {
			this.controls.device = 'keys'
			this.focus = true
			this.keyboard.modifier(event)
			this.mouse.press(event.buttons, event.timeStamp, 'released')
			this.mouse.lock()
			return
		}
		this.controls.device = 'touch'
		this.controls.runsOn = false
		if (!capture(this.canvas, event.pointerId)) return
		const finger = {at: event.timeStamp, id: event.pointerId, still: false, x: event.clientX, y: event.clientY}
		this.taps.land(finger, () => (this.touch.isView(finger) ? this.pickEnemy(finger) : Option.none()))
		this.touch.down(finger)
	}

	private move(event: PointerEvent) {
		if (event.pointerType === 'mouse') {
			this.keyboard.modifier(event)
			this.mouse.move(event, {turns: !hand.open})
			return
		}
		Option.map(this.touch.find(event.pointerId), held => {
			// The points between two pictures tell a stroke's speed; the stick asks only where the thumb is.
			const between = held.phase === Phase.Stick ? [] : coalesced(event)
			for (const one of [...Array.dropRight(between, 1), event]) {
				const point = {at: one.timeStamp, id: event.pointerId, x: one.clientX, y: one.clientY}
				this.taps.move(point)
				this.touch.move(point)
			}
		})
	}

	private lift(event: PointerEvent, ending: typeof Ending.Type) {
		if (event.pointerType === 'mouse') {
			this.mouse.press(0, event.timeStamp, ending)
			return
		}
		const point = {at: event.timeStamp, id: event.pointerId, x: event.clientX, y: event.clientY}
		this.taps.lift(point, ending)
		this.touch.up(point, ending)
	}

	// Once a picture.
	tick(at: number, ms: number) {
		this.touch.tick(at)
		this.taps.tick(at, id => Option.isSome(this.touch.find(id)))
		// The map does not hear a controller let go: what it holds is called off as the map opens.
		if (hand.atlas && this.pad.holds) this.pad.drop(at)
		if (this.focus && !hand.open && !hand.atlas) this.pad.tick(at, ms)
		else this.controls.pad = {x: 0, y: 0}
		this.controls.tick(ms)
	}

	release() {
		const at = performance.now()
		this.pad.release()
		this.keyboard.release()
		this.mouse.release()
		this.controls.release(at)
		this.taps.release()
		this.touch.clear(at)
	}
}
