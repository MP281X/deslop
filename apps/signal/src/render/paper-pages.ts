// The painter's pages as lists of strokes. Twelve numbers each: middle, half length, half width; angle, bend, how dry,
// seed; tone, hue, how strong, and what it is (0 a brush, 1 a stone, 2 a wash, 3 where a wash stopped, 4 the whole page).
import {Array, Number, Tuple, pipe} from 'effect'

import {Dice, acrossEdges, fraction} from './dice.ts'

import {atNum} from '#rules/math.ts'

// Broad gouache: few, flat, covering.
const LONG = [
	{count: 70, dry: 0.1, length: 0.34, range: 0.1, turn: 0.03, width: 0.05},
	{count: 90, dry: 0.3, length: 0.3, range: 0.16, turn: 0.03, width: 0.02},
	{count: 80, dry: 0.5, length: 0.22, range: 0.24, turn: 0.03, width: 0.007}
]
const DABS = [
	{count: 110, dry: 0.1, length: 0.15, range: 0.3, turn: 0.5, width: 0.075},
	{count: 260, dry: 0.14, length: 0.095, range: 0.34, turn: 0.6, width: 0.04},
	{count: 110, dry: 0.4, length: 0.07, range: 0.42, turn: 0.6, width: 0.013}
]

const BRICKS = {across: 16, bricks: true, down: 48, gapX: 0.03, gapY: 0.085}
const STONES = {across: 5, bricks: false, down: 12, gapX: 0.012, gapY: 0.03}

const INKED = {hue: 0.4, tone: 0}

// Each page's own throw. Along the grain, washes, bricks, cut stone, the pen, dabs, and drawn things.
export const PAPER_SEEDS = [1723, 90_001, 5519, 7331, 40_009, 611, 2203] as const

type Brush = {
	readonly count: number
	readonly dry: number
	readonly length: number
	readonly range: number
	readonly turn: number
	readonly width: number
}
type Wall = {
	readonly across: number
	readonly bricks: boolean
	readonly down: number
	readonly gapX: number
	readonly gapY: number
}
type Crack = {readonly angle: number; readonly length: number; readonly steps: number; readonly width: number}

// Every stroke's numbers are thrown in the order they are written here.
class Drawing {
	readonly ink = Array.empty<readonly (readonly number[])[]>()
	readonly paint = Array.empty<readonly (readonly number[])[]>()
	private readonly dice: Dice

	constructor(page: number) {
		this.dice = new Dice(atNum(PAPER_SEEDS, page))
		if (page === 0) this.grain()
		if (page === 1) this.wash({count: 26, hue: 0.13, length: 0.26, tone: 0.1})
		if (page === 2) this.wall(BRICKS)
		if (page === 3) this.wall(STONES)
		if (page === 4) this.hatch()
		if (page === 5) this.dabs()
		if (page === 6) this.drawn()
	}

	// Middle, half length, half width, angle, bend, how dry, tone, hue, how strong, what.
	private rows(stroke: readonly number[]) {
		const x = fraction(atNum(stroke, 0))
		const y = fraction(atNum(stroke, 1))
		const angle = atNum(stroke, 4)
		const seed = this.dice.next()
		const c = Math.abs(Math.cos(angle))
		const s = Math.abs(Math.sin(angle))
		const long = atNum(stroke, 2) * 1.08
		const high = atNum(stroke, 3) * 1.14 + Math.abs(atNum(stroke, 5)) * atNum(stroke, 2)
		return Array.flatMap(acrossEdges(x, c * long + s * high), i =>
			Array.map(acrossEdges(y, s * long + c * high), j => [
				x + i,
				y + j,
				...pipe(stroke, Array.take(7), Array.drop(2)),
				seed,
				...Array.drop(stroke, 7)
			])
		)
	}

	private lay(stroke: readonly number[]) {
		this.paint[this.paint.length] = this.rows(stroke)
	}

