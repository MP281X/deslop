import {Array, Effect, HashMap, Option, Schema, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'

import {ReadingSave} from '#chapters/contract.ts'
import type {Unsent} from '#progress/shared.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

// Save turns independently of the bounded catalogue and pages. Move any turns from the old copy before replacing it.
export const progressOutbox = Effect.gen(function* () {
	const shell = yield* Shell
	const Json = Schema.fromJsonString(Schema.Array(ReadingSave))
	const Before = Schema.fromJsonString(Schema.Struct({value: Schema.Struct({unsent: Schema.Array(ReadingSave)})}))
	const found = yield* Effect.gen(function* () {
		const text = yield* shell.outbox.read('outbox')
		if (Option.isSome(text)) return yield* Schema.decodeEffect(Json)(text.value)
		const copy = Option.flatMap(yield* shell.outbox.read('copy'), Schema.decodeOption(Before))
		if (Option.isNone(copy)) return []
		yield* shell.commit(0, shell.outbox.write('outbox', yield* Schema.encodeEffect(Json)(copy.value.value.unsent)))
		return copy.value.value.unsent
	}).pipe(
		Effect.tapError(error => Effect.logWarning('Could not read the pending turns', error)),
		Effect.option
	)
	return {
		initial: pipe(
			found,
			Option.getOrElse(Array.empty<ReadingSave>),
			Array.map(save => Tuple.make(save.key, save)),
			HashMap.fromIterable
		),
		loaded: Option.isSome(found),
		save: Effect.fnUntraced(function* (generation: number, unsent: Unsent) {
			if (generation === 0 && Option.isNone(found)) return
			const text = yield* pipe(unsent, HashMap.values, Array.fromIterable, Schema.encodeEffect(Json))
			yield* shell.commit(generation, shell.outbox.write('outbox', text))
		})
	}
})
