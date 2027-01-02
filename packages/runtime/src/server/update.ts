import {execPath, versions} from 'node:process'

import {SqliteClient} from '@effect/sql-sqlite-node'

import {
	Array,
	Config,
	DateTime,
	Duration,
	Effect,
	FileSystem,
	Function,
	Option,
	Order,
	Path,
	Record,
	Result,
	Schedule,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {HttpClientRequest} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {SqlError} from 'effect/sql'

import {AppError, executeProcess} from '#server/process.ts'
import {installApp, restartService} from '#server/services.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {AppVersion, RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'

// Compare the numeric components of stable versions, including when a registry mirror lags.
export const releaseOrder = Order.mapInput(Order.Array(Order.BigInt), (version: AppVersion) =>
	pipe(version, String.split('.'), Array.map(BigInt))
)

const serviceDirectory = Effect.fnUntraced(function* (name: string) {
	return (yield* Path.Path).join(yield* Config.String('HOME'), '.deslop', name)
})

// Install, update and uninstall of one app take turns; SQLite's write lock is held by the kernel, so a killed holder never leaves it behind.
export function withLifecycleLock<Skipped = never>(name: string, busy: Option.Option<Skipped> = Option.none()) {
	return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		Effect.gen(function* () {
			const directory = yield* serviceDirectory(name)
			yield* (yield* FileSystem.FileSystem).makeDirectory(directory, {mode: 0o700, recursive: true})
			const sql = yield* SqliteClient.make({
				busyTimeout: 0,
				disableWAL: true,
				filename: (yield* Path.Path).join(directory, 'lifecycle.sqlite')
			})
			const lock = yield* Effect.acquireRelease(Effect.result(sql`BEGIN IMMEDIATE`), result =>
				Result.isFailure(result)
					? Effect.void
					: Effect.ignore(sql`ROLLBACK`, {log: 'Warn', message: 'The lifecycle lock was released by closing it'})
			)
			if (Result.isFailure(lock)) {
				const held = Schema.is(SqlError.LockTimeoutError)(lock.failure.reason)
				// Only the timer can skip a turn. In particular the installer waits for this server to start.
				if (held && Option.isSome(busy)) return busy.value
				return yield* AppError.make({
					cause: Option.some(lock.failure),
					message: held
						? `Another install, update or uninstall of ${name} is running; try again when it ends`
						: `The ${name} lifecycle lock could not be taken`
				})
			}
			return yield* effect
		}).pipe(Effect.scoped, Effect.provideServiceEffect(Reactivity.Reactivity, Reactivity.make))
}

// The Node this runs on.
const OWN_NODE = {file: execPath, version: versions.node}

// The newest Node Vite+ has here with its npm, which the updater runs.
const newestNode = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = path.join(yield* Config.String('HOME'), '.vite-plus', 'js_runtime', 'node')
	const newest = yield* pipe(
		yield* fs.readDirectory(root),
		Array.filter(Schema.is(AppVersion)),
		Array.sort(Order.flip(releaseOrder)),
		Array.map(version => ({
			file: path.join(root, version, 'bin', 'node'),
			npm: path.join(root, version, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
			version
		})),
		Effect.findFirst(node => Effect.zipWith(fs.exists(node.file), fs.exists(node.npm), (file, npm) => file && npm))
	)
	return yield* Effect.fromOption(newest, () =>
		AppError.make({message: 'Vite+ has no Node with npm here; install one with `vp env install`'})
	)
})

// npm puts the package inside the release's folder.
const releaseAt = Effect.fnUntraced(function* (name: string, release: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'releases', release, 'node_modules', '@deslop', name)
})

const currentRelease = Effect.fnUntraced(function* (name: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* serviceDirectory(name)
	const link = path.join(root, 'current')
	if (!(yield* fs.exists(link))) return Option.none()
	const folder = yield* fs.readLink(link)
	return Option.some(
		Array.headNonEmpty(String.split(path.relative(path.join(root, 'releases'), path.resolve(root, folder)), path.sep))
	)
})

// In one step: there is always a whole link.
const linkCurrent = Effect.fnUntraced(function* (name: string, target: string) {
	const fs = yield* FileSystem.FileSystem
	const file = (yield* Path.Path).join(yield* serviceDirectory(name), 'current')
	yield* fs.remove(`${file}.next`, {force: true})
	yield* fs.symlink(target, `${file}.next`)
	yield* fs.rename(`${file}.next`, file)
})

// A hard link: Vite+ may remove the Node it came from, and this one still starts.
const keepNode = Effect.fnUntraced(function* (folder: string, node: typeof OWN_NODE) {
	const fs = yield* FileSystem.FileSystem
	const bin = (yield* Path.Path).join(folder, 'bin')
	yield* fs.makeDirectory(bin, {recursive: true})
	yield* fs.remove(`${bin}/node`, {force: true})
	yield* fs.link(node.file, `${bin}/node`)
})

// Waits for the running service to answer as this release.
export const confirmRelease = Effect.fn('Update.confirmRelease')(function* (
	name: string,
	port: string,
	version: AppVersion
) {
	return yield* fetchDecoded(
		HttpClientRequest.get(`http://127.0.0.1:${port}${RUNTIME_PATH}`),
		okJson(RuntimeConfig),
		'30 seconds'
	).pipe(
		// This CLI has no remote exporter; without disabling tracing it sends a sampled traceparent with no corresponding parent.
		Effect.withTracerEnabled(false),
		Effect.filterOrFail(
			release => release.name === name && release.version === version,
			() => AppError.make({message: `${name} ${version} is not serving yet`})
		),
		// A request is never cut short: a slow answer gets the whole window a restarted service gets, and only a refused or wrong one is asked for again.
		Effect.retry({
			schedule: Schedule.spaced('1 second'),
			while: error => Array.contains(['HttpClientError', 'SchemaError', 'AppError'], error._tag)
		}),
		Effect.timeout('30 seconds')
	)
})

