// Every surface of the town, drawn by hand in code, and the clouds over it.
import {Array, MutableRef, Number, Order, Tuple, pipe} from 'effect'

import {Sheet, blank, blend} from './sheet.ts'
import type {Paint, Spot} from './sheet.ts'

import {forRange} from '#rules/math.ts'
import {Chance} from '#shape/chance.ts'

const BASE = '#cfc6b6'
const CHIP = '#efe7d8'
const LOUD = '#ff4a1c'
const PALE = '#f3ead9'
const METAL = '#2b2733'
const GROUT = '#6e675f'
const FACE = '#fbf3e4'
const BOARD = 0.25
const CLOUD_WIDE = 2048
const WHOLE = [0, 0, 2, 2] as const

export const INK = '#17121f'
export const DARK = '#8d8478'

const TAU = Math.PI * 2

// The marks of the boards it was cast in.
function boards(s: Sheet) {
	forRange(0, Number.round(s.tall / BOARD, 0), 1, i => {
		const y = i * BOARD
		const x = MutableRef.make(-s.r(0, 1.5))
		while (MutableRef.get(x) < s.wide) {
			const left = MutableRef.get(x)
			const l = s.r(1.2, 2.6)
			const k = s.r()
			s.rect(left, y, l, BOARD, {col: blend(BASE, k > 0.5 ? CHIP : DARK, Math.abs(k - 0.5) * 0.75), hi: 118 + k * 22})
			forRange(0, 7, 1, () => {
				const Y = y + s.r(0.02, BOARD - 0.02)
				const X = left + s.r(0, l * 0.6)
				s.pen(
					[
						[X, Y],
						[X + s.r(0.3, 0.9), Y + s.r(-0.02, 0.02)]
					],
					s.r(0.004, 0.011),
					{col: DARK, hi: 104, k: s.r(0.25, 0.7)}
				)
			})
			if (s.r() < 0.45) {
				const X = left + s.r(0.2, l)
				for (const q of [3, 2, 1]) {
					s.blob(X, y + BOARD / 2, q * 0.022, {col: q === 2 ? BASE : DARK, hi: 110, k: 0.7}, 0.15, 0.6)
				}
			}
			s.pen(
				[
					[left, y],
					[left, y + BOARD]
				],
				0.014,
				{col: INK, hi: 70, k: 0.8}
			)
			MutableRef.set(x, left + l)
		}
		s.pen(
			[
				[0, y],
				[s.wide, y]
			],
			s.r(0.006, 0.02),
			{col: INK, k: 0.75}
		)
	})
}

function holes(s: Sheet) {
	const k = s.tall / 4
	forRange(0, 26 * k, 1, () => {
		s.drip(s.r(0, s.wide), s.r(0, s.tall), s.r(0.3, 1.5), s.r(0.02, 0.1), DARK, 0.22)
	})
	forRange(1, s.wide, 2, x => {
		forRange(0.62, s.tall, 1.5, y => {
			s.blob(x, y, 0.062, {col: INK, hi: 20, sh: 10}, 0.1)
			s.blob(x + 0.012, y + 0.014, 0.043, {col: DARK, hi: 40, sh: 10}, 0.1)
			s.drip(x, y + 0.05, s.r(0.3, 1), 0.03, LOUD, 0.35)
		})
	})
	forRange(0, 5 * k, 1, () => {
		const x = s.r(0.3, s.wide - 0.3)
		const y = s.r(0.3, s.tall - 0.3)
		const size = s.r(0.08, 0.26)
		s.blob(x + 0.02, y + 0.03, size * 1.08, {col: INK, hi: 60, sh: 5}, 0.5)
		s.blob(x, y, size, {col: DARK, hi: 70, sh: 5}, 0.5)
		forRange(0, 14, 1, () => {
			s.blob(
				x + s.r(-size, size) * 0.6,
				y + s.r(-size, size) * 0.6,
				s.r(0.01, 0.03),
				{col: s.pick([CHIP, BASE, INK]), hi: s.r(80, 120), sh: 10},
				0.3
			)
		})
		s.hatch(x + size, y + size * 0.8, size * 0.7, INK, 6)
	})
	forRange(0, 3 * k, 1, () => {
		s.crack(s.r(0, s.wide), s.r(0, s.tall), s.r(0, TAU), s.r(0.6, 1.8), 0.032, INK)
	})
}

