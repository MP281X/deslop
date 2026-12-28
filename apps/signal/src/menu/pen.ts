// The numbers are drawn with the same uneven strokes as the labels
// already on the paper. Keep the seed with the sample, not the pixel.
import {Array, Number, String, Option, Predicate, pipe} from 'effect'

import {atNum, clamp, larger, forRange} from '#rules/math.ts'

const GLYPHS: Readonly<Record<string, string>> = {
	'%': '4006 0011 3546',
	'-': '0333',
	'.': '1516',
	'0': '20020426444220',
	'1': '011006',
	'2': '01103041420646',
	'3': '0040224344361605',
	'4': '36300444',
	'5': '4000023243453605',
	'6': '300205163645433304',
	'7': '004016',
	'8': '10010243453616050342413010',
	'9': '423303021030414536',
	A: '062046 1333',
	B: '0006 0030413203 03334506',
	C: '412000061646',
	D: '0006 002041452606',
	E: '40000646 0333',
	F: '400006 0333',
	G: '4120010526464323',
	H: '0006 4046 0343',
	I: '0040 2026 0646',
	J: '0040452605',
	K: '0006 400346',
	L: '000646',
	M: '0600244046',
	N: '06004640',
	O: '10414536050110',
	P: '060030414303',
	Q: '10414536050110 2446',
	R: '060030414303 2346',
	S: '4120011233442605',
	T: '0040 2026',
	U: '0005264540',
	V: '002640',
	W: '0006234640',
	X: '0046 4006',
	Y: '002340 2326',
	Z: '00400646'
}
export const INK = '#17131b'
export const RED = '#e2431e'
export const GPU = '#2f8a84'
export const CPU = '#a8641c'

export type Point = {readonly x: number; readonly y: number}

export class Pen {
	readonly g: CanvasRenderingContext2D
	seed = 1
	reset(seed: number) {
		this.seed = seed
	}
	private readonly paint: () => void
	constructor(g: CanvasRenderingContext2D) {
		this.paint = g.fill.bind(g)
		this.g = g
	}
	private random() {
		this.seed = (this.seed * 16_807) % 2_147_483_647
		return this.seed / 2_147_483_647
	}
	jitter(scale: number) {
		return (this.random() - 0.5) * 2 * scale
	}
	band(above: readonly Point[], below: readonly Point[], colour: string) {
		if (above.length < 2) return
		this.g.beginPath()
		this.g.fillStyle = colour
		for (const point of above) this.g.lineTo(point.x, point.y)
		for (const point of Array.reverse(below)) this.g.lineTo(point.x, point.y)
		this.g.closePath()
		this.paint()
	}
	line(path: readonly number[], width: number, colour = INK, gaps = 0) {
		const points = Array.empty<Point>()
		forRange(0, Number.decrement(path.length / 2), index => {
			const i = index * 2
			const x = atNum(path, i)
			const y = atNum(path, Number.increment(i))
			const dx = atNum(path, i + 2) - x
			const dy = atNum(path, i + 3) - y
			const steps = larger(2, Math.floor(Math.hypot(dx, dy) / 6))
			forRange(i > 0 ? 1 : 0, Number.increment(steps), j => {
				points[points.length] = {x: x + (dx * j) / steps, y: y + (dy * j) / steps}
			})
		})
		const left = Array.empty<Point>()
		const right = Array.empty<Point>()
		const thickness = {value: 1}
		forRange(0, points.length, i => {
			const point = points[i]
			if (Predicate.isUndefined(point)) return
			const start = points[Number.decrement(i)] ?? point
			const end = points[Number.increment(i)] ?? point
			const length = larger(1e-8, Math.hypot(end.x - start.x, end.y - start.y))
			const x = (start.y - end.y) / length
			const y = (end.x - start.x) / length
			thickness.value = clamp(thickness.value + this.jitter(0.3), 0.65, 1.3)
			const move = this.jitter(width * 0.13)
			const half = (width / 2) * thickness.value * (i === 0 || i === Number.decrement(points.length) ? 0.45 : 1)
			left[left.length] = {x: point.x + x * (move + half), y: point.y + y * (move + half)}
			right[right.length] = {x: point.x + x * (move - half), y: point.y + y * (move - half)}
			if (this.random() < gaps) {
				this.band(left, right, colour)
				left.length = 0
				right.length = 0
			}
		})
		this.band(left, right, colour)
	}
	write(
		text: string,
		x: number,
		y: number,
		style: {readonly colour: string; readonly right?: boolean; readonly unit: number; readonly width: number}
	) {
		function step(letter: string) {
			if (letter === ' ') return 2.6 * style.unit
			return style.unit * (letter === '1' || letter === '.' ? 2.25 : 4.55)
		}
		const at = {
			x:
				style.right === true
					? x -
						pipe(
							text,
							String.split(''),
							Array.reduce(-1.45 * style.unit, (n, letter) => n + step(letter))
						)
					: x
		}
		for (const letter of text) {
			const by = this.jitter(style.unit * 0.4)
			for (const path of String.split(GLYPHS[letter] ?? '', ' ')) {
				if (String.isNonEmpty(path)) {
					this.line(
						pipe(
							path,
							String.split(''),
							Array.map(
								(digit, i) =>
									(i % 2 === 1
										? y + by + ((Option.getOrUndefined(String.codePointAt(digit, 0)) ?? 48) - 48) * style.unit
										: at.x + ((Option.getOrUndefined(String.codePointAt(digit, 0)) ?? 48) - 48) * style.unit * 0.78) +
									this.jitter(style.unit * 0.19)
							)
						),
						style.width * style.unit,
						style.colour
					)
				}
			}
			at.x += step(letter)
		}
	}
	tick(x: number, y: number) {
		this.line(
			[
				x + 5,
				y + 30,
				x + 15,
				y + 7,
				x + 12,
				y + 34,
				x + 24,
				y + 5,
				x + 20,
				y + 35,
				x + 32,
				y + 9,
				x + 29,
				y + 33,
				x + 35,
				y + 20
			],
			5,
			RED
		)
		this.line([x + 6, y + 17, x + 17, y + 31, x + 42, y - 7], 6.4)
	}
	stroke(rect: readonly number[], amount: number) {
		const x = atNum(rect, 0)
		const y = atNum(rect, 1)
		const a = x + 40
		const b = x + atNum(rect, 2) - 8
		const m = y + atNum(rect, 3) - 15
		const to = a + (b - a) * amount
		if (amount <= 0) return
		this.seed = 40 + Number.round(x + y * 7, 0)
		this.g.save()
		this.g.beginPath()
		this.g.rect(a - 8, m - 14, to - a + 8, 28)
		this.g.clip()
		this.line([a - 4, Number.increment(m), a + (b - a) * 0.4, Number.decrement(m), b + 6, m], 15, RED)
		this.line([a, m - 4, b, m - 5], 1.4, '#f07a55', 0.1)
		this.line([a, m + 4, b, m + 5], 1.6, '#a82c10', 0.08)
		this.g.restore()
		forRange(0, 4, i => {
			this.line([to - 3, m - 5 + i * 3.4, to + 2 + this.random() * 7, m - 5.5 + i * 3.6], 2.4, RED)
		})
		this.line([to, m - 11, Number.increment(to), m + 11], 3.6)
	}
}
