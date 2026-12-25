// Three ways in at once: keys and mouse, a controller, thumbs. Whichever was touched last counts. Three words come out, hit, jump and dodge, and where you run and look; nothing here knows the fight.
import {
	Array,
	Function,
	MutableHashMap,
	MutableHashSet,
	Number,
	Option,
	Predicate,
	Schema,
	String,
	Tuple,
	pipe
} from 'effect'

import {Touch} from './touch.ts'
import type {Said, Stroke} from './touch.ts'

import {clamp, hyp2} from '#rules/math.ts'

const KEYS: Readonly<Record<string, Button>> = {
	KeyJ: 'hit',
	KeyK: 'dodge',
	KeyQ: 'lock',
	ShiftLeft: 'dodge',
	ShiftRight: 'dodge',
	Space: 'jump'
}
const MOUSE: Readonly<Record<number, Button>> = {0: 'hit', 1: 'lock', 2: 'dodge'}
const PAD: readonly (readonly [number, Button])[] = [
	[0, 'jump'],
	[1, 'dodge'],
	[2, 'hit'],
	[3, 'hit'],
	[4, 'dodge'],
	[5, 'hit'],
	[6, 'dodge'],
	[7, 'hit'],
	[11, 'lock']
]

export type InputDevice = typeof InputDevice.Type
const InputDevice = Schema.Literals(['keys', 'pad', 'touch'])

export type Button = typeof Button.Type
const Button = Schema.Literals(['dodge', 'hit', 'jump', 'lock'])

// What a hand said: a button, its hold, or the way of a stroke.
export type Press = {
	readonly amend: boolean
	readonly button: Button
	readonly isHeld: boolean
	readonly stroke: Option.Option<Stroke>
}

type InputFrame = {
	readonly flick: readonly number[]
	readonly isDodgeHeld: boolean
	readonly isHitHeld: boolean
	readonly look: {readonly x: number; readonly y: number}
	readonly press: readonly Press[]
	readonly x: number
	readonly y: number
}

export type InputHost = {
	readonly any: () => void
	readonly device: (device: InputDevice) => void
	readonly isLast: () => boolean
	readonly key: (code: string) => void
	// True when this finger chose somebody.
	readonly tap: (x: number, y: number) => boolean
	readonly wantsUp: () => number
}

function isUiEvent(ev: Event) {
	return ev.target instanceof Element && Predicate.isNotNull(ev.target.closest('.menu, button, a'))
}

// Keys pressed in the open menu are the menu's.
export function isInMenu(ev: Event) {
	return ev.target instanceof Element && Predicate.isNotNull(ev.target.closest('.menu-panel'))
}

// A phone may have no motor to ask for.
function buzz(ms: number) {
	if (Predicate.hasProperty(navigator, 'vibrate')) navigator.vibrate(Number.round(ms, 0))
}

// When the finger did it, not when a busy phone got round to it.
function when(ev: PointerEvent) {
	return ev.timeStamp > 0 ? ev.timeStamp : performance.now()
}

function readStickAxis(pad: Gamepad, index: number) {
	const a = pad.axes[index] ?? 0
	const b = pad.axes[Number.increment(index)] ?? 0
	const m = hyp2(a, b)
	const q = clamp((m - 0.17) / 0.78)
	return m > 0 ? Tuple.make((a / m) * q, (b / m) * q) : Tuple.make(0, 0)
}

export class Input {
	device: InputDevice
	nograb = false
	readonly touch: Touch

	private readonly el: HTMLElement
	private readonly on: InputHost
	private readonly keys = MutableHashSet.empty<string>()
	private readonly held = MutableHashMap.empty<Button, {readonly at: number; readonly by: string; isSpent: boolean}>()
	private readonly padPrev = MutableHashMap.empty<number, boolean>()
	private list: readonly Press[] = []
	private flicks: readonly number[] = []
	private lx = 0
	private ly = 0
	private fl = 0
	private lastWheel = 0
	private padFlick = false
	private away = {until: 0, x: 0, y: 0}
	private hadLock = false
	private activePad: Option.Option<Gamepad> = Option.none()
	private cleanups: readonly (() => void)[] = []

