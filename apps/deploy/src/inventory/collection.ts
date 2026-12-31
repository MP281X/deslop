import {Array, Clock, Duration, Effect, FiberHandle, HashSet, Number, Option, Ref, Result, Struct, pipe} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {windowOf} from '@deslop/components/format'

import {InventoryItem, ItemId} from './contract.ts'
import {dockerSource} from './docker.ts'
import type {Docker} from './docker.ts'
import {unreadRows} from './parse.ts'
import type {Read} from './parse.ts'
import {units} from './sources.ts'
import type {Command} from './sources.ts'

// How long a scan waits for a source. A slower one keeps reading for the scans after it, so it never holds the others back.
const GRACE = Duration.seconds(2)
// How long an answer stands for a source still reading the next one.
const RECENT = Duration.seconds(30)
// How long one stands for a source that tells of every change, should it ever miss one.
const STANDING = Duration.minutes(5)

const clock = Effect.map(Clock.monotonicTimeNanos, Duration.nanos)
const placeholders = Array.map(APP_NAMES, app =>
	InventoryItem.make({
		app: Option.some(app),
		id: ItemId.make(`user:deslop-${app}.service`),
		kind: 'service',
		name: `deslop-${app}.service`,
		state: 'unknown'
	})
)

const makeSource = Effect.fnUntraced(function* <E extends {readonly message: string}, R>(
	name: string,
	read: Effect.Effect<Read<InventoryItem>, E, R>,
	options: {
		// How often the source told of a change so far, none while nobody listens to it.
		readonly heard?: Effect.Effect<Option.Option<number>>
		readonly initial?: readonly InventoryItem[]
	} = {}
) {
	const heard = options.heard ?? Effect.succeedNone
	const reading = yield* FiberHandle.make<void, never>()
	// The monotonic time of the last answer, as a wall clock set back would make an old one recent.
	const last = yield* Ref.make<{
		readonly at: Duration.Duration
		readonly error: Option.Option<string>
		// What was heard before an answer that stands until more is.
		readonly heard: Option.Option<number>
		readonly items: readonly InventoryItem[]
		readonly stale: boolean
	}>({
		at: yield* clock,
		error: Option.some('Still reading'),
		heard: Option.none(),
		items: options.initial ?? [],
		stale: true
	})
	const settle = Effect.gen(function* () {
		const before = yield* heard
		const found = yield* pipe(
			read,
			Effect.timeout(Duration.seconds(20)),
			Effect.withSpan('Inventory.collect', {attributes: {source: name}}),
			Effect.result
		)
		const at = yield* clock
		const answer = Result.match(found, {
			// The rows last read stay, under the source's failure.
			onFailure: cause => ({error: Option.some(cause.message), heard: Option.none<number>(), stale: true}),
			onSuccess: rows => ({
				at,
				error: pipe(rows.unreadable, Option.liftPredicate(Number.isGreaterThan(0)), Option.map(unreadRows)),
				heard: rows.settled ? before : Option.none<number>(),
				items: rows.rows,
				stale: false
			})
		})
		yield* Ref.update(last, kept => ({...kept, ...answer}))
	})
	return {
		scan: Effect.gen(function* () {
			const kept = yield* Ref.get(last)
			if (
				Option.exists(yield* heard, count => Option.contains(kept.heard, count)) &&
				pipe(yield* clock, Duration.subtract(kept.at), Duration.isLessThan(STANDING))
			) {
				return {errors: [], items: kept.items}
			}
			yield* FiberHandle.run(reading, settle, {onlyIfMissing: true})
			const answered = yield* Effect.timeoutOption(FiberHandle.awaitEmpty(reading), GRACE)
			const found = yield* Ref.get(last)
			const age = Duration.subtract(yield* clock, found.at)
			const late = Option.isNone(answered) && Duration.isGreaterThanOrEqualTo(age, RECENT)
			const error = late ? Option.some('Still reading') : found.error
			const elapsed = Duration.isLessThan(age, Duration.minutes(1))
				? `${Math.floor(Duration.toSeconds(age))}s`
				: windowOf(age)
			return {
				errors: Array.map(Option.toArray(error), reason => `${name}: ${elapsed} · ${reason}`),
				items:
					!late && !found.stale
						? found.items
						: Array.map(found.items, item => InventoryItem.make(Struct.assign(item, {stale: true})))
			}
		})
	}
})

export const inventorySources = Effect.fnUntraced(function* (
	command: Command,
	docker: Docker['Service'],
	heard: Effect.Effect<Option.Option<number>>
) {
	const containers = yield* makeSource('Docker', dockerSource(docker), {heard: docker.heard})
	const failed = yield* Ref.make(HashSet.empty<string>())
	const user = yield* makeSource('User services', units(command, 'user', failed), {heard, initial: placeholders})
	// This account may not read what the machine's own systemd writes down, so that one is asked each time.
	const system = yield* makeSource('System services', units(command, 'system', failed))
	return {docker: containers.scan, services: Effect.all([user.scan, system.scan], {concurrency: 'unbounded'})}
})
