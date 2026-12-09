import {userInfo} from 'node:os'

import type {Record} from 'effect'
import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Function,
	HashSet,
	Layer,
	Option,
	Ref,
	Schedule,
	Stream,
	SubscriptionRef,
	pipe
} from 'effect'

import type {HttpClient} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import type {Admin} from '@deslop/runtime/shared/auth'

import {inventorySources} from './collection.ts'
import {APP_LIFECYCLE_MESSAGES} from './contract.ts'
import type {AppId, AppRequest, Process, Snapshot, InventoryItem} from './contract.ts'
import {dockerSource} from './docker.ts'
import {followLogs} from './journal.ts'
import {makeListeners} from './listeners.ts'
import type {PortSources} from './ownership.ts'
import {appUnit, ownedProcess, restartTimes} from './parse.ts'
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
		readonly logs: (input: AppRequest, admin: Admin) => Stream.Stream<string, DeployError>
		readonly portOwnership: Effect.Effect<PortSources, DeployError>
		readonly refresh: Effect.Effect<void>
		readonly restart: (input: AppRequest, admin: Admin) => Effect.Effect<void, DeployError>
		readonly restarts: (input: AppRequest, time: DateTime.Utc) => Effect.Effect<readonly DateTime.Utc[], DeployError>
		readonly snapshot: Effect.Effect<Snapshot>
	}
>()('@deslop/deploy/inventory/server/Inventory') {
	static readonly scratchControls = Layer.effect(
		this,
		Effect.map(this, inventory => Inventory.of({...inventory, restart: Function.constant(scratchControlRefusal)}))
	)

	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			const http = yield* Effect.context<HttpClient.HttpClient>()
			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
			const command = commandRunner(spawner)
			const processState = yield* Ref.make(Option.none<ReturnType<typeof processReadings>>())
			const uid = userInfo().uid
			const requireOwnedUnit = Effect.fnUntraced(function* (input: AppRequest) {
				const denied = DeployError.make({cause: Option.none(), message: `${input.id} is not an owned app`})
				const name = yield* pipe(
					appUnit(input.id),
					Effect.fromOption,
					Effect.mapError(() => denied)
				)
				if (!HashSet.has(yield* appDetails(command, [name]), name)) return yield* denied
				return name
			})
			const listeners = yield* makeListeners(command, fs, http, uid)
			// This machine's processes from /proc, each owned by its cgroup, and its systemd units, containers and listeners.
			const processTable = processes(processOwner).pipe(
				Effect.provideService(FileSystem.FileSystem, fs),
				Effect.mapError(cause =>
					DeployError.make({cause: Option.some(cause), message: 'The processes could not be read.'})
				)
			)
			const previousAppProcesses = yield* Ref.make(Option.none<ReturnType<typeof processReadings>>())
			// The metrics sampler only labels managed apps' processes and doesn't refresh the inventory.
			const appProcesses = Effect.gen(function* () {
				const current = yield* processes(cgroup => ownedProcess(uid, cgroup)).pipe(
					Effect.provideService(FileSystem.FileSystem, fs),
					Effect.timeout(Duration.seconds(3)),
					Effect.mapError(cause =>
						DeployError.make({cause: Option.some(cause), message: 'The app processes could not be read.'})
					)
				)

				return {
					readings: Array.flatMap(
						(yield* Ref.modify(previousAppProcesses, previous => {
							const reading = processReadings(current, previous)
							return [reading, Option.some(reading)]
						})).readings,
						reading => {
							const app = Option.getOrUndefined(reading.owner)
							if (app === undefined) return []
							return [{app, process: reading.process}]
						}
					),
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
			const measuredProcesses = processTable.pipe(
				Effect.flatMap(current =>
					Ref.modify(processState, previous => {
						const next = processReadings(current, previous)
						return [next.readings, Option.some(next)]
					})
				),
				Effect.timeout(Duration.seconds(3)),
				Effect.matchEffect({
					onFailure: cause =>
						Effect.map(Ref.get(processState), state => ({
							error: Option.some(cause.message),
							records: Option.match(state, {onNone: Array.empty, onSome: read => read.readings})
						})),
					onSuccess: records => Effect.succeed({error: Option.none<string>(), records})
				})
			)

			const lifecycleFilters = Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
			const collectSnapshot = Effect.withSpan(
				Effect.scoped(
					Effect.gen(function* () {
						// The process table is read while the sources' commands run, not after them.
						const processing = yield* Effect.forkScoped(measuredProcesses)
						const sources = yield* Effect.all(machineSources, {concurrency: 'unbounded'})
						const collected = yield* Fiber.join(processing)
						const items = attachProcesses(
							Array.flatMap(sources, source => source.items),
							collected.records
						)
						yield* Effect.annotateCurrentSpan(
							'failed',
							Array.length(Array.filter(items, item => item.health === 'error'))
						)
						return {
							items,
							sources: [...Array.map(sources, source => source.source), {error: collected.error, name: 'Processes'}],
							time: yield* DateTime.now
						} satisfies Snapshot
					})
				),
				'Inventory.snapshot'
			)
			const snapshot = yield* SubscriptionRef.make(yield* collectSnapshot)
			const [ensureFresh, invalidate] = yield* Effect.cachedInvalidateWithTTL(
				pipe(
					snapshot,
					SubscriptionRef.updateEffect(() => collectSnapshot),
					Effect.withSpan('Inventory.refresh')
				),
				Duration.seconds(5)
			)
			const refresh = Effect.andThen(invalidate, ensureFresh)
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
				restart: Effect.fn('Inventory.restart')(function* (input) {
					yield* command('systemctl', ['--user', 'restart', '--no-block', '--', yield* requireOwnedUnit(input)])
				}),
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
				snapshot: SubscriptionRef.get(snapshot)
			}
		})
	)
}

export function watchInventory(
	view: (snapshot: Snapshot) => Effect.Effect<Snapshot>,
	inventory: Inventory['Service'],
	exposureChanges: Stream.Stream<unknown>
) {
	// The canonical snapshot emits only when refreshed; the sampler belongs to the subscribed view.
	return Stream.merge(
		inventory.changes,
		exposureChanges.pipe(
			Stream.drop(1),
			Stream.mapEffect(() => inventory.snapshot)
		)
	).pipe(
		Stream.mapEffect(view),
		Stream.drainFork(Stream.fromEffectSchedule(inventory.ensureFresh, Schedule.spaced(Duration.seconds(5)))),
		Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
	)
}