export function wall() {
	const s = new Sheet(5, 4, 2048).coat(BASE)
	boards(s)
	holes(s)
	return s
}

// Our own blank mask, eight metres high.
export function mural() {
	const s = new Sheet(9, 8, 2048).coat(BASE)
	boards(s)
	holes(s)
	const k = 0.93
	s.blob(4.4, 3.4, 2.75, {col: LOUD, k}, 0.02)
	const face: readonly Spot[] = [
		[2.9, 2.6],
		[3.6, 1.5],
		[5.2, 1.15],
		[5.9, 1.9],
		[5.95, 5.1],
		[5.3, 5.9],
		[3.5, 5.9],
		[2.95, 5.3]
	]
	const areas: readonly (readonly [Paint, readonly Spot[]])[] = [
		[FACE, face],
		[
			blend(FACE, DARK, 0.6),
			[
				[5.2, 1.15],
				[5.9, 1.9],
				[5.95, 5.1],
				[5.3, 5.9],
				[5, 5.9],
				[5.15, 2]
			]
		],
		[
			INK,
			[
				[3.35, 3.3],
				[4.25, 3.45],
				[4.2, 3.72],
				[3.4, 3.58]
			]
		],
		[
			INK,
			[
				[4.6, 3.47],
				[5.05, 3.4],
				[5.05, 3.62],
				[4.62, 3.73]
			]
		],
		[
			INK,
			[
				[2.2, 8],
				[2.7, 6.3],
				[3.5, 5.9],
				[5.3, 5.9],
				[6.6, 6.5],
				[7.4, 8]
			]
		]
	]
	for (const area of areas) s.shape(area[1], {col: area[0], k})
	s.ink([...face, [2.9, 2.6]], 0.1625, INK)
	s.ink(
		[
			[5.2, 1.15],
			[5.15, 2],
			[5, 5.9]
		],
		0.07,
		INK
	)
	forRange(0, 9, 1, i => {
		s.ink(
			[
				[2.6 + i * 0.5, 6.35 + s.r(0, 0.2)],
				[2.3 + i * 0.62, 8]
			],
			s.r(0.02, 0.06),
			FACE
		)
	})
	s.hatch(5.5, 4.8, 0.7, INK, 13, 0.03)
	forRange(0, 8, 1, i => {
		const t = -2.9 + i * 0.36
		s.ink(
			[
				[4.4 + Math.cos(t) * 2.95, 3.4 + Math.sin(t) * 2.95],
				[4.4 + Math.cos(t) * (2.95 + s.r(0.4, 1.1)), 3.4 + Math.sin(t) * 3.75]
			],
			0.07,
			INK
		)
	})
	forRange(0, 24, 1, () => {
		s.drip(s.r(1.6, 7), s.r(3, 7), s.r(0.4, 1.8), s.r(0.012, 0.03), s.pick([LOUD, INK, FACE]), 0.85)
	})
	forRange(0, 46, 1, () => {
		s.blob(s.r(0, 8), s.r(0, 8), s.r(0.03, 0.2), {col: BASE, hi: 70, sh: 10}, 0.7)
	})
	forRange(0, 5, 1, () => {
		s.crack(s.r(0, 8), s.r(0, 8), s.r(0, 6), s.r(1, 3), 0.035, INK)
	})
	return s
}

