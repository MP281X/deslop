// A minute of quarter-second samples. The frame rate is over the trailing
// second. A long picture leaves a red stroke when it falls out of the mean.
import {Array, Number, Predicate, pipe} from 'effect'

import {CPU, GPU, INK, RED} from './pen.ts'
import type {Pen} from './pen.ts'
import type {Plan} from './plans.ts'

import {clamp, f32, forRange, larger, smaller} from '#rules/math.ts'

const SPAN = 240
const BEAT = 250
const SECOND = 1000

function shake(n: number, k: number) {
	const s = Math.sin(n * 12.9898 + k * 78.233) * 43_758.5453
	return s - Math.floor(s) - 0.5
}

function load(value: number) {
	return value < 0 ? '-' : Array.join([`${Number.round(value, 0)}`, '%'], '')
}

export class Speed {
	private gaps = Array.empty<{readonly at: number; readonly gap: number}>()
	private readonly fps = new Float32Array(SPAN)
	private readonly gpu = new Float32Array(SPAN)
	private readonly cpu = new Float32Array(SPAN)
	private readonly slow = new Float32Array(SPAN)
	private last = 0
	private next = 0
	private n = 0
	private budget = SECOND / 60
	private spent = 0
	private frames = 0

	cost(ms: number) {
		this.spent += ms
		this.frames += 1
	}
	private shows(at: number) {
		if (this.last > 0 && at - this.last < 2000) this.gaps[this.gaps.length] = {at, gap: at - this.last}
		this.last = at
	}
	// Counts what the graphics chip has finished, not what the browser asked for.
	picture(at: number, chip: {readonly graphics: number; readonly shown: boolean}) {
		if (chip.shown) this.shows(at)
		if (at < this.next) return false
		this.next = at + BEAT
		this.gaps = Array.filter(this.gaps, p => at - p.at <= SECOND)
		const oldest = this.gaps[0]
		if (this.n === 0 && Predicate.isUndefined(oldest)) return false
		if (this.n % 8 === 0 && this.gaps.length >= 31) {
			const sorted = pipe(
				this.gaps,
				Array.takeRight(60),
				Array.sortWith(one => one.gap, Number.Order)
			)
			const mid = sorted[Math.floor(sorted.length / 2)]
			if (Predicate.isNotUndefined(mid)) this.budget = SECOND / (mid.gap < 11 ? 120 : 60)
		}
		const i = this.n % SPAN
		this.fps[i] = Predicate.isUndefined(oldest) ? 0 : (SECOND * this.gaps.length) / (at - oldest.at + oldest.gap)
		this.gpu[i] = chip.graphics < 0 ? -1 : (chip.graphics / this.budget) * 100
		this.cpu[i] = (this.spent / larger(1, this.frames) / this.budget) * 100
		this.slow[i] = Array.reduce(this.gaps, 0, (worst, p) =>
			at - p.at <= BEAT && p.gap > this.budget * 1.6 ? larger(worst, p.gap) : worst
		)
		this.n += 1
		this.frames = 0
		this.spent = 0
		return true
	}

	private get lastIndex() {
		return Number.decrement(this.n + SPAN) % SPAN
	}
	private get rate() {
		return `${Number.round(f32(this.fps, this.lastIndex), 0)}`
	}

	small(pen: Pen) {
		pen.reset(61)
		pen.write(this.rate, 9, 11, {colour: INK, unit: 2.5, width: 1.28})
		const path = Array.empty<number>()
		const length = smaller(48, this.n)
		forRange(0, length, i => {
			const j = (this.n - length + i) % SPAN
			const x = 48 + i * 1.25
			const y = 11 + clamp(1 - f32(this.fps, j) / 120) * 16
			path[path.length] = x
			path[path.length] = y
			const late = f32(this.slow, j)
			if (late > 0) pen.line([x, y + 2, x, y + 7 + clamp(late / this.budget / 6) * 8], 2.4, RED)
		})
		if (length > 1) pen.line(path, 2.6)
	}

	draw(pen: Pen, plan: Plan, first: number, memory: number) {
		const lettering = plan.unit * 0.82
		const right = 9 * lettering * 4.7 + (plan.wide === 585 ? 36 : 30)
		pen.reset(1000)
		pen.write(this.rate, plan.num[0], plan.num[1], {colour: INK, unit: plan.num[2], width: 0.92})
		pen.reset(1194)
		pen.write(load(f32(this.gpu, this.lastIndex)), plan.gpu[0] + right, plan.gpu[1], {
			colour: GPU,
			right: true,
			unit: lettering,
			width: 1.25
		})
		pen.reset(1291)
		pen.write(load(f32(this.cpu, this.lastIndex)), plan.cpu[0] + right, plan.cpu[1], {
			colour: CPU,
			right: true,
			unit: lettering,
			width: 1.25
		})
		const worst = Array.reduce(this.slow, 0, larger)
		const values = [
			`${Number.round(worst === 0 ? this.budget : worst, 0)} MS`,
			Array.join([`${Number.round(memory, 0)}`, 'MB'], ' '),
			`${(first / 1000).toFixed(2)} S`
		]
		const places: readonly (readonly [number, number])[] = plan.stats
		Array.forEach(places, (point, i) => {
			pen.reset(1485 + i * 97)
			pen.write(values[i] ?? '', point[0], point[1], {
				colour: i === 0 && worst > 0 ? RED : INK,
				unit: plan.unit,
				width: 1.3
			})
		})
		this.chart(pen, plan)
	}

	private chart(pen: Pen, plan: Plan) {
		const [x, y, w, h] = plan.line
		const length = smaller(this.n, SPAN)
		const start = this.n - length
		function column(i: number) {
			return x + w - ((Number.decrement(length) - i) / larger(Number.decrement(length), 9)) * w
		}
		function frame(v: number) {
			return y + 12 + clamp(1 - v / 120) * h * 0.42
		}
		function share(v: number) {
			return y + h - clamp(v / 100) * h * 0.5
		}
		function trace(row: Float32Array, at: (v: number) => number, width: number, colour: string, key: number) {
			const up = Array.empty<{x: number; y: number}>()
			const down = Array.empty<{x: number; y: number}>()
			forRange(0, length, i => {
				const value = f32(row, (start + i) % SPAN)
				if (value < 0) {
					pen.band(up, down, colour)
					up.length = 0
					down.length = 0
				} else {
					const mid = at(value) + shake(start + i, key) * width * 0.3
					const half = width * (0.5 + 0.22 * shake(start + i, Number.increment(key)))
					up[up.length] = {x: column(i), y: mid - half}
					down[down.length] = {x: column(i), y: mid + half}
				}
			})
			pen.band(up, down, colour)
		}
		trace(this.gpu, share, 3, GPU, 1)
		trace(this.cpu, share, 2.6, CPU, 2)
		trace(this.fps, frame, 3.8, INK, 5)
		forRange(0, length, i => {
			const j = (start + i) % SPAN
			const gap = f32(this.slow, j)
			if (gap > 0) {
				pen.reset(1 + (start + i) * 7919)
				const mid = frame(f32(this.fps, j)) + 2
				pen.line(
					[column(i), mid, column(i) + pen.jitter(1), mid + 5 + clamp(gap / this.budget / 6) * h * 0.3],
					3.2,
					RED
				)
			}
		})
	}
}
