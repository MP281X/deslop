// What the hero wears, painted with the same brushes as the walls: one sheet of 2.4 metres.
import {Array, MutableRef, Tuple} from 'effect'

import {DARK, INK} from './paint.ts'
import {Sheet, blend} from './sheet.ts'
import type {Paint, Spot} from './sheet.ts'

import {forRange} from '#rules/math.ts'
import {GEAR_HIGH} from '#shape/carve.ts'

// The bone white of what he wears.
const BONE = '#ece3d1'

type Area = readonly [x: number, y: number, w: number, h: number]

function inside(s: Sheet, area: Area, draw: (x: number, y: number, w: number, h: number) => void) {
	const right = area[0] + area[2]
	const low = area[1] + area[3]
	s.within(
		[
			[area[0], area[1]],
			[right, area[1]],
			[right, low],
			[area[0], low]
		],
		() => {
			draw(area[0], area[1], area[2], area[3])
		}
	)
}

function woven(s: Sheet, area: Area, colours: readonly [Paint, Paint, Paint], thick = 1) {
	const size = area[2] * area[3] * thick
	s.rect(area[0], area[1], area[2], area[3], {col: colours[0], hi: 128, sh: 14})
	forRange(0, size * 34, 1, () => {
		const x = area[0] + s.r(0, area[2])
		const y = area[1] + s.r(-0.1, area[3])
		const l = s.r(0.1, 0.42)
		const k = s.r()
		s.pen(
			[
				[x, y],
				[x + s.r(-0.02, 0.02), y + l * 0.5],
				[x + s.r(-0.03, 0.03), y + l]
			],
			s.r(0.01, 0.052),
			{col: k > 0.5 ? colours[1] : colours[2], hi: 118 + k * 24, k: s.r(0.25, 0.75)}
		)
	})
	forRange(0, size * 70, 1, () => {
		s.pen(s.scratch(area, [-0.012, 0.012, 0.03, 0.16]), s.r(0.003, 0.007), {
			col: s.r() < 0.6 ? INK : colours[1],
			hi: 104,
			k: 0.7
		})
	})
}

// Cast in boards, like the walls, only finer.
function castIn(s: Sheet, area: Area, colours: readonly [Paint, Paint, Paint], board: number) {
	const right = area[0] + area[2]
	const size = area[2] * area[3]
	s.rect(area[0], area[1], area[2], area[3], {col: colours[0], hi: 128, sh: 16})
	forRange(area[1], area[1] + area[3], board, y => {
		const x = MutableRef.make(area[0] - s.r(0, 0.3))
		while (MutableRef.get(x) < right) {
			const l = s.r(0.3, 0.7)
			const q = s.r()
			s.rect(MutableRef.get(x), y, l, board, {
				col: blend(colours[0], q > 0.5 ? colours[1] : colours[2], Math.abs(q - 0.5) * 0.7),
				hi: 120 + q * 16,
				sh: 16
			})
			MutableRef.set(x, MutableRef.get(x) + l)
		}
		s.pen(
			[
				[area[0], y],
				[right, y + s.r(-0.003, 0.003)]
			],
			0.005,
			{col: colours[2], hi: 90, k: 0.8}
		)
	})
	forRange(0, size * 30, 1, () => {
		s.pen(s.scratch(area, [0.04, 0.16, -0.006, 0.006]), s.r(0.003, 0.008), {
			col: s.r() < 0.6 ? colours[2] : colours[1],
			hi: 112,
			k: 0.6
		})
	})
	forRange(0, size * 9, 1, () => {
		s.blob(
			area[0] + s.r(0, area[2]),
			area[1] + s.r(0, area[3]),
			s.r(0.004, 0.012),
			{col: INK, hi: 60, k: 0.9, sh: 5},
			0.5
		)
	})
}