function flagstone(s: Sheet, x: number, y: number) {
	const q = 0.022
	const col = s.pick(['#bdb4a5', '#c9c0b0', '#b0a799', '#d3cabb'])
	const a: Spot = [x + q + s.r(0, 0.03), y + q]
	const b: Spot = [Number.increment(x) - q, y + q + s.r(0, 0.03)]
	const c: Spot = [Number.increment(x) - q - s.r(0, 0.03), Number.increment(y) - q]
	const d: Spot = [x + q, Number.increment(y) - q - s.r(0, 0.03)]
	// Half a stone leaves on one side and comes in on the other.
	for (const w of [0, 4]) {
		s.shape(
			Array.map([a, b, c, d], p => Tuple.make(p[0] + w, p[1])),
			{col, hi: 135, sh: 40}
		)
	}
	const middle = x + 0.5
	forRange(0, 5, 1, () => {
		s.blob(
			middle + s.r(-0.4, 0.4),
			y + 0.5 + s.r(-0.4, 0.4),
			s.r(0.04, 0.2),
			{col: blend(col, s.pick([CHIP, DARK]), 0.4), k: 0.35},
			0.6
		)
	})
	s.pen([d, a, b], 0.02, {col: CHIP, hi: 160, k: 0.8})
	s.pen([b, c, d], 0.0375, {col: INK, hi: 40})
	if (s.r() < 0.45) s.crack(middle + s.r(-0.3, 0.3), y + s.r(0.1, 0.5), s.r(0, 6), s.r(0.3, 0.9), 0.02, INK)
	if (s.r() < 0.4) s.hatch(middle + 0.25, y + 0.78, 0.13, INK, 6)
}

export function paving() {
	const s = new Sheet(6, 4, 2048).coat(GROUT, 40)
	forRange(0, 4, 1, j => {
		forRange(-1, 4, 1, i => {
			flagstone(s, i + (j % 2) * 0.5, j)
		})
	})
	forRange(0, 160, 1, () => {
		s.blob(s.r(0, 4), s.r(0, 4), s.r(0.004, 0.012), {col: s.pick([INK, CHIP]), hi: 120, k: 0.8}, 0.6)
	})
	return s
}

export function tiles() {
	const s = new Sheet(7, 2, 1024).coat(GROUT, 60)
	const q = 0.2
	forRange(0, 100, 1, n => {
		const x = (n % 10) * q
		const y = Math.floor(n / 10) * q
		if (s.r() < 0.05) {
			s.blob(x + 0.1, y + 0.1, 0.05, {col: DARK, hi: 50, sh: 0})
			return
		}
		s.rect(x + 0.008, y + 0.008, q - 0.016, q - 0.016, {
			col: blend(s.pick(['#e9e1d2', '#ded5c4', '#f1eadc']), '#000000', s.r(0, 0.12)),
			hi: 170 + s.r(-9, 9),
			sh: 190
		})
		s.pen(
			[
				[x + 0.02, y + 0.17],
				[x + 0.02, y + 0.02],
				[x + 0.17, y + 0.02]
			],
			0.012,
			{col: '#ffffff', hi: 190, k: 0.5}
		)
		s.pen(
			[
				[x + 0.02, y + q - 0.01],
				[x + q - 0.01, y + q - 0.01],
				[x + q - 0.01, y + 0.02]
			],
			0.012,
			{col: INK, hi: 80, k: 0.8}
		)
	})
	forRange(0, 4, 1, () => {
		s.crack(s.r(0, 2), s.r(0, 2), s.r(0, 6), s.r(0.5, 1.2), 0.012, INK)
	})
	return s
}

export function metal() {
	const s = new Sheet(8, 2, 1024).coat(METAL, 130, 150)
	forRange(0, 2, 0.125, y => {
		s.rect(0, y, 2, 0.035, {col: blend(METAL, '#ffffff', 0.35), hi: 190, sh: 210})
		s.rect(0, y + 0.085, 2, 0.04, {col: blend(METAL, INK, 0.55), hi: 70, sh: 60})
		s.pen(
			[
				[0, y + 0.122],
				[2, y + 0.122]
			],
			0.012,
			{col: INK, hi: 40}
		)
	})
	forRange(0, 34, 1, () => {
		const x = s.r(0, 2)
		const y = s.r(0, 2)
		const size = s.r(0.015, 0.09)
		s.blob(x, y, size * 1.35, {col: CHIP}, 0.6)
		s.blob(x, y, size, {col: LOUD, hi: 90, sh: 10}, 0.6)
		s.blob(x, y, size * 0.5, {col: INK, hi: 80, sh: 5}, 0.6)
		if (s.r() < 0.6) s.drip(x, y, s.r(0.1, 0.5), size * 0.4, LOUD, 0.6)
	})
	forRange(0, 14, 1, () => {
		s.pen(s.scratch(WHOLE, [-0.3, 0.3, 0.05, 0.2]), 0.008, {col: CHIP, hi: 150})
	})
	return s
}

