// Three trees, two floating stone isles, and what the lands have of their own: a pine under snow, stones and a soft cushion.
import {Array, Record} from 'effect'

import {IDENTITY_FRAME, Shape, egg, field, rod} from './clay.ts'
import type {Sculpture} from './clay.ts'

const PLAIN = [IDENTITY_FRAME] as const

function treeShape(name: string, seed: number, leafs: number, high: number) {
	const shape = new Shape(name, seed)
	const canopy = Array.makeBy(leafs, i => {
		const angle = i * 2.4
		const dist = 0.25 + shape.rnd() * 0.55
		const y = high + (shape.rnd() - 0.3) * 0.9
		return egg(
			0,
			[Math.cos(angle) * dist, y, Math.sin(angle) * dist],
			[0.36 + shape.rnd() * 0.22, 0.3 + shape.rnd() * 0.16, 0.36 + shape.rnd() * 0.22]
		)
	})
	shape.skin(
		field(
			[
				rod(0, [0, -0.35, 0], [0.06, high * 0.55, 0], 0.15, 0.09),
				rod(0, [0.06, high * 0.55, 0], [0.02, high, 0.05], 0.09, 0.05),
				rod(0, [0.05, high * 0.5, 0], [0.42, high * 0.85, 0.1], 0.06, 0.035),
				rod(0, [0, -0.1, 0], [0.24, -0.3, 0.1], 0.08, 0.04),
				rod(0, [0, -0.1, 0], [-0.2, -0.3, -0.12], 0.08, 0.04)
			],
			PLAIN,
			0.06
		),
		0.07,
		0,
		{size: 0.16, strokes: 12, tilt: 0.1}
	)
	shape.skin(field(canopy, PLAIN, 0.1), 0.1, 1, {along: p => [p[0], -0.8, p[2]], size: 0.26, strokes: 26, tilt: 0.42})
	return shape
}

function isleShape(name: string, seed: number) {
	const shape = new Shape(name, seed)
	function signed() {
		return (shape.rnd() - 0.5) * 2
	}
	shape.skin(
		field(
			[
				egg(0, [0, -0.12, 0], [0.9, 0.3, 0.75]),
				...Array.makeBy(8, () =>
					rod(
						0,
						[signed() * 0.6, -0.15, signed() * 0.45],
						[signed() * 0.3, -0.7 - shape.rnd() * 0.9, signed() * 0.25],
						0.3,
						0.05
					)
				)
			],
			PLAIN,
			0.12
		),
		0.09,
		2,
		{size: 0.24, strokes: 12, tilt: 0.12}
	)
	shape.skin(
		field(
			[
				egg(0, [0, 0.12, 0], [0.98, 0.2, 0.83]),
				...Array.makeBy(6, i => egg(0, [Math.cos(i) * 0.65, 0.16, Math.sin(i) * 0.5], [0.33, 0.24, 0.3]))
			],
			PLAIN,
			0.12
		),
		0.085,
		3,
		{along: p => [p[0], -0.6, p[2]], size: 0.2, strokes: 26, tilt: 0.5}
	)
	shape.skin(field([rod(0, [0.2, 0.2, 0], [0.24, 0.75, 0], 0.05, 0.035)], PLAIN, 0.05), 0.05, 0)
	shape.skin(
		field(
			[
				egg(0, [0.24, 0.95, 0], [0.3, 0.26, 0.28]),
				egg(0, [0.05, 0.85, 0.08], [0.2, 0.18, 0.2]),
				egg(0, [0.42, 0.82, -0.05], [0.19, 0.16, 0.19])
			],
			PLAIN,
			0.06
		),
		0.06,
		1,
		{along: p => [p[0], -0.8, p[2]], size: 0.15, strokes: 40, tilt: 0.4}
	)
	return shape
}

