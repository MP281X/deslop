import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AppStorage} from './contract.ts'

import {AppId} from '#inventory/contract.ts'
import type {InventoryItem, ServiceScope} from '#inventory/contract.ts'
import {T3_CODE, itemOwner, ownerOf} from '#inventory/shared.ts'

// The directories systemd makes for a unit, by property: under the user's home for a user unit, under the machine's roots for a system one.
const UNIT_DIRECTORIES = {
	CacheDirectory: {system: '/var/cache', user: '.cache'},
	ConfigurationDirectory: {system: '/etc', user: '.config'},
	LogsDirectory: {system: '/var/log', user: '.local/state/log'},
	StateDirectory: {system: '/var/lib', user: '.local/state'}
} as const

// Docker's decimal size units, as `docker system df` writes them.
const DOCKER_UNITS: Readonly<Record<string, number>> = {B: 1, EB: 1e18, GB: 1e9, MB: 1e6, PB: 1e15, TB: 1e12, kB: 1e3}

// What `systemctl show -p` reads of a unit to find its directories.
export const UNIT_PROPERTIES = Array.join(['Id', 'WorkingDirectory', ...Record.keys(UNIT_DIRECTORIES)], ',')

export const STORAGE_INTERVAL = Duration.minutes(10)

// The format `docker inspect --size` writes for each container: never its configuration, which holds its environment.
export const CONTAINER_FORMAT = '{{.Id}}\t{{.Image}}\t{{.SizeRw}}\t{{json .Mounts}}'

export type UnitDirectories = {readonly directories: readonly string[]; readonly working: Option.Option<string>}

// A unit's key among both managers', which may each run a unit of one name.
export function unitKey(scope: ServiceScope, unit: string) {
	return `${scope}:${unit}`
}

// Each unit's directories from `systemctl show`, one block of `Key=value` lines per unit: those systemd makes for it, where an entry may name a symlink after a colon and the directory comes first, and where it runs unless that is the home or the root, which it shares with everything. A leading `-` or `!` only says how systemd treats a missing directory, and `~` is the home.
export function unitDirectories(text: string, scope: ServiceScope, home: string) {
	return pipe(
		String.split(text, /\n\s*\n/u),
		Array.flatMap(block => {
			const fields = pipe(
				String.split(block, '\n'),
				Array.flatMap(line =>
					pipe(
						String.indexOf(line, '='),
						Option.map(at => Tuple.make(String.slice(line, 0, at), String.slice(line, Number.increment(at)))),
						Option.toArray
					)
				),
				Record.fromEntries
			)
			const directories = Array.flatMap(Record.toEntries(UNIT_DIRECTORIES), entry =>
				pipe(
					Record.get(fields, entry[0]),
					Option.getOrElse(Function.constant('')),
					String.split(/\s+/u),
					Array.flatMap(value => pipe(value, String.split(':'), Array.take(1))),
					Array.filter(String.isNonEmpty),
					Array.map(name => (scope === 'user' ? `${home}/${entry[1].user}/${name}` : `${entry[1].system}/${name}`))
				)
			)
			const working = pipe(
				Record.get(fields, 'WorkingDirectory'),
				Option.map(String.replace(/^[-!+]+/u, '')),
				Option.map(value => (value === '~' ? home : value)),
				Option.filter(value => String.startsWith(value, '/') && value !== '/' && value !== home)
			)
			return pipe(
				Record.get(fields, 'Id'),
				Option.filter(String.isNonEmpty),
				Option.map(id => Tuple.make(unitKey(scope, id), {directories, working} satisfies UnitDirectories)),
				Option.toArray
			)
		}),
		Record.fromEntries
	)
}

// A Deslop app's unit, whose data directory its name gives.
function deslopApp(item: InventoryItem) {
	return pipe(
		ownerOf(item),
		Option.filter(() => Option.contains(item.scope, 'user')),
		Option.flatMap(() => String.match(item.name, /^deslop-(?<app>[a-z0-9-]+)\.service$/u)),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['app']))
	)
}

// Whether a service's directories follow from its name alone, without asking systemd.
export function knownService(item: InventoryItem) {
	return itemOwner(item) === T3_CODE || Option.isSome(deslopApp(item))
}

