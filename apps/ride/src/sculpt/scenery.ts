// Three trees and two floating stone isles.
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

export const scenery = {
	name: 'scenery',
	shapes: Record.fromEntries([
		['tree0', () => treeShape('tree0', 3, 9, 1.9)],
		['tree1', () => treeShape('tree1', 8, 12, 2.5)],
		['tree2', () => treeShape('tree2', 15, 7, 1.5)],
		['isle0', () => isleShape('isle0', 4)],
		['isle1', () => isleShape('isle1', 9)]
	])
} satisfies Sculpture