	constructor(el: HTMLElement, on: InputHost) {
		this.el = el
		this.on = on
		this.touch = new Touch({
			free: by => {
				for (const button of Button.literals) this.freeButton(button, by)
			},
			isLast: on.isLast,
			rope: () => {
				this.tell('jump', {isHeld: true})
			},
			say: said => {
				this.stroke(said)
			},
			wantsUp: on.wantsUp
		})
		this.device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys'
	}

	private onWindow<K extends keyof WindowEventMap>(
		type: K,
		handler: (ev: WindowEventMap[K]) => void,
		options: AddEventListenerOptions = {}
	) {
		addEventListener(type, handler, options)
		this.cleanups = [
			...this.cleanups,
			() => {
				removeEventListener(type, handler, options)
			}
		]
	}

	private onKeyDown(ev: KeyboardEvent) {
		if (isInMenu(ev)) return
		if (ev.metaKey || (ev.altKey && ev.code !== 'AltLeft')) return
		if (Option.isSome(String.match(ev.code, /^(?:Space|Arrow|Tab|Quote|Slash)/u))) ev.preventDefault()
		if (ev.repeat) return
		this.use('keys')
		MutableHashSet.add(this.keys, ev.code)
		const button = KEYS[ev.code]
		if (Predicate.isNotUndefined(button)) this.pressButton(button, ev.code)
		this.on.any()
		this.on.key(ev.code)
	}

	private onKeyUp(ev: KeyboardEvent) {
		if (ev.key === 'Meta') {
			this.clear()
			return
		}
		MutableHashSet.remove(this.keys, ev.code)
		const button = KEYS[ev.code]
		if (Predicate.isNotUndefined(button)) this.freeButton(button, ev.code)
	}

	private onMouseDown(ev: MouseEvent) {
		if (isUiEvent(ev) || this.touch.isBusy) return
		ev.preventDefault()
		this.use('keys')
		this.on.any()
		if (document.pointerLockElement !== this.el) this.grab()
		const button = MOUSE[ev.button]
		if (Predicate.isNotUndefined(button)) this.pressButton(button, `m${ev.button}`)
	}

	private onMouseMove(ev: MouseEvent) {
		if (isUiEvent(ev) || this.touch.isBusy || (this.device === 'touch' && ev.movementX === 0)) return
		if (Math.abs(ev.movementX) > 400 || Math.abs(ev.movementY) > 400) return
		if (hyp2(ev.movementX, ev.movementY) > 3) this.use('keys')
		this.lx += ev.movementX * 0.0023
		this.ly += ev.movementY * 0.0019
		this.fl += ev.movementX
	}

	private onPointerDown(ev: PointerEvent) {
		if (ev.pointerType !== 'touch' || isUiEvent(ev)) return
		ev.preventDefault()
		this.use('touch')
		this.on.any()
		if (!this.touch.isOnMark(ev.clientX, ev.clientY) && this.on.tap(ev.clientX, ev.clientY)) return
		this.touch.down(ev.pointerId, ev.clientX, ev.clientY, when(ev))
	}

