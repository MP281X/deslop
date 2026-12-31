// The numbers are drawn with the same uneven strokes as the labels
// already on the paper. Keep the seed with the sample, not the pixel.
import {Array, Number, Predicate, Schema} from 'effect'

import {letters, textWidth} from './glyphs.ts'
import {INK, RED} from './ink.ts'

import {Dice} from '#render/dice.ts'
import {clamp, larger, forRange} from '#rules/math.ts'

export type Point = {readonly x: number; readonly y: number}

export function moved(path: readonly number[], to: Point, scale = 1) {
	return Array.map(path, (n, i) => (i % 2 === 0 ? to.x : to.y) + n * scale)
}

export function pairs(path: readonly number[]) {
	return Array.makeBy(path.length / 2, i => ({x: path[i * 2] ?? 0, y: path[Number.increment(i * 2)] ?? 0}))
}

export class Pen {
	readonly g: CanvasRenderingContext2D
	private dice = new Dice(1)
	reset(seed: number) {
		this.dice = new Dice(seed)
	}
	resize(width: number, height: number) {
		this.g.canvas.width = width * 3
		this.g.canvas.height = height * 3
		this.g.scale(3, 3)
	}
	private readonly paint: () => void
	constructor(g: CanvasRenderingContext2D) {
		this.paint = g.fill.bind(g)
		this.g = g
	}
	jitter(scale: number) {
		return this.dice.next(-scale, scale)
	}
	// The shape within these corners.
	shape(path: readonly number[], colour: string) {
		this.outline(pairs(path), colour)
	}
	private outline(points: readonly Point[], colour: string) {
		this.g.beginPath()
		this.g.fillStyle = colour
		for (const point of points) this.g.lineTo(point.x, point.y)
		this.g.closePath()
		this.paint()
	}
	disc(at: Point, radius: number, colour: string) {
		this.g.beginPath()
		this.g.arc(at.x, at.y, radius, 0, Math.PI * 2)
		this.g.fillStyle = colour
		this.paint()
	}
	line(path: readonly number[], width: number, colour = INK, gaps = 0) {
		const points = Array.empty<Point>()
		forRange(0, Number.decrement(path.length / 2), index => {
			const i = index * 2
			const x = path[i] ?? 0
			const y = path[Number.increment(i)] ?? 0
			const dx = (path[i + 2] ?? 0) - x
			const dy = (path[i + 3] ?? 0) - y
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
			if (this.dice.next() < gaps) {
				this.outline([...left, ...Array.reverse(right)], colour)
				left.length = 0
				right.length = 0
			}
		})
		this.outline([...left, ...Array.reverse(right)], colour)
	}
	write(
		text: string,
		x: number,
		y: number,
		// `x` is its start, half way along its middle, all the way its end.
		style: {readonly along?: number; readonly colour: string; readonly unit: number; readonly width: number}
	) {
		const at = x - textWidth(text, style.unit) * (style.along ?? 0)
		const letter = {by: 0, previous: -1}
		letters(text, style.unit, (path, left, index) => {
			if (letter.previous !== index) {
				letter.by = this.jitter(style.unit * 0.35)
				letter.previous = index
			}
			this.line(
				Array.map(
					path,
					(n, i) => (i % 2 === 0 ? at + left : y + letter.by) + n * style.unit + this.jitter(style.unit * 0.16)
				),
				style.width * style.unit,
				style.colour
			)
		})
	}
	tick(x: number, y: number) {
		this.line(moved([5, 30, 15, 7, 12, 34, 24, 5, 20, 35, 32, 9, 29, 33, 35, 20], {x, y}), 5, RED)
		this.line([x + 6, y + 17, x + 17, y + 31, x + 42, y - 7], 6.4)
	}
}

class PaperError extends Schema.TaggedError<PaperError, {readonly brand: unique symbol}>()('PaperError', {}) {}

export function canvasOf(width: number, height: number) {
	const g = document.createElement('canvas').getContext('2d')
	if (Predicate.isNull(g)) throw PaperError.make({})
	const pen = new Pen(g)
	pen.resize(width, height)
	return pen
}