function stoneShape(name: string, seed: number, tall: number) {
	const shape = new Shape(name, seed)
	const lumps = Array.makeBy(7, n => {
		const angle = n * 2.4
		const out = shape.rnd() * 0.42
		return rod(
			0,
			[Math.cos(angle) * out, -0.5, Math.sin(angle) * out],
			[
				Math.cos(angle) * out * 0.7 + shape.rnd() * 0.2,
				tall * (0.35 + shape.rnd() * 0.65),
				Math.sin(angle) * out * 0.7
			],
			0.34 + shape.rnd() * 0.12,
			0.16 + shape.rnd() * 0.12
		)
	})
	shape.skin(field(lumps, PLAIN, 0.05), 0.08, 2, {along: [0, -1, 0.1], size: 0.24, strokes: 14, tilt: 0.12})
	return shape
}

export const scenery = {
	name: 'scenery',
	shapes: Record.fromEntries([
		['tree0', () => treeShape('tree0', 3, 9, 1.9)],
		['tree1', () => treeShape('tree1', 8, 12, 2.5)],
		['tree2', () => treeShape('tree2', 15, 7, 1.5)],
		['isle0', () => isleShape('isle0', 4)],
		['isle1', () => isleShape('isle1', 9)],
		[
			'pine',
			() => {
				const shape = new Shape('pine', 5)
				shape.skin(field([rod(0, [0, -0.3, 0], [0, 1.2, 0], 0.13, 0.07)], PLAIN, 0.05), 0.07, 0, {
					size: 0.14,
					strokes: 10
				})
				const skirts = Array.flatMap([0, 1, 2, 3], n => {
					const y = 0.55 + n * 0.55
					const r = 0.78 - n * 0.17
					return [
						rod(0, [0, y, 0], [0, y + 0.72, 0], r, 0.05),
						egg(0, [0, y - r * 0.55, 0], [r * 1.05, r * 0.62, r * 1.05], {cut: true, k: 0.05})
					]
				})
				shape.skin(field(skirts, PLAIN, 0.05), 0.085, 1, {
					along: p => [p[0], -0.7, p[2]],
					// Snow lies on what looks up.
					pick: (p, n) => (n[1] > 0.12 && Math.sin(p[0] * 9 + p[1] * 7) + Math.sin(p[2] * 8) > -1.1 ? 3 : 1),
					size: 0.27,
					strokes: 24,
					tilt: 0.42
				})
				return shape
			}
		],
		['stone0', () => stoneShape('stone0', 12, 1)],
		['stone1', () => stoneShape('stone1', 21, 2.1)],
		// Nine soft segments around a hollow, on a slender foot, with a fringe: it says "land here", and looks like nothing one knows.
		[
			'cushion',
			() => {
				const shape = new Shape('cushion', 17)
				const around = Array.makeBy(9, n => (n / 9) * 6.2832)
				shape.skin(
					field(
						[rod(0, [0, -1.4, 0], [0.04, -0.2, 0], 0.26, 0.12), rod(0, [0.04, -0.2, 0], [0, 0.6, 0], 0.12, 0.34)],
						PLAIN,
						0.08
					),
					0.09,
					0,
					{size: 0.16, strokes: 12, tilt: 0.12}
				)
				shape.skin(
					field(
						Array.flatMap(around, angle => {
							const x = Math.cos(angle)
							const z = Math.sin(angle)
							return [
								rod(0, [x * 0.2, 0.6, z * 0.2], [x * 0.72, 0.62, z * 0.72], 0.2, 0.29, {k: 0.05}),
								rod(0, [x * 0.92, 0.5, z * 0.92], [x * 1.02, 0.2, z * 1.02], 0.08, 0.03, {k: 0.05})
							]
						}),
						PLAIN,
						0.05
					),
					0.085,
					1,
					{
						along: p => [p[0], -0.4, p[2]],
						pick: p => {
							if (Math.hypot(p[0], p[2]) < 0.3) return 3
							return p[1] < 0.42 || Math.cos(Math.atan2(p[2], p[0]) * 9) < -0.64 ? 2 : 1
						},
						size: 0.19,
						strokes: 20,
						tilt: 0.12
					}
				)
				return shape
			}
		]
	])
} satisfies Sculpture
