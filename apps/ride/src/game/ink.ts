// The marks of the hands: strokes of a brush, ink with a bone edge, so they read on dark, bright and grey ground.
import {Array, Function, Number, Option, Predicate, Record, Schema, Tuple, pipe} from 'effect'

import {clamp, hyp2, rng} from '#rules/math.ts'

const BONE = '#f2ecdd'
// The middle of each stroke in a square of 256, with the weight of the hand at each point.
const MARKS: Readonly<Record<Mark, readonly Spine[]>> = {
	across: [
		[
			[10, 150, 5],
			[70, 112, 40],
			[150, 108, 52],
			[244, 140, 6]
		],
		[
			[188, 84, 4],
			[218, 110, 20],
			[246, 140, 6]
		],
		[
			[182, 190, 4],
			[214, 168, 20],
			[246, 142, 6]
		]
	],
	dodge: [
		[
			[14, 86, 6],
			[70, 74, 42],
			[144, 88, 58],
			[204, 130, 46],
			[240, 190, 6]
		],
		[
			[24, 146, 4],
			[80, 138, 26],
			[142, 158, 28],
			[190, 196, 4]
		],
		[
			[60, 202, 3],
			[102, 200, 15],
			[146, 220, 3]
		]
	],
	down: [
		[
			[128, 14, 6],
			[132, 70, 34],
			[126, 140, 32],
			[128, 214, 4]
		],
		[
			[52, 172, 3],
			[84, 200, 17],
			[122, 232, 5]
		],
		[
			[204, 168, 3],
			[174, 200, 17],
			[134, 232, 5]
		]
	],
	hit: [
		[
			[22, 226, 10],
			[58, 186, 46],
			[116, 122, 70],
			[184, 66, 50],
			[240, 22, 6]
		],
		[
			[156, 170, 4],
			[194, 132, 22],
			[236, 90, 4]
		],
		[
			[30, 150, 3],
			[56, 120, 12],
			[92, 88, 3]
		]
	],
	hold: [
		[
			[128, 8, 6],
			[122, 60, 20],
			[130, 120, 22],
			[126, 160, 14]
		],
		[
			[60, 150, 5],
			[62, 206, 30],
			[128, 240, 34],
			[194, 206, 30],
			[198, 150, 5]
		]
	],
	jump: [
		[
			[112, 242, 12],
			[116, 190, 50],
			[126, 124, 56],
			[132, 66, 36],
			[128, 14, 6]
		],
		[
			[38, 134, 6],
			[76, 82, 34],
			[128, 26, 14]
		],
		[
			[222, 122, 6],
			[182, 80, 30],
			[132, 28, 14]
		]
	],
	lock: [
		[
			[60, 40, 5],
			[18, 92, 22],
			[14, 164, 26],
			[58, 222, 6]
		],
		[
			[196, 40, 5],
			[238, 92, 22],
			[242, 164, 26],
			[198, 222, 6]
		],
		[
			[92, 14, 4],
			[128, 30, 26],
			[164, 14, 4]
		]
	],
	look: [
		[
			[16, 128, 5],
			[70, 74, 22],
			[128, 58, 26],
			[186, 74, 22],
			[240, 128, 5]
		],
		[
			[16, 128, 5],
			[70, 180, 18],
			[128, 196, 20],
			[186, 180, 18],
			[240, 128, 5]
		],
		[
			[104, 128, 30],
			[128, 126, 52],
			[152, 128, 30]
		]
	],
	ring: [
		[
			[44, 196, 4],
			[30, 128, 26],
			[66, 62, 30],
			[128, 40, 4]
		],
		[
			[196, 88, 4],
			[224, 150, 24],
			[168, 214, 28],
			[104, 224, 4]
		]
	],
	splash: [
		[
			[128, 128, 44],
			[140, 118, 46],
			[120, 140, 40]
		],
		[
			[128, 100, 14],
			[118, 52, 9],
			[104, 16, 3]
		],
		[
			[156, 128, 14],
			[206, 122, 10],
			[242, 104, 3]
		],
		[
			[136, 156, 14],
			[156, 206, 10],
			[160, 242, 3]
		],
		[
			[100, 140, 14],
			[56, 160, 9],
			[16, 158, 3]
		],
		[
			[152, 104, 10],
			[192, 66, 6],
			[214, 38, 2]
		],
		[
			[104, 152, 10],
			[70, 196, 6],
			[52, 226, 2]
		]
	],
	stroke: [
		[
			[12, 128, 12],
			[44, 122, 40],
			[110, 126, 40],
			[180, 131, 20],
			[246, 129, 3]
		]
	]
}
const LETTERS: Readonly<Record<Letter, readonly Spine[]>> = {
	A: [
		[
			[60, 198, 14],
			[128, 56, 26],
			[198, 198, 14]
		],
		[
			[88, 150, 14],
			[168, 148, 14]
		]
	],
	B: [
		[
			[80, 54, 20],
			[82, 202, 20]
		],
		[
			[74, 58, 12],
			[168, 74, 22],
			[150, 122, 18],
			[84, 126, 12]
		],
		[
			[84, 126, 12],
			[186, 146, 24],
			[160, 196, 22],
			[76, 202, 12]
		]
	],
	D: [
		[
			[80, 56, 20],
			[82, 200, 20]
		],
		[
			[72, 60, 14],
			[172, 76, 24],
			[188, 150, 26],
			[74, 200, 14]
		]
	],
	S: [
		[
			[190, 78, 12],
			[120, 56, 24],
			[76, 98, 24],
			[136, 130, 24],
			[184, 164, 24],
			[128, 202, 24],
			[64, 176, 10]
		]
	],
	W: [
		[
			[46, 66, 14],
			[82, 190, 24],
			[128, 96, 20],
			[174, 190, 24],
			[212, 62, 12]
		]
	],
	X: [
		[
			[70, 60, 14],
			[130, 128, 26],
			[190, 200, 12]
		],
		[
			[190, 58, 12],
			[126, 130, 24],
			[66, 200, 14]
		]
	],
	bar: [
		[
			[60, 116, 10],
			[62, 158, 20],
			[128, 164, 24],
			[194, 158, 20],
			[196, 116, 10]
		]
	],
	shift: [
		[
			[52, 134, 12],
			[128, 50, 26],
			[204, 134, 12]
		],
		[
			[128, 70, 24],
			[128, 206, 24]
		]
	],
	stick: [
		[
			[128, 128, 60],
			[132, 124, 62],
			[126, 132, 58]
		]
	]
}

