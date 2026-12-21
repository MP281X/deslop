import {userInfo} from 'node:os'

import type {Record} from 'effect'
import {
	Array,
	Cache,
	Context,
	DateTime,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Filter,
	Function,
	HashSet,
	Layer,
	Option,
	Predicate,
	Ref,
	Schedule,
	Stream,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import type {HttpClient} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import type {Admin} from '@deslop/runtime/shared/auth'

import {inventorySources} from './collection.ts'
import {APP_LIFECYCLE_MESSAGES, AppRequest, Snapshot, SourceRead} from './contract.ts'
import type {AppId, Process, InventoryItem, LogFrame} from './contract.ts'
import {dockerSource} from './docker.ts'
import {followLogs} from './journal.ts'
import {makeListeners} from './listeners.ts'
import type {PortSources} from './ownership.ts'
import {appUnit, sampledProcess, restartTimes, startsByApp} from './parse.ts'
import {ownerOf} from './shared.ts'
import type {ProcessMeasurement} from './sources.ts'
import {processReadings, processes, appDetails, commandRunner} from './sources.ts'

import {DeployError} from '#machine/contract.ts'
import {scratchControlRefusal} from '#machine/controls.ts'
import {attachProcesses, processOwner} from '#processes/shared.ts'

export class Inventory extends Context.Service<
	Inventory,
	{
		readonly appProcesses: Effect.Effect<
			{readonly readings: readonly {app: AppId; process: Process}[]; readonly time: DateTime.Utc},
			DeployError
		>
		readonly changes: Stream.Stream<Snapshot>
		readonly ensureFresh: Effect.Effect<void>
		readonly logs: (input: AppRequest, admin: Admin) => Stream.Stream<LogFrame, DeployError>
		readonly portOwnership: Effect.Effect<PortSources, DeployError>
		readonly refresh: Effect.Effect<void>
		readonly restart: (input: AppRequest, admin: Admin) => Effect.Effect<void, DeployError>
		readonly restarts: (input: AppRequest, time: DateTime.Utc) => Effect.Effect<readonly DateTime.Utc[], DeployError>
		readonly serviceSnapshot: Effect.Effect<Snapshot>
		readonly snapshot: Effect.Effect<Snapshot>
		readonly starts: (time: DateTime.Utc) => Effect.Effect<ReturnType<typeof startsByApp>, DeployError>
	}
>()('@deslop/deploy/inventory/server/Inventory') {
	static readonly scratchControls = Layer.effect(
		this,
		Effect.map(this, inventory => Inventory.of({...inventory, restart: Function.constant(scratchControlRefusal)}))
	)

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
			const requireOwnedUnit = Effect.fnUntraced(function* (input: AppRequest) {
				const denied = DeployError.make({message: `${input.id} is not an owned app`})
				const name = yield* pipe(
					appUnit(input.id),
					Effect.fromOption,
					Effect.mapError(() => denied)
				)
				if (!HashSet.has(yield* appDetails(command, [name]), name)) return yield* denied
				return name
			})
			const listeners = yield* makeListeners(command, fs, http, uid)
			// A sampler joins the active inventory scan. With no viewer it reads details only for apps with history.
			function scan(owner: typeof processOwner) {
				return processes(owner).pipe(
					Effect.provideService(FileSystem.FileSystem, fs),
					Effect.provideService(Digest.Digest, digest),
					Effect.timeout('3 seconds'),
					Effect.mapError(cause =>
						DeployError.make({cause: Option.some(cause), message: 'The processes could not be read.'})
					)
				)
			}
			const scans = yield* Cache.make({
				capacity: 1,
				lookup: Function.constant(scan(processOwner)),
				timeToLive: '4 seconds'
			})
			function measure(state: typeof processState, current: ProcessMeasurement) {
				return Ref.modify(state, previous => {
					const next = processReadings(current, previous)
					return [next.readings, Option.some(next)]
				})
			}
			const appState = yield* Ref.make(Option.none<ReturnType<typeof processReadings>>())
			const appProcesses = Effect.gen(function* () {
				const current = yield* Option.match(yield* Cache.getOption(scans, 'inventory'), {
					onNone: () => scan(group => sampledProcess(uid, group)),
					onSome: table =>
						Effect.succeed({
							...table,
							records: Array.flatMap(table.records, reading => {
								const owner = Option.getOrUndefined(sampledProcess(uid, reading.cgroup))
								return Predicate.isUndefined(owner) ? [] : [{...reading, owner}]
							})
						})
				})
				return {
					readings: Array.map(yield* measure(appState, current), reading => ({
						app: reading.owner,
						process: reading.process
					})),
					time: current.time
				}
			})
			// Ownership never consults a last-known display snapshot.
			const portOwnership = Effect.all(
				{containers: dockerSource(command), listeners: listeners.withoutProbes},
				{concurrency: 'unbounded'}
			).pipe(
				Effect.mapError(cause =>
					DeployError.make({cause: Option.some(cause), message: 'Docker bindings or listening ports could not be read'})
				),
				Effect.withSpan('Inventory.portOwnership')
			)
			const settled = yield* Ref.make<Readonly<Record<string, InventoryItem[]>>>({})
			const machineSources = inventorySources(command, listeners.withProbes, settled)
			const [services, invalidateServices] = yield* Effect.cachedInvalidateWithTTL(machineSources.services, '4 seconds')
			const measuredProcesses = Cache.get(scans, 'inventory').pipe(
				Effect.flatMap(current =>
					Effect.map(measure(processState, current), records => ({records, time: current.time}))
				),
				Effect.match({
					onFailure: cause => ({error: Option.some(cause.message), scan: Option.none()}),
					onSuccess: measurement => ({error: Option.none<string>(), scan: Option.some(measurement)})
				})
			)

			const lifecycleFilters = Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
			const collectSnapshot: Effect.Effect<Snapshot> = Effect.withSpan(
				Effect.scoped(
					Effect.gen(function* () {
						// The process table is read while the sources' commands run, not after them.
						const processing = yield* Effect.forkScoped(measuredProcesses)
						const [units, rest] = yield* Effect.all([services, machineSources.rest], {concurrency: 'unbounded'})
						const sources = [...units, ...rest]
						const collected = yield* Fiber.join(processing)
						const raw = Array.flatMap(sources, source => source.items)
						const items = Option.match(collected.scan, {
							onNone: () => raw,
							onSome: measurement => attachProcesses(raw, measurement.records)
						})
						yield* Effect.annotateCurrentSpan(
							'failed',
							Array.length(Array.filter(items, item => item.health === 'error'))
						)
						return Snapshot.make({
							items,
							processesAt: Option.map(collected.scan, Struct.get('time')),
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
			const snapshot = yield* SubscriptionRef.make(Snapshot.make({items: [], sources: [], time: yield* DateTime.now}))
			const [ensureFresh, invalidate] = yield* Effect.cachedInvalidateWithTTL(
				pipe(
					snapshot,
					SubscriptionRef.updateEffect(() => collectSnapshot),
					Effect.withSpan('Inventory.refresh')
				),
				Duration.seconds(5)
			)
			yield* ensureFresh
			const reset = Effect.all([Cache.invalidateAll(scans), invalidateServices, invalidate], {
				concurrency: 1,
				discard: true
			})
			const refresh = Effect.andThen(reset, ensureFresh)
			// Share a concurrent job, never a completed one. Deploy cannot wait for its own replacement.
			const restarting = yield* Cache.make({
				capacity: 64,
				lookup: Effect.fnUntraced(function* (id: AppId) {
					const unit = yield* requireOwnedUnit(AppRequest.make({id}))
					const self = unit === 'deslop-deploy.service'
					yield* command(
						'systemctl',
						['--user', 'restart', ...(self ? ['--no-block'] : []), '--', unit],
						'20 seconds'
					).pipe(
						Effect.mapError(cause =>
							DeployError.make({
								cause: Option.some(cause),
								message: 'Restart could not be confirmed. Check the service and its logs before retrying.'
							})
						),
						Effect.ensuring(reset)
					)
					if (self) return
					yield* ensureFresh
					const current = yield* SubscriptionRef.get(snapshot)
					if (
						!Array.some(current.sources, source => source.name === 'User services' && Option.isNone(source.error)) ||
						!Array.some(
							current.items,
							item => item.name === unit && Option.contains(item.owned, true) && item.active && item.running
						)
					) {
						return yield* DeployError.make({
							message: 'The restart job finished, but the service could not be confirmed running. Check its logs.'
						})
					}
				}),
				timeToLive: Duration.zero
			})
			return {
				appProcesses,
				changes: SubscriptionRef.changes(snapshot),
				ensureFresh,
				logs: input =>
					Stream.unwrap(
						requireOwnedUnit(input).pipe(
							Effect.flatMap(unit => followLogs(command, spawner, unit)),
							Effect.withSpan('Inventory.logs')
						)
					),

				portOwnership,
				refresh,
				restart: Effect.fn('Inventory.restart')(input => Cache.get(restarting, input.id)),
				restarts: Effect.fn('Inventory.restarts')(function* (input, time) {
					const unit = appUnit(input.id)
					if (Option.isNone(unit)) return Array.empty<DateTime.Utc>()
					const text = yield* command('journalctl', [
						'--quiet',
						'--no-pager',
						'--output=json',
						'--output-fields=MESSAGE_ID,USER_INVOCATION_ID',
						'--lines=512',
						`USER_UNIT=${unit.value}`,
						`_UID=${uid}`,
						'_SYSTEMD_USER_UNIT=init.scope',
						...lifecycleFilters
					])
					return restartTimes(text, DateTime.subtractDuration(time, Duration.hours(1)), time)
				}),
				serviceSnapshot: Effect.gen(function* () {
					const sources = yield* services
					return Snapshot.make({
						items: Array.flatMap(sources, source => source.items),
						sources: Array.map(sources, source => source.source),
						time: yield* DateTime.now
					})
				}),
				snapshot: SubscriptionRef.get(snapshot),
				// Every owned app's lifecycle in one read of this boot, as many entries as each app's own read takes: an earlier run is evidence only within the boot.
				starts: Effect.fn('Inventory.starts')(function* (time) {
					const units = pipe(
						(yield* SubscriptionRef.get(snapshot)).items,
						Array.filterMap(Filter.fromPredicateOption(item => Option.flatMap(ownerOf(item), appUnit))),
						Array.dedupe
					)
					if (Array.isArrayEmpty(units)) return []
					const text = yield* command('journalctl', [
						'--quiet',
						'--no-pager',
						'--boot',
						'--output=json',
						'--output-fields=MESSAGE_ID,USER_INVOCATION_ID,USER_UNIT',
						`--lines=${512 * units.length}`,
						...Array.map(units, unit => `USER_UNIT=${unit}`),
						`_UID=${uid}`,
						'_SYSTEMD_USER_UNIT=init.scope',
						...lifecycleFilters
					])
					return startsByApp(text, DateTime.subtractDuration(time, Duration.hours(1)), time)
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