export function cloth() {
	const s = new Sheet(10, 2, 1024)
	forRange(0, 4, 1, i => {
		s.rect(i * 0.5, 0, 0.5, 2, {col: i % 2 === 0 ? LOUD : PALE, hi: 130, sh: 10})
		s.pen(
			[
				[i * 0.5, 0],
				[i * 0.5, 2]
			],
			0.016,
			{col: INK, hi: 90}
		)
	})
	forRange(0, 90, 1, () => {
		s.pen(s.scratch(WHOLE, [-0.03, 0.03, 0.1, 0.5]), 0.007, {col: INK, hi: 110, k: 0.35})
	})
	forRange(0, 20, 1, () => {
		s.blob(s.r(0, 2), s.r(0, 2), s.r(0.024, 0.08), {col: DARK, k: 0.3}, 0.6)
	})
	return s
}

const PICTURES: readonly ((s: Sheet, x: number, y: number) => void)[] = [
	(s, x, y) => {
		s.blob(Number.increment(x), y + 0.85, 0.62, {col: CHIP}, 0.05)
		s.blob(Number.increment(x), y + 0.85, 0.42, {col: LOUD}, 0.05)
		s.blob(Number.increment(x), y + 0.85, 0.18, {col: INK}, 0.05)
	},
	(s, x, y) => {
		forRange(0, 9, 1, j => {
			s.ink(
				[
					[x + 0.2, y + 0.25 + j * 0.13],
					[Number.increment(x), y + 0.1 + j * 0.13],
					[x + 1.8, y + 0.35 + j * 0.12]
				],
				0.06,
				j % 3 === 0 ? LOUD : INK
			)
		})
	},
	(s, x, y) => {
		s.shape(
			[
				[x + 0.5, y + 1.35],
				[x + 0.65, y + 0.35],
				[x + 1.3, y + 0.2],
				[x + 1.5, y + 1.35]
			],
			{col: CHIP}
		)
		s.shape(
			[
				[x + 0.75, y + 0.75],
				[x + 1.2, y + 0.8],
				[x + 1.18, y + 0.92],
				[x + 0.76, y + 0.88]
			],
			{col: INK}
		)
	},
	(s, x, y) => {
		forRange(0, 5, 1, j => {
			const a = j * 1.256
			s.shape(
				[
					[Number.increment(x), y + 0.85],
					[Number.increment(x) + Math.cos(a) * 0.7, y + 0.85 + Math.sin(a) * 0.7],
					[Number.increment(x) + Math.cos(a + 0.6) * 0.7, y + 0.85 + Math.sin(a + 0.6) * 0.7]
				],
				{col: j % 2 === 0 ? INK : LOUD}
			)
		})
	}
]

export function posters() {
	const s = new Sheet(11, 4, 1024).coat(BASE)
	const paper = [LOUD, CHIP, INK, PALE] as const
	const print = [CHIP, INK, LOUD, LOUD] as const
	Array.forEach(PICTURES, (draw, i) => {
		const x = (i % 2) * 2
		const y = i > 1 ? 2 : 0
		s.rect(x, y, 2, 2, {col: paper[i] ?? BASE, hi: 128, sh: 40})
		draw(s, x, y)
		forRange(0, 3, 1, j => {
			s.ink(
				[
					[x + 0.25, y + 1.6 + j * 0.11],
					[x + s.r(1.1, 1.7), y + 1.6 + j * 0.11]
				],
				0.05,
				print[i] ?? INK
			)
		})
		s.pen(
			[
				[x + s.r(0.4, 1.6), y],
				[x + s.r(0.4, 1.6), y + 2]
			],
			0.02,
			{col: CHIP, hi: 100, k: 0.7}
		)
		forRange(0, 5, 1, () => {
			s.blob(x + s.pick([0.03, 1.97]), y + s.r(0, 2), s.r(0.04, 0.13), {col: BASE, hi: 128, sh: 0}, 0.7)
		})
	})
	return s
}