export const INK = '#080706'
export const RED = '#d8210f'

type Spine = readonly (readonly [number, number, number])[]

export type Mark = typeof Mark.Type
const Mark = Schema.Literals([
	'across',
	'dodge',
	'down',
	'hit',
	'hold',
	'jump',
	'lock',
	'look',
	'ring',
	'splash',
	'stroke'
])
type Letter = typeof Letter.Type
const Letter = Schema.Literals(['A', 'B', 'D', 'S', 'W', 'X', 'bar', 'shift', 'stick'])
export type Cap = typeof Cap.Type
const Cap = Schema.Literals([...Letter.literals, 'mouse', 'wheel'])

type Edge = {
	readonly l: number
	readonly nx: number
	readonly ny: number
	readonly r: number
	readonly x: number
	readonly y: number
}

function curve(a: number, b: number, c: number, d: number, f: number) {
	return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3)
}

// The two edges of a stroke, a little unsteady, like a brush.
function edges(spine: Spine, seed: number) {
	const r = rng(seed)
	const last = Number.decrement(spine.length)
	function at(i: number) {
		return spine[clamp(i, 0, last)] ?? Tuple.make(0, 0, 0)
	}
	const middle = Array.makeBy(31, i => {
		const x = (i / 30) * last
		const k = Number.min(Number.decrement(last), Math.floor(x))
		const [a, b, c, d] = [at(Number.decrement(k)), at(k), at(Number.increment(k)), at(k + 2)] as const
		return {
			w: curve(a[2], b[2], c[2], d[2], x - k),
			x: curve(a[0], b[0], c[0], d[0], x - k),
			y: curve(a[1], b[1], c[1], d[1], x - k)
		}
	})
	return pipe(
		middle,
		Array.mapAccum({u: 0, v: 0}, (old, p, i) => {
			const from = middle[Number.max(0, Number.decrement(i))] ?? p
			const to = middle[Number.min(30, Number.increment(i))] ?? p
			const far = Number.max(0.001, hyp2(to.x - from.x, to.y - from.y))
			const shake = {u: old.u * 0.6 + (r() - 0.5) * 0.42, v: old.v * 0.5 + (r() - 0.5) * 0.42}
			const w = Number.max(1, p.w / 2)
			return Tuple.make(shake, {
				l: w * Number.increment(shake.u),
				nx: (from.y - to.y) / far,
				ny: (to.x - from.x) / far,
				r: w * Number.increment(shake.v),
				x: p.x,
				y: p.y
			} satisfies Edge)
		}),
		Tuple.get(1)
	)
}

// Round a stroke once: along one edge and back along the other.
function outline(line: readonly Edge[]) {
	return [
		...Array.map(line, e => Tuple.make(e.x + e.nx * e.l, e.y + e.ny * e.l)),
		...Array.map(Array.reverse(line), e => Tuple.make(e.x - e.nx * e.r, e.y - e.ny * e.r))
	]
}

type PartOptions = {
	// Which part of the stroke is there, 0 to 1.
	readonly from?: number
	readonly ink?: string
	readonly to?: number
	readonly turn?: number
}

export function rise(from: number, to: number, value: number) {
	const t = clamp((value - from) / (to - from))
	return t * t * (3 - 2 * t)
}

export class Ink {
	w = 1
	h = 1

	private readonly cv: HTMLCanvasElement
	private readonly ctx: Option.Option<CanvasRenderingContext2D>
	private readonly marks = Record.map(MARKS, spines => Array.map(spines, (spine, i) => edges(spine, i * 7 + 3)))
	private readonly letters = Record.map(LETTERS, spines => Array.map(spines, (spine, i) => edges(spine, i * 7 + 5)))
	private d = 1
	private isUsed = false