	attach() {
		this.onWindow('keydown', ev => {
			this.onKeyDown(ev)
		})
		this.onWindow('keyup', ev => {
			this.onKeyUp(ev)
		})
		const onLockChange = () => {
			if (document.pointerLockElement === this.el) {
				this.hadLock = true
			} else if (this.hadLock) {
				this.hadLock = false
				this.clear()
			}
		}
		document.addEventListener('pointerlockchange', onLockChange)
		this.cleanups = [
			...this.cleanups,
			() => {
				document.removeEventListener('pointerlockchange', onLockChange)
			}
		]
		this.onWindow('mousedown', ev => {
			this.onMouseDown(ev)
		})
		this.onWindow('mouseup', ev => {
			for (const button of Button.literals) this.freeButton(button, `m${ev.button}`)
		})
		this.onWindow('mousemove', ev => {
			this.onMouseMove(ev)
		})
		this.onWindow(
			'wheel',
			ev => {
				if (isUiEvent(ev)) return
				const t = performance.now()
				if (Math.abs(ev.deltaY) > 8 && t - this.lastWheel > 350) {
					this.lastWheel = t
					this.flicks = [...this.flicks, Math.sign(ev.deltaY)]
				}
			},
			{passive: false}
		)
		for (const name of ['contextmenu', 'selectstart'] as const) {
			this.onWindow(name, ev => {
				if (!isUiEvent(ev)) ev.preventDefault()
			})
		}
		this.onWindow(
			'pointerdown',
			ev => {
				this.onPointerDown(ev)
			},
			{passive: false}
		)
		this.onWindow('pointermove', ev => {
			if (ev.pointerType === 'touch') this.touch.move(ev.pointerId, ev.clientX, ev.clientY, when(ev))
		})
		for (const name of ['pointerup', 'pointercancel'] as const) {
			this.onWindow(name, ev => {
				if (ev.pointerType !== 'touch') return
				this.touch.up(ev.pointerId, when(ev))
				// An iPhone lets sound begin when the finger lifts.
				this.on.any()
			})
		}
		this.onWindow('blur', () => {
			this.clear()
		})
		const onHidden = () => {
			if (document.hidden) this.clear()
		}
		document.addEventListener('visibilitychange', onHidden)
		this.cleanups = [
			...this.cleanups,
			() => {
				document.removeEventListener('visibilitychange', onHidden)
			}
		]
	}

	private use(d: InputDevice) {
		if (this.device !== d) {
			this.device = d
			this.on.device(d)
		}
	}

	private tell(button: Button, how: Partial<Omit<Press, 'button'>> = {}) {
		this.list = [...this.list, {amend: false, button, isHeld: false, stroke: Option.none(), ...how}]
	}

	private hold(button: Button, by: string) {
		MutableHashMap.set(this.held, button, {at: performance.now(), by, isSpent: false})
	}

	private pressButton(button: Button, by: string) {
		this.hold(button, by)
		this.tell(button)
	}

	private freeButton(button: Button, by: string) {
		if (
			pipe(
				this.held,
				MutableHashMap.get(button),
				Option.exists(held => held.by === by)
			)
		) {
			MutableHashMap.remove(this.held, button)
		}
	}

	private stroke(said: Said) {
		this.hold(said.word, said.by)
		this.tell(said.word, {amend: said.amend, stroke: Option.some(said.what)})
		if (said.word === 'dodge') {
			const x = (said.what === 'right' ? 1 : 0) - (said.what === 'left' ? 1 : 0)
			this.away = {until: performance.now() + 130, x, y: x === 0 ? -1 : 0}
		}
		buzz(6)
	}

	// A key that stays down says so once: hit is the heavy blow, jump in the air the rope. A thumb tells its rope itself.
	private pollHeld(now: number) {
		for (const button of ['hit', 'jump'] as const) {
			const held = Option.getOrUndefined(MutableHashMap.get(this.held, button))
			if (
				held?.isSpent === false &&
				(button === 'hit' || (this.touch.air && this.device !== 'touch')) &&
				now - held.at >= (button === 'jump' ? 280 : 220)
			) {
				held.isSpent = true
				this.tell(button, {isHeld: true})
			}
		}
	}

	clear() {
		MutableHashSet.clear(this.keys)
		this.touch.clear()
		MutableHashMap.clear(this.held)
	}

	grab() {
		if (this.nograb) return
		try {
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- DOM requestPointerLock returns a Promise rejected when gesture-blocked.
			this.el.requestPointerLock().catch(Function.constUndefined)
		} catch {
			// Pointer lock rejected or unavailable.
		}
	}

	rumble(strong: number, weak: number, ms: number) {
		if (this.device === 'touch') buzz(ms * 0.12)
		if (this.device !== 'pad') return
		Option.map(this.activePad, pad => {
			try {
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- GamepadHapticActuator.playEffect returns a DOM Promise ignored when unsupported.
				pad.vibrationActuator
					.playEffect('dual-rumble', {duration: ms, strongMagnitude: strong, weakMagnitude: weak})
					.catch(Function.constUndefined)
			} catch {
				// Rumble unsupported.
			}
		})
	}

