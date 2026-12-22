import {Array, Clock, Duration, Effect, FiberHandle, Number, Option, Ref, Struct, pipe} from 'effect'

import {SourceRead} from './contract.ts'
import type {InventoryItem} from './contract.ts'
import {dockerSource} from './docker.ts'
import {unreadRows} from './parse.ts'
import type {Read} from './parse.ts'
import {units} from './sources.ts'
import type {Command} from './sources.ts'

// How long a scan waits for a source. A slower one keeps reading for the scans after it, so it never holds the others back.
const GRACE = Duration.seconds(2)
// How long an answer stands for a source still reading the next one.
const RECENT = Duration.seconds(30)

const makeSource = Effect.fnUntraced(function* <E extends {readonly message: string}, R>(
	name: string,
	read: Effect.Effect<Read<InventoryItem>, E, R>
) {
	const reading = yield* FiberHandle.make<void, never>()
	// The monotonic time of the last answer, as a wall clock set back would make an old one recent.
	const last = yield* Ref.make<{
		readonly at: Option.Option<Duration.Duration>
		readonly error: Option.Option<string>
		readonly items: readonly InventoryItem[]
	}>({at: Option.none(), error: Option.none(), items: []})
	const settle = read.pipe(
		Effect.timeout(Duration.seconds(20)),
		Effect.withSpan('Inventory.collect', {attributes: {source: name}}),
		Effect.match({
			// The rows last read stay, under the source's failure.
			onFailure: cause => ({error: Option.some(cause.message)}),
			onSuccess: found => ({
				error: pipe(found.unreadable, Option.liftPredicate(Number.isGreaterThan(0)), Option.map(unreadRows)),
				items: found.rows
			})
		}),
		Effect.flatMap(
			Effect.fnUntraced(function* (answer) {
				const at = Duration.nanos(yield* Clock.monotonicTimeNanos)
				yield* Ref.update(last, before => ({...before, ...answer, at: Option.some(at)}))
			})
		)
	)
	return {
		scan: Effect.gen(function* () {
			yield* FiberHandle.run(reading, settle, {onlyIfMissing: true})
			const answered = yield* Effect.timeoutOption(FiberHandle.awaitEmpty(reading), GRACE)
			const found = yield* Ref.get(last)
			const now = Duration.nanos(yield* Clock.monotonicTimeNanos)
			const waiting =
				Option.isNone(answered) &&
				!Option.exists(found.at, at => pipe(now, Duration.subtract(at), Duration.isLessThan(RECENT)))
			return {
				items: found.items,
				source: SourceRead.make({error: waiting ? Option.some('Still reading') : found.error, name})
			}
		})
	}
})

export const inventorySources = Effect.fn('Collection.inventorySources')(function* (
	command: Command,
	listeners: Effect.Effect<Read<InventoryItem>, {readonly message: string}>
) {
	const services = yield* Effect.all(
		[makeSource('User services', units(command, 'user')), makeSource('System services', units(command, 'system'))],
		{concurrency: 1}
	)
	return {
		rest: Effect.all(
			Array.map(
				yield* Effect.all([makeSource('Docker', dockerSource(command)), makeSource('Listening ports', listeners)], {
					concurrency: 1
				}),
				Struct.get('scan')
			),
			{concurrency: 'unbounded'}
		),
		services: Effect.all(Array.map(services, Struct.get('scan')), {concurrency: 'unbounded'})
	}
})