	// Middle, half length, half width, angle, bend, how broken, how strong; ink, or scraped back to light.
	private pen(stroke: readonly number[], mark = INKED) {
		this.ink[this.ink.length] = this.rows([...Array.take(stroke, 7), mark.tone, mark.hue, atNum(stroke, 7), 0])
	}

	private brushes(set: readonly Brush[], wild: number) {
		for (const brush of set) {
			const grid = Math.ceil(Math.sqrt(brush.count))
			for (const i of Array.range(0, Number.decrement(brush.count))) {
				const x = ((i % grid) + this.dice.next()) / grid
				const y = (Math.floor(i / grid) + this.dice.next()) / grid
				const curl = (Math.sin(x * 6.283) + Math.cos(y * 12.566)) * 0.42 * wild
				this.lay([
					x,
					y,
					brush.length * this.dice.next(0.6, 1.25),
					brush.width * this.dice.next(0.55, 1.35),
					curl + this.dice.next(-brush.turn, brush.turn),
					this.dice.next(-0.09, 0.09) * (wild > 0 ? 1.6 : 0.5),
					brush.dry * this.dice.next(0.3, 1.5),
					0.5 + (this.dice.next() - 0.5) * brush.range * 1.5,
					0.5 + (this.dice.next() - 0.5),
					this.dice.next(0.86, 1),
					0
				])
			}
		}
	}

	private wash(of: {readonly count: number; readonly hue: number; readonly length: number; readonly tone: number}) {
		this.lay([0.5, 0.5, 0.5, 0.5, 0, 0, 0, 0.5, 0.5, 1, 4])
		for (const i of Array.range(0, Number.decrement(of.count))) {
			this.lay([
				((i % 5) + this.dice.next()) / 5,
				(Math.floor(i / 5) + this.dice.next()) / 5,
				of.length * this.dice.next(0.6, 1.3),
				of.length * this.dice.next(0.45, 0.9),
				this.dice.next(-1, 1),
				0,
				0,
				0.5 + this.dice.next(-of.tone, of.tone),
				0.5 + this.dice.next(-of.hue, of.hue),
				this.dice.next(0.5, 0.9),
				2
			])
		}
		for (const _ of Array.range(1, Math.ceil(of.count * 0.35))) {
			this.lay([
				this.dice.next(),
				this.dice.next(),
				of.length * this.dice.next(0.3, 0.7),
				of.length * this.dice.next(0.2, 0.5),
				this.dice.next(-1, 1),
				0,
				0,
				0.5 + this.dice.next(-of.tone, of.tone) * 0.8,
				0.5 + this.dice.next(-of.hue, of.hue),
				this.dice.next(0.25, 0.5),
				3
			])
		}
	}

	// Along the grain: wood, cloth, metal.
	private grain() {
		this.brushes(LONG, 0)
		for (const _ of Array.range(1, 34)) {
			const x = this.dice.next()
			const y = this.dice.next()
			for (const j of Array.range(0, this.dice.pick(2))) {
				this.pen([
					x + this.dice.next(-0.04, 0.04),
					y + j * this.dice.next(0.007, 0.014),
					this.dice.next(0.05, 0.21),
					this.dice.next(0.0014, 0.0034),
					this.dice.next(-0.035, 0.035),
					this.dice.next(-0.05, 0.05),
					this.dice.next(0.1, 0.42),
					this.dice.next(0.4, 0.85)
				])
			}
		}
		for (const _ of Array.range(1, 3)) this.knot()
		for (const _ of Array.range(1, 34)) {
			this.pen(
				[
					this.dice.next(),
					this.dice.next(),
					this.dice.next(0.03, 0.12),
					this.dice.next(0.0016, 0.004),
					this.dice.next(-0.05, 0.05),
					this.dice.next(-0.05, 0.05),
					this.dice.next(0.3, 0.6),
					this.dice.next(0.4, 0.9)
				],
				{hue: 0.75, tone: 1}
			)
		}
	}

