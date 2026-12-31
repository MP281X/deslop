import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect} from 'effect'

import {Wardrobe} from './wardrobe.ts'

import {DOORMAN_LOOK, PAVING_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import {testEncounter} from '#test/land.ts'

it.effect(
	'gives up on a boss of this land whose files are gone',
	Effect.fnUntraced(function* () {
		const asked = Array.empty<Look>()
		const gone = Array.empty<string>()
		const wardrobe = new Wardrobe([testEncounter({x: 0, y: 0, yaw: 0, z: 0}, {population: ['doorman']})], {
			gone: cause => {
				gone[gone.length] = Cause.squash(cause) === '404' ? '404' : 'other'
			},
			load: look => {
				asked[asked.length] = look
				return Effect.fail('404')
			},
			renew: Effect.void
		})
		yield* Effect.repeat(
			Effect.suspend(() => Effect.all(wardrobe.asks([]), {concurrency: 1, discard: true})),
			{times: 20}
		)
		assert.isFalse(wardrobe.ready())
		assert.deepStrictEqual(asked, [DOORMAN_LOOK, PAVING_LOOK])
		assert.deepStrictEqual(gone, ['404', '404'])
	})
)
