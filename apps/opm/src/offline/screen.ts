import {Effect, Equal, MutableRef, Option, Result, Schema, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'

import {ChaptersError} from '#chapters/contract.ts'
import {Ledger, empty} from '#progress/shared.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

const Json = Schema.fromJsonString(Ledger)

export const progressOutbox = Effect.gen(function* () {
	const shell = yield* Shell
	const owner = yield* AtomRegistry.AtomRegistry
	// Only a missing file is an empty ledger. A failed read must never authorize a replacement.
	const load = Effect.flatMap(
		shell.outbox.read('outbox'),
		Option.match({onNone: () => Effect.succeed(empty), onSome: Schema.decodeEffect(Json)})
	)
	const ledgerAtom = Atom.keepAlive(
		Atom.writable<AsyncResult.AsyncResult<Ledger, ChaptersError>, AsyncResult.AsyncResult<Ledger, ChaptersError>>(
			get => (get(shell.credentials) === 0 ? AsyncResult.initial() : AsyncResult.success(empty)),
			(ctx, next) => ctx.setSelf(next)
		)
	)
	// A full disk keeps the last replacement for Retry, but neither shows nor sends it as saved.
	const failed = MutableRef.make(Option.none<{generation: number; ledger: Ledger}>())
	function latest(generation: number) {
		return pipe(
			MutableRef.get(failed),
			Option.filter(found => found.generation === generation),
			Option.map(Struct.get('ledger')),
			Option.orElse(() => AsyncResult.value(owner.get(ledgerAtom)))
		)
	}
	const replace = Effect.fnUntraced(function* (generation: number, update: (ledger: Ledger) => Ledger) {
		const current = owner.get(ledgerAtom)
		const before = yield* Option.match(latest(generation), {onNone: () => load, onSome: Effect.succeed})
		const next = update(before)
		if (AsyncResult.isSuccess(current) && Equal.equals(next, current.value)) return
		if (next !== before || AsyncResult.isFailure(current)) {
			MutableRef.set(failed, Option.some({generation, ledger: next}))
			yield* shell.outbox.write('outbox', yield* Schema.encodeEffect(Json)(next))
			MutableRef.set(failed, Option.none())
		}
		if (generation === owner.get(shell.credentials)) owner.set(ledgerAtom, AsyncResult.success(next))
	})
	return {
		change: Effect.fnUntraced(function* (generation: number, update: (ledger: Ledger) => Ledger) {
			const result = yield* Effect.result(shell.commit(generation, replace(generation, update)))
			if (Result.isFailure(result) && generation === owner.get(shell.credentials)) {
				// The sign-out journal can itself be locked. Keep the edit even if the commit never started.
				if (Schema.is(AuthError)(result.failure)) {
					MutableRef.set(
						failed,
						Option.map(latest(generation), ledger => ({generation, ledger: update(ledger)}))
					)
				}
				yield* Effect.logWarning('Could not commit reading progress', result.failure._tag)
				owner.set(ledgerAtom, AsyncResult.fail(ChaptersError.make({message: 'Could not keep your reading place.'})))
			}
		}),
		ledgerAtom
	}
})
