import {userInfo} from 'node:os'

import {
	Array,
	Boolean,
	Context,
	DateTime,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Function,
	HashMap,
	HashSet,
	Layer,
	Number,
	Option,
	Record,
	Ref,
	Schedule,
	Schema,
	Stream,
	String,
	SubscriptionRef,
	pipe
} from 'effect'

import {HttpClient} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import type {Admin} from '@deslop/runtime/shared/auth'

import {APP_LIFECYCLE_MESSAGES, ExposureName, InventoryItem, ItemId} from './contract.ts'
import type {AppId, AppRequest, Process, RunJobInput, RunRequest, Snapshot} from './contract.ts'
import {followLogs} from './journal.ts'
import type {PortSources} from './ownership.ts'
import {appUnit, jobUnit, ownedProcess, restartTimes} from './parse.ts'
import type {AppAction} from './parse.ts'
import {attachProcesses, processOwner, requestOf, stoppableUnit, workloads} from './shared.ts'
import {processReadings, processes, appDetails, commandRunner, makeListeners, scheduledUnits, units} from './sources.ts'
import type {Command} from './sources.ts'

import {DeployError} from '#machine/contract.ts'
import {scratchControlRefusal} from '#machine/controls.ts'
import {Serve, TailnetStatus} from '#proxies/contract.ts'

function collect<E extends {readonly message: string}, R>(
	name: string,
	effect: Effect.Effect<InventoryItem[], E, R>,
	settled: Ref.Ref<Readonly<Record<string, InventoryItem[]>>>
) {
	return pipe(
		effect,
		Effect.timeout(Duration.seconds(10)),
		Effect.withSpan('Inventory.collect', {attributes: {source: name}}),
		Effect.matchEffect({
			onFailure: cause =>
				Effect.map(Ref.get(settled), previous => ({
					items: previous[name] ?? [],
					source: {error: Option.some(cause.message), name}
				})),
			onSuccess: Effect.fnUntraced(function* (items) {
				yield* Ref.update(settled, Record.set(name, items))
				return {items, source: {error: Option.none<string>(), name}}
			})
		})
	)
}

type ContainerId = typeof ContainerId.Type
const ContainerId = Schema.brand('DeployContainerId')(Schema.String)

type Container = typeof Container.Type
const Container = Schema.Struct({
	ID: ContainerId,
	Labels: Schema.OptionFromOptionalKey(Schema.String),
	Names: Schema.String,
	Ports: Schema.String,
	State: Schema.String,
	Status: Schema.String
})

// One JSON container per line of `docker ps --format '{{json .}}'`.
function containerRows(listing: string) {
	return pipe(
		listing,
		String.split('\n'),
		Array.filter(String.isNonEmpty),
		Effect.forEach(line => Schema.decodeEffect(Schema.fromJsonString(Container))(line), {concurrency: 1})
	)
}

