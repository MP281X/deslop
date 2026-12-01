import {Array, Clock, Effect, Option, Random, Result, Schema, String, pipe} from 'effect'

import {UserId} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

const LIMIT = 1_500_000

export class SnapshotError extends Schema.TaggedError<SnapshotError>()('SnapshotError', {cause: Schema.Defect()}) {}

export type SnapshotEntry = typeof SnapshotEntry.Type
const SnapshotEntry = Schema.Literals(['copy', 'epoch'])

export type SnapshotStorage = {
	readonly read: (entry: SnapshotEntry) => Effect.Effect<Option.Option<string>>
	readonly remove: (entry: SnapshotEntry) => Effect.Effect<void, SnapshotError>
	readonly write: (entry: SnapshotEntry, text: string) => Effect.Effect<void, SnapshotError>
}

export type SnapshotHost = {readonly app: string; readonly origin: string; readonly storage: SnapshotStorage}

type Binding = typeof Binding.Type
const Binding = Schema.Struct({
	app: Schema.String,
	epoch: Schema.String,
	origin: Schema.String,
	owner: UserId,
	signOut: Schema.Boolean,
	version: Schema.Literal(1)
})

// The key on disk is a local revocation marker, not a credential and not evidence of admission.
export function deviceSnapshots(host: SnapshotHost) {
	const storage = host.storage
	const clear = Effect.all([storage.remove('epoch'), storage.remove('copy')], {concurrency: 1, mode: 'result'})
	function snapshot<A>(schema: Schema.Codec<A, unknown>) {
		const Text = Schema.fromJsonString(Schema.Struct({key: Binding, value: schema}))
		const load = Effect.gen(function* () {
			const epoch = yield* Effect.map(storage.read('epoch'), Option.getOrUndefined)
			if (epoch === undefined) return Option.none()
			const found = pipe(
				yield* storage.read('copy'),
				Option.filter(text => String.length(text) <= LIMIT),
				Option.flatMap(Schema.decodeOption(Text)),
				Option.filter(copy => copy.key.app === host.app && copy.key.origin === host.origin && copy.key.epoch === epoch)
			)
			if (!Option.contains(yield* storage.read('epoch'), epoch)) return Option.none()
			if (Option.isNone(found)) yield* Effect.ignore(storage.remove('copy'), {log: 'Warn'})
			return found
		})
		const save = Effect.fnUntraced(function* (account: Account, value: A) {
			const epoch = yield* Effect.map(storage.read('epoch'), Option.getOrUndefined)
			const stamp = epoch ?? `${yield* Clock.currentTimeMillis}:${yield* Random.next}`
			const text = yield* Schema.encodeEffect(Text)({
				key: {
					app: host.app,
					epoch: stamp,
					origin: host.origin,
					owner: account.id,
					signOut: account.signOut,
					version: 1
				},
				value
			})
			if (String.length(text) > LIMIT) {
				yield* storage.remove('copy')
				return
			}
			if (epoch === undefined) yield* storage.write('epoch', stamp)
			if (Option.contains(yield* storage.read('epoch'), stamp)) yield* storage.write('copy', text)
		})
		return {load, save}
	}
	return {clear: Effect.map(clear, Array.every(Result.isSuccess)), snapshot}
}