	private knot() {
		const x = this.dice.next()
		const y = this.dice.next()
		const size = this.dice.next(0.005, 0.009)
		for (const side of [-1, 1]) {
			for (const j of [0, 1, 2]) {
				this.pen([
					x,
					y + side * size * (0.62 + j * 0.75),
					0.035 + 0.024 * j,
					0.0022 + this.dice.next(0, 0.001),
					0,
					-side * (0.24 - 0.06 * j),
					0.12,
					0.8
				])
			}
		}
		this.pen([x, y, 0.007, 0.0044, this.dice.next(-0.3, 0.3), 0, 0, 0.9])
	}

	// For leaves only.
	private dabs() {
		this.brushes(DABS, 1)
		for (const _ of Array.range(1, 40)) {
			this.pen(
				[
					this.dice.next(),
					this.dice.next(),
					this.dice.next(0.02, 0.07),
					this.dice.next(0.0016, 0.004),
					this.dice.next(-1, 1),
					this.dice.next(-0.09, 0.09),
					this.dice.next(0.3, 0.6),
					this.dice.next(0.4, 0.8)
				],
				{hue: 0.7, tone: 1}
			)
		}
	}

	// The bed first, everything between the stones a little darker, then the stones, a few left out where one stroke
	// covers many.
	private wall(of: Wall) {
		const w = 1 / of.across
		const h = 1 / of.down
		this.wash({count: 26, hue: 0.1, length: 0.22, tone: 0.07})
		this.lay([0.5, 0.5, 0.5, 0.5, 0, 0, 0, 0.4, 0.47, 0.6, 4])
		for (const j of Array.range(0, Number.decrement(of.down))) {
			for (const i of Array.range(0, Number.decrement(of.across))) {
				const x = (i + 0.5 + (j % 2 === 1 ? 0.5 : 0)) * w
				const y = (j + 0.5) * h
				if (Math.sin(x * 12.566 + 1.3) * Math.cos(y * 12.566 + 0.4) + this.dice.next(-0.7, 0.7) <= 0.62 || !of.bricks) {
					this.stone(of, x, y)
				}
			}
		}
	}

	private stone(of: Wall, middleX: number, middleY: number) {
		const w = 1 / of.across
		const h = 1 / of.down
		const rare = this.dice.next()
		const dark = rare < 0.05 ? -0.11 : 0
		const tone = 0.5 + (this.dice.next() - 0.5) * (of.bricks ? 0.13 : 0.1) + (rare > 0.95 ? 0.09 : dark)
		const x = middleX + this.dice.next(-0.02, 0.02) * w
		const y = middleY + this.dice.next(-0.04, 0.04) * h
		this.lay([
			x,
			y,
			w * (0.5 - of.gapX) * this.dice.next(0.96, 1.02),
			h * (0.5 - of.gapY) * this.dice.next(0.94, 1.04),
			this.dice.next(-0.012, 0.012) * (of.bricks ? 1 : 0.4),
			0,
			0.1,
			tone,
			0.5 + (this.dice.next() - 0.5) * 0.4,
			this.dice.next(0.8, 1),
			1
		])
		if (!of.bricks) {
			for (const _ of [0, 1, 2]) {
				this.lay([
					x + this.dice.next(-0.3, 0.3) * w,
					y + this.dice.next(-0.3, 0.3) * h,
					w * this.dice.next(0.12, 0.3),
					h * this.dice.next(0.06, 0.16),
					this.dice.next(-0.25, 0.25),
					0,
					0.35,
					tone + this.dice.next(-0.05, 0.05),
					this.dice.next(0.4, 0.6),
					0.6,
					2
				])
			}
		}
		this.edges(of, x, y)
	}

