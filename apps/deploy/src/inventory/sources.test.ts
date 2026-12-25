import {assert, it} from '@effect/vitest'

import {Array, Effect, HashSet, Ref, Struct} from 'effect'

import type {UnitId} from './contract.ts'
import {units} from './sources.ts'

it.effect(
	'keeps the units it can read beside one it cannot, and rejects an unreadable listing',
	Effect.fnUntraced(function* () {
		const failed = yield* Ref.make(HashSet.empty<UnitId>())
		const partial = yield* units(
			(_name, args) =>
				Effect.succeed(
					Array.contains(args, 'list-units')
						? '[{"unit":"kept.service","active":"active","sub":"running","description":"Kept"},{"unit":"open.service","active":"active","sub":7,"description":"Open"}]'
						: '[]'
				),
			'system',
			failed
		)
		assert.deepStrictEqual([Array.map(partial.rows, Struct.get('name')), partial.unreadable], [['kept.service'], 1])
		assert.strictEqual(
			(yield* Effect.flip(units(() => Effect.succeed('not a listing'), 'system', failed)))._tag,
			'SchemaError'
		)
	})
)

it.effect(
	'asks systemd about a system service only once it failed, and from then on',
	Effect.fnUntraced(function* () {
		const failed = yield* Ref.make(HashSet.empty<UnitId>())
		const asked = yield* Ref.make(Array.empty<string>())
		// What it is asked about in a look at a machine whose first service is in this state.
		const look = Effect.fnUntraced(function* (active: string) {
			yield* Ref.set(asked, [])
			yield* units(
				Effect.fnUntraced(function* (_name, args) {
					if (Array.contains(args, 'show')) yield* Ref.set(asked, Array.takeRight(args, 1))
					return Array.contains(args, 'list-units')
						? `[{"unit":"one.service","active":"${active}","sub":"running"},{"unit":"two.service","active":"active","sub":"running"}]`
						: '[]'
				}),
				'system',
				failed
			)
			return yield* Ref.get(asked)
		})
		assert.deepStrictEqual(yield* look('active'), [])
		assert.deepStrictEqual(yield* look('failed'), ['one.service'])
		assert.deepStrictEqual(yield* look('active'), ['one.service'])
	})
)
