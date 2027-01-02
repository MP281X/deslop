import {Array, Effect, Option, Predicate, Schema, Stream, String} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {accessChanges} from '@deslop/runtime/server/callers'
import {layerHttp} from '@deslop/runtime/server/http'
import {AI_APP_HEADER, AI_PERSON_HEADER} from '@deslop/runtime/shared/ai'
import {AuthError, CurrentUser, UserId, failureOptions, isDenied} from '@deslop/runtime/shared/auth'

import {AiProxy} from './server.ts'

import {ownerId} from '#github/server.ts'
import {Machine} from '#machine/server.ts'
import {People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'

const notApproved = AuthError.make({message: 'The person this call is for has no access', reason: 'Refused'})

// Whose key a call uses: its caller's, or that of the person an app on this machine makes it for, who may use that app. Nobody else may name one, and any other name never falls back to the owner.
const payerOf = Effect.fnUntraced(function* (machine: Machine['Service'], people: People['Service']) {
	const headers = (yield* HttpServerRequest.HttpServerRequest).headers
	const named = headers[AI_PERSON_HEADER]
	if (Predicate.isUndefined(named)) return (yield* CurrentUser).id
	yield* machine.app(headers, 'Only this machine may name who a call is for')
	const asked = Option.toArray(Schema.decodeOption(UserId)(named))
	return yield* Effect.fromOption(
		Array.head(yield* people.allowed(headers[AI_APP_HEADER] ?? '', asked)),
		() => notApproved
	)
})

const over = HttpServerResponse.jsonUnsafe(
	{error: {message: 'This person has no access any more. The request may have run.'}},
	{status: 403}
)

// The AI SDKs read a refusal from JSON, so the gate answers in their shape.
export const aiProxyHttp = layerHttp(
	Effect.gen(function* () {
		const ai = yield* AiProxy
		const machine = yield* Machine
		const people = yield* People
		const sessions = yield* Sessions
		const owner = yield* ownerId
		// A long answer ends with the access of whoever pays for it.
		const removed = Effect.fnUntraced(function* (payer: UserId) {
			if (payer === owner) return yield* Effect.never
			yield* accessChanges(sessions.ended).pipe(
				Stream.mapEffect(() => people.approved([payer])),
				Stream.takeUntil(Array.isReadonlyArrayEmpty),
				Stream.runDrain
			)
			return over
		})
		return [
			route.user(
				'*',
				'/ai/*',
				Effect.gen(function* () {
					const rest = String.slice((yield* HttpServerRequest.HttpServerRequest).url, '/ai/'.length)
					// Only who pays and the read of their key fail so, before anything is sent. Caught here, so the proxy's own span says why.
					return yield* payerOf(machine, people).pipe(
						Effect.flatMap(payer => Effect.raceFirst(ai.proxy(payer, rest), removed(payer))),
						Effect.catchTag('AuthError', error =>
							Effect.succeed(
								HttpServerResponse.jsonUnsafe(
									{
										error: {
											message: isDenied(error)
												? 'This person has no access. No request was sent.'
												: 'Your saved keys could not be read. No request was sent.'
										}
									},
									failureOptions(error)
								)
							)
						)
					)
				}),
				{
					refused: error =>
						HttpServerResponse.jsonUnsafe(
							{error: {message: 'AI access could not be verified. Check your sign-in or try again shortly.'}},
							failureOptions(error)
						)
				}
			)
		]
	})
)
