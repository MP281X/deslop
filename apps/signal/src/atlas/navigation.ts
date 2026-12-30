import {Array, Function, MutableHashMap, Number, Option, Predicate} from 'effect'

import {clamp} from '#rules/math.ts'

// Maximum pointer travel in pixels that still counts as a tap rather than a pan.
const TAP_SLOP = 10

type Finger = {readonly x: number; readonly y: number}
type TapStart = {readonly id: number; readonly time: number; readonly x: number; readonly y: number}
export class View {
	x = 0
	z = 0
	scale = 6
	private dx = 0
	private dy = 0
	private zoom = 0
	private anchor: Finger = {x: 0, y: 0}
	private readonly fingers = MutableHashMap.empty<number, Finger>()
	private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
	private last = 0
	private tapStart: Option.Option<TapStart> = Option.none()
	private grip() {
		const [a, b] = Array.fromIterable(MutableHashMap.values(this.fingers))
		if (Predicate.isUndefined(a)) return {span: 0, x: 0, y: 0}
		if (Predicate.isUndefined(b)) return {...a, span: 0}
		return {span: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}
	}
	private magnify(factor: number, at: Finger) {
		const next = clamp(this.scale * factor, 0.65, 11)
		this.x += (at.x - innerWidth / 2) * (1 / this.scale - 1 / next)
		this.z += (at.y - innerHeight / 2) * (1 / this.scale - 1 / next)
		this.scale = next
	}
	stop() {
		this.dx = 0
		this.dy = 0
		this.zoom = 0
		this.tapStart = Option.none()
		MutableHashMap.clear(this.fingers)
	}
	step(ms: number) {
		if (MutableHashMap.size(this.fingers) > 0) return
		const zooming = Math.abs(this.zoom) > 0.0001
		const ease = this.calm.matches ? 1 : 1 - Math.exp(-ms / 115)
		if (zooming) {
			this.changed()
			this.magnify(Math.exp(this.zoom * ease), this.anchor)
			this.zoom *= 1 - ease
		}
		if (Math.abs(this.dx) + Math.abs(this.dy) < 0.05) return
		this.x -= (this.dx * ease) / this.scale
		this.z -= (this.dy * ease) / this.scale
		this.dx *= 1 - ease
		this.dy *= 1 - ease
		this.changed()
	}
	private readonly changed: () => void
	constructor(
		surface: HTMLCanvasElement,
		changed: () => void,
		tap: (x: number, y: number) => void = Function.constVoid,
		hover: (x: number, y: number) => void = Function.constVoid
	) {
		this.changed = changed
		surface.addEventListener(
			'wheel',
			event => {
				event.preventDefault()
				this.anchor = {x: event.clientX, y: event.clientY}
				this.zoom = clamp(this.zoom - event.deltaY * (event.deltaMode === 0 ? 0.002 : 0.05), -2, 2)
			},
			{passive: false}
		)
		surface.addEventListener('pointerdown', event => {
			surface.setPointerCapture(event.pointerId)
			this.zoom = 0
			this.dx = 0
			this.dy = 0
			this.last = event.timeStamp
			this.tapStart =
				MutableHashMap.size(this.fingers) === 0
					? Option.some({id: event.pointerId, time: event.timeStamp, x: event.clientX, y: event.clientY})
					: Option.none()
			MutableHashMap.set(this.fingers, event.pointerId, {x: event.clientX, y: event.clientY})
		})
		surface.addEventListener('pointermove', event => {
			if (!MutableHashMap.has(this.fingers, event.pointerId)) {
				hover(event.clientX, event.clientY)
				return
			}
			Option.map(this.tapStart, start => {
				if (start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP) {
					this.tapStart = Option.none()
				}
			})
			this.changed()
			const before = this.grip()
			MutableHashMap.set(this.fingers, event.pointerId, {x: event.clientX, y: event.clientY})
			const after = this.grip()
			const dx = after.x - before.x
			const dy = after.y - before.y
			this.x -= dx / this.scale
			this.z -= dy / this.scale
			if (before.span > 1 && after.span > 1) this.magnify(after.span / before.span, after)
			const weight = this.calm.matches || after.span > 0 ? 0 : 100 / Number.max(12, event.timeStamp - this.last)
			this.dx = clamp(dx * weight, -320, 320)
			this.dy = clamp(dy * weight, -320, 320)
			this.last = event.timeStamp
		})
		for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
			surface.addEventListener(name, event => {
				if (!MutableHashMap.has(this.fingers, event.pointerId)) return
				MutableHashMap.remove(this.fingers, event.pointerId)
				const tapped =
					name === 'pointerup' &&
					Option.exists(
						this.tapStart,
						start =>
							start.id === event.pointerId &&
							event.timeStamp - start.time <= 500 &&
							Math.hypot(event.clientX - start.x, event.clientY - start.y) <= TAP_SLOP
					)
				this.tapStart = Option.none()
				if (tapped) {
					this.stopDrift()
					tap(event.clientX, event.clientY)
					return
				}
				if (name !== 'pointerup' || event.timeStamp - this.last > 65) this.stopDrift()
			})
		}
	}
	private stopDrift() {
		this.dx = 0
		this.dy = 0
	}
}