	private pollPadLook(cx: number, cy: number, dt: number) {
		if (cx !== 0 || cy !== 0) {
			this.lx += Math.sign(cx) * Math.abs(cx) ** 1.6 * 3.3 * dt
			this.ly += Math.sign(cy) * Math.abs(cy) ** 1.6 * 2 * dt
		}
		if (Math.abs(cx) > 0.7 && !this.padFlick) {
			this.padFlick = true
			this.flicks = [...this.flicks, Math.sign(cx)]
		}
		if (Math.abs(cx) < 0.35) this.padFlick = false
	}

	private pollPadButtons(pad: Gamepad) {
		for (const entry of PAD) {
			const idx = entry[0]
			const button = entry[1]
			const btn = pad.buttons[idx]
			const on = Predicate.isNotUndefined(btn) && (btn.pressed || btn.value > 0.35)
			const was = pipe(this.padPrev, MutableHashMap.get(idx), Option.getOrElse(Function.constFalse))
			if (on && !was) {
				this.on.any()
				this.pressButton(button, `p${idx}`)
			}
			if (!on && was) this.freeButton(button, `p${idx}`)
			MutableHashMap.set(this.padPrev, idx, on)
		}
	}

	private pollPad(dt: number, move: {readonly x: number; readonly y: number}) {
		const pad = pipe(
			navigator.getGamepads(),
			Array.findFirst(g => Predicate.isNotNull(g) && g.connected),
			Option.getOrUndefined
		)
		if (Predicate.isUndefined(pad) || Predicate.isNull(pad)) return move
		const [ax, ay] = readStickAxis(pad, 0)
		const [cx, cy] = readStickAxis(pad, 2)
		if (ax !== 0 || ay !== 0 || cx !== 0 || cy !== 0 || Array.some(pad.buttons, btn => btn.pressed)) {
			this.use('pad')
			this.activePad = Option.some(pad)
		}
		if (this.device !== 'pad') return move
		this.pollPadLook(cx, cy, dt)
		this.pollPadButtons(pad)
		return ax !== 0 || ay !== 0 ? {x: ax, y: -ay} : move
	}

	private hasKey(a: string, b: string) {
		return MutableHashSet.has(this.keys, a) || MutableHashSet.has(this.keys, b) ? 1 : 0
	}

	// A dodge goes where the stroke went; a stroke down goes where you run, or back.
	private dodged(move: {readonly x: number; readonly y: number}, now: number) {
		return now < this.away.until && (this.away.x !== 0 || hyp2(move.x, move.y) < 0.3) ? this.away : move
	}

	read(dt: number) {
		const now = performance.now()
		this.touch.tick(now)
		const kx = this.hasKey('KeyD', 'ArrowRight') - this.hasKey('KeyA', 'ArrowLeft')
		const ky = this.hasKey('KeyW', 'ArrowUp') - this.hasKey('KeyS', 'ArrowDown')
		const l = hyp2(kx, ky)
		const fallback = l === 0 ? this.touch.stick : {x: kx, y: ky}
		const baseMove = l > 1 ? {x: kx / l, y: ky / l} : fallback
		const move = this.dodged(this.pollPad(dt, baseMove), now)
		if (Math.abs(this.fl) > 230 && now - this.lastWheel > 450) {
			this.lastWheel = now
			this.flicks = [...this.flicks, Math.sign(this.fl)]
			this.fl = 0
		}
		this.fl *= 0.5 ** (dt / 0.05)
		this.pollHeld(now)
		const turned = this.touch.takeLook()
		const out = {
			flick: this.flicks,
			isDodgeHeld: MutableHashMap.has(this.held, 'dodge'),
			isHitHeld: MutableHashMap.has(this.held, 'hit'),
			look: {x: this.lx + turned.x, y: this.ly + turned.y},
			press: this.list,
			x: move.x,
			y: move.y
		} satisfies InputFrame
		this.list = []
		this.flicks = []
		this.lx = 0
		this.ly = 0
		return out
	}

	dispose() {
		for (const off of this.cleanups) off()
		this.cleanups = []
	}
}
