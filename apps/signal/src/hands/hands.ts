// What a player's hands want: thumbs, keys, a mouse and a controller in, the game's own words out. The last one used counts.
import {Array, Function, MutableHashMap, MutableHashSet, Number, Option, Predicate, String, pipe} from 'effect'

import type {Finger} from './finger.ts'
import {Marks} from './marks.ts'
import {Pad} from './pad.ts'
import {Shapes} from './shapes.ts'
import {Signs} from './signs.ts'
import type {HandsView} from './signs.ts'
import {Thumbs} from './thumbs.ts'
import type {Gesture} from './thumbs.ts'

import type {Sign} from '#rules/body.ts'
import type {Command, Order} from '#rules/hero.ts'

const KEYS: Readonly<Record<string, Command>> = {
	KeyI: 'heavy',
	KeyJ: 'cut',
	KeyK: 'dodge',
	KeyL: 'deflect',
	ShiftLeft: 'deflect',
	Space: 'jump'
}
const WALK = ['KeyA', 'KeyD', 'KeyS', 'KeyW']

// What the hero is at right now, asked the moment a gesture is heard.
export type Situation = {
	readonly canJump: boolean
	readonly isAir: boolean
	// Whether the arms are full, so a gesture waits.
	readonly isBusy: boolean
	readonly isFighting: boolean
}

export type HandsOptions = {
	readonly canvas: HTMLCanvasElement
	readonly onOrder: (order: Order) => void
	readonly onTurn: (dx: number, dy: number) => void
	readonly situation: () => Situation
}

type Waiting = {readonly gesture: Gesture; readonly until: number}

function isOnControl(event: Event) {
	return (
		event.target instanceof Element &&
		Predicate.isNotNull(event.target.closest('button, a, input, textarea, [contenteditable=true]'))
	)
}

function dontAct(event: Event) {
	if (event.cancelable) event.preventDefault()
}

// When the finger did it, not when a busy phone got round to it.
function timeOf(event: Event) {
	return event.timeStamp > 0 ? event.timeStamp : performance.now()
}

function pointsIn(length: string) {
	return pipe(length, String.replace('px', ''), Number.parse, Option.getOrElse(Function.constant(0)))
}

export class Hands {
	private bounds: DOMRect
	private readonly canvas: HTMLCanvasElement
	// The finger that loads a heavy blow, and the one that holds a glide.
	private charging = Option.none<Finger>()
	private cleanups: readonly (() => void)[] = []
	private drawnAt = 0
	private readonly frame = document.createElement('div')
	private gliding = Option.none<Finger>()
	// Keys or a controller: no marks are needed.
	private isHandless = matchMedia('(hover:hover) and (pointer:fine)').matches
	private readonly keys = MutableHashSet.empty<string>()
	// No finger was on the glass at that time, so one still known then has lost its end.
	private liftedAt = Option.none<number>()
	private readonly marks: Marks
	private readonly onOrder: HandsOptions['onOrder']
	private readonly pad: Pad
	private sign = Option.none<Sign>()
	private readonly signs: Signs
	private readonly situation: HandsOptions['situation']
	private readonly thumbs: Thumbs
	private waiting: readonly Waiting[] = []

	constructor(options: HandsOptions) {
		const host = options.canvas.parentElement ?? document.body
		const shapes = new Shapes()
		this.canvas = options.canvas
		this.onOrder = options.onOrder
		this.situation = options.situation
		this.bounds = this.canvas.getBoundingClientRect()
		this.thumbs = new Thumbs({
			isFighting: () => this.situation().isFighting,
			look: options.onTurn,
			say: gesture => {
				this.hear(gesture)
			}
		})
		this.pad = new Pad({
			look: options.onTurn,
			order: options.onOrder,
			touched: () => {
				this.isHandless = true
			}
		})
		this.marks = new Marks(host, this.thumbs, shapes)
		this.signs = new Signs(this.marks, shapes)
		this.frame.style.cssText =
			'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
		host.append(this.frame)
		this.listenToFingers()
		this.listenToPage()
		this.layOut()
	}

	private onCanvas<Name extends keyof HTMLElementEventMap>(
		name: Name,
		handler: (event: HTMLElementEventMap[Name]) => void
	) {
		this.canvas.addEventListener(name, handler)
		this.cleanups = [
			...this.cleanups,
			() => {
				this.canvas.removeEventListener(name, handler)
			}
		]
	}

	private onWindow<Name extends keyof WindowEventMap>(name: Name, handler: (event: WindowEventMap[Name]) => void) {
		addEventListener(name, handler)
		this.cleanups = [
			...this.cleanups,
			() => {
				removeEventListener(name, handler)
			}
		]
	}

