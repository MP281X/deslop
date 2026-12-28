// Fingers, mouse, keys and a controller, as they come from the page.
import {Array, Effect, HashMap, MutableHashSet, Number, Option, Predicate, Struct, pipe} from 'effect'

import {Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import type {Dot} from './strokes.ts'
import type {Touch} from './touch.ts'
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

export const Press = {Cut: 0, Dodge: 1, Hook: 2, Parry: 3} as const

// A B X Y, then the shoulders and the triggers.
const PAD = [Press.Parry, Press.Dodge, Press.Cut, Press.Parry, Press.Parry, Press.Cut, Press.Dodge, Press.Cut] as const

const KEYS = HashMap.make(
	['KeyJ', Press.Cut],
	['KeyK', Press.Parry],
	['KeyL', Press.Dodge],
	['Space', Press.Dodge],
	['KeyE', Press.Hook]
)
const WALK = HashMap.make(
	['KeyW', {x: 0, y: 1}],
	['ArrowUp', {x: 0, y: 1}],
	['KeyA', {x: -1, y: 0}],
	['ArrowLeft', {x: -1, y: 0}],
	['KeyS', {x: 0, y: -1}],
	['ArrowDown', {x: 0, y: -1}],
	['KeyD', {x: 1, y: 0}],
	['ArrowRight', {x: 1, y: 0}]
)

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
	quiet = false
	// Points the mouse or a controller turned the view by since it was last asked.
	private turned = {x: 0, y: 0}
	private readonly canvas: HTMLCanvasElement
	private readonly keys = MutableHashSet.empty<string>()
	// How a controller's left stick leans.
	private lean = {x: 0, y: 0}
	// When the page last had no finger on it.
	private lifted = Option.none<number>()
	private readonly on: PressListener
	private pads = 0
	private pressed: readonly boolean[] = Array.replicate(false, PAD.length)
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly takes: (at: Dot) => boolean
	private taken = Option.none<Landing>()
	private readonly touch: Touch

	constructor(options: {
		readonly canvas: HTMLCanvasElement
		readonly on: PressListener
		readonly run: (effect: Effect.Effect<void>) => void
		readonly signal: AbortSignal
		// A finger that lands there belongs to the hook.
		readonly takes: (at: Dot) => boolean
		readonly touch: Touch
	}) {
		this.canvas = options.canvas
		this.on = options.on
		this.run = options.run
		this.takes = options.takes
		this.touch = options.touch
		const quick = {passive: false, signal: options.signal}
		const sources = document.getElementById('sources')
		if (Predicate.isNotNull(sources)) this.menu(sources, options.signal)
		options.canvas.addEventListener(
			'pointerdown',
			event => {
				this.land(event)
			},
			quick
		)
		options.canvas.addEventListener(
			'pointermove',
			event => {
				this.move(event)
			},
			quick
		)
		options.canvas.addEventListener(
			'pointerup',
			event => {
				this.lift(event, {lost: false})
			},
			quick
		)
		options.canvas.addEventListener(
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
			'gamepadconnected',
			() => {
				this.pads = Number.increment(this.pads)
			},
			quick
		)
		addEventListener(
			'gamepaddisconnected',
			() => {
				this.pads = Number.decrement(this.pads)
			},
			quick
		)
	}

	// Preserve native clicks on the credits button, but let a swipe starting there turn the view.
	private menu(button: HTMLElement, signal: AbortSignal) {
		const gesture = {drag: false, id: -1, x: 0, y: 0}
		button.addEventListener(
			'pointerdown',
			event => {
				gesture.drag = false
				gesture.id = event.pointerId
				gesture.x = event.clientX
				gesture.y = event.clientY
				if (event.pointerType !== 'mouse') {
					button.setPointerCapture(event.pointerId)
					this.touch.down({at: event.timeStamp, id: event.pointerId, still: false, x: event.clientX, y: event.clientY})
				}
			},
			{signal}
		)
		button.addEventListener(
			'pointermove',
			event => {
				if (event.pointerType === 'mouse' || event.pointerId !== gesture.id) return
				if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 7) gesture.drag = true
				if (gesture.drag) this.move(event)
			},
			{signal}
		)
		for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
			button.addEventListener(
				name,
				event => {
					if (event.pointerId !== gesture.id || event.pointerType === 'mouse') return
					gesture.id = -1
					this.lift(event, {lost: !gesture.drag || name !== 'pointerup'})
				},
				{signal}
			)
		}
		button.addEventListener(
			'click',
			event => {
				if (gesture.drag && event.detail > 0) event.preventDefault()
			},
			{signal}
		)
	}

	adopt(waiting: Waiting) {
		for (const finger of waiting()) {
			if (Option.isNone(this.touch.find(finger.down.pointerId))) this.land(finger.down)
			if (finger.latest !== finger.down) this.move(finger.latest)
		}
	}
	private land(event: PointerEvent) {
		event.preventDefault()
		if (event.pointerType === 'mouse') {
			this.quiet = true
			this.on(event.button === 2 ? Press.Parry : Press.Cut, {at: event.timeStamp, down: true})
			if (document.pointerLockElement !== this.canvas) {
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
		this.quiet = false
		this.canvas.setPointerCapture(event.pointerId)
		const at = {x: event.clientX, y: event.clientY}
		if (Option.isNone(this.taken) && this.takes(at)) {
			this.taken = Option.some({...at, at: event.timeStamp, id: event.pointerId, still: false})
			return
		}
		this.touch.down({...at, at: event.timeStamp, id: event.pointerId, still: false})
	}

	private move(event: PointerEvent) {
		if (event.pointerType === 'mouse') {
			if (document.pointerLockElement === this.canvas) this.turn(event.movementX, event.movementY)
			return
		}
		// The points between two pictures tell a stroke's speed; the stick asks only where the thumb is.
		const walks = Option.exists(this.touch.find(event.pointerId), finger => finger.phase === Phase.Stick)
		for (const one of [...Array.dropRight(walks ? [] : event.getCoalescedEvents(), 1), event]) {
			const mark = Option.getOrUndefined(this.taken)
			if (mark?.id === one.pointerId && Math.hypot(one.clientX - mark.x, one.clientY - mark.y) > 7) {
				this.taken = Option.none()
				this.touch.down(mark)
			}
			this.touch.move({at: one.timeStamp, id: event.pointerId, x: one.clientX, y: one.clientY})
		}
	}

	private lift(event: PointerEvent, options: {readonly lost: boolean}) {
		if (event.pointerType === 'mouse') {
			if (!options.lost) this.on(event.button === 2 ? Press.Parry : Press.Cut, {at: event.timeStamp, down: false})
			return
		}
		const mark = Option.getOrUndefined(this.taken)
		if (mark?.id === event.pointerId) {
			this.taken = Option.none()
			if (!options.lost && Math.hypot(event.clientX - mark.x, event.clientY - mark.y) <= 7) {
				this.on(Press.Hook, {at: event.timeStamp, down: true})
				this.on(Press.Hook, {at: event.timeStamp, down: false})
			}
			return
		}
		this.touch.up({at: event.timeStamp, id: event.pointerId, x: event.clientX, y: event.clientY}, options)
	}

	private key(event: KeyboardEvent) {
		if (event.metaKey || event.ctrlKey) return
		const press = HashMap.get(KEYS, event.code)
		if (Option.isNone(press) && !HashMap.has(WALK, event.code) && event.code !== 'ShiftLeft') return
		event.preventDefault()
		if (event.repeat) return
		this.quiet = true
		const down = event.type === 'keydown'
		if (down) MutableHashSet.add(this.keys, event.code)
		else MutableHashSet.remove(this.keys, event.code)
		Option.map(press, name => {
			this.on(name, {at: event.timeStamp, down})
		})
	}

	// The page is no longer in front: nothing is held.
	private leave() {
		const at = performance.now()
		MutableHashSet.clear(this.keys)
		this.taken = Option.none()
		this.touch.clear(at)
		for (const name of [Press.Cut, Press.Parry, Press.Hook]) this.on(name, {at, down: false})
	}

	private turn(x: number, y: number) {
		this.turned = {x: this.turned.x + x, y: this.turned.y + y}
	}

	// Points the view is to be turned by since it was last asked.
	look() {
		const turned = this.turned
		this.turned = {x: 0, y: 0}
		return {
			turning: this.touch.view.turning || turned.x !== 0 || turned.y !== 0,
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
		this.touch.tick(at)
		this.lean = this.pads > 0 ? this.pad(at, ms) : {x: 0, y: 0}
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
			const share = (MutableHashSet.has(this.keys, 'ShiftLeft') ? 0.4 : 1) / Math.hypot(x, y)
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
					if (far > DEAD) this.turn(x * far * ms * 1.2, y * far * ms * 1.2)
					this.buttons(pad, at)
					const lean = Math.hypot(atNum(pad.axes, 0), atNum(pad.axes, 1))
					const share = lean > DEAD ? smaller(1, (lean - DEAD) / 0.78) / lean : 0
					return {x: atNum(pad.axes, 0) * share, y: -atNum(pad.axes, 1) * share}
				}
			})
		)
	}

	private buttons(pad: Gamepad, at: number) {
		const down = Array.map(PAD, (_, nth) => {
			const button = pad.buttons[nth]
			return button?.pressed === true || (button?.value ?? 0) > 0.35
		})
		Array.forEach(down, (is, nth) => {
			if (is !== this.pressed[nth]) {
				this.quiet = true
				this.on(PAD[nth] ?? Press.Cut, {at, down: is})
			}
		})
		this.pressed = down
	}
}
