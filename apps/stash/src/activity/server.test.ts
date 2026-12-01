import {assert, it} from '@effect/vitest'

import {Context, Deferred, Effect, Layer, Option, Queue, Redacted, SubscriptionRef} from 'effect'

import {Apns} from '@deslop/runtime/server/apns'
import {ApnsAnswer, ApnsToken} from '@deslop/runtime/shared/apns'
import {UserId} from '@deslop/runtime/shared/auth'

import type {SaveState} from './contract.ts'
import {SaveActivities} from './server.ts'

import {NoteId} from '#notes/contract.ts'

const USER = UserId.make('github:1')
const ID = NoteId.make('11111111-1111-4111-8111-111111111111')
const START = Redacted.make(ApnsToken.make('11111111111111111111111111111111'))
const UPDATE = Redacted.make(ApnsToken.make('22222222222222222222222222222222'))
const INITIAL = {
	noteId: ID,
	source: 'example.com',
	status: 'organizing',
	summary: '',
	title: 'Saved link'
} satisfies SaveState

const activity = Effect.fnUntraced(function* (holdUpdate?: Effect.Effect<void>) {
	const pushes = yield* Queue.unbounded<{event: unknown; token: typeof UPDATE}>()
	const states = yield* SubscriptionRef.make<Option.Option<SaveState>>(Option.some(INITIAL))

	return {
		actions: Context.get(
			yield* Layer.build(
				Layer.provide(
					SaveActivities.layer,
					Layer.mock(Apns, {
						enabled: true,
						sendToDevice: Effect.fnUntraced(function* (
							target: Parameters<Apns['Service']['sendToDevice']>[0],
							_type: Parameters<Apns['Service']['sendToDevice']>[1],
							payload: Parameters<Apns['Service']['sendToDevice']>[2]
						) {
							yield* Queue.offer(pushes, {event: payload.aps['event'], token: target.token})
							if (payload.aps['event'] === 'update' && holdUpdate !== undefined) yield* holdUpdate
							return ApnsAnswer.cases.Accepted.make({channel: Option.none(), reason: Option.none(), status: 200})
						})
					})
				)
			),
			SaveActivities
		),
		pushes,
		states
	}
})

it.live(
	'ends after deletion even when the update token arrives late',
	Effect.fnUntraced(function* () {
		const service = yield* activity()
		yield* service.actions.start(
			USER,
			ID,
			INITIAL,
			{bundle: 'xyz.mp281x.stash', token: START},
			SubscriptionRef.changes(service.states)
		)
		assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'start', token: START})
		yield* SubscriptionRef.set(service.states, Option.none())
		yield* service.actions.register(USER, ID, UPDATE)
		assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'end', token: UPDATE})
	})
)

it.live(
	'ends a deleted activity instead of waiting out the saved-summary grace',
	Effect.fnUntraced(function* () {
		const service = yield* activity()
		yield* service.actions.start(
			USER,
			ID,
			INITIAL,
			{bundle: 'xyz.mp281x.stash', token: START},
			SubscriptionRef.changes(service.states)
		)
		assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'start', token: START})
		yield* service.actions.register(USER, ID, UPDATE)
		yield* SubscriptionRef.set(service.states, Option.some({...INITIAL, status: 'ready'}))
		assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'update', token: UPDATE})
		yield* SubscriptionRef.set(service.states, Option.none())
		assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'end', token: UPDATE})
	})
)

it.live(
	'ends a deleted activity without waiting for an in-flight update to answer',
	Effect.fnUntraced(function* () {
		const release = yield* Deferred.make<void>()
		const service = yield* activity(Effect.uninterruptible(Deferred.await(release)))
		yield* Effect.ensuring(
			Effect.gen(function* () {
				yield* service.actions.start(
					USER,
					ID,
					INITIAL,
					{bundle: 'xyz.mp281x.stash', token: START},
					SubscriptionRef.changes(service.states)
				)
				assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'start', token: START})
				yield* service.actions.register(USER, ID, UPDATE)
				assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'update', token: UPDATE})
				yield* SubscriptionRef.set(service.states, Option.none())
				assert.deepStrictEqual(yield* Queue.take(service.pushes), {event: 'end', token: UPDATE})
			}),
			Deferred.succeed(release, undefined)
		)
	})
)
