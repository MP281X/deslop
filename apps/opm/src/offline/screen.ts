import {Array, Effect, Equal, MutableRef, Option, Result, Schema, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'

import {ChaptersError, ProgressPoint} from '#chapters/contract.ts'
import {Ledger, empty, received} from '#progress/shared.ts'

export function denied(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return AsyncResult.isFailure(read) && isDeniedCause(read.cause)
}

const Points = Schema.Array(ProgressPoint)
const Json = Schema.fromJsonString(Ledger)
const Previous = Schema.fromJsonString(
	Schema.Struct({
		value: Schema.Struct({progress: Schema.OptionFromOptionalKey(Points), unsent: Schema.OptionFromOptionalKey(Points)})
	})
)

// Before the ledger, places lived in the bounded copy and pending turns either there or in a separate array.
// Extra fields on an old point are ignored. An unreadable file is never permission to replace it.
export const progressOutbox = Effect.gen(function* () {
	const shell = yield* Shell
	const owner = yield* AtomRegistry.AtomRegistry
	const load = Effect.gen(function* () {
		const file = yield* shell.outbox.read('outbox')
		const ledger = Option.flatMap(file, Schema.decodeOption(Json))
		if (Option.isSome(ledger)) return ledger.value
		const copy = yield* shell.outbox.read('copy')
		if (Option.isNone(copy) && Option.isNone(file)) return empty
		// A damaged legacy catalogue must not block a working outbox or a fresh server read.
		const previous = pipe(copy, Option.flatMap(Schema.decodeOption(Previous)), Option.map(Struct.get('value')))
		if (Option.isNone(file) && Option.isSome(copy) && Option.isNone(previous)) {
			yield* shell.outbox.write('damaged', copy.value)
		}
		const places = yield* Option.match(file, {
			onNone: () => Effect.succeed(pipe(previous, Option.flatMap(Struct.get('unsent')), Option.getOrElse(Array.empty))),
			onSome: Schema.decodeEffect(Schema.fromJsonString(Points))
		})
		const pending = Ledger.make({fetched: false, pending: Array.map(places, Struct.get('key')), places})
		const migrated = pipe(
			previous,
			Option.flatMap(Struct.get('progress')),
			Option.match({onNone: () => pending, onSome: points => received(points)(pending)})
		)
		yield* shell.outbox.write('outbox', yield* Schema.encodeEffect(Json)(migrated))
		return migrated
	})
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
