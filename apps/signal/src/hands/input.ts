// Fingers, mouse, keys and a controller, as they come from the page.
import {Array, Effect, HashMap, MutableHashSet, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import type {Grab} from './grab.ts'
import type {Touch} from './touch.ts'
import {capture} from './waiting.ts'
import type {Waiting} from './waiting.ts'

import {atNum, clamp, smaller} from '#rules/math.ts'

const DEAD = 0.17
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

export const Device = Schema.Literals(['keys', 'pad', 'touch'])
export const Press = {Cut: 0, Dodge: 1, Hook: 2, Jump: 4, Load: 5, Lock: 6, Parry: 3} as const
const PAD = [Press.Jump, Press.Dodge, Press.Cut, Press.Load, Press.Parry, Press.Hook, Press.Lock] as const
const KEYS = HashMap.make(['KeyQ', Press.Lock], ['ShiftLeft', Press.Dodge], ['Space', Press.Jump], ['KeyE', Press.Hook])
const WALK = HashMap.make(
	['KeyW', {x: 0, y: 1}],
	['KeyA', {x: -1, y: 0}],
	['KeyS', {x: 0, y: -1}],
	['KeyD', {x: 1, y: 0}]
)
const MOUSE = [
	{mask: 1, press: Press.Cut},
	{mask: 2, press: Press.Parry},
	{mask: 4, press: Press.Lock}
] as const
export type PressListener = (press: number, how: {readonly at: number; readonly down: boolean}) => void

class PointerLockError {
	readonly _tag = 'PointerLockError'
	readonly cause: unknown
	constructor(options: {readonly cause: unknown}) {
		this.cause = options.cause
	}
}

export class Input {
	// Keys or a controller, no thumbs.
	device: typeof Device.Type = matchMedia('(pointer: fine)').matches ? 'keys' : 'touch'
	get quiet() {
		return this.device !== 'touch'
	}
	private wheel = 0
	private toggle = false
	private clicked = 0
	private readonly active = MutableHashSet.empty<number>()
	private focus = true
	// Points the mouse or a controller turned the view by since it was last asked.
	private turned = {x: 0, y: 0}
	private readonly canvas: HTMLCanvasElement
	private readonly keys = MutableHashSet.empty<string>()
	// How a controller's left stick leans.
	private lean = {x: 0, y: 0}
	// When the page last had no finger on it.
	private lifted = Option.none<number>()
	private readonly on: PressListener
	private walking = false
	private pressed: readonly boolean[] = Array.replicate(false, PAD.length)
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly grab: Grab
	private taken = Option.none<Landing>()
	private pulls = false
	private readonly touch: Touch

	constructor(options: {
		readonly canvas: HTMLCanvasElement
		readonly grab: Grab
		readonly on: PressListener
		readonly run: (effect: Effect.Effect<void>) => void
		readonly signal: AbortSignal
		readonly touch: Touch
	}) {
		this.canvas = options.canvas
		options.canvas.addEventListener(
			'wheel',
			event => {
				if (event.deltaY !== 0) {
					event.preventDefault()
					this.wheel = Math.sign(event.deltaY)
					this.device = 'keys'
				}
			},
			{passive: false, signal: options.signal}
		)
		addEventListener(
			'focus',
			() => {
				this.focus = true
			},
			{signal: options.signal}
		)
		this.on = options.on
		this.run = options.run
		this.grab = options.grab
		this.touch = options.touch
		const quick = {capture: true, passive: false, signal: options.signal}
		options.canvas.addEventListener(
			'pointerdown',
			event => {
				this.land(event)
			},
			quick
		)
		addEventListener(
			'pointermove',
			event => {
				this.move(event)
			},
			quick
		)
		addEventListener(
			'pointerup',
			event => {
				this.lift(event, {lost: false})
			},
			quick
		)
		addEventListener(
			'pointercancel',
			event => {
				this.lift(event, {lost: true})
			},
			quick
		)
		options.canvas.addEventListener(
			'lostpointercapture',
			event => {
				this.lift(event, {lost: true})
			},
			quick
		)
		for (const name of REFUSED) {
			options.canvas.addEventListener(
				name,
				event => {
					event.preventDefault()
				},
				quick
			)
		}
		for (const name of ['touchend', 'touchcancel'] as const) {
			addEventListener(
				name,
				event => {
					if (!Array.isArrayNonEmpty(Array.fromIterable(event.touches))) this.lifted = Option.some(event.timeStamp)
				},
				quick
			)
		}
		for (const name of ['keydown', 'keyup'] as const) {
			addEventListener(
				name,
				event => {
					this.key(event)
				},
				quick
			)
		}
		for (const name of ['blur', 'pagehide'] as const) {
			addEventListener(
				name,
				() => {
					this.leave()
				},
				quick
			)
		}
		document.addEventListener(
			'visibilitychange',
			() => {
				if (document.hidden) this.leave()
			},
			quick
		)
		addEventListener(
			'gamepaddisconnected',
			() => {
				this.releasePad(performance.now())
			},
			quick
		)
	}

	adopt(waiting: Waiting) {
		const pending = waiting()
		for (const key of pending.keys) if (HashMap.has(WALK, key.code)) this.key(key)
		for (const finger of pending.fingers) {
			if (Option.isNone(this.touch.find(finger.down.pointerId))) this.land(finger.down)
			if (finger.latest !== finger.down) this.move(finger.latest)
		}
	}
	private land(event: PointerEvent) {
		event.preventDefault()
		if (event.pointerType === 'mouse') {
			this.device = 'keys'
			this.focus = true
			this.mouse(event.buttons, event.timeStamp)
			if (document.pointerLockElement !== this.canvas && Predicate.hasProperty(this.canvas, 'requestPointerLock')) {
				this.run(
					Effect.ignore(
						Effect.tryPromise({
							catch: cause => new PointerLockError({cause}),
							try: () => this.canvas.requestPointerLock()
						}),
						{log: 'Debug', message: 'The mouse stays free'}
					)
				)
			}
			return
		}
		this.device = 'touch'
		if (!capture(this.canvas, event.pointerId)) return
		const at = {x: event.clientX, y: event.clientY}
		if (Option.isNone(this.taken) && this.grab.touch(at)) {
			this.taken = Option.some({...at, at: event.timeStamp, id: event.pointerId, still: false})
			this.pulls = false
		}
		this.touch.down({...at, at: event.timeStamp, id: event.pointerId, still: false})
	}

	// Only the first button sends pointerdown and the last sends pointerup.
	// Holding strike and tapping parry changes the buttons during pointermove.
	private mouse(buttons: number, at: number) {
		for (const button of MOUSE) {
			const down = Math.floor(buttons / button.mask) % 2 === 1
			if (down !== (Math.floor(this.clicked / button.mask) % 2 === 1)) this.button(button.press, at, {down})
		}
		this.clicked = buttons
	}
	private move(event: PointerEvent) {
		if (event.pointerType === 'mouse') {
			if (this.clicked !== 0 && this.clicked !== event.buttons) this.mouse(event.buttons, event.timeStamp)
			if (document.pointerLockElement === this.canvas) this.turn(event.movementX, event.movementY)
			return
		}
		// The points between two pictures tell a stroke's speed; the stick asks only where the thumb is.
		const held = Option.getOrUndefined(this.touch.find(event.pointerId))
		if (Predicate.isUndefined(held)) return
		const walks = held.phase === Phase.Stick
		for (const one of [...Array.dropRight(walks ? [] : event.getCoalescedEvents(), 1), event]) {
			const mark = Option.getOrUndefined(this.taken)
			if (!this.pulls && mark?.id === one.pointerId && Math.hypot(one.clientX - mark.x, one.clientY - mark.y) > 10) {
				this.taken = Option.none()
				this.grab.leave()
			}
			this.touch.move({at: one.timeStamp, id: event.pointerId, x: one.clientX, y: one.clientY})
		}
	}

	private lift(event: PointerEvent, options: {readonly lost: boolean}) {
		if (event.pointerType === 'mouse') {
			this.mouse(0, event.timeStamp)
			return
		}
		this.releaseGrip(event, options)
		this.touch.up({at: event.timeStamp, id: event.pointerId, x: event.clientX, y: event.clientY}, options)
	}

	private releaseGrip(event: PointerEvent, options: {readonly lost: boolean}) {
		const mark = Option.getOrUndefined(this.taken)
		if (mark?.id === event.pointerId) {
			this.taken = Option.none()
			const tap = !options.lost && Math.hypot(event.clientX - mark.x, event.clientY - mark.y) <= 10
			if (!this.pulls && tap) this.on(Press.Hook, {at: event.timeStamp, down: true})
			if (this.pulls || tap) this.on(Press.Hook, {at: event.timeStamp, down: false})
			else this.grab.leave()
		}
	}

	private key(event: KeyboardEvent) {
		if (
			event.type === 'keydown' &&
			(event.metaKey ||
				event.ctrlKey ||
				event.altKey ||
				(event.target instanceof HTMLElement && Predicate.isNotNull(event.target.closest('#sheet'))))
		) {
			return
		}
		const press = HashMap.get(KEYS, event.code)
		if (Option.isNone(press) && !HashMap.has(WALK, event.code) && event.code !== 'KeyC') return
		event.preventDefault()
		if (event.repeat && !HashMap.has(WALK, event.code)) return
		const down = event.type === 'keydown'
		if (down === MutableHashSet.has(this.keys, event.code)) return
		this.device = 'keys'
		if (down && event.code === 'KeyC') this.walking = !this.walking
		if (down) MutableHashSet.add(this.keys, event.code)
		else MutableHashSet.remove(this.keys, event.code)
		Option.map(press, name => {
			this.button(name, event.timeStamp, {down})
		})
	}
	private button(name: number, at: number, state: {readonly down: boolean}) {
		if (name === Press.Lock) {
			if (state.down) this.toggle = true
			return
		}
		if (state.down) MutableHashSet.add(this.active, name)
		else MutableHashSet.remove(this.active, name)
		this.on(name, {at, down: state.down})
	}

	// The page is no longer in front: nothing is held.
	private leave() {
		const at = performance.now()
		this.focus = false
		this.toggle = false
		this.wheel = 0
		this.turned = {x: 0, y: 0}
		MutableHashSet.clear(this.keys)
		this.clicked = 0
		this.pressed = Array.replicate(false, PAD.length)
		for (const name of this.active) this.on(name, {at, down: false})
		MutableHashSet.clear(this.active)
		this.taken = Option.none()
		this.grab.clear()
		this.touch.clear(at)
	}

	private turn(x: number, y: number) {
		this.turned = {x: this.turned.x + x, y: this.turned.y + y}
	}

	// Points the view is to be turned by since it was last asked.
	look() {
		const turned = this.turned
		this.turned = {x: 0, y: 0}
		const toggle = this.toggle
		const wheel = this.wheel
		this.toggle = false
		this.wheel = 0
		return {
			manual: this.quiet,
			toggle,
			turning: this.touch.view.turning || turned.x !== 0 || turned.y !== 0,
			wheel,
			x: this.touch.view.x + turned.x * 0.5,
			y: this.touch.view.y + turned.y * 0.5
		}
	}

	// Once a picture.
	tick(at: number, ms: number) {
		this.lifted = Option.filter(this.lifted, since => {
			if (at - since <= 40) return true
			this.touch.drop(since, at)
			return false
		})
		const mark = Option.getOrUndefined(this.taken)
		if (!this.pulls && Predicate.isNotUndefined(mark) && at - mark.at >= 90) {
			this.pulls = true
			this.on(Press.Hook, {at, down: true})
		}
		this.touch.tick(at)
		this.lean = this.focus && Predicate.hasProperty(navigator, 'getGamepads') ? this.pad(at, ms) : {x: 0, y: 0}
	}

	// Right and ahead, to 1.
	get stick() {
		const held = pipe(
			this.keys,
			Array.fromIterable,
			Array.flatMap(code => Option.toArray(HashMap.get(WALK, code)))
		)
		const x = clamp(Number.sumAll(Array.map(held, Struct.get('x'))), -1)
		const y = clamp(Number.sumAll(Array.map(held, Struct.get('y'))), -1)
		if (x !== 0 || y !== 0) {
			const share = (this.walking ? 0.4 : 1) / Math.hypot(x, y)
			return {x: x * share, y: y * share}
		}
		return this.lean.x !== 0 || this.lean.y !== 0 ? this.lean : {x: this.touch.stick.x, y: this.touch.stick.y}
	}

	private pad(at: number, ms: number) {
		return pipe(
			navigator.getGamepads(),
			Array.findFirst(pad => pad?.connected === true),
			Option.filter(Predicate.isNotNull),
			Option.match({
				onNone: () => ({x: 0, y: 0}),
				onSome: pad => {
					const x = atNum(pad.axes, 2)
					const y = atNum(pad.axes, 3)
					const far = Math.hypot(x, y)
					if (far > DEAD || Math.hypot(atNum(pad.axes, 0), atNum(pad.axes, 1)) > DEAD) this.device = 'pad'
					if (far > DEAD) this.turn(x * far * ms * 1.2, y * far * ms * 1.2)
					this.buttons(pad, at)
					const lean = Math.hypot(atNum(pad.axes, 0), atNum(pad.axes, 1))
					const share = lean > DEAD ? smaller(1, (lean - DEAD) / 0.78) / lean : 0
					return {x: atNum(pad.axes, 0) * share, y: -atNum(pad.axes, 1) * share}
				}
			})
		)
	}

	private releasePad(at: number) {
		Array.forEach(this.pressed, (was, i) => {
			if (was) this.button(PAD[i] ?? Press.Cut, at, {down: false})
		})
		this.pressed = Array.replicate(false, PAD.length)
	}
	private buttons(pad: Gamepad, at: number) {
		const down = Array.map(PAD, (_, nth) => {
			const button = pad.buttons[nth === 6 ? 11 : nth]
			return button?.pressed === true || (button?.value ?? 0) > 0.35
		})
		Array.forEach(down, (is, nth) => {
			if (is !== this.pressed[nth]) {
				this.device = 'pad'
				this.button(PAD[nth] ?? Press.Cut, at, {down: is})
			}
		})
		this.pressed = down
	}
}
