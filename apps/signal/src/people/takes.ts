// Four recordings of real people, from the CMU Graphics Lab (80_71, 81_06, 02_01 and 09_03, mocap.cs.cmu.edu).
import {Number, Schema} from 'effect'

import file from './takes.json' with {type: 'json'}
import {fraction} from './vectors.ts'

import {lerp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Per frame the hips, shoulders, head, the way from one shoulder and one hip to the other, then foot, toes, knee, elbow and hand of either side, in millimetres.
const TakeName = Schema.Literals(['flee', 'push', 'smith', 'walk'])
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the figures need it before anything is drawn.
const TAKES = Schema.decodeUnknownSync(Schema.Record(TakeName, Schema.NonEmptyArray(Schema.Array(Schema.Int))))(file)

export type Landmark = (index: number) => Vec3

function metresOf(from: readonly number[], to: readonly number[], index: number, share: number) {
	return lerp(from[index] ?? 0, to[index] ?? 0, share) * 0.001
}

// Where the recorded body is at a share of its round, in metres.
export function recorded(name: typeof TakeName.Type, share: number) {
	const take = TAKES[name]
	const at = fraction(share) * take.length
	const index = Math.floor(at)
	const from = take[index] ?? []
	const to = take[Number.increment(index) % take.length] ?? []
	return ((landmark: number) => {
		const x = 3 * landmark
		return [
			metresOf(from, to, x, at - index),
			metresOf(from, to, Number.increment(x), at - index),
			metresOf(from, to, x + 2, at - index)
		]
	}) satisfies Landmark
}