function dockerSource(command: Command) {
	return pipe(
		command('docker', ['ps', '--all', '--format', '{{json .}}']),
		Effect.flatMap(containerRows),
		Effect.map(rows =>
			Array.map(rows, row =>
				InventoryItem.make({
					active: Array.contains(['running', 'restarting', 'paused'], row.State),
					bindings: Option.some(
						Array.filter(
							[
								...Array.map(
									Array.fromIterable(
										String.matchAll(/traefik\.http\.services\.[^=,]+\.loadbalancer\.server\.port=([0-9]+)/gu)(
											Option.getOrElse(row.Labels, Function.constant(''))
										)
									),
									match => ({
										address: 'container',
										port: Option.getOrElse(Number.parse(match[1] ?? ''), Function.constant(0)),
										protocol: 'tcp' as const
									})
								),
								...Array.map(
									Array.fromIterable(
										String.matchAll(/((?:[0-9.]+|\[[0-9a-f:]+\])):([0-9]+)->[0-9]+\/(tcp|udp)/giu)(row.Ports)
									),
									match => ({
										address: `${match[1]}:${match[2]}`,
										port: Option.getOrElse(Number.parse(match[2] ?? ''), Function.constant(0)),
										protocol: Boolean.match(match[3] === 'udp', {
											onFalse: Function.constant('tcp' as const),
											onTrue: Function.constant('udp' as const)
										})
									})
								)
							],
							binding => binding.port > 0 && binding.port <= 65_535
						)
					),
					detail: row.Status,
					health: Boolean.match(
						String.includes('unhealthy')(row.Status) || Option.isSome(String.match(/Exited \([1-9]/u)(row.Status)),
						{
							onFalse: () =>
								Boolean.match(row.State === 'restarting', {
									onFalse: Function.constant('quiet' as const),
									onTrue: Function.constant('warning' as const)
								}),
							onTrue: Function.constant('error' as const)
						}
					),
					id: ItemId.make(`docker:${row.ID}`),
					kind: 'container',
					links: Option.some(
						Array.dedupe(
							Array.map(
								Array.fromIterable(
									String.matchAll(/Host\(`([^`]+)`\)/gu)(Option.getOrElse(row.Labels, Function.constant('')))
								),
								match => `https://${match[1]}`
							)
						)
					),
					name: row.Names,
					state: Boolean.match(String.includes('unhealthy')(row.Status), {
						onFalse: () => row.State,
						onTrue: Function.constant('unhealthy')
					}),
					url: Option.none()
				})
			)
		)
	)
}

// This machine's Tailscale node.
function tailnetPeers(command: Command) {
	return pipe(
		command('tailscale', ['status', '--json']),
		Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(TailnetStatus))),
		Effect.map(status =>
			Array.map(Option.toArray(status.Self), peer =>
				InventoryItem.make({
					detail: `${peer.OS} · ${Array.join(peer.TailscaleIPs, ', ')}`,
					hostname: Option.some(String.replace(/\.$/u, '')(peer.DNSName)),
					id: ItemId.make(`peer:${peer.DNSName}`),
					kind: 'peer',
					name: peer.HostName,
					self: Option.some(true),
					state: Boolean.match(peer.Online, {
						onFalse: Function.constant('offline'),
						onTrue: Function.constant('online')
					}),
					url: Option.none()
				})
			)
		)
	)
}

// Each site Tailscale Serve maps, whoever configured it.
function tailnetSites(command: Command) {
	return pipe(
		command('tailscale', ['serve', 'status', '--json']),
		Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Serve))),
		Effect.map(status =>
			Array.flatMap(Record.toEntries(Option.getOrElse(status.Web, () => ({}))), site =>
				Array.map(Record.toEntries(site[1].Handlers), handler =>
					InventoryItem.make({
						detail: `${pipe(
							status.AllowFunnel,
							Option.exists(permissions => permissions[site[0]] === true),
							Boolean.match({
								onFalse: Function.constant('tailnet'),
								onTrue: Function.constant('Funnel permitted (public)')
							})
						)} → ${Option.getOrElse(handler[1].Proxy, Function.constant('non-proxy handler'))}`,
						health: pipe(
							status.AllowFunnel,
							Option.exists(permissions => permissions[site[0]] === true),
							Boolean.match({
								onFalse: Function.constant('quiet' as const),
								onTrue: Function.constant('warning' as const)
							})
						),
						id: ItemId.make(`tailscale:${site[0]}:${handler[0]}`),
						kind: 'exposure',
						name: ExposureName.make(`${site[0]}${handler[0]}`),
						owned: Option.some(false),
						port: pipe(
							handler[1].Proxy,
							Option.flatMap(String.match(/^http:\/\/(?:127\.0\.0\.1|localhost):([0-9]+)/u)),
							Option.flatMap(match => Number.parse(match[1] ?? ''))
						),
						publicAccess: Option.some(Option.exists(status.AllowFunnel, permissions => permissions[site[0]] === true)),
						state: 'observed',
						// A root handler's address is the site's own, as an owned exposure writes it, so a row shows the two as one.
						url: Option.some(`https://${site[0]}${String.replace(/^\/$/u, '')(handler[0])}`)
					})
				)
			)
		)
	)
}