	// Light on the upper edge, ink in the joints.
	private edges(of: Wall, x: number, y: number) {
		const w = 1 / of.across
		const h = 1 / of.down
		if (this.dice.next() < 0.1) {
			this.pen(
				[
					x + this.dice.next(-0.1, 0.1) * w,
					y - h * (0.5 - of.gapY) * 0.9,
					w * this.dice.next(0.2, 0.4),
					h * 0.05,
					0,
					0,
					this.dice.next(0.1, 0.4),
					this.dice.next(0.5, 0.9)
				],
				{hue: 0.7, tone: 1}
			)
		}
		if (this.dice.next() < 0.3) {
			this.pen([
				x,
				y + h * 0.5,
				w * this.dice.next(0.3, 0.52),
				h * (of.bricks ? 0.075 : 0.03),
				this.dice.next(-0.01, 0.01),
				0,
				this.dice.next(0.1, 0.4),
				this.dice.next(0.5, 0.95)
			])
		}
		if (this.dice.next() < 0.2) {
			this.pen([
				x + w * 0.5,
				y,
				h * 0.46,
				h * (of.bricks ? 0.06 : 0.026),
				1.5708 + this.dice.next(-0.04, 0.04),
				0,
				0.15,
				this.dice.next(0.5, 0.9)
			])
		}
	}

	// Hatching in short quick sets, each its own direction, and scratches in two leanings that cross, some in pairs.
	private hatch() {
		for (const _ of Array.range(1, 300)) {
			const x = this.dice.next()
			const y = this.dice.next()
			const a = (this.dice.next() < 0.72 ? -0.78 : 0.62) + this.dice.next(-0.16, 0.16)
			const n = 4 + this.dice.pick(8)
			const gap = this.dice.next(0.0085, 0.0135)
			const length = this.dice.next(0.022, 0.055)
			for (const j of Array.range(0, Number.decrement(n))) {
				const off = (j - n / 2) * gap
				const short = 1 - (Math.abs(j - n / 2) / n) * 0.7
				this.pen(
					[
						x - Math.sin(a) * off + this.dice.next(-0.004, 0.004),
						y + Math.cos(a) * off,
						length * short * this.dice.next(0.75, 1.2),
						this.dice.next(0.0011, 0.0022),
						a + this.dice.next(-0.05, 0.05),
						this.dice.next(-0.06, 0.06),
						this.dice.next(0, 0.36),
						this.dice.next(0.45, 1)
					],
					{hue: 0, tone: 1}
				)
			}
		}
		for (const _ of Array.range(1, 74)) {
			const x = this.dice.next()
			const y = this.dice.next()
			const a = (this.dice.next() < 0.6 ? 0.95 : -0.55) + this.dice.next(-0.16, 0.16)
			const length = this.dice.next(0.05, 0.19)
			const strong = this.dice.next(0.35, 1)
			const mark = {hue: 1, tone: 0}
			this.pen(
				[
					x,
					y,
					length,
					this.dice.next(0.0006, 0.0012),
					a,
					this.dice.next(-0.02, 0.02),
					this.dice.next(0.12, 0.45),
					strong
				],
				mark
			)
			if (this.dice.next() < 0.3) {
				this.pen(
					[
						x + this.dice.next(0.006, 0.014),
						y + this.dice.next(-0.01, 0.01),
						length * this.dice.next(0.4, 0.8),
						0.0006,
						a + this.dice.next(-0.03, 0.03),
						0,
						0.3,
						strong * 0.7
					],
					mark
				)
			}
		}
	}

	// Four by four of them: cracks, laid wide enough to stay a line when he stands on them; plaster that is gone; chips.
	private drawn() {
		for (const cell of Array.range(0, 15)) {
			const x = ((cell % 4) + 0.5) / 4
			const y = (Math.floor(cell / 4) + 0.5) / 4
			if (cell < 7) {
				const from = [x + this.dice.next(-0.05, 0.05), y - 0.105 * this.dice.next(0.3, 0.9)] as const
				const angle = 1.57 + this.dice.next(-0.6, 0.6)
				const length = this.dice.next(0.01, 0.016)
				this.crack([x, y], from, {angle, length, steps: 7, width: this.dice.next(0.0032, 0.0044)})
			} else if (cell < 12) {
				this.plaster(x, y)
			} else {
				this.chips(x, y)
			}
		}
	}

