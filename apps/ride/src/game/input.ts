// Mouse + keyboard, controller, and minimal 3-button touch (hit, jump, dodge) reading the shared move/button table.
import {
	Array,
	Function,
	MutableHashMap,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	String,
	Tuple,
	pipe
} from 'effect'

import {clamp, hyp2} from '#rules/math.ts'
import {ActionKind, THREE_BUTTONS} from '#rules/moves.ts'

const KEY_ACTIONS: Readonly<Record<string, InputPress>> = {
	KeyE: 'rope',
	KeyF: 'heavy',
	KeyJ: 'light',
	KeyK: 'heavy',
	KeyL: 'rope',
	KeyQ: 'lock',
	KeyR: 'take',
	ShiftLeft: 'dodge',
	ShiftRight: 'dodge',
	Space: 'jump'
}

const PAD_ACTIONS: readonly (readonly [number, InputPress])[] = [
	[0, 'jump'],
	[1, 'dodge'],
	[2, 'light'],
	[3, 'take'],
	[4, 'rope'],
	[5, 'light'],
	[6, 'rope'],
	[7, 'heavy'],
	[11, 'lock']
]

const InputDeviceSchema = Schema.Literals(['keys', 'pad', 'touch'])
export type InputDevice = typeof InputDeviceSchema.Type

const InputPressSchema = Schema.Union([ActionKind, Schema.Literal('lock')])
type InputPress = typeof InputPressSchema.Type

const TouchZoneSchema = Schema.Literals(['dodge', 'hit', 'jump', 'stick'])
type TouchZone = typeof TouchZoneSchema.Type

export type TouchOverlayState = {
	readonly active: boolean
	readonly dodgePressed: boolean
	readonly hitPressed: boolean
	readonly jumpPressed: boolean
	readonly stickDx: number
	readonly stickDy: number
	readonly stickX: number
	readonly stickY: number
}

type InputFrame = {
	readonly flick: readonly number[]
	readonly hold: boolean
	readonly look: {readonly x: number; readonly y: number}
	readonly press: readonly InputPress[]
	readonly run: boolean
	readonly x: number
	readonly y: number
}

export type InputOptions = {
	readonly any?: () => void
	readonly device?: (device: InputDevice) => void
	readonly key?: (code: string) => void
	readonly out?: () => void
}

type TouchPointer = {
	readonly button: TouchZone
	readonly downAt: number
	heldSent: boolean
	readonly startX: number
	readonly startY: number
	x: number
	y: number
}

function isUiEvent(ev: Event) {
	return ev.target instanceof Element && Predicate.isNotNull(ev.target.closest('.menu, #full, .ui'))
}

function mouseButtonAction(ev: MouseEvent) {
	if (ev.button === 0) return Option.some<InputPress>(ev.ctrlKey ? 'heavy' : 'light')
	if (ev.button === 2) return Option.some<InputPress>('heavy')
	if (ev.button === 1) return Option.some<InputPress>('lock')
	return Option.none<InputPress>()
}

