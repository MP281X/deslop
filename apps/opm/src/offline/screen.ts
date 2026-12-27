import {Array, Effect, HashMap, MutableRef, Option, Schema, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'

import {ReadingSave} from '#chapters/contract.ts'
import type {Unsent} from '#progress/shared.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

function pending(turns: readonly ReadingSave[]) {
	return pipe(
		turns,
		Array.map(save => Tuple.make(save.key, save)),
		HashMap.fromIterable
	)
}

// Save turns independently of the bounded catalogue and pages. Move any turns from the old copy before replacing it.
export const progressOutbox = Effect.gen(function* () {
	const shell = yield* Shell
	const Json = Schema.fromJsonString(Schema.Array(ReadingSave))
	const Before = Schema.fromJsonString(Schema.Struct({value: Schema.Struct({unsent: Schema.Array(ReadingSave)})}))
	const migrated = MutableRef.make(true)
	const read = Effect.gen(function* () {
		const text = yield* shell.outbox.read('outbox')
		if (Option.isSome(text)) {
			const turns = Schema.decodeOption(Json)(text.value)
			if (Option.isSome(turns)) return pending(turns.value)
			yield* shell.commit(0, shell.outbox.write('damaged', text.value))
		}
		const copy = Option.flatMap(yield* shell.outbox.read('copy'), Schema.decodeOption(Before))
		if (Option.isNone(copy)) return HashMap.empty<ReadingSave['key'], ReadingSave>()
		const textToSave = yield* Schema.encodeEffect(Json)(copy.value.value.unsent)
		MutableRef.set(migrated, yield* Effect.isSuccess(shell.commit(0, shell.outbox.write('outbox', textToSave))))
		return pending(copy.value.value.unsent)
	})
	const found = yield* read.pipe(
		Effect.tapError(error => Effect.logWarning('Could not read the pending turns', error)),
		Effect.option
	)
	const loaded = MutableRef.make(Option.isSome(found))
	return {
		initial: Option.getOrElse(found, HashMap.empty),
		loaded: () => MutableRef.get(loaded) && MutableRef.get(migrated),
		save: Effect.fnUntraced(function* (generation: number, unsent: Unsent) {
			const recovered = yield* generation === 0 && !MutableRef.get(loaded)
				? read
				: Effect.succeed(HashMap.empty<ReadingSave['key'], ReadingSave>())
			const text = yield* pipe(
				recovered,
				HashMap.union(unsent),
				HashMap.values,
				Array.fromIterable,
				Schema.encodeEffect(Json)
			)
			yield* shell.commit(generation, shell.outbox.write('outbox', text))
			MutableRef.set(loaded, true)
			MutableRef.set(migrated, true)
			return recovered
		})
	}
})