	constructor(cv: HTMLCanvasElement) {
		this.cv = cv
		this.ctx = Option.fromNullishOr(cv.getContext('2d'))
	}

	size(w: number, h: number, d: number) {
		this.w = w
		this.h = h
		this.d = d
		this.cv.width = Number.round(w * d, 0)
		this.cv.height = Number.round(h * d, 0)
	}

	private brush() {
		Option.map(this.ctx, c => {
			this.isUsed = true
			c.setTransform(this.d, 0, 0, this.d, 0, 0)
		})
		return Option.getOrUndefined(this.ctx)
	}

	begin() {
		if (!this.isUsed) return
		this.brush()?.clearRect(0, 0, this.w, this.h)
		this.isUsed = false
	}

	// One mark: its middle, half sizes in points, how it is turned and how much of it is there.
	put(mark: Mark, x: number, y: number, size: number | readonly [number, number], part: PartOptions = {}) {
		const to = part.to ?? 1
		const from = part.from ?? 0
		if (to - from < 0.02) return
		const [hx, hy] = Predicate.isNumber(size) ? Tuple.make(size, size) : size
		const strokes = this.marks[mark]
		const cos = Math.cos(part.turn ?? 0)
		const sin = Math.sin(part.turn ?? 0)
		const c = this.brush()
		if (Predicate.isUndefined(c)) return
		c.beginPath()
		for (const j of Array.makeBy(strokes.length, Function.identity)) {
			const a = Number.round(clamp(from * strokes.length - j) * 30, 0)
			const b = Number.round(clamp(to * strokes.length - j) * 30, 0)
			const round = b > a ? outline(pipe(strokes[j] ?? [], Array.take(Number.increment(b)), Array.drop(a))) : []
			for (const p of round) {
				const px = Number.decrement(p[0] / 128) * hx
				const py = Number.decrement(p[1] / 128) * hy
				c[p === round[0] ? 'moveTo' : 'lineTo'](x + px * cos - py * sin, y + px * sin + py * cos)
			}
			c.closePath()
		}
		c.lineJoin = 'round'
		c.strokeStyle = INK
		c.lineWidth = 7
		c.stroke()
		c.strokeStyle = BONE
		c.lineWidth = 4.6
		c.stroke()
		c.fillStyle = part.ink ?? INK
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		c.fill()
	}

	// A stroke of the brush from here to there.
	trail(from: readonly [number, number], to: readonly [number, number], w: number, part: PartOptions = {}) {
		const dx = to[0] - from[0]
		const dy = to[1] - from[1]
		this.put('stroke', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, [hyp2(dx, dy) / 2 + w * 0.5, w * 2.4], {
			...part,
			turn: Math.atan2(dy, dx)
		})
	}

	// One short line with a lesson, inside the page.
	say(text: string, x: number, y: number) {
		const c = this.brush()
		if (Predicate.isUndefined(c)) return
		c.font = 'italic 900 20px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif'
		c.textAlign = 'center'
		const half = c.measureText(text).width / 2 + 10
		c.lineJoin = 'round'
		c.translate(clamp(x, half, Number.max(half, this.w - half)), y)
		c.rotate(-0.05)
		c.strokeStyle = INK
		c.lineWidth = 6
		c.strokeText(text, 0, 0)
		c.fillStyle = BONE
		c.fillText(text, 0, 0)
	}

	// A key cut out of paper, with what is written on it.
	key(cap: Cap, x: number, y: number, wide: number, state: {readonly isDown: boolean; readonly isRound?: boolean}) {
		const s = 20
		const w = wide * s
		const r = rng(cap.length * 31 + 5)
		const top = state.isDown ? y + 3 : y
		const count = state.isRound === true ? 14 : 12
		const c = this.brush()
		if (Predicate.isUndefined(c)) return
		c.beginPath()
		for (const i of Array.makeBy(count, Function.identity)) {
			const a = (i / count) * Math.PI * 2 + 0.26
			const q =
				(state.isRound === true ? 1 : 1 / Number.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.86) *
				(0.95 + r() * 0.1)
			c.lineTo(x + Math.cos(a) * q * w, top + Math.sin(a) * q * s)
		}
		c.closePath()
		c.lineJoin = 'round'
		c.strokeStyle = BONE
		c.lineWidth = 7
		c.stroke()
		c.strokeStyle = INK
		c.lineWidth = 4
		c.stroke()
		c.fillStyle = state.isDown ? RED : BONE
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		c.fill()
		c.fillStyle = INK
		if (cap === 'mouse' || cap === 'wheel') {
			c.fillRect(x - w, top - s * 0.14, w * 2, 2.4)
			c.fillRect(x - 1.2, top - s, 2.4, s * 0.86)
			if (cap === 'mouse') c.fillRect(x - w * 0.86, top - s * 0.84, w * 0.8, s * 0.62)
			return
		}
		for (const line of this.letters[cap]) {
			c.beginPath()
			for (const p of outline(line)) {
				c.lineTo(x + Number.decrement(p[0] / 128) * s * 0.92, top + Number.decrement(p[1] / 128) * s * 0.92)
			}
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
			c.fill()
		}
	}
}