	private crack(middle: readonly [number, number], from: readonly [number, number], of: Crack) {
		const at = {angle: of.angle, x: from[0], y: from[1]}
		for (const j of Array.range(0, Number.decrement(of.steps))) {
			const m = of.length * this.dice.next(0.5, 1.3)
			const x = Math.cos(at.angle)
			const y = Math.sin(at.angle)
			this.pen(
				[
					at.x + x * m,
					at.y + y * m,
					m * 1.18,
					of.width * (1 - (j / of.steps) * 0.4),
					at.angle,
					this.dice.next(-0.1, 0.1),
					0,
					1
				],
				{hue: 0, tone: 1}
			)
			at.x += 2 * m * x
			at.y += 2 * m * y
			if (Math.abs(at.x - middle[0]) > 0.105 * 0.8 || Math.abs(at.y - middle[1]) > 0.105 * 0.8) return
			if (of.steps > 4 && this.dice.next() < 0.45) {
				const angle = at.angle + this.dice.sign(0.5) * this.dice.next(0.6, 1.2)
				this.crack(middle, [at.x, at.y], {angle, length: of.length * 0.6, steps: 3, width: of.width * 0.75})
			}
			at.angle += this.dice.next(-0.75, 0.75)
		}
	}

	// Some corners, and a drawn rim on the shaded side.
	private plaster(x: number, y: number) {
		const start = this.dice.next(0, 6.28)
		const corners = Array.makeBy(9, j => {
			const angle = start + (j * 6.283) / 9
			return Tuple.make(
				x + Math.cos(angle) * 0.105 * this.dice.next(0.35, 0.8),
				y + Math.sin(angle) * 0.105 * this.dice.next(0.28, 0.62)
			)
		})
		Array.forEach(corners, (p, j) => {
			const q = corners[Number.increment(j) % 9] ?? p
			const middleX = (p[0] + q[0]) / 2
			const middleY = (p[1] + q[1]) / 2
			const half = Math.hypot(q[0] - p[0], q[1] - p[1]) / 2
			const turn = Math.atan2(q[1] - p[1], q[0] - p[0])
			for (const nth of Array.range(0, 5)) {
				const m = 0.12 + nth * 0.16
				const long = half * (0.25 + m) * 1.02
				this.lay([x + (middleX - x) * m, y + (middleY - y) * m, long, 0.105 * 0.09, turn, 0, 0, 0, 1, 1, 1])
			}
			if (middleY < y || this.dice.next() < 0.35) {
				this.pen([middleX, middleY, half * 1.12, 0.0019, turn, this.dice.next(-0.05, 0.05), 0.1, 1], {hue: 0, tone: 1})
			}
		})
		if (this.dice.next() < 0.7) {
			this.crack([x, y], corners[2] ?? [x, y], {angle: this.dice.next(0, 6.28), length: 0.009, steps: 4, width: 0.003})
		}
	}

	private chips(x: number, y: number) {
		for (const _ of Array.range(1, 7)) {
			const angle = this.dice.next(0, 6.28)
			const far = 0.105 * this.dice.next(0, 0.6)
			this.pen(
				[
					x + Math.cos(angle) * far,
					y + Math.sin(angle) * far,
					this.dice.next(0.003, 0.008),
					this.dice.next(0.0014, 0.0032),
					this.dice.next(-1, 1),
					this.dice.next(-0.2, 0.2),
					0,
					1
				],
				{hue: 0, tone: 1}
			)
		}
	}
}

export function drawPage(page: number) {
	const drawing = new Drawing(page)
	return {
		ink: Float32Array.from(Array.flatten(Array.flatten(drawing.ink))),
		paint: Float32Array.from(Array.flatten(Array.flatten(drawing.paint)))
	}
}
