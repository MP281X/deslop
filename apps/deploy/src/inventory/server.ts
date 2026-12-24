import {hostname, userInfo} from 'node:os'

import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Filter,
	Layer,
	Option,
	Ref,
	Schedule,
	Stream,
	SubscriptionRef,
	pipe,
	String
} from 'effect'

import {Digest} from 'effect/crypto'
import type {HttpClient} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {inventorySources} from './collection.ts'
import {APP_LIFECYCLE_MESSAGES, Snapshot, SourceRead} from './contract.ts'
import {dockerSource} from './docker.ts'
import {makeListeners} from './listeners.ts'
import type {PortSources} from './ownership.ts'
import {appUnit, startsByApp, wholeRead} from './parse.ts'
import {attachProcesses, ownerOf} from './shared.ts'
import {processReadings, processes, commandRunner} from './sources.ts'

import {DeployError} from '#machine/contract.ts'
import {processOwner} from '#processes/shared.ts'

// What an entry says of a run.
const LIFECYCLE_FIELDS = [
	'--output=json',
	'--output-fields=MESSAGE_ID,USER_INVOCATION_ID,USER_UNIT,UNIT_RESULT,EXIT_STATUS,MEMORY_PEAK'
] as const

export class Inventory extends Context.Service<
	Inventory,
	{
		readonly changes: Stream.Stream<Snapshot>
		readonly ensureFresh: Effect.Effect<void>
		// The last words of a user unit, for the server alone.
		// The last words of a unit's last run, or of the one before it.
		readonly log: (of: {readonly previous: boolean; readonly unit: string}) => Effect.Effect<string, DeployError>
		// Who listens on these ports.
		readonly portOwnership: (ports: readonly number[]) => Effect.Effect<PortSources, DeployError>
		readonly serviceSnapshot: Effect.Effect<Snapshot>
		readonly snapshot: Effect.Effect<Snapshot>
		readonly starts: (time: DateTime.Utc) => Effect.Effect<ReturnType<typeof startsByApp>, DeployError>
	}
