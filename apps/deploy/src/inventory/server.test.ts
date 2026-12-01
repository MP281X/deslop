import {assert, it} from '@effect/vitest'

import {DateTime, Effect, Layer, Result} from 'effect'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {UserId} from '@deslop/runtime/shared/auth'

import {AppId, UnitId} from './contract.ts'
import {Inventory} from './server.ts'

import {scratchControlRefusal} from '#machine/controls.ts'

const snapshot = {items: [], sources: [], time: DateTime.makeUnsafe(0)}
const host = Layer.mock(Inventory, {snapshot: Effect.succeed(snapshot)})

it.layer(Layer.provide(Inventory.scratchControls, host))(test => {
	test.effect(
		'scratch inventory reads the host but refuses app lifecycle and job commands',
		Effect.fnUntraced(function* () {
			const admin = yield* requireAdmin({admin: true, id: UserId.make('github:1'), name: 'admin'}, 'Admin required')
			const inventory = yield* Inventory
			const app = {id: AppId.make('service:user:deslop-example.service')}
			const timer = UnitId.make('update.service')
			const denied = yield* Effect.result(scratchControlRefusal)
			assert.isTrue(Result.isFailure(denied))
			assert.deepStrictEqual(yield* inventory.snapshot, snapshot)
			assert.deepStrictEqual(yield* Effect.result(inventory.restart(app, admin)), denied)
			assert.deepStrictEqual(yield* Effect.result(inventory.stop(app, admin)), denied)
			assert.deepStrictEqual(yield* Effect.result(inventory.run({name: timer, scope: 'user'}, admin)), denied)
			assert.deepStrictEqual(yield* Effect.result(inventory.run({name: timer, scope: 'system'}, admin)), denied)
		})
	)
})