export class Inventory extends Context.Service<
	Inventory,
	{
		readonly appProcesses: Effect.Effect<
			{readonly readings: readonly {app: AppId; process: Process}[]; readonly time: DateTime.Utc},
			DeployError
		>
		readonly refresh: Effect.Effect<void>
		readonly ensureFresh: Effect.Effect<void>
		readonly changes: Stream.Stream<Snapshot>
		readonly logs: (input: AppRequest, admin: Admin) => Stream.Stream<string, DeployError>
		readonly portOwnership: Effect.Effect<PortSources, DeployError>
		readonly restart: (input: AppRequest, admin: Admin) => Effect.Effect<void, DeployError>
		readonly restarts: (input: AppRequest, time: DateTime.Utc) => Effect.Effect<readonly DateTime.Utc[], DeployError>
		readonly run: (input: RunRequest, admin: Admin) => Effect.Effect<void, DeployError>
		readonly snapshot: Effect.Effect<Snapshot>
		readonly stop: (input: AppRequest, admin: Admin) => Effect.Effect<void, DeployError>
	}
>()('@deslop/deploy/inventory/server/Inventory') {
	static readonly scratchControls = Layer.effect(
		this,
		Effect.map(this, inventory =>
			Inventory.of({
				...inventory,
				restart: Function.constant(scratchControlRefusal),
				run: Function.constant(scratchControlRefusal),
				stop: Function.constant(scratchControlRefusal)
			})
		)
	)

	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			const http = yield* HttpClient.HttpClient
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
			// This machine's processes from /proc, each owned by its cgroup, and its systemd units, containers and listeners.
			const processTable = pipe(
				processes(processOwner),
				Effect.provideService(FileSystem.FileSystem, fs),
				Effect.mapError(cause => DeployError.make({cause, message: 'The processes could not be read.'}))
			)
			const previousAppProcesses = yield* Ref.make(Option.none<ReturnType<typeof processReadings>>())
			// The metrics sampler only labels managed apps' processes and doesn't refresh the inventory.
			const appProcesses = Effect.gen(function* () {
				const current = yield* pipe(
					processes(cgroup => ownedProcess(uid, cgroup)),
					Effect.provideService(FileSystem.FileSystem, fs),
					Effect.timeout(Duration.seconds(3)),
					Effect.mapError(cause => DeployError.make({cause, message: 'The app processes could not be read.'}))
				)
				const next = yield* Ref.modify(previousAppProcesses, previous => {
					const reading = processReadings(current, previous)
					return [reading, Option.some(reading)]
				})
				return {
					readings: Array.flatMap(next.readings, reading =>
						Option.toArray(Option.map(reading.owner, app => ({app, process: reading.process})))
					),
					time: current.time
				}
			})
			// Ownership never consults a last-known display snapshot.
			const portOwnership = pipe(
				Effect.all({containers: dockerSource(command), listeners: listeners.withoutProbes}, {concurrency: 'unbounded'}),
				Effect.mapError(cause =>
					DeployError.make({cause, message: 'Docker bindings or listening ports could not be read'})
				),
				Effect.withSpan('Inventory.portOwnership')
			)
			const settled = yield* Ref.make<Readonly<Record<string, InventoryItem[]>>>({})
			const machineSources = [
				collect('User services', units(command, false), settled),
				collect('System services', units(command, true), settled),
				collect('Docker', dockerSource(command), settled),
				collect('Listening ports', listeners.withProbes, settled),
				collect('Tailnet', tailnetPeers(command), settled),
				collect('Tailscale Serve', tailnetSites(command), settled)
			]
			// Start only the service a timer in this manager actually activates.
			const start = Effect.fn('Inventory.run')(function* (input: RunRequest) {
				yield* Effect.annotateCurrentSpan({job: input.name, scope: input.scope})
				const denied = DeployError.make({message: `${input.name} is not started by a timer`})
				if (!jobUnit(input.name)) return yield* denied
				const scheduled = yield* Effect.mapError(scheduledUnits(command, input.scope), cause =>
					DeployError.make({cause, message: 'Cannot read scheduled jobs'})
				)
				if (!HashMap.has(scheduled, input.name)) return yield* denied
				yield* Boolean.match(input.scope === 'system', {
					onFalse: () => command('systemctl', ['--user', 'start', '--no-block', '--', input.name]),
					onTrue: () => command('sudo', ['-n', 'systemctl', 'start', '--no-block', '--', input.name])
				})
			})
			const collectSnapshot = Effect.withSpan(
				Effect.scoped(
					Effect.gen(function* () {
						// The process table is read while the sources' commands run, not after them.
						const processing = yield* pipe(
							processTable,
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
							}),
							Effect.forkScoped
						)
						const sources = yield* Effect.all(machineSources, {concurrency: 'unbounded'})
						const collected = yield* Fiber.join(processing)
						return {
							items: attachProcesses(
								Array.flatMap(sources, source => source.items),
								collected.records
							),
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
			const changeApp = Effect.fnUntraced(function* (action: AppAction, input: AppRequest) {
				const name = yield* requireOwnedUnit(input)
				if (action === 'stop' && !stoppableUnit(name)) {
					return yield* DeployError.make({message: `${name} must remain reachable`})
				}
				yield* command('systemctl', ['--user', action, '--no-block', '--', name])
			})
			return {
				appProcesses,
				changes: SubscriptionRef.changes(snapshot),
				ensureFresh,
				logs: input =>
					Stream.unwrap(
						pipe(
							requireOwnedUnit(input),
							Effect.flatMap(unit => followLogs(command, spawner, unit)),
							Effect.withSpan('Inventory.logs')
						)
					),

				portOwnership,
				refresh,
				restart: Effect.fn('Inventory.restart')(input => changeApp('restart', input)),
				restarts: Effect.fn('Inventory.restarts')(function* (input, time) {
					return yield* Option.match(appUnit(input.id), {
						onNone: () => Effect.succeed(Array.empty<DateTime.Utc>()),
						onSome: Effect.fnUntraced(function* (name) {
							const text = yield* command('journalctl', [
								'--quiet',
								'--no-pager',
								'--output=json',
								'--output-fields=MESSAGE_ID,USER_INVOCATION_ID',
								'--lines=512',
								`USER_UNIT=${name}`,
								`_UID=${uid}`,
								'_SYSTEMD_USER_UNIT=init.scope',
								...Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
							])
							return restartTimes(text, DateTime.subtractDuration(time, Duration.hours(1)), time)
						})
					})
				}),
				// Acceptance is not a transition; the next watched read observes actual state.
				run: start,
				snapshot: SubscriptionRef.get(snapshot),
				stop: Effect.fn('Inventory.stop')(input => changeApp('stop', input))
			}
		})
	)
}

// The run request for a scheduled job the page shows, by its id: names repeat across scopes and units.
export const jobRequest = Effect.fnUntraced(function* (snapshot: Snapshot, input: RunJobInput) {
	return yield* pipe(
		workloads(snapshot.items),
		Array.findFirst(row => Option.contains(row.item.scheduled, true) && row.item.id === input.id),
		Option.match({
			onNone: () =>
				Effect.fail(DeployError.make({message: `No scheduled job has the id ${input.id}; list_apps shows the jobs.`})),
			onSome: row => Effect.succeed(requestOf(row.item))
		})
	)
})

export function watchInventory(
	view: (snapshot: Snapshot) => Effect.Effect<Snapshot>,
	inventory: Inventory['Service'],
	exposureChanges: Stream.Stream<unknown>
) {
	// The canonical snapshot emits only when refreshed; the sampler belongs to the subscribed view.
	return pipe(
		Stream.merge(
			inventory.changes,
			pipe(
				exposureChanges,
				Stream.drop(1),
				Stream.mapEffect(() => inventory.snapshot)
			)
		),
		Stream.mapEffect(view),
		Stream.drainFork(Stream.fromEffectSchedule(inventory.ensureFresh, Schedule.spaced(Duration.seconds(5)))),
		Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
	)
}