>()('@deslop/deploy/inventory/server/Inventory') {
	static readonly #source = Layer.effect(
		this,
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			const digest = yield* Digest.Digest
			const http = yield* Effect.context<HttpClient.HttpClient>()
			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
			const command = commandRunner(spawner)
			const processState = yield* Ref.make(Option.none<ReturnType<typeof processReadings>>())
			const uid = userInfo().uid
			const host = Array.headNonEmpty(String.split(hostname(), '.'))
			const listeners = yield* makeListeners(command, fs, http, uid)
			const machineSources = yield* inventorySources(command, listeners.all)
			const services = yield* Effect.cachedWithTTL(machineSources.services, '4 seconds')
			const measuredProcesses = processes(processOwner).pipe(
				Effect.provideService(FileSystem.FileSystem, fs),
				Effect.provideService(Digest.Digest, digest),
				Effect.timeout('3 seconds'),
				Effect.mapError(cause =>
					DeployError.make({cause: Option.some(cause), message: 'The processes could not be read.'})
				),
				Effect.flatMap(current =>
					Ref.modify(processState, previous => {
						const next = processReadings(current, previous)
						return [next.readings, Option.some(next)]
					})
				),
				Effect.match({
					onFailure: cause => ({error: Option.some(cause.message), records: Option.none()}),
					onSuccess: records => ({error: Option.none<string>(), records: Option.some(records)})
				})
			)

			// The last hour of starts as the journal told it, with the entries it was read for.
			const lastStarts = yield* Ref.make({moved: '', read: ''})
			const lifecycleFilters = Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
			function lifecycle(units: readonly string[], args: readonly string[]) {
				return command('journalctl', [
					'--quiet',
					'--no-pager',
					'--boot',
					...args,
					...Array.map(units, unit => `USER_UNIT=${unit}`),
					`_UID=${uid}`,
					'_SYSTEMD_USER_UNIT=init.scope',
					...lifecycleFilters
				])
			}
			const collectSnapshot: Effect.Effect<Snapshot> = Effect.withSpan(
				Effect.scoped(
					Effect.gen(function* () {
						// The process table is read while the sources' commands run, not after them.
						const processing = yield* Effect.forkScoped(measuredProcesses)
						const [units, rest] = yield* Effect.all([services, machineSources.rest], {concurrency: 'unbounded'})
						const sources = [...units, ...rest]
						const collected = yield* Fiber.join(processing)
						const raw = Array.flatMap(sources, source => source.items)
						const items = Option.match(collected.records, {
							onNone: () => raw,
							onSome: records => attachProcesses(raw, records)
						})
						yield* Effect.annotateCurrentSpan(
							'failed',
							Array.length(Array.filter(items, item => item.health === 'error'))
						)
						return Snapshot.make({
							host,
							items,
							sources: [
								...Array.map(sources, source => source.source),
								SourceRead.make({error: collected.error, name: 'Processes'})
							],
							time: yield* DateTime.now
						})
					})
				),
				'Inventory.snapshot'
			)
			const snapshot = yield* SubscriptionRef.make(
				Snapshot.make({host, items: [], sources: [], time: yield* DateTime.now})
			)
			const ensureFresh = yield* Effect.cachedWithTTL(
				pipe(
					snapshot,
					SubscriptionRef.updateEffect(() => collectSnapshot),
					// Every viewer shares it, so it is no part of the request that happened to ask first.
					Effect.withSpan('Inventory.refresh', {root: true})
				),
				Duration.seconds(5)
			)
			yield* ensureFresh
			return {
				changes: SubscriptionRef.changes(snapshot),
				ensureFresh,
				log: Effect.fn('Inventory.log')(of =>
					command(
						'journalctl',
						[
							'--quiet',
							'--no-pager',
							'--output=cat',
							'--lines=80',
							`--invocation=${of.previous ? -1 : 0}`,
							`--user-unit=${of.unit}`
						],
						'3 seconds'
					)
				),
				// Ownership never consults a last-known display snapshot.
				portOwnership: Effect.fn('Inventory.portOwnership')(
					(ports: readonly number[]) =>
						Effect.all(
							{
								containers: Effect.flatMap(dockerSource(command, {times: false}), found =>
									Effect.fromResult(wholeRead(found))
								),
								listeners: listeners.owners(ports)
							},
							{concurrency: 'unbounded'}
						),
					Effect.mapError(cause =>
						DeployError.make({
							cause: Option.some(cause),
							message: 'Docker bindings or listening ports could not be read'
						})
					)
				),
				serviceSnapshot: Effect.gen(function* () {
					const sources = yield* services
					return Snapshot.make({
						host,
						items: Array.flatMap(sources, source => source.items),
						sources: Array.map(sources, source => source.source),
						time: yield* DateTime.now
					})
				}),
				snapshot: SubscriptionRef.get(snapshot),
				// The starts and ends of the last hour. Which apps had one is asked first, then each of those is read alone: its restarts stand at least three seconds apart, so its hour fits what a command may answer, which every app's together or a whole boot may not. While the first answer stays the same, so does the hour: a line more or less is an entry that came or left, and the cursor names the last one.
				starts: Effect.fn('Inventory.starts')(function* (time) {
					const units = pipe(
						(yield* SubscriptionRef.get(snapshot)).items,
						Array.filterMap(Filter.fromPredicateOption(item => Option.flatMap(ownerOf(item), appUnit))),
						Array.dedupe
					)
					if (Array.isArrayEmpty(units)) return []
					const after = DateTime.subtractDuration(time, Duration.hours(1))
					const since = `@${DateTime.toEpochMillis(after) / 1000}`
					const moved = yield* lifecycle(units, [
						`--since=${since}`,
						'--output=cat',
						'--output-fields=USER_UNIT',
						'--show-cursor'
					])
					const last = yield* Ref.get(lastStarts)
					if (moved === last.moved) return startsByApp(last.read, {after, now: time})
					const [read, failed] = yield* pipe(
						units,
						Array.filter(unit => String.includes(moved, unit)),
						// The entries just before the hour tell a restart from a first start, and when a run that ended began.
						Effect.partition(
							unit =>
								Effect.all(
									[
										lifecycle([unit], [`--until=${since}`, '--lines=12', ...LIFECYCLE_FIELDS]),
										lifecycle([unit], [`--since=${since}`, ...LIFECYCLE_FIELDS])
									],
									{concurrency: 'unbounded'}
								),
							{concurrency: 4}
						)
					)
					// One app missing would read as calm.
					if (Array.isArrayNonEmpty(failed)) return yield* failed[0]
					const lines = pipe(read, Array.flatten, Array.join('\n'))
					yield* Ref.set(lastStarts, {moved, read: lines})
					return startsByApp(lines, {after, now: time})
				})
			}
		})
	)

	static readonly layer = Layer.provide(this.#source, Digest.layerWebCrypto)
}

export function watchInventory<A>(
	view: (snapshot: Snapshot) => Effect.Effect<A>,
	inventory: Inventory['Service'],
	exposureChanges: Stream.Stream<unknown>
) {
	// The canonical snapshot emits only when refreshed; the sampler belongs to the subscribed view.
	const snapshots = Stream.merge(
		inventory.changes,
		exposureChanges.pipe(
			Stream.drop(1),
			Stream.mapEffect(() => inventory.snapshot)
		)
	).pipe(
		Stream.mapEffect(view),
		Stream.drainFork(Stream.fromEffectSchedule(inventory.ensureFresh, Schedule.spaced(Duration.seconds(5))))
	)
	return inventory.ensureFresh.pipe(
		Effect.as(snapshots),
		Stream.unwrap,
		Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
	)
}