// The directories a service owns: T3 Code's data, a Deslop app's data directory, a preview's checkout data (the checkout itself is its agent's), else the directories systemd makes for it and where it runs.
export function servicePaths(item: InventoryItem, home: string, units: Readonly<Record<string, UnitDirectories>>) {
	if (itemOwner(item) === T3_CODE) return [`${home}/.t3`]
	const app = Option.getOrUndefined(deslopApp(item))
	if (Predicate.isNotUndefined(app)) return [`${home}/.deslop/${app}`]
	const unit = Option.getOrUndefined(
		Record.get(units, unitKey(Option.getOrElse(item.scope, Function.constant('system' as const)), item.name))
	)
	if (Predicate.isUndefined(unit)) return []
	if (String.startsWith(item.name, 'preview-')) {
		return Option.toArray(Option.map(unit.working, path => `${path}/.deslop`))
	}
	return Array.dedupe([...unit.directories, ...Option.toArray(unit.working)])
}

export type StorageTarget = {readonly id: AppId; readonly paths: readonly string[]}

// Paths as one `du` reads them: once each, longest first. du reads a directory once per run, so a path inside another keeps its own bytes and leaves the outer total, and nothing counts twice.
export function longestFirst(paths: readonly string[]) {
	return pipe(
		paths,
		Array.dedupe,
		Array.sortWith(path => path.length, Order.flip(Order.Number))
	)
}

// What one `du` reads for a target: its own paths and every other target's inside them.
export function duPaths(target: StorageTarget, targets: readonly StorageTarget[]) {
	const parents = Array.map(target.paths, path => `${path}/`)
	return longestFirst([
		...target.paths,
		...pipe(
			targets,
			Array.filter(other => other.id !== target.id),
			Array.flatMap(Struct.get('paths')),
			Array.filter(path => Array.some(parents, parent => String.startsWith(path, parent)))
		)
	])
}

// The targets one run of these paths measures whole.
export function measuredBy(paths: readonly string[], targets: readonly StorageTarget[]) {
	const read = HashSet.fromIterable(paths)
	return Array.filter(
		targets,
		target => Array.isReadonlyArrayNonEmpty(target.paths) && Array.every(target.paths, path => HashSet.has(read, path))
	)
}

// The totals of `du -s -B1 -0`: bytes, a tab and the path as given, each ended by NUL. A path du could not open, or had already read inside an earlier one, has none.
export function duTotals(text: string) {
	return pipe(
		String.split(text, '\0'),
		Array.flatMap(line =>
			pipe(
				String.match(String.trim(line), /^(?<bytes>[0-9]+)\t(?<path>.+)$/su),
				Option.flatMap(found =>
					Option.all([Option.fromUndefinedOr(found.groups?.['path']), Number.parse(found.groups?.['bytes'] ?? '')])
				),
				Option.toArray
			)
		),
		Record.fromEntries
	)
}

// The bytes under a target's paths, or none when du opened none of them.
export function usedOf(paths: readonly string[], totals: Readonly<Record<string, number>>) {
	return pipe(
		paths,
		Array.flatMap(path => Option.toArray(Record.get(totals, path))),
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
		Option.map(Number.sumAll)
	)
}

export type StorageReading = {readonly at: DateTime.Utc; readonly cost: Duration.Duration; readonly key: string}

// A reading repeats at most every ten minutes, and no sooner than two hundred times as long as it took, so none keeps the machine busy more than half a percent of the time; one whose subject changed is read again at once.
export function storageDue(last: Option.Option<StorageReading>, key: string, now: DateTime.Utc) {
	return Option.match(last, {
		onNone: Function.constTrue,
		onSome: reading =>
			reading.key !== key ||
			pipe(
				reading.at,
				DateTime.distance(now),
				Duration.isGreaterThanOrEqualTo(Duration.max(STORAGE_INTERVAL, Duration.times(reading.cost, 200)))
			)
	})
}

class DockerMount extends Schema.Class<DockerMount, {readonly brand: unique symbol}>('deploy/DockerMount')({
	Name: Schema.OptionFromOptionalKey(Schema.String),
	RW: Schema.Boolean,
	Source: Schema.String,
	Type: Schema.String
}) {}

export type ContainerDisk = {
	// A read-write bind mount's host directory, which the container writes as its own; a read-only one only lends it input.
	readonly binds: readonly string[]
	readonly id: string
	readonly image: string
	readonly volumes: readonly string[]
	readonly writable: number
}

// The host paths a bind mount can't own: the root, the home and the kernel's own filesystems.
function ownableBind(mount: DockerMount, home: string) {
	return (
		mount.Type === 'bind' &&
		mount.RW &&
		mount.Source !== '/' &&
		mount.Source !== home &&
		Option.isNone(String.match(mount.Source, /^\/(?:proc|sys|dev|run|var\/run)(?:\/|$)/u))
	)
}