// From the left, from the top: cape 1.8 x 1.3, stone 0.6 x 1.3; lining 1.8 x 0.6, mask; bandage, leather, steel.
export function gear() {
	const s = new Sheet(52, GEAR_HIGH, 2048)
	const cape: Area = [0, 0, 1.8, 1.3]
	const leather: Area = [0.6, 1.9, 0.6, 0.5]
	inside(s, cape, () => {
		castIn(s, cape, ['#a39aa9', '#c3bac4', '#7b7288'], 0.21)
		forRange(1, 8, 1, i => {
			for (const y of [0.3, 1.16]) s.blob(i * 0.21 - 0.04, y, 0.014, {col: INK, hi: 30, sh: 10}, 0.1)
		})
		// Dirt has splashed up from the ground.
		const col = '#5a5166'
		const up = 0.3
		const low = cape[1] + cape[3]
		forRange(0, cape[2] * 46, 1, () => {
			const x = cape[0] + s.r(0, cape[2])
			const l = s.r(0.03, up) * (0.4 + 0.6 * s.r())
			s.shape(
				[
					[x - s.r(0.01, 0.04), low + 0.02],
					[x - 0.006, low - l * 0.6],
					[x, low - l],
					[x + 0.008, low - l * 0.5],
					[x + s.r(0.01, 0.05), low + 0.02]
				],
				{col, k: 0.42}
			)
		})
		forRange(0, cape[2] * 26, 1, () => {
			s.blob(cape[0] + s.r(0, cape[2]), low - s.r() ** 2 * up, s.r(0.004, 0.018), {col, hi: 120, k: 0.8, sh: 0}, 0.6)
		})
	})
	inside(s, [1.8, 0, 0.6, 1.3], () => {
		castIn(s, [1.8, 0, 0.6, 1.3], ['#e4d9c7', '#f6eddd', '#b8ab9c'], 0.125)
	})
	inside(s, [0, 1.3, 1.8, 0.6], () => {
		woven(s, [0, 1.3, 1.8, 0.6], ['#ffffff', '#ffffff', '#cfcfcf'])
	})
	inside(s, [1.8, 1.3, 0.6, 0.6], (x, y, w, h) => {
		const cx = x + 0.3
		const cy = y + 0.3
		s.rect(x, y, w, h, {col: '#f6eee0', hi: 128, sh: 60})
		forRange(0, 40, 1, () => {
			const a: Spot = [x + s.r(0, w), y + s.r(0, h)]
			s.pen([a, [a[0] + s.r(-0.03, 0.03), a[1] + s.r(0.05, 0.22)]], s.r(0.006, 0.03), {
				col: s.pick(['#fffaf0', '#dccfbb', '#cdbfae']),
				hi: 128,
				k: 0.5
			})
		})
		s.hatch(cx + 0.15, cy + 0.1, 0.09, INK, 11, 0.006)
		s.hatch(cx - 0.14, cy + 0.15, 0.07, INK, 8, 0.005)
		s.crack(cx + 0.05, cy - 0.25, 1.9, 0.26, 0.01, INK)
		s.crack(cx - 0.12, cy + 0.05, 0.9, 0.2, 0.008, INK)
		s.crack(cx + 0.14, cy - 0.02, 2.2, 0.2, 0.007, INK)
		forRange(0, 8, 1, () => {
			s.blob(cx + s.r(-0.2, 0.2), cy + s.r(-0.28, 0.28), s.r(0.006, 0.02), {col: DARK, hi: 80, sh: 5}, 0.6)
		})
	})
	inside(s, [0, 1.9, 0.6, 0.5], (x, y, w, h) => {
		s.rect(x, y, w, h, {col: '#ddd2be', hi: 110, sh: 10})
		forRange(0, 13, 1, i => {
			const Y = y + i * 0.042
			s.shape(
				[
					[x, Y],
					[x + w, Y + 0.022],
					[x + w, Y + 0.06],
					[x, Y + 0.038]
				],
				{col: s.pick(['#efe6d5', '#d9cdb8', '#e6dbc7']), hi: 135 + (i % 2) * 10, sh: 10}
			)
			s.pen(
				[
					[x, Y + 0.038],
					[x + w, Y + 0.06]
				],
				0.0075,
				{col: INK, hi: 50}
			)
		})
		forRange(0, 40, 1, () => {
			s.blob(x + s.r(0, w), y + s.r(0, h), s.r(0.004, 0.02), {col: s.pick([DARK, '#b7a48f', '#5a4f55']), k: 0.7}, 0.6)
		})
	})
	inside(s, leather, () => {
		woven(s, leather, ['#2a2430', '#4d4352', INK])
		const studs = Array.makeBy(18, () => Tuple.make(0.6 + s.r(0, 0.6), 1.9 + s.r(0, 0.5), s.r(0.006, 0.026)))
		for (const p of studs) {
			s.blob(p[0], p[1], p[2] * 1.3, {col: INK, hi: 100, k: 0.8, sh: 5}, 0.6)
			s.blob(p[0], p[1], p[2], {col: DARK, hi: 150, k: 0.9, sh: 10}, 0.7)
		}
	})
	inside(s, [1.2, 1.9, 0.6, 0.5], (x, y, w, h) => {
		s.rect(x, y, w, h, {col: '#cfd0d3', hi: 150, sh: 200})
		forRange(0, 60, 1, () => {
			const X = x + s.r(0, w)
			const Y = y + s.r(0, h)
			s.pen(
				[
					[X, Y],
					[X + s.r(-0.01, 0.01), Y + s.r(0.05, 0.25)]
				],
				s.r(0.003, 0.012),
				{col: s.pick(['#f3f2ee', '#a7a6b2', '#77748a', INK]), hi: 150, k: 0.6}
			)
		})
	})
	inside(s, [1.8, 1.9, 0.6, 0.5], () => {
		woven(s, [1.8, 1.9, 0.6, 0.5], [BONE, '#ffffff', '#bdb2a4'], 0.8)
	})
	return s
}
