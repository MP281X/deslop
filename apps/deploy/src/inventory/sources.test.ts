import {assert, it} from '@effect/vitest'

import {Array, Effect, Struct} from 'effect'

import {units} from './sources.ts'

it.effect(
	'keeps the units it can read beside one it cannot, and rejects an unreadable listing',
	Effect.fnUntraced(function* () {
		const partial = yield* units(
			(_name, args) =>
				Effect.succeed(
					Array.contains(args, 'list-units')
						? '[{"unit":"kept.service","active":"active","sub":"running","description":"Kept"},{"unit":"open.service","active":"active","sub":7,"description":"Open"}]'
						: '[]'
				),
			'system'
		)
		assert.deepStrictEqual([Array.map(partial.rows, Struct.get('name')), partial.unreadable], [['kept.service'], 1])
		assert.strictEqual((yield* Effect.flip(units(() => Effect.succeed('not a listing'), 'system')))._tag, 'SchemaError')
	})
)
