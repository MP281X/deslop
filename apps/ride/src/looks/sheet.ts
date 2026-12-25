// One painted surface: a sheet of colour, and one of height (red) and shine (green), drawn with a pen that swells and thins.
import {Array, MutableRef, Number, Predicate, Tuple, pipe} from 'effect'

import {hexColour} from './world.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Chance} from '#shape/chance.ts'

export type Spot = readonly [number, number]
export type Paint = string | Vec3
export type TouchOptions = {readonly col?: Paint; readonly hi?: number; readonly k?: number; readonly sh?: number}

const TAU = Math.PI * 2
// The longest straight piece of a pen line, in metres.
const STEP = 0.08

export function tone(paint: Paint): Vec3 {
	return Predicate.isString(paint) ? hexColour(paint) : paint
}

export function blend(a: Paint, b: Paint, k: number): Vec3 {
	const p = tone(a)
	const q = tone(b)
	return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k]
}

function css(paint: Paint, k: number) {
	const c = tone(paint)
	return `rgba(${Number.round(c[0] * 255, 0)},${Number.round(c[1] * 255, 0)},${Number.round(c[2] * 255, 0)},${k})`
}

export function blank(width: number, height: number) {
	const canvas = document.createElement('canvas')
	canvas.width = width
	canvas.height = height
	const g = canvas.getContext('2d')
	if (Predicate.isNull(g)) throw new RangeError('Canvas 2D unavailable')
	return g
}

export class Sheet extends Chance {
	readonly colour: CanvasRenderingContext2D
	readonly relief: CanvasRenderingContext2D
	readonly wide: number
	readonly tall: number

	// The relief is soft anyway: half the size will do.
	constructor(seed: number, metres: number, width: number, height = width) {
		super(seed)
		this.wide = metres
		this.tall = (metres * height) / width
		this.colour = blank(width, height)
		this.relief = blank(width / 2, height / 2)
		this.colour.scale(width / metres, width / metres)
		this.relief.scale(width / metres / 2, width / metres / 2)
	}

	private lay(touch: TouchOptions, fill: (g: CanvasRenderingContext2D) => void) {
		if (Predicate.isNotUndefined(touch.col)) {
			this.colour.fillStyle = css(touch.col, touch.k ?? 1)
			fill(this.colour)
		}
		if (Predicate.isNotUndefined(touch.hi)) {
			this.relief.fillStyle = css([touch.hi / 255, (touch.sh ?? 20) / 255, 0], touch.k ?? 1)
			fill(this.relief)
		}
	}

	both(change: (g: CanvasRenderingContext2D) => void) {
		change(this.colour)
		change(this.relief)
	}

	coat(col: Paint, hi = 128, sh = 20) {
		this.rect(0, 0, this.wide, this.tall, {col, hi, sh})
		return this
	}

	rect(x: number, y: number, w: number, h: number, touch: TouchOptions) {
		this.lay(touch, g => {
			g.fillRect(x, y, w, h)
		})
	}

	shape(points: readonly Spot[], touch: TouchOptions) {
		this.lay(touch, g => {
			g.beginPath()
			for (const p of points) g.lineTo(p[0], p[1])
			g.closePath()
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
			g.fill()
		})
	}

	blob(x: number, y: number, size: number, touch: TouchOptions, rough = 0.35, squash = 1) {
		const n = 9 + Math.floor(size * 30)
		const o = this.r(0, 9)
		this.shape(
			Array.makeBy(n, i => {
				const t = (i / n) * TAU
				const q = size * (1 - rough * this.r()) * (1 + 0.2 * Math.sin(t * 3 + o))
				return Tuple.make(x + Math.cos(t) * q, y + Math.sin(t) * q * squash)
			}),
			touch
		)
	}