function pickTouchButton(rx: number, ry: number) {
	if (ry < -38) return 'jump' as const
	return rx < -28 ? ('dodge' as const) : ('hit' as const)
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
	touchOverlay: TouchOverlayState = {
		active: false,
		dodgePressed: false,
		hitPressed: false,
		jumpPressed: false,
		stickDx: 0,
		stickDy: 0,
		stickX: 0,
		stickY: 0
	}

	private readonly el: HTMLElement
	private readonly on: InputOptions
	private readonly keys = MutableHashSet.empty<string>()
	private readonly held = MutableHashMap.empty<InputPress, string>()
	private readonly padPrev = MutableHashMap.empty<number, boolean>()
	private readonly touches = MutableHashMap.empty<number, TouchPointer>()
	private list: readonly InputPress[] = []
	private flicks: readonly number[] = []
	private lx = 0
	private ly = 0
	private fl = 0
	private lastWheel = 0
	private padFlick = false
	private hadLock = false
	private activePad: Option.Option<Gamepad> = Option.none()
	private touchSx = 0
	private touchSy = 0
	private cleanups: readonly (() => void)[] = []

	constructor(el: HTMLElement, on: InputOptions = {}) {
		this.el = el
		this.on = on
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
		if (ev.metaKey || (ev.altKey && ev.code !== 'AltLeft')) return
		if (Option.isSome(String.match(ev.code, /^(?:Space|Arrow|Tab|Quote|Slash)/u))) ev.preventDefault()
		if (ev.repeat) return
		this.use('keys')
		MutableHashSet.add(this.keys, ev.code)
		const action = KEY_ACTIONS[ev.code]
		if (Predicate.isNotUndefined(action)) {
			this.pressAction(action, ev.code)
		} else if (Option.isSome(String.match(ev.code, /^(?:Key[WASD]|Arrow)/u))) {
			this.on.any?.()
		}
		this.on.key?.(ev.code)
	}

	private onKeyUp(ev: KeyboardEvent) {
		if (ev.key === 'Meta') {
			this.clear()
			return
		}
		MutableHashSet.remove(this.keys, ev.code)
		const action = KEY_ACTIONS[ev.code]
		if (Predicate.isNotUndefined(action)) this.freeAction(action, ev.code)
	}

	private onMouseDown(ev: MouseEvent) {
		if (isUiEvent(ev) || MutableHashMap.size(this.touches) > 0) return
		ev.preventDefault()
		this.use('keys')
		if (document.pointerLockElement !== this.el) this.grab()
		Option.map(mouseButtonAction(ev), action => {
			this.pressAction(action, `m${ev.button}`)
		})
	}

	private onMouseMove(ev: MouseEvent) {
		if (MutableHashMap.size(this.touches) > 0 || (this.device === 'touch' && ev.movementX === 0)) return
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
		this.on.any?.()
		const w = innerWidth > 0 ? innerWidth : 1
		const h = innerHeight > 0 ? innerHeight : 1
		if (ev.clientX < w * 0.48) {
			MutableHashMap.set(this.touches, ev.pointerId, {
				button: 'stick',
				downAt: performance.now(),
				heldSent: false,
				startX: ev.clientX,
				startY: ev.clientY,
				x: ev.clientX,
				y: ev.clientY
			})
			this.updateTouchState()
			return
		}
		const btn = pickTouchButton(ev.clientX - (w - 110), ev.clientY - (h - 110))
		MutableHashMap.set(this.touches, ev.pointerId, {
			button: btn,
			downAt: performance.now(),
			heldSent: false,
			startX: ev.clientX,
			startY: ev.clientY,
			x: ev.clientX,
			y: ev.clientY
		})
		this.pressAction(THREE_BUTTONS[btn].tap, `t${ev.pointerId}`)
		this.updateTouchState()
	}

	private onPointerMove(ev: PointerEvent) {
		if (ev.pointerType !== 'touch') return
		const ptr = Option.getOrUndefined(MutableHashMap.get(this.touches, ev.pointerId))
		if (Predicate.isNotUndefined(ptr)) {
			ptr.x = ev.clientX
			ptr.y = ev.clientY
			this.updateTouchState()
		}
	}

	private onPointerEnd(ev: PointerEvent) {
		if (ev.pointerType !== 'touch') return
		if (Option.isNone(MutableHashMap.get(this.touches, ev.pointerId))) return
		MutableHashMap.remove(this.touches, ev.pointerId)
		const by = `t${ev.pointerId}`
		this.freeAction('light', by)
		this.freeAction('heavy', by)
		this.freeAction('dodge', by)
		this.freeAction('jump', by)
		this.updateTouchState()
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
				this.on.out?.()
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
			this.freeAction('light', 'm0')
			this.freeAction('heavy', `m${ev.button}`)
		})
		this.onWindow('mousemove', ev => {
			this.onMouseMove(ev)
		})
		this.onWindow(
			'wheel',
			ev => {
				ev.preventDefault()
				const t = performance.now()
				if (Math.abs(ev.deltaY) > 8 && t - this.lastWheel > 350) {
					this.lastWheel = t
					this.flicks = [...this.flicks, Math.sign(ev.deltaY)]
				}
			},
			{passive: false}
		)
		for (const name of ['contextmenu', 'selectstart', 'dblclick'] as const) {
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
			this.onPointerMove(ev)
		})
		this.onWindow('pointerup', ev => {
			this.onPointerEnd(ev)
		})
		this.onWindow('pointercancel', ev => {
			this.onPointerEnd(ev)
		})
		this.onWindow('blur', () => {
			this.clear()
		})
	}

	private updateTouchState() {
		const sx = MutableRef.make(0)
		const sy = MutableRef.make(0)
		const stickX = MutableRef.make(0)
		const stickY = MutableRef.make(0)
		const active = MutableRef.make(false)
		const hitPressed = MutableRef.make(false)
		const jumpPressed = MutableRef.make(false)
		const dodgePressed = MutableRef.make(false)
		for (const entry of this.touches) {
			const ptr = entry[1]
			if (ptr.button === 'stick') {
				MutableRef.set(active, true)
				MutableRef.set(stickX, ptr.startX)
				MutableRef.set(stickY, ptr.startY)
				const dx = ptr.x - ptr.startX
				const dy = ptr.y - ptr.startY
				const d = hyp2(dx, dy)
				const mag = clamp((d - 6) / 56)
				if (d > 6) {
					MutableRef.set(sx, (dx / d) * mag)
					MutableRef.set(sy, (-dy / d) * mag)
				}
			} else if (ptr.button === 'hit') {
				MutableRef.set(hitPressed, true)
			} else if (ptr.button === 'jump') {
				MutableRef.set(jumpPressed, true)
			} else {
				MutableRef.set(dodgePressed, true)
			}
		}
		this.touchSx = MutableRef.get(sx)
		this.touchSy = MutableRef.get(sy)
		this.touchOverlay = {
			active: MutableRef.get(active),
			dodgePressed: MutableRef.get(dodgePressed),
			hitPressed: MutableRef.get(hitPressed),
			jumpPressed: MutableRef.get(jumpPressed),
			stickDx: this.touchSx,
			stickDy: this.touchSy,
			stickX: MutableRef.get(stickX),
			stickY: MutableRef.get(stickY)
		}
	}

	private use(d: InputDevice) {
		if (this.device !== d) {
			this.device = d
			this.on.device?.(d)
		}
	}

	private pressAction(a: InputPress, by: string) {
		MutableHashMap.set(this.held, a, by)
		this.list = [...this.list, a]
		this.on.any?.()
	}

	private freeAction(a: InputPress, by: string) {
		if (pipe(this.held, MutableHashMap.get(a), Option.contains(by))) {
			MutableHashMap.remove(this.held, a)
		}
	}

	clear() {
		MutableHashSet.clear(this.keys)
		MutableHashMap.clear(this.touches)
		MutableHashMap.clear(this.held)
		this.updateTouchState()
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

	private pollTouchHold(now: number) {
		for (const entry of this.touches) {
			const pid = entry[0]
			const ptr = entry[1]
			if (ptr.button === 'hit' && !ptr.heldSent && now - ptr.downAt > 220) {
				ptr.heldSent = true
				this.pressAction(THREE_BUTTONS.hit.hold, `t${pid}`)
			}
		}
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
		for (const mapping of PAD_ACTIONS) {
			const idx = mapping[0]
			const action = mapping[1]
			const btn = pad.buttons[idx]
			const on = Predicate.isNotUndefined(btn) && (btn.pressed || btn.value > 0.35)
			const was = pipe(this.padPrev, MutableHashMap.get(idx), Option.getOrElse(Function.constFalse))
			if (on && !was) this.pressAction(action, `p${idx}`)
			if (!on && was) this.freeAction(action, `p${idx}`)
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

	read(dt: number) {
		const now = performance.now()
		const kx = this.hasKey('KeyD', 'ArrowRight') - this.hasKey('KeyA', 'ArrowLeft')
		const ky = this.hasKey('KeyW', 'ArrowUp') - this.hasKey('KeyS', 'ArrowDown')
		const l = hyp2(kx, ky)
		const fallback = l === 0 ? {x: this.touchSx, y: this.touchSy} : {x: kx, y: ky}
		const baseMove = l > 1 ? {x: kx / l, y: ky / l} : fallback
		this.pollTouchHold(now)
		const move = this.pollPad(dt, baseMove)
		if (Math.abs(this.fl) > 230 && now - this.lastWheel > 450) {
			this.lastWheel = now
			this.flicks = [...this.flicks, Math.sign(this.fl)]
			this.fl = 0
		}
		this.fl *= 0.5 ** (dt / 0.05)
		const out = {
			flick: this.flicks,
			hold: MutableHashMap.has(this.held, 'heavy'),
			look: {x: this.lx, y: this.ly},
			press: this.list,
			run: MutableHashMap.has(this.held, 'dodge'),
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