type Heap = readonly [x: number, up: number, wide: number, high: number]

function dot(g: CanvasRenderingContext2D, x: number, y: number, size: number, col: string) {
	const c = g
	c.fillStyle = col
	g.beginPath()
	g.arc(x, y, Number.max(1, size), 0, TAU)
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
	g.fill()
}

function drawHead(t: CanvasRenderingContext2D, rand: Chance, k: number, x: number, y: number, size: number) {
	t.save()
	t.beginPath()
	t.arc(x, y, size, 0, TAU)
	t.clip()
	dot(t, x, y, size * 1.5, 'rgb(70,0,0)')
	dot(t, x - size * 0.16, y - size * 0.2, size * 0.95, 'rgb(150,0,0)')
	dot(t, x - size * 0.34, y - size * 0.4, size * 0.86, 'rgb(255,0,0)')
	t.restore()
	if (rand.r() < 0.55) {
		const a = rand.r(-2.6, -1.2)
		const line = t
		line.strokeStyle = 'rgba(60,200,0,.8)'
		line.lineWidth = 1.7 * k
		line.lineCap = 'round'
		t.beginPath()
		t.arc(x, y, size, a, a + rand.r(0.5, 1.3))
		t.stroke()
	}
}

// One heap of round heads, flat below. Red is tone, green the pen, alpha the shape.
function heap(g: CanvasRenderingContext2D, rand: Chance, spec: Heap, floor: number, k: number) {
	const y = floor - spec[1]
	const n = Number.round(spec[2] / 15, 0)
	const heads = pipe(
		Array.range(0, Number.decrement(n)),
		Array.flatMap(i => {
			const u = Number.decrement((i / Number.decrement(n)) * 2)
			const e = (1 - Math.abs(u) ** 1.7) * (0.55 + 0.45 * Math.sin(i * 1.7 + spec[0]))
			return Array.makeBy(3, j => {
				const size = (14 + 26 * e * rand.r(0.6, 1.2)) * k
				return Tuple.make(
					spec[0] + (u * spec[2]) / 2 + rand.r(-8, 8),
					y - size * 0.6 - spec[3] * e * (j / 2) * rand.r(0.7, 1.05),
					size
				)
			})
		}),
		Array.sortWith(head => head[1], Order.Number)
	)
	for (const o of [-CLOUD_WIDE, 0, CLOUD_WIDE]) {
		if (spec[0] + o + spec[2] > 0 && spec[0] + o - spec[2] < CLOUD_WIDE) {
			const t = blank(CLOUD_WIDE, 512)
			t.translate(0, 512 - floor)
			for (const head of heads) dot(t, head[0] + o, head[1], head[2] + Number.increment(2.2 * k), 'rgb(20,255,0)')
			for (const head of heads) drawHead(t, rand, k, head[0] + o, head[1], head[2])
			t.globalCompositeOperation = 'destination-out'
			const fade = t.createLinearGradient(0, y - 14 * k, 0, y + 4)
			fade.addColorStop(0, 'rgba(0,0,0,0)')
			fade.addColorStop(1, 'rgba(0,0,0,1)')
			t.fillStyle = fade
			t.fillRect(0, y - 14 * k, CLOUD_WIDE, 512)
			g.drawImage(t.canvas, 0, floor - 512)
		}
	}
}

export function clouds() {
	const g = blank(CLOUD_WIDE, 1024)
	const rand = new Chance(21)
	const near: readonly Heap[] = [
		[180, 60, 420, 60],
		[640, 90, 300, 40],
		[1050, 50, 520, 85],
		[1500, 95, 300, 35],
		[1830, 60, 420, 70]
	]
	const far: readonly Heap[] = [
		[260, 90, 620, 190],
		[960, 200, 420, 110],
		[1450, 70, 640, 230],
		[1950, 230, 330, 80]
	]
	for (const spec of near) heap(g, rand, spec, 1024, 0.55)
	for (const spec of far) heap(g, rand, spec, 512, 1.15)
	return g.canvas
}