	pen(line: readonly Spot[], width: number, touch: TouchOptions = {}) {
		const o = this.r(0, 9)
		// Fine steps along the line, so that the pen can swell between its corners.
		const dots = Array.flatMap(line, (a, i) => {
			const b = line[Number.increment(i)]
			if (Predicate.isUndefined(b)) return [a]
			const n = Number.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP))
			return Array.makeBy(n, j => Tuple.make(a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n))
		})
		const last = Number.decrement(dots.length)
		if (last < 1) return
		const sides = Array.map(dots, (p, i) => {
			const next = dots[Number.min(last, Number.increment(i))] ?? p
			const before = dots[Number.max(0, Number.decrement(i))] ?? p
			const dx = next[0] - before[0]
			const dy = next[1] - before[1]
			const l = Number.max(1e-9, Math.hypot(dx, dy))
			const u = i / last
			const swell = 0.25 + 0.75 * Math.sin(Math.PI * Number.min(1, u * 1.15 + 0.08)) ** 0.6
			const half = width * 0.5 * swell * (0.75 + 0.35 * Math.sin(u * 7 + o))
			const drift = Math.sin(u * 5 + o) * width * 0.4
			return {
				left: Tuple.make(p[0] - (dy / l) * (half - drift), p[1] + (dx / l) * (half - drift)),
				right: Tuple.make(p[0] + (dy / l) * (half + drift), p[1] - (dx / l) * (half + drift))
			}
		})
		this.shape(
			[
				...Array.map(sides, side => side.left),
				...pipe(
					sides,
					Array.map(side => side.right),
					Array.reverse
				)
			],
			{hi: 60, sh: 10, ...touch}
		)
	}

	// A line of the pen in colour alone, without a groove.
	ink(line: readonly Spot[], width: number, col: Paint, k = 1) {
		const o = this.relief.globalAlpha
		this.relief.globalAlpha = 0
		this.pen(line, width, {col, k})
		this.relief.globalAlpha = o
	}

	crack(x: number, y: number, way: number, long: number, width: number, col: Paint) {
		const dir = MutableRef.make(way)
		const gone = MutableRef.make(0)
		const at = MutableRef.make<Spot>([x, y])
		const line = MutableRef.make<readonly Spot[]>([[x, y]])
		while (MutableRef.get(gone) < long) {
			const s = this.r(0.05, 0.22)
			const turned = MutableRef.get(dir) + this.r(-0.7, 0.7)
			const d = turned + (way - turned) * 0.3
			const p = MutableRef.get(at)
			const q: Spot = [p[0] + Math.cos(d) * s, p[1] + Math.sin(d) * s]
			MutableRef.set(dir, d)
			MutableRef.set(gone, MutableRef.get(gone) + s)
			MutableRef.set(at, q)
			MutableRef.update(line, Array.append(q))
			if (long > 0.7 && this.r() < 0.22) {
				this.crack(q[0], q[1], d + this.pick([-0.9, 0.9]), long * 0.35, width * 0.6, col)
			}
		}
		this.pen(MutableRef.get(line), width, {col, hi: 30})
	}

	// A short stroke somewhere in an area, so far to the side and down.
	scratch(
		area: readonly [x: number, y: number, w: number, h: number],
		reach: readonly [left: number, right: number, up: number, down: number]
	) {
		const x = area[0] + this.r(0, area[2])
		const y = area[1] + this.r(0, area[3])
		return [
			[x, y],
			[x + this.r(reach[0], reach[1]), y + this.r(reach[2], reach[3])]
		] satisfies readonly Spot[]
	}

	hatch(x: number, y: number, size: number, col: Paint, n = 9, width = 0.012) {
		// The slant of every hatching.
		const c = Math.cos(-0.9)
		const s = Math.sin(-0.9)
		forRange(0, n, 1, i => {
			const o = (i / Number.decrement(n) - 0.5) * 2
			const l = size * Math.sqrt(1 - o * o * 0.8) * this.r(0.7, 1.1)
			const p: Spot = [x - s * o * size, y + c * o * size]
			this.ink(
				[
					[p[0] - c * l, p[1] - s * l],
					[p[0] + c * l, p[1] + s * l]
				],
				width,
				col,
				0.8
			)
		})
	}

	drip(x: number, y: number, long: number, width: number, col: Paint, k: number) {
		this.shape(
			[
				[x - width, y],
				[x + width, y],
				[x + width * 0.5, y + long * 0.7],
				[x, y + long],
				[x - width * 0.6, y + long * 0.6]
			],
			{col, k}
		)
	}

	// Everything drawn inside stays within this piece of the sheet.
	within(points: readonly Spot[], draw: () => void) {
		this.both(g => {
			g.save()
			g.beginPath()
			for (const p of points) g.lineTo(p[0], p[1])
			g.closePath()
			g.clip()
		})
		draw()
		this.both(g => {
			g.restore()
		})
	}
}
