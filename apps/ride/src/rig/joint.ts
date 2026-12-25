// A dark joint between two hard parts: rows of a point and how wide it is there.
import {Array, Number} from 'effect'

import type {Cut} from './cut.ts'

import {across, add, cross, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const DARK: Vec3 = [0.42, 0.4, 0.5]
const TAU = Math.PI * 2

// Without a depth it is as deep as it is wide.
export type JointRow = readonly [at: Vec3, wide: number] | readonly [at: Vec3, wide: number, deep: number]

export function joint(
	cut: Cut,
	rows: readonly JointRow[],
	side: Vec3,
	look: {readonly n?: number; readonly tint?: Vec3} = {}
) {
	const n = look.n ?? 6
	const last = Number.decrement(rows.length)
	const rings = Array.map(rows, (row, i) => {
		const ahead = rows[Number.min(last, Number.increment(i))] ?? row
		const behind = rows[Number.max(0, Number.decrement(i))] ?? row
		const way = unit(sub(ahead[0], behind[0]))
		const x = unit(across(side, way))
		const y = cross(way, x)
		return Array.makeBy(n, j => {
			const a = ((j + 0.5) / n) * TAU
			return add(add(row[0], x, Math.cos(a) * row[1]), y, Math.sin(a) * (row[2] ?? row[1]))
		})
	})
	cut.sheet(rings, {
		foot: false,
		head: false,
		tint: look.tint ?? DARK,
		uv: (i, j) => [0.65 + (j / n) * 0.45, 1.94 + (i / last) * 0.42],
		wrap: true
	})
}
