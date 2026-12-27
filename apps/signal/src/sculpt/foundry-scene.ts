// What the crew looks at: the foundry as a tree of boxes, its lamps, and from where a player can see it.
import {Array, pipe} from 'effect'

import type {Scene} from './foundry-light.ts'
import type {Line} from './foundry-line.ts'
import type {Mass} from './foundry-mass.ts'
import type {Lamp} from './foundry-solid.ts'
import {Tracer, treeOf} from './foundry-tracer.ts'
import {distance, toward} from './vectors.ts'

import {add} from '#hero/frames.ts'
import type {Vec3} from '#rules/math.ts'

const HEIGHTS = [0.35, 1.3, 2.6, 4.6, 7.5]

function packed(places: readonly Vec3[]) {
	return Float32Array.from(Array.flatten(places))
}

// How far along the road each step lies, from before its start to past its end.
function stepsOf(from: number, to: number, step: number) {
	return Array.makeBy(Math.ceil((to - from) / step), index => from + index * step)
}

export function sceneOf(solid: Mass, line: Line, lamps: readonly Lamp[]): Scene {
	const tree = treeOf(solid)
	const tracer = new Tracer(tree)
	return {
		eyes: packed(
			Array.flatMap(stepsOf(-1.5, line.end + 3, 1.3), far => {
				const middle = add(line.bent(far, 0).at, [0, 1.5, 0])
				return pipe(
					Array.range(-3, 3),
					Array.flatMap(side => Array.map(HEIGHTS, height => add(line.bent(far, side * 2).at, [0, height, 0]))),
					Array.filter(eye => {
						const long = distance(middle, eye)
						return long < 0.01 || tracer.ray(middle, toward(middle, eye), long, {isAny: true}) < 0
					})
				)
			})
		),
		lamps: Float32Array.from(Array.flatten(lamps)),
		path: packed(Array.map(stepsOf(-1, line.end + 2, 0.5), far => line.bent(far, 0).at)),
		tree
	}
}
