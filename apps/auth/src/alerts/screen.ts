import {Router} from '@effect/ui'

import {Effect, Layer, Option, Queue, Redacted, Schema, Stream, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {
	addNotificationResponseReceivedListener,
	addPushTokenListener,
	clearLastNotificationResponse,
	getLastNotificationResponse,
	getDevicePushTokenAsync,
	requestPermissionsAsync
} from 'expo-notifications'

import {observePushTokens} from '@deslop/runtime/client/push'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'

import {AuthReads, AuthRoute} from '#reads'

type Payload = typeof Payload.Type
const Payload = Schema.Struct({person: UserId})
const requested = Stream.callback<UserId>(
	Effect.fnUntraced(function* (queue) {
		function read(response: ReturnType<typeof getLastNotificationResponse>) {
			if (response === null) return
			const found = Option.getOrUndefined(
				Schema.decodeUnknownOption(Payload)(response.notification.request.content.data)
			)
			if (found === undefined) return
			clearLastNotificationResponse()
			Queue.offerUnsafe(queue, found.person)
		}
		yield* Effect.acquireRelease(
			Effect.sync(() => addNotificationResponseReceivedListener(read)),
			listener => Effect.sync(() => listener.remove())
		)
		read(getLastNotificationResponse())
	})
)
const tokens = Stream.callback<{value: unknown}>(
	Effect.fnUntraced(function* (queue) {
		if (!(yield* Effect.promise(() => requestPermissionsAsync())).granted) return
		yield* Queue.offer(queue, {value: (yield* Effect.promise(getDevicePushTokenAsync)).data})
		yield* Effect.acquireRelease(
			Effect.sync(() =>
				addPushTokenListener(next => {
					Queue.offerUnsafe(queue, {value: next.data})
				})
			),
			listener => Effect.sync(() => listener.remove())
		)
	})
)

export const layerAlerts = Layer.effectDiscard(
	Effect.gen(function* () {
		const router = yield* Router.Router
		const registry = yield* AtomRegistry.AtomRegistry
		const reads = yield* AuthReads
		yield* pipe(
			requested,
			Stream.runForEach(person => router.push(AuthRoute.Home({search: {pane: 'detail', person}}))),
			Effect.forkScoped
		)
		yield* pipe(
			reads.account,
			Atom.toStream,
			Stream.map(result => {
				if (!AsyncResult.isSuccess(result) || isSavedRead(result) || result.value.role !== 'Admin') return undefined
				return result.value.id
			}),
			Stream.changes,
			Stream.switchMap(owner => {
				if (owner === undefined) return Stream.empty
				return observePushTokens(tokens, Stream.empty, token => reads.registerAlerts(registry, Redacted.make(token)))
			}),
			Stream.runDrain,
			Effect.ignoreCause({log: 'Warn', message: 'Could not register access notifications'}),
			Effect.forkScoped
		)
	})
)