	private listenToFingers() {
		this.onCanvas('pointerdown', event => {
			event.preventDefault()
			if (event.pointerType === 'mouse' && event.button === 2) {
				this.order('deflect')
				return
			}
			try {
				this.canvas.setPointerCapture(event.pointerId)
			} catch {
				// It left again before this was heard.
			}
			this.isHandless = false
			this.thumbs.down(event.pointerId, {
				isTouch: event.pointerType === 'touch',
				t: timeOf(event),
				x: event.clientX - this.bounds.left,
				y: event.clientY - this.bounds.top
			})
			this.paint(performance.now())
		})
		this.onCanvas('pointermove', event => {
			// The points between two pictures too. Their own pointerId is wrong in Safari 18.2.
			for (const point of event.getCoalescedEvents()) this.move(event.pointerId, point, timeOf(point))
			this.move(event.pointerId, event, timeOf(event))
		})
		this.onCanvas('pointerup', event => {
			this.lift(event)
		})
		for (const name of ['pointercancel', 'lostpointercapture'] as const) {
			this.onCanvas(name, event => {
				this.thumbs.up(event.pointerId, timeOf(event), {isLost: true})
			})
		}
		// What Safari would do with a touch: scroll, go back from the edge, zoom.
		for (const name of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'gesturechange']) {
			this.canvas.addEventListener(name, dontAct, {passive: false})
			this.cleanups = [
				...this.cleanups,
				() => {
					this.canvas.removeEventListener(name, dontAct)
				}
			]
		}
	}

	private move(id: number, point: PointerEvent, t: number) {
		this.thumbs.move(id, point.clientX - this.bounds.left, point.clientY - this.bounds.top, t)
	}

	private lift(event: PointerEvent) {
		pipe(
			this.thumbs.fingers,
			MutableHashMap.get(event.pointerId),
			Option.map(finger => {
				this.move(event.pointerId, event, Number.max(finger.t, timeOf(event)))
				if (event.pointerType === 'mouse' && finger.kind === 'eye') this.order('tap')
				this.thumbs.up(event.pointerId, timeOf(event), {isLost: false})
			})
		)
	}

	private listenToPage() {
		for (const name of ['dblclick', 'contextmenu', 'selectstart'] as const) {
			this.onWindow(name, event => {
				if (!isOnControl(event)) event.preventDefault()
			})
		}
		for (const name of ['touchend', 'touchcancel'] as const) {
			this.onWindow(name, event => {
				if (Array.isArrayEmpty(Array.fromIterable(event.touches))) this.liftedAt = Option.some(event.timeStamp)
			})
		}
		for (const name of ['keydown', 'keyup'] as const) {
			this.onWindow(name, event => {
				this.press(event)
			})
		}
		for (const name of ['blur', 'pagehide'] as const) {
			this.onWindow(name, () => {
				this.letGo()
			})
		}
		const hide = () => {
			if (document.hidden) this.letGo()
		}
		document.addEventListener('visibilitychange', hide)
		for (const name of ['resize', 'orientationchange'] as const) {
			this.onWindow(name, () => {
				this.layOut()
			})
		}
		const watch = new ResizeObserver(() => {
			this.layOut()
		})
		watch.observe(this.canvas)
		// The edges kept free settle a moment after the phone was turned.
		watch.observe(this.frame, {box: 'border-box'})
		this.cleanups = [
			...this.cleanups,
			() => {
				watch.disconnect()
				document.removeEventListener('visibilitychange', hide)
			}
		]
	}

	private layOut() {
		const insets = getComputedStyle(this.frame)
		const density = Number.min(3, devicePixelRatio)
		const left = pointsIn(insets.paddingLeft)
		this.bounds = this.canvas.getBoundingClientRect()
		this.thumbs.size(this.bounds.width, this.bounds.height, {
			left,
			low: pointsIn(insets.paddingBottom),
			right: pointsIn(insets.paddingRight)
		})
		this.marks.size(density)
		this.signs.size(
			density,
			{height: this.bounds.height, left, top: pointsIn(insets.paddingTop), width: this.bounds.width},
			performance.now()
		)
	}

	private press(event: KeyboardEvent) {
		const name = Option.fromUndefinedOr(KEYS[event.code])
		if (
			!(Option.isSome(name) || Array.contains(WALK, event.code)) ||
			event.ctrlKey ||
			event.metaKey ||
			event.altKey ||
			isOnControl(event)
		) {
			return
		}
		event.preventDefault()
		const isDown = event.type === 'keydown'
		// One held since before the world was there counts too.
		if (isDown) MutableHashSet.add(this.keys, event.code)
		else MutableHashSet.remove(this.keys, event.code)
		if (event.repeat) return
		this.isHandless = true
		Option.map(name, one => {
			this.onOrder({isDown, name: one, way: Option.none()})
		})
	}

	private order(name: Command) {
		this.onOrder({isDown: true, name, way: Option.none()})
	}

	private stop(name: Command) {
		this.onOrder({isDown: false, name, way: Option.none()})
	}

	// A flick while the arms are full waits for them: longer than any move lasts. A strike waits behind it, not instead of it, and goes stale sooner.
	private hear(gesture: Gesture) {
		this.marks.said(gesture, performance.now())
		if (gesture.word === 'release') {
			this.release(gesture.finger)
			return
		}
		if (gesture.word === 'charge') {
			this.charging = Option.some(gesture.finger)
			this.order('charge')
			return
		}
		if (gesture.what === 'flick' && this.isCharging(gesture.finger)) this.stopCharging()
		if (!this.situation().isBusy) {
			this.send(gesture)
			return
		}
		const flick = pipe(
			this.waiting,
			Array.take(1),
			Array.filter(one => one.gesture.what === 'flick')
		)
		const until = performance.now() + (gesture.what === 'tap' ? 400 : 1200)
		this.waiting = [...(gesture.what === 'flick' ? [] : flick), {gesture, until}]
	}

	private release(finger: Finger) {
		if (Option.exists(this.gliding, one => one === finger)) {
			this.gliding = Option.none()
			this.stop('jump')
		}
		if (this.isCharging(finger) && !Array.some(this.waiting, one => one.gesture.word === 'heavy')) this.stopCharging()
	}

	private isCharging(finger: Finger) {
		return Option.exists(this.charging, one => one === finger)
	}

	private stopCharging() {
		if (Option.isNone(this.charging)) return
		this.charging = Option.none()
		this.stop('charge')
	}

	private isOnGlass(finger: Finger) {
		return MutableHashMap.has(this.thumbs.fingers, finger.id)
	}

	private send(gesture: Gesture) {
		const situation = this.situation()
		if (gesture.word === 'strike') {
			this.order('tap')
		} else if (gesture.word === 'heavy') {
			this.order('heavy')
			if (!Option.exists(this.charging, finger => this.isOnGlass(finger))) this.stopCharging()
		} else if (gesture.word === 'jump' && situation.isFighting && !situation.canJump) {
			this.order('deflect')
		} else if (gesture.word === 'jump') {
			this.order('jump')
			if (this.isOnGlass(gesture.finger)) this.gliding = Option.some(gesture.finger)
			else this.stop('jump')
		} else if (situation.isAir && Option.contains(gesture.way, 'down')) {
			this.order('tap')
		} else {
			this.onOrder({isDown: true, name: 'dodge', way: gesture.toward})
		}
	}

	private sendWaiting(now: number) {
		pipe(
			this.waiting,
			Array.head,
			Option.map(first => {
				if (first.until >= now && this.situation().isBusy) return
				this.waiting = Array.drop(this.waiting, 1)
				if (first.until >= now) this.send(first.gesture)
				else if (first.gesture.word === 'heavy') this.stopCharging()
			})
		)
	}

	// Whatever is held when the page goes away is let go.
	private letGo() {
		MutableHashSet.clear(this.keys)
		this.waiting = []
		this.thumbs.clear()
		this.stopCharging()
		this.stop('jump')
	}

	private dropLost(now: number) {
		if (!Option.exists(this.liftedAt, at => now - at > 40)) return
		const lifted = Option.getOrElse(this.liftedAt, Function.constant(0))
		this.liftedAt = Option.none()
		for (const finger of Array.fromIterable(MutableHashMap.values(this.thumbs.fingers))) {
			if (finger.isTouch && finger.born < lifted) this.thumbs.up(finger.id, now, {isLost: true})
		}
	}

	// How far to run, right and back on the screen, up to 1.
	stick() {
		const right = this.isDown('KeyD') - this.isDown('KeyA')
		const back = this.isDown('KeyS') - this.isDown('KeyW')
		const long = Math.hypot(right, back)
		if (long > 0) return {u: right / long, v: back / long}
		const [u, v] = this.pad.stick
		return u !== 0 || v !== 0 ? {u, v} : {u: this.thumbs.stick.x, v: -this.thumbs.stick.y}
	}

	private isDown(code: string) {
		return MutableHashSet.has(this.keys, code) ? 1 : 0
	}

	// Before the game reads its input, as often as it likes: it draws once a picture.
	tick(dt: number) {
		const now = performance.now()
		this.dropLost(now)
		this.thumbs.tick(now)
		this.pad.read(dt, now)
		this.sendWaiting(now)
		if (now - this.drawnAt <= 4) return
		this.drawnAt = now
		this.paint(now)
	}

	private paint(now: number) {
		this.marks.box.hidden = this.isHandless
		if (!this.isHandless) this.marks.draw(now, this.situation())
	}

	// Once a picture, after the camera moved.
	draw(view: HandsView) {
		const now = performance.now()
		const sign = Option.flatMap(view.fight, fight => fight.sign)
		this.signs.show(view, now)
		// A new warning shows in the picture that caused it, not one after the blade.
		if (Option.getOrUndefined(sign) !== Option.getOrUndefined(this.sign) && !this.isHandless) {
			this.marks.draw(now, this.situation())
		}
		this.sign = sign
	}

	dispose() {
		for (const cleanup of this.cleanups) cleanup()
		this.cleanups = []
		this.marks.dispose()
		this.signs.dispose()
		this.frame.remove()
	}
}