// A partial install lives outside current. Only after the package starts on its own Node do we switch the link.
const placeRelease = Effect.fnUntraced(function* <E, R>(
	name: string,
	version: AppVersion,
	node: typeof OWN_NODE,
	fill: (staging: string, folder: string) => Effect.Effect<boolean, E, R>
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const releases = path.join(yield* serviceDirectory(name), 'releases')
	const release = `${version}+${node.version}`
	const current = yield* currentRelease(name)
	if (Option.contains(current, release)) return true
	yield* fs.makeDirectory(releases, {recursive: true})
	const staging = yield* fs.makeTempDirectoryScoped({directory: releases, prefix: '.staging-'})
	const folder = path.join(staging, 'node_modules', '@deslop', name)
	if (!(yield* fill(staging, folder))) return false
	yield* keepNode(folder, node)
	yield* executeProcess('env', [
		`PATH=${path.join(folder, 'bin')}`,
		path.join(folder, 'dist', 'server.js'),
		'--version'
	])
	yield* pipe(
		yield* fs.readDirectory(releases),
		Array.difference([...Option.toArray(current), path.basename(staging)]),
		Effect.forEach(entry => fs.remove(path.join(releases, entry), {recursive: true}), {concurrency: 1})
	)
	yield* fs.rename(staging, path.join(releases, release))
	yield* linkCurrent(name, yield* releaseAt(name, release))
	return true
}, Effect.scoped)

export const installRelease = Effect.fn('Update.installRelease')(function* (
	name: string,
	port: string,
	args: string[],
	from: {readonly packageRoot: string; readonly version: AppVersion}
) {
	const fs = yield* FileSystem.FileSystem
	const node = Order.max(Order.mapInput(releaseOrder, (runtime: typeof OWN_NODE) => runtime.version))(
		yield* newestNode,
		OWN_NODE
	)
	const original = yield* fs.realPath(from.packageRoot)
	yield* placeRelease(name, from.version, node, (_, folder) => Effect.as(fs.copy(original, folder), true))
	yield* installApp(name, args)
	yield* restartService(name)
	yield* confirmRelease(name, port, from.version)
	return `${name} ${from.version}+${node.version} installed\n`
})

// Fills `folder` with the release from npm, and says whether npm has it to give. It lists a release some minutes before every copy of the registry has its file, so for the first hour after publishing one that is missing is only not out yet.
const downloadRelease = Effect.fnUntraced(function* (
	folder: string,
	release: {readonly name: string; readonly published: Option.Option<DateTime.Utc>; readonly version: AppVersion}
) {
	const hourAgo = DateTime.subtractDuration(yield* DateTime.now, Duration.hours(1))
	return yield* Effect.map(
		executeProcess(
			execPath,
			[
				(yield* newestNode).npm,
				'install',
				'--prefix',
				folder,
				'--ignore-scripts',
				'--no-audit',
				'--no-fund',
				'--omit=dev',
				// npm's own cached list can predate the release just found, which fails as "No matching version".
				'--prefer-online',
				'--registry=https://registry.npmjs.org',
				`@deslop/${release.name}@${release.version}`
			],
			{
				answer: ended =>
					pipe(
						ended.stderr,
						String.match(/npm error code (?:E404|ETARGET)$/mu),
						Option.filter(() => Option.exists(release.published, DateTime.isGreaterThan(hourAgo))),
						Option.as('missing')
					),
				timeout: '5 minutes'
			}
		),
		said => said !== 'missing'
	)
})

export const updateRelease = Effect.fn('Update.updateRelease')(function* (
	name: string,
	version: AppVersion,
	program: typeof OWN_NODE = OWN_NODE
) {
	const current = yield* Effect.flatMap(currentRelease(name), Effect.fromOption)
	// Another installer changed the link before the old process stopped.
	if (current !== `${version}+${program.version}`) return true
	// The list `npm install` reads. The registry caches each `accept` apart, so this sends npm's own and gets the same copy: `latest` or the short list can name a release that copy lacks.
	const list = yield* fetchDecoded(
		HttpClientRequest.get(`https://registry.npmjs.org/@deslop%2f${name}`, {acceptJson: true}),
		okJson(
			Schema.Struct({
				time: Schema.Record(Schema.String, Schema.DateTimeUtcFromString),
				versions: Schema.Record(Schema.String, Schema.Unknown)
			})
		),
		'15 seconds'
	)
	const latest = pipe(
		Record.keys(list.versions),
		Array.filter(Schema.is(AppVersion)),
		Array.reduce(version, Order.max(releaseOrder))
	)
	const newest = yield* newestNode
	const node = Order.isGreaterThan(releaseOrder)(newest.version, program.version) ? newest : program
	if (latest === version && node.version === program.version) return false
	const fs = yield* FileSystem.FileSystem
	const folder = yield* releaseAt(name, current)
	return yield* placeRelease(name, latest, node, (staging, target) =>
		latest === version
			? Effect.as(fs.copy(folder, target), true)
			: downloadRelease(staging, {name, published: Record.get(list.time, latest), version: latest})
	)
})

// Ending the server scope lets systemd's Restart=always start the new current, after all handles have closed.
export function updates(name: string, version: AppVersion) {
	return Stream.tick('10 minutes').pipe(
		Stream.mapEffect(() =>
			updateRelease(name, version).pipe(
				withLifecycleLock(name, Option.some(false)),
				Effect.tapError(error => Effect.logWarning('Update failed; keeping the running release', error)),
				Effect.orElseSucceed(Function.constFalse)
			)
		),
		Stream.filter(Function.identity),
		Stream.runHead
	)
}
