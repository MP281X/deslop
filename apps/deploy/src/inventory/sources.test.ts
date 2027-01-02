import {assert, it} from '@effect/vitest'

import {Array, Effect, HashSet, Ref, Struct} from 'effect'

import {units} from './sources.ts'

it.effect(
	'keeps the units it can read beside one it cannot, and rejects an unreadable listing',
	Effect.fnUntraced(function* () {
		const failed = yield* Ref.make(HashSet.empty<string>())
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
		const failed = yield* Ref.make(HashSet.empty<string>())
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

it.effect(
	'does not mark a unit left failed with SIGINT/SIGTERM exit code 130 or 143 as a failed service',
	Effect.fnUntraced(function* () {
		const failed = yield* Ref.make(HashSet.empty<string>())
		const read = yield* units(
			(_name, args) =>
				Effect.succeed(
					Array.contains(args, 'show')
						? Array.join(
								[
									'Id=deslop-trips.service\nLoadState=loaded\nSlice=deslop.slice\nType=simple\nActiveState=failed\nSubState=failed\nResult=exit-code\nExecMainCode=1\nExecMainStatus=143',
									'Id=deslop-stash.service\nLoadState=loaded\nSlice=deslop.slice\nType=simple\nActiveState=failed\nSubState=failed\nResult=exit-code\nExecMainCode=1\nExecMainStatus=1'
								],
								'\n\n'
							)
						: '[]'
				),
			'user',
			failed
		)
		assert.deepStrictEqual(
			Array.map(read.rows, row => [row.name, row.failed]),
			[
				['deslop-trips.service', false],
				['deslop-stash.service', true]
			]
		)
	})
)
