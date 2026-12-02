import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	ConfigProvider,
	Effect,
	FileSystem,
	Layer,
	MutableRef,
	Option,
	Redacted,
	String,
	pipe
} from 'effect'

import {Apns} from '@deslop/runtime/server/apns'
import {requireAdmin} from '@deslop/runtime/server/auth'
import {layerDataStore} from '@deslop/runtime/server/store'
import {ApnsAnswer, ApnsToken} from '@deslop/runtime/shared/apns'
import {UserId} from '@deslop/runtime/shared/auth'

import {Alerts} from './server.ts'

import {Sessions} from '#sessions/server.ts'

it.layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))(test =>
	test.effect(
		'an access request goes only to registered owner devices with a live session, as an alert opening its person',
		Effect.fnUntraced(function* () {
			const deliveries = MutableRef.make(Array.empty<unknown>())
			const owner = yield* requireAdmin({admin: true, id: UserId.make('github:1'), name: 'owner'}, 'Admin required')
			const oldOwner = yield* requireAdmin(
				{admin: true, id: UserId.make('github:2'), name: 'old owner'},
				'Admin required'
			)
			const person = UserId.make('github:3')
			const token = Redacted.make(ApnsToken.make(String.repeat(32)('01')))
			const other = Redacted.make(ApnsToken.make(String.repeat(32)('02')))
			const storage = layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			const built = yield* Layer.build(
				pipe(
					Alerts.layer,
					Layer.provideMerge(Sessions.layer),
					Layer.provide(storage),
					Layer.provide(
						Layer.mock(Apns, {
							enabled: true,
							sendToDevice: (target, type, payload) =>
								Effect.sync(() => {
									MutableRef.update(
										deliveries,
										Array.append({bundle: target.bundle, payload, token: Redacted.value(target.token), type})
									)
									return ApnsAnswer.cases.Accepted.make({channel: Option.none(), reason: Option.none(), status: 200})
								})
						})
					),
					Layer.provide(
						ConfigProvider.layer(
							ConfigProvider.fromUnknown({AUTH_URL: 'https://auth.example.test', GITHUB_ADMINS: '1'})
						)
					)
				)
			)

			const alerts = Context.get(built, Alerts)
			const sessions = Context.get(built, Sessions)
			const session = yield* sessions.create(owner.id, Option.none(), 'iPhone')
			yield* alerts.register(owner, token, Option.some(session))
			yield* alerts.register(oldOwner, other, Option.none())
			yield* alerts.pending(person)
			yield* sessions.forget(session)
			yield* alerts.pending(person)
			assert.deepStrictEqual(MutableRef.get(deliveries), [
				{
					bundle: 'xyz.mp281x.auth',
					payload: {
						aps: {alert: {body: 'Someone is waiting for approval.', title: 'Access requested'}, sound: 'default'},
						body: {person}
					},
					token: Redacted.value(token),
					type: 'alert'
				}
			])
		}, Effect.scoped)
	)
)