// One container per line of CONTAINER_FORMAT; a container without a writable layer read has none.
export const containerDisks = Effect.fn('OwnedStorage.containerDisks')(function* (text: string, home: string) {
	return yield* pipe(
		text,
		String.split('\n'),
		Array.filter(String.isNonEmpty),
		Effect.forEach(
			Effect.fnUntraced(function* (line) {
				const fields = String.split(line, '\t')
				const mounts = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(DockerMount)))(fields[3] ?? '[]')
				return {
					binds: pipe(
						mounts,
						Array.filter(mount => ownableBind(mount, home)),
						Array.map(Struct.get('Source'))
					),
					id: fields[0],
					image: fields[1] ?? '',
					volumes: pipe(
						mounts,
						Array.filter(mount => mount.Type === 'volume'),
						Array.flatMap(mount => Option.toArray(mount.Name))
					),
					writable: Option.getOrElse(Number.parse(fields[2] ?? ''), Function.constant(0))
				} satisfies ContainerDisk
			}),
			{concurrency: 1}
		)
	)
})

// Docker's sizes in decimal units, as `docker system df` writes them to four digits: "435.2MB". A size it didn't compute reads "N/A".
export function dockerBytes(text: string) {
	return pipe(
		String.match(String.trim(text), /^(?<value>[0-9]+(?:\.[0-9]+)?)\s*(?<unit>[kMGTPE]?B)$/u),
		Option.flatMap(found =>
			Option.all({
				unit: Record.get(DOCKER_UNITS, found.groups?.['unit'] ?? ''),
				value: Number.parse(found.groups?.['value'] ?? '')
			})
		),
		Option.map(size => Number.round(size.value * size.unit, 0))
	)
}

// The images and volumes of `docker system df -v --format '{{json .}}'`, with how many containers use each.
export class DockerUsage extends Schema.Class<DockerUsage, {readonly brand: unique symbol}>('deploy/DockerUsage')({
	Images: Schema.Array(Schema.Struct({Containers: Schema.String, ID: Schema.String, Size: Schema.String})),
	Volumes: Schema.Array(Schema.Struct({Links: Schema.String, Name: Schema.String, Size: Schema.String}))
}) {}

// A size split evenly between the containers Docker counts using it, or, without a count, those read.
function share(size: string, count: string, read: number) {
	const users = pipe(
		Number.parse(count),
		Option.filter(found => found > 0),
		Option.getOrElse(Function.constant(read))
	)
	return Option.getOrElse(dockerBytes(size), Function.constant(0)) / Number.max(1, users)
}

// Each container's share of the disk Docker keeps for it: its writable layer, its image and volumes split between every container that uses them, and its read-write bind mounts split between the ones that write them.
export function containerStorage(
	containers: readonly ContainerDisk[],
	usage: DockerUsage,
	binds: Readonly<Record<string, number>>
) {
	const images = Record.fromIterableBy(usage.Images, Struct.get('ID'))
	const volumes = Record.fromIterableBy(usage.Volumes, Struct.get('Name'))
	const imageUsers = Array.groupBy(containers, Struct.get('image'))
	const volumeUsers = pipe(
		containers,
		Array.flatMap(container => Array.dedupe(container.volumes)),
		Array.groupBy(Function.identity)
	)
	const bindUsers = pipe(
		containers,
		Array.flatMap(container => Array.dedupe(container.binds)),
		Array.groupBy(Function.identity)
	)
	return Array.map(containers, container => {
		const image = pipe(
			Record.get(images, container.image),
			Option.map(found => share(found.Size, found.Containers, imageUsers[container.image]?.length ?? 1)),
			Option.getOrElse(Function.constant(0))
		)
		const volume = pipe(
			Array.dedupe(container.volumes),
			Array.flatMap(name =>
				pipe(
					Record.get(volumes, name),
					Option.map(found => share(found.Size, found.Links, volumeUsers[name]?.length ?? 1)),
					Option.toArray
				)
			),
			Number.sumAll
		)
		const bind = pipe(
			Array.dedupe(container.binds),
			Array.map(
				path => pipe(binds, Record.get(path), Option.getOrElse(Function.constant(0))) / (bindUsers[path]?.length ?? 1)
			),
			Number.sumAll
		)
		return AppStorage.make({
			id: AppId.make(`container:${String.slice(container.id, 0, 12)}`),
			used: Number.round(container.writable + image + volume + bind, 0)
		})
	})
}
