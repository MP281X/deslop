import type {FileSystem} from 'effect'
import {
	Array,
	Config,
	DateTime,
	Duration,
	Effect,
	Exit,
	Function,
	HashMap,
	HashSet,
	Option,
	Order,
	Record,
	Ref,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {executeProcess} from '@deslop/runtime/server/process'

import {AppStorage} from './contract.ts'
import {
	CONTAINER_FORMAT,
	DockerUsage,
	UNIT_PROPERTIES,
	containerDisks,
	containerStorage,
	duPaths,
	duTotals,
	knownService,
	longestFirst,
	measuredBy,
	servicePaths,
	storageDue,
	unitDirectories,
	usedOf
} from './owned-storage.ts'
import type {StorageReading, StorageTarget, UnitDirectories} from './owned-storage.ts'

import type {AppId, InventoryItem, ServiceScope} from '#inventory/contract.ts'
import type {Inventory} from '#inventory/server.ts'
import {itemOwner, workloads} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'

// A service's reading holds its disk space, or nothing when du opened none of its directories.
type ServiceReading = StorageReading & {readonly used: readonly AppStorage[]}
type DockerReading = StorageReading & {readonly used: readonly AppStorage[]}

type State = {
	readonly docker: Option.Option<DockerReading>
	readonly read: boolean
	readonly services: HashMap.HashMap<AppId, ServiceReading>
}

type Sampler = {readonly fs: FileSystem.FileSystem; readonly home: string; readonly state: Ref.Ref<State>}

// A walk of the disk yields to everything else: lowest CPU priority, idle I/O class. A directory it cannot open counts as nothing, which du reports with exit code 1 beside the totals it read.
function du(paths: readonly string[]) {
	return executeProcess('nice', ['-n', '19', 'ionice', '-c', '3', 'du', '-sxB1', '-0', '--', ...paths], {
		exitCodes: [1],
		timeout: '10 minutes'
	})
}

function failure(message: string) {
	return (cause: unknown) => DeployError.make({cause: Option.some(cause), message})
}

// The directories systemd makes for one manager's units, and where each runs.
function readUnits(scope: ServiceScope, items: readonly InventoryItem[], home: string) {
	const names = pipe(
		items,
		Array.filter(item => !knownService(item) && Option.getOrElse(item.scope, Function.constant('system')) === scope),
		Array.map(Struct.get('name'))
	)
	if (Array.isReadonlyArrayEmpty(names)) return Effect.succeed(Record.empty<string, UnitDirectories>())
	return Effect.mapBoth(
		executeProcess(
			'systemctl',
			[...(scope === 'user' ? ['--user'] : []), 'show', `--property=${UNIT_PROPERTIES}`, '--', ...names],
			{timeout: '5 seconds'}
		),
		{
			onFailure: failure(`The ${scope} services' directories could not be read.`),
			onSuccess: text => unitDirectories(text, scope, home)
		}
	)
}

// One target's walk, saved as soon as it ends so a slow walk never holds back the rest. Every workload it read whole is saved with it: the walked one at what the walk cost, the others at their own cost, which is what their next reading takes alone.
const readTarget = Effect.fnUntraced(function* (
	sampler: Sampler,
	target: StorageTarget,
	targets: readonly StorageTarget[]
) {
	const key = Array.join(target.paths, '\0')
	const now = yield* DateTime.now
	const previous = (yield* Ref.get(sampler.state)).services
	if (!storageDue(HashMap.get(previous, target.id), key, now)) return
	const paths = duPaths(target, targets)
	if (Array.isReadonlyArrayEmpty(paths)) {
		const reading = {at: now, cost: Duration.zero, key, used: []}
		return yield* Ref.update(sampler.state, current => ({
			...current,
			services: HashMap.set(current.services, target.id, reading)
		}))
	}
	const [cost, walk] = yield* Effect.timed(Effect.exit(du(paths)))
	yield* Effect.annotateCurrentSpan({cost: Duration.toMillis(cost), paths: paths.length})
	// A failed walk keeps the last reading and waits as long as a finished one would, so a walk that times out is not retried every pass.
	if (Exit.isFailure(walk)) {
		const failed = {
			at: now,
			cost,
			key,
			used: pipe(
				HashMap.get(previous, target.id),
				Option.map(Struct.get('used')),
				Option.getOrElse(Array.empty<AppStorage>)
			)
		}
		yield* Ref.update(sampler.state, current => ({
			...current,
			services: HashMap.set(current.services, target.id, failed)
		}))
		return yield* walk
	}
	const totals = duTotals(walk.value)
	const readings = Array.map(measuredBy(paths, targets), measured => ({
		id: measured.id,
		reading: {
			at: now,
			cost:
				measured.id === target.id
					? cost
					: pipe(
							HashMap.get(previous, measured.id),
							Option.map(Struct.get('cost')),
							Option.getOrElse(Function.constant(Duration.zero))
						),
			key: Array.join(measured.paths, '\0'),
			used: Option.toArray(Option.map(usedOf(measured.paths, totals), used => AppStorage.make({id: measured.id, used})))
		} satisfies ServiceReading
	}))
	yield* Ref.update(sampler.state, current => ({
		...current,
		services: HashMap.setMany(
			current.services,
			Array.map(readings, entry => Tuple.make(entry.id, entry.reading))
		)
	}))
})

// Each listed service's directories, one walk at a time; the reasons any could not be read.
const readServices = Effect.fnUntraced(function* (sampler: Sampler, items: readonly InventoryItem[]) {
	const [units, unread] = yield* Effect.partition(['user', 'system'] satisfies ServiceScope[], scope =>
		readUnits(scope, items, sampler.home)
	)
	const directories = Record.fromEntries(Array.flatMap(units, Record.toEntries))
	// Only directories Deploy may open: du still totals one it is refused as a few kilobytes, which would read as a real size.
	const readable = HashSet.fromIterable(
		yield* Effect.filter(
			Array.dedupe(Array.flatMap(items, item => servicePaths(item, sampler.home, directories))),
			path =>
				pipe(
					sampler.fs.access(path, {readable: true}),
					Effect.as(true),
					Effect.catchTag('PlatformError', () => Effect.succeed(false))
				),
			{concurrency: 'unbounded'}
		)
	)
	const targets = Array.map(
		items,
		item =>
			({
				id: itemOwner(item),
				paths: Array.filter(servicePaths(item, sampler.home, directories), path => HashSet.has(readable, path))
			}) satisfies StorageTarget
	)
	const listed = HashSet.fromIterable(Array.map(targets, Struct.get('id')))
	const kept = HashMap.filter((yield* Ref.get(sampler.state)).services, (_reading, id) => HashSet.has(listed, id))
	yield* Ref.update(sampler.state, current => ({...current, services: kept}))
	const [, failed] = yield* Effect.partition(
		targets,
		target =>
			Effect.tapError(readTarget(sampler, target, targets), cause =>
				Effect.logWarning('A service’s disk use could not be read', target.id, cause)
			),
		{concurrency: 1}
	)
	yield* Effect.forEach(unread, cause => Effect.logWarning('Service directories could not be read', cause), {
		concurrency: 1,
		discard: true
	})
	return failed.length
})

// Docker's disk for these containers: their layers and mounts, the images and volumes Docker counts, and the bind mounts they write. A container removed since the inventory read leaves the others' lines and exit code 1.
const dockerStorage = Effect.fnUntraced(function* (ids: readonly string[], home: string) {
	const containers = yield* containerDisks(
		yield* executeProcess('docker', ['inspect', '--size', '--format', CONTAINER_FORMAT, ...ids], {
			exitCodes: [1],
			timeout: '1 minute'
		}),
		home
	)
	const usage = yield* Effect.flatMap(
		executeProcess('docker', ['system', 'df', '-v', '--format', '{{json .}}'], {timeout: '1 minute'}),
		Schema.decodeEffect(Schema.fromJsonString(DockerUsage))
	)
	const binds = Array.dedupe(Array.flatMap(containers, Struct.get('binds')))
	const totals = Array.isReadonlyArrayNonEmpty(binds)
		? duTotals(yield* du(longestFirst(binds)))
		: Record.empty<string, number>()
	return containerStorage(containers, usage, totals)
})

const readContainers = Effect.fnUntraced(function* (sampler: Sampler, items: readonly InventoryItem[]) {
	const ids = pipe(
		items,
		Array.map(item => String.replace(itemOwner(item), /^container:/u, '')),
		Array.dedupe,
		Array.sort(Order.String)
	)
	const key = Array.join(ids, ',')
	const now = yield* DateTime.now
	if (Array.isReadonlyArrayEmpty(ids)) {
		return yield* Ref.update(sampler.state, current => ({...current, docker: Option.none()}))
	}
	const previous = (yield* Ref.get(sampler.state)).docker
	if (!storageDue(previous, key, now)) return
	const [cost, read] = yield* Effect.timed(Effect.exit(dockerStorage(ids, sampler.home)))
	// A failed read keeps the last sizes of the containers still listed and waits as long as a finished one would, so a bind walk that times out is not retried every pass.
	const listed = HashSet.fromIterable(Array.map(items, itemOwner))
	const used = Exit.isSuccess(read)
		? read.value
		: pipe(
				previous,
				Option.map(Struct.get('used')),
				Option.getOrElse(Array.empty<AppStorage>),
				Array.filter(app => HashSet.has(listed, app.id))
			)
	yield* Ref.update(sampler.state, current => ({...current, docker: Option.some({at: now, cost, key, used})}))
	if (Exit.isFailure(read)) return yield* read
})

// Every listed workload's disk space, read in the background a few times an hour: each service's directories, and Docker's images, layers and volumes for the containers. A read only ever takes the last reading.
export const storageSampler = Effect.fn('StorageSampler.storageSampler')(function* (
	inventory: Inventory['Service'],
	fs: FileSystem.FileSystem
) {
	const home = Option.getOrElse(yield* Config.option(Config.String('HOME')), Function.constant('/'))
	const state = yield* Ref.make<State>({docker: Option.none(), read: false, services: HashMap.empty()})
	const sampler: Sampler = {fs, home, state}
	return {
		latest: Effect.map(Ref.get(state), current =>
			pipe(
				[
					...Array.flatMap(Array.fromIterable(HashMap.values(current.services)), Struct.get('used')),
					...Option.match(current.docker, {onNone: Array.empty<AppStorage>, onSome: Struct.get('used')})
				],
				Array.sortWith(Struct.get('id'), Order.String),
				Option.liftPredicate(() => current.read)
			)
		),
		// Each workload Deploy shows, as its pages list them; a source that fails keeps its last readings and logs why, outside the history's notice, which no disk reading appears beside.
		refresh: Effect.withSpan(
			Effect.gen(function* () {
				yield* inventory.ensureFresh
				const listed = pipe(
					workloads((yield* inventory.snapshot).items),
					Array.map(Struct.get('item')),
					Array.dedupeWith((a, b) => a.id === b.id)
				)
				const [failed] = yield* Effect.all(
					[
						readServices(
							sampler,
							Array.filter(listed, item => item.kind === 'service')
						),
						readContainers(
							sampler,
							Array.filter(listed, item => item.kind === 'container')
						).pipe(
							Effect.mapError(failure("The containers' disk use could not be read.")),
							Effect.catch(error => Effect.logWarning('Container disk use could not be read', error))
						)
					],
					{concurrency: 'unbounded'}
				)
				yield* Ref.update(sampler.state, current => ({...current, read: true}))
				yield* Effect.annotateCurrentSpan({failed})
			}),
			'Metrics.refreshAppStorage',
			{root: true, sampled: false}
		)
	}
})
