// Fingers, mouse, keys and a controller, as they come from the page.
import {Array, Effect, Function, HashMap, MutableHashSet, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {Press} from './asks.ts'
import {Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import {GrabHit} from './grab.ts'
import type {Grab} from './grab.ts'
import type {Touch} from './touch.ts'
import {capture, coalesced, shortcut} from './waiting.ts'
import type {Waiting} from './waiting.ts'

import {hand} from '#menu/settings.ts'
import {clamp, smaller} from '#rules/math.ts'
import {RUN} from '#rules/wire.ts'

// Do not let a resting controller take over from a keyboard or a thumb.
const DEAD = 0.28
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

// Milliseconds a touch hold takes to throw the hook from the button vs on a ring or enemy, and tap slop in points.
const HOOK_HOLD = {button: 90, slop: 10, target: 180} as const

export const Device = Schema.Literals(['keys', 'pad', 'touch'])
// Where each is on a controller, the last two under its sticks.
const PAD = [
	{at: 0, press: Press.Jump},
	{at: 1, press: Press.Dodge},
	{at: 2, press: Press.Cut},
	{at: 3, press: Press.Load},
	{at: 4, press: Press.Parry},
	{at: 5, press: Press.Hook},
	{at: 11, press: Press.Lock},
	{at: 10, press: Press.Run}
] as const
// Milliseconds within which Shift let go again was tapped to toggle sprint.
const TAP = 250
const KEYS = HashMap.make(['KeyQ', Press.Lock], ['KeyF', Press.Dodge], ['Space', Press.Jump], ['KeyE', Press.Hook])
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
// Lost: something else took the button, so what it began is called off, not let go.
export type PressListener = (
	press: number,
	how: {readonly at: number; readonly down: boolean; readonly lost: boolean}
) => void

function axisScale(distance: number) {
	return distance > DEAD ? smaller(1, (distance - DEAD) / (1 - DEAD)) / distance : 0
}

function pressedOn(pad: Gamepad) {
	return Array.map(PAD, one => {
		const button = pad.buttons[one.at]
		return button?.pressed === true || (button?.value ?? 0) > 0.35
	})
}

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
	// Shift, which every key and every move of the mouse tells anew: its release may be lost.
	private runs = false
	// Tapped, he runs on with nothing held: until he stands, strikes, is hit or it is tapped again.
	private runsOn = false
	private tapped = -Infinity
	private stood = 0
	private hurried = 0
	private toggle = false
	private pick = -1
	private clicked = 0
	private readonly active = MutableHashSet.empty<number>()
	private focus = true
	private centered = false
	// Points the mouse or a controller turned the view by since it was last asked.
	private turned = {x: 0, y: 0}
	private readonly canvas: HTMLCanvasElement
	private readonly keys = MutableHashSet.empty<string>()
	// How a controller's left stick leans.
	private lean = {x: 0, y: 0}
	// When the page last had no finger on it.
	private lifted = Option.none<number>()
	private readonly on: PressListener
	private readonly pickEnemy: (at: {readonly x: number; readonly y: number}) => Option.Option<number>
	private walking = false
	private pressed: readonly boolean[] = Array.replicate(false, PAD.length)
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly grab: Grab
	private taken = Option.none<Landing & {readonly mode: number}>()
	private lockTap = Option.none<Landing & {readonly slot: number}>()
	private pulls = false
	private readonly touch: Touch

	constructor(options: {
		readonly canvas: HTMLCanvasElement
		readonly grab: Grab
		readonly on: PressListener
		readonly pickEnemy: (at: {readonly x: number; readonly y: number}) => Option.Option<number>
		readonly run: (effect: Effect.Effect<void>) => void
		readonly signal: AbortSignal
		readonly touch: Touch
	}) {
		this.canvas = options.canvas
		options.canvas.addEventListener(
			'wheel',
			event => {
				if (!hand.open && event.deltaY !== 0) {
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
		this.pickEnemy = options.pickEnemy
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
					if (!hand.atlas || event.type === 'keyup') this.key(event)
				},
				quick
			)
		}
		for (const name of ['blur', 'pagehide'] as const) {
			addEventListener(
				name,
				() => {
					this.focus = false
					this.release()
				},
				quick
			)
		}
		document.addEventListener(
			'visibilitychange',
			() => {
				this.focus = !document.hidden && document.hasFocus()
				if (!this.focus) this.release()
			},
			quick
		)
		document.addEventListener(
			'pointerlockchange',
			() => {
				if (!hand.atlas && document.pointerLockElement !== this.canvas) this.release()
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
		for (const key of pending.keys) if (HashMap.has(WALK, key.code) || key.code === 'Space') this.key(key)
		this.runs = Array.some(pending.keys, key => key.key === 'Shift')
		for (const finger of pending.fingers) {
			if (Option.isNone(this.touch.find(finger.down.pointerId))) this.land(finger.down)
			if (finger.latest !== finger.down) this.move(finger.latest)
		}
	}
	lockMouse() {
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
	}
	private land(event: PointerEvent) {
		event.preventDefault()
		if (hand.open || hand.atlas) return
		if (event.pointerType === 'mouse') {
			this.device = 'keys'
			this.focus = true
			this.runs = event.shiftKey
			this.mouse(event.buttons, event.timeStamp)
			this.lockMouse()
			return
		}
		this.device = 'touch'
		this.runsOn = false
		if (!capture(this.canvas, event.pointerId)) return
		const at = {x: event.clientX, y: event.clientY}
		const hit = Option.isNone(this.taken) ? this.grab.touch(at) : GrabHit.None
		if (hit !== GrabHit.None) {
			this.taken = Option.some({...at, at: event.timeStamp, id: event.pointerId, mode: hit, still: false})
			this.pulls = false
		}
		if (hit !== GrabHit.Button && Option.isNone(this.lockTap) && this.touch.isView(at)) {
			Option.map(this.pickEnemy(at), slot => {
				this.lockTap = Option.some({...at, at: event.timeStamp, id: event.pointerId, slot, still: false})
			})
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
			this.runs = event.shiftKey
			if (this.clicked !== 0 && this.clicked !== event.buttons) this.mouse(event.buttons, event.timeStamp)
			if (document.pointerLockElement === this.canvas && !hand.open) this.mouseTurn(event)
			return
		}
		// The points between two pictures tell a stroke's speed; the stick asks only where the thumb is.
		const held = Option.getOrUndefined(this.touch.find(event.pointerId))
		if (Predicate.isUndefined(held)) return
		const walks = held.phase === Phase.Stick
		for (const one of [...Array.dropRight(walks ? [] : coalesced(event), 1), event]) {
			this.cancelMoved(one)
			this.touch.move({at: one.timeStamp, id: event.pointerId, x: one.clientX, y: one.clientY})
		}
	}

	private cancelMoved(one: PointerEvent) {
		const mark = Option.getOrUndefined(this.taken)
		if (
			!this.pulls &&
			mark?.id === one.pointerId &&
			Math.hypot(one.clientX - mark.x, one.clientY - mark.y) > HOOK_HOLD.slop
		) {
			this.taken = Option.none()
			this.grab.leave()
		}
		const tap = Option.getOrUndefined(this.lockTap)
		if (tap?.id === one.pointerId && Math.hypot(one.clientX - tap.x, one.clientY - tap.y) > HOOK_HOLD.slop) {
			this.lockTap = Option.none()
		}
	}

	private lift(event: PointerEvent, options: {readonly lost: boolean}) {
		if (event.pointerType === 'mouse') {
			this.mouse(0, event.timeStamp)
			return
		}
		this.releaseGrip(event, options)
		this.releaseLock(event, options)
		this.touch.up({at: event.timeStamp, id: event.pointerId, x: event.clientX, y: event.clientY}, options)
	}

	private releaseGrip(event: PointerEvent, options: {readonly lost: boolean}) {
		const mark = Option.getOrUndefined(this.taken)
		if (mark?.id !== event.pointerId) return
		this.taken = Option.none()
		const tap = !options.lost && Math.hypot(event.clientX - mark.x, event.clientY - mark.y) <= HOOK_HOLD.slop
		const heldTarget = mark.mode === GrabHit.Target && tap && event.timeStamp - mark.at >= HOOK_HOLD.target
		if (mark.mode === GrabHit.Button || heldTarget) {
			if (!this.pulls && tap) this.on(Press.Hook, {at: event.timeStamp, down: true, lost: options.lost})
			if (this.pulls || tap) this.on(Press.Hook, {at: event.timeStamp, down: false, lost: options.lost})
			else this.grab.leave()
		} else if (this.pulls) {
			this.on(Press.Hook, {at: event.timeStamp, down: false, lost: options.lost})
		} else {
			this.grab.leave()
		}
	}

	private releaseLock(event: PointerEvent, options: {readonly lost: boolean}) {
		const lock = Option.getOrUndefined(this.lockTap)
		if (lock?.id !== event.pointerId) return
		this.lockTap = Option.none()
		if (
			!options.lost &&
			Math.hypot(event.clientX - lock.x, event.clientY - lock.y) <= HOOK_HOLD.slop &&
			event.timeStamp - lock.at < HOOK_HOLD.target
		) {
			this.pick = lock.slot
		}
	}

	private mouseTurn(event: PointerEvent) {
		// Discard a cursor warp, not the other samples delivered in this picture.
		const samples = coalesced(event)
		for (const sample of Array.isArrayNonEmpty(samples) ? samples : [event]) {
			if (Math.hypot(sample.movementX, sample.movementY) <= 200) this.turn(sample.movementX, sample.movementY)
		}
	}
	private key(event: KeyboardEvent) {
		if (shortcut(event)) {
			this.release()
			return
		}
		// Opening the menu already released every held control. Its keyups
		// must not switch devices, toggle sprint or eat a button's Space.
		if (
			hand.open ||
			(event.code === 'Space' && event.target instanceof HTMLButtonElement && event.type === 'keydown')
		) {
			return
		}
		const held = this.runs
		this.runs = event.shiftKey
		if (event.type === 'keydown' && event.repeat) return
		if (event.key === 'Shift') {
			event.preventDefault()
			this.device = 'keys'
			this.shiftKey(event, {held})
			return
		}
		const press = HashMap.get(KEYS, event.code)
		if (Option.isNone(press) && !HashMap.has(WALK, event.code) && event.code !== 'KeyC') return
		event.preventDefault()
		const down = event.type === 'keydown'
		if (down === MutableHashSet.has(this.keys, event.code)) return
		this.device = 'keys'
		if (down && event.code === 'KeyC') {
			this.walking = !this.walking
			this.runsOn = false
		}
		if (down) MutableHashSet.add(this.keys, event.code)
		else MutableHashSet.remove(this.keys, event.code)
		Option.map(press, name => {
			this.button(name, event.timeStamp, {down})
		})
	}

	private shiftKey(event: KeyboardEvent, options: {readonly held: boolean}) {
		// The other Shift changes nothing.
		if (event.type === 'keydown' ? options.held : event.shiftKey) return
		if (event.type === 'keyup') {
			this.runsOn = event.timeStamp - this.tapped < TAP && this.moves
			return
		}
		this.tapped = this.runsOn ? -Infinity : event.timeStamp
		this.runsOn = false
	}

	private get moves() {
		const leaning = this.leaning()
		return Math.hypot(leaning.x, leaning.y) >= 0.1
	}

	// How far he is in a run. The rules end it, and a tapped one does not come back by itself.
	ran(hurry: number) {
		if (hurry === 0 && this.hurried > 0) this.runsOn = false
		this.hurried = hurry
	}

	private button(name: number, at: number, state: {readonly down: boolean; readonly lost?: boolean}) {
		if (name === Press.Run) {
			if (state.down) {
				MutableHashSet.add(this.active, Press.Run)
				this.runsOn = !this.runsOn && this.moves
			} else {
				MutableHashSet.remove(this.active, Press.Run)
			}
			return
		}
		if (state.down && (name === Press.Cut || name === Press.Load || name === Press.Parry)) {
			this.tapped = -Infinity
			this.runsOn = false
		}
		if (name === Press.Lock) {
			if (state.down) this.toggle = true
			return
		}
		if (state.down) MutableHashSet.add(this.active, name)
		else MutableHashSet.remove(this.active, name)
		this.on(name, {at, down: state.down, lost: state.lost === true})
	}

	release() {
		const at = performance.now()
		this.centered = false
		this.lean = {x: 0, y: 0}
		this.pulls = false
		this.toggle = false
		this.pick = -1
		this.wheel = 0
		this.runs = false
		this.runsOn = false
		this.tapped = -Infinity
		this.turned = {x: 0, y: 0}
		MutableHashSet.clear(this.keys)
		this.clicked = 0
		this.pressed = Array.replicate(false, PAD.length)
		for (const name of this.active) this.on(name, {at, down: false, lost: true})
		MutableHashSet.clear(this.active)
		this.taken = Option.none()
		this.lockTap = Option.none()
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
		const pick = this.pick
		const wheel = this.wheel
		this.toggle = false
		this.pick = -1
		this.wheel = 0
		return {
			held: this.touch.view.turning,
			pick,
			toggle,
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
		const holdMs = mark?.mode === GrabHit.Target ? HOOK_HOLD.target : HOOK_HOLD.button
		if (!this.pulls && Predicate.isNotUndefined(mark) && at - mark.at >= holdMs) {
			this.pulls = true
			if (Option.exists(this.lockTap, tap => tap.id === mark.id)) this.lockTap = Option.none()
			this.on(Press.Hook, {at, down: true, lost: false})
		}
		this.touch.tick(at)
		// The map does not hear a controller let go: what it holds is called off as the map opens.
		if (hand.atlas && Array.some(this.pressed, Function.identity)) this.releasePad(at)
		this.lean =
			this.focus && !hand.open && !hand.atlas && Predicate.hasProperty(navigator, 'getGamepads')
				? this.pad(at, ms)
				: {x: 0, y: 0}
		this.stood = this.moves ? 0 : this.stood + ms
		// From one key to the next he stands for a moment.
		if (this.stood > 150) this.runsOn = false
	}

	// Right and ahead, to 1, and past it when he is to run: with Shift, the left stick's button, or when a dash is held on.
	get stick() {
		const leaning = this.leaning()
		const long = Math.hypot(leaning.x, leaning.y)
		if (
			long < 0.1 ||
			!(
				this.runs ||
				this.runsOn ||
				MutableHashSet.has(this.active, Press.Run) ||
				MutableHashSet.has(this.active, Press.Dodge)
			)
		) {
			return leaning
		}
		return {x: (leaning.x / long) * RUN, y: (leaning.y / long) * RUN}
	}

	private leaning() {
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
					const x = pad.axes[2] ?? 0
					const y = pad.axes[3] ?? 0
					const turn = axisScale(Math.hypot(x, y))
					const share = axisScale(Math.hypot(pad.axes[0] ?? 0, pad.axes[1] ?? 0))
					// A button still down from before the menu must be let go first, or it would strike on its own.
					if (turn === 0 && share === 0 && !Array.some(pressedOn(pad), Function.identity)) this.centered = true
					if (!this.centered) return {x: 0, y: 0}
					if (turn > 0 || share > 0) this.device = 'pad'
					const scale = turn * smaller(ms, 50) * 1.2
					this.turn(x * scale, y * scale)
					this.lean = {x: (pad.axes[0] ?? 0) * share, y: -(pad.axes[1] ?? 0) * share}
					this.buttons(pad, at)
					return this.lean
				}
			})
		)
	}

	private releasePad(at: number) {
		this.runsOn = false
		this.centered = false
		this.lean = {x: 0, y: 0}
		Array.forEach(this.pressed, (was, i) => {
			if (was) this.button(PAD[i]?.press ?? Press.Cut, at, {down: false, lost: true})
		})
		this.pressed = Array.replicate(false, PAD.length)
	}
	private buttons(pad: Gamepad, at: number) {
		const down = pressedOn(pad)
		Array.forEach(down, (is, nth) => {
			if (is !== this.pressed[nth]) {
				this.device = 'pad'
				this.button(PAD[nth]?.press ?? Press.Cut, at, {down: is})
			}
		})
		this.pressed = down
	}
}
