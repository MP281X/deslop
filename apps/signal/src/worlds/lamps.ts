// The five lamps that matter most to where somebody stands light the floor there; each fades before another takes its place.
import {Array, Number, Order, Struct, pipe} from 'effect'

import type {Vector4} from 'three'

import type {Body} from '#rules/body.ts'

// x, y, z and how strong.
export type Lamp = readonly [number, number, number, number]

export function lightNearest(slots: readonly Vector4[], lamps: readonly Lamp[], me: Body) {
	const ranked = pipe(
		lamps,
		Array.map(lamp => {
			const x = lamp[0] - me.x
			const y = lamp[1] - me.y
			const z = lamp[2] - me.z
			return {lamp, worth: lamp[3] ** 0.25 / (110 + x * x + y * y * 0.3 + z * z)}
		}),
		Array.sortWith(Struct.get('worth'), Order.flip(Order.Number))
	)
	const next = ranked[slots.length]?.worth ?? 0
	Array.forEach(slots, (slot, index) => {
		for (const one of Array.fromOption(Array.get(ranked, index))) {
			const strength = Number.min(1.2, Math.sqrt(one.lamp[3]) * 1.3)
			slot.set(one.lamp[0], one.lamp[1], one.lamp[2], strength * Number.min(1, ((one.worth - next) / one.worth) * 2.5))
		}
	})
}
