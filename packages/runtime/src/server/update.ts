import {execPath, versions} from 'node:process'

import {SqliteClient} from '@effect/sql-sqlite-node'

import {
	Array,
	Cause,
	Config,
	DateTime,
	Duration,
	Effect,
	Exit,
	FileSystem,
	Option,
	Order,
	Path,
	Record,
	Schedule,
	Schema,
	String,
	pipe
} from 'effect'

import {HttpClientRequest} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {SqlError} from 'effect/sql'

import {AppError, excerpt, executeProcess} from '#server/process.ts'
import {installApp, refreshApp, restartService} from '#server/services.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {AppVersion, RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'

// Compare the numeric components of stable versions, including when a registry mirror lags.
const releaseOrder = Order.mapInput(Order.Array(Order.BigInt), (version: AppVersion) =>
	pipe(version, String.split('.'), Array.map(BigInt))
)

const serviceDirectory = Effect.fnUntraced(function* (name: string) {
	return (yield* Path.Path).join(yield* Config.String('HOME'), '.deslop', name)
})

// Install, update and uninstall of one app take turns; SQLite's write lock is held by the kernel, so a killed holder never leaves it behind.
export function withLifecycleLock(name: string) {
	return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
		Effect.gen(function* () {
			const directory = yield* serviceDirectory(name)
			yield* (yield* FileSystem.FileSystem).makeDirectory(directory, {mode: 0o700, recursive: true})
			const sql = yield* SqliteClient.make({
				busyTimeout: 0,
				disableWAL: true,
				filename: (yield* Path.Path).join(directory, 'lifecycle.sqlite')
			})
			yield* Effect.acquireRelease(
				Effect.mapError(sql`BEGIN IMMEDIATE`, cause =>
					AppError.make({
						cause: Option.some(cause),
						message: Schema.is(SqlError.LockTimeoutError)(cause.reason)
							? `Another install, update or uninstall of ${name} is running; try again when it ends`
							: `The ${name} lifecycle lock could not be taken`
					})
				),
				() => Effect.ignore(sql`ROLLBACK`, {log: 'Warn', message: 'The lifecycle lock was released by closing it'})
			)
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

// A release is a version of the app with the Node it runs on, so the two are tried, kept and left together. One placed by an updater that knew nothing of this names no Node.
function releaseOf(version: AppVersion, node: typeof OWN_NODE) {
	return `${version}+${node.version}`
}

// npm puts the package inside the release's folder.
const releaseAt = Effect.fnUntraced(function* (name: string, release: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'releases', release, 'node_modules', '@deslop', name)
})

// The release a link leads to. `current` is what the server's unit runs, and `proven` the one that last served: the updater's unit runs it, and one on trial gives way to it.
const linkedRelease = Effect.fnUntraced(function* (name: string, link: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* fs.realPath(yield* serviceDirectory(name))
	return Option.map(yield* Effect.option(fs.realPath(path.join(root, link))), folder =>
		Array.headNonEmpty(String.split(path.relative(path.join(root, 'releases'), folder), path.sep))
	)
})

// In one step: there is always a whole link.
const replaceLink = Effect.fnUntraced(function* (name: string, link: string, target: string) {
	const fs = yield* FileSystem.FileSystem
	const file = (yield* Path.Path).join(yield* serviceDirectory(name), link)
	yield* fs.remove(`${file}.next`, {force: true})
	yield* fs.symlink(target, `${file}.next`)
	yield* fs.rename(`${file}.next`, file)
})

const linkRelease = Effect.fnUntraced(function* (name: string, link: string, release: string) {
	yield* replaceLink(name, link, yield* releaseAt(name, release))
})

// A hard link: Vite+ may remove the Node it came from, and this one still starts.
const keepNode = Effect.fnUntraced(function* (folder: string, node: typeof OWN_NODE) {
	const fs = yield* FileSystem.FileSystem
	const bin = (yield* Path.Path).join(folder, 'bin')
	yield* fs.makeDirectory(bin, {recursive: true})
	yield* fs.remove(`${bin}/node`, {force: true})
	yield* fs.link(node.file, `${bin}/node`)
})

// Units from before releases kept their Node ran one that has none: it takes the Node of this process, so the units of today can start it too.
const provenRelease = Effect.fnUntraced(function* (name: string, program: typeof OWN_NODE) {
	const proven = yield* linkedRelease(name, 'proven')
	if (Option.isSome(proven)) return proven.value
	const running = yield* Effect.flatMap(linkedRelease(name, 'current'), Effect.fromOption)
	const folder = yield* releaseAt(name, running)
	if (!(yield* (yield* FileSystem.FileSystem).exists(`${folder}/bin/node`))) yield* keepNode(folder, program)
	yield* linkRelease(name, 'proven', running)
	return running
})

// What did not serve is not tried again: this release, and its Node too where the version alone did serve.
const refusal = Effect.fnUntraced(function* (name: string, link: string) {
	const file = (yield* Path.Path).join(yield* serviceDirectory(name), link)
	return yield* Effect.option((yield* FileSystem.FileSystem).readLink(file))
})
const refuseRelease = Effect.fnUntraced(function* (name: string, release: string, before: string) {
	yield* replaceLink(name, 'refused-release', release)
	const [version, node = ''] = String.split(release, '+')
	if (version === String.split(before, '+')[0]) yield* replaceLink(name, 'refused-node', node)
})

// The Node an install or update of the app takes: the newest here, unless `own` is as new or it was refused.
const nodeFor = Effect.fnUntraced(function* (name: string, own: typeof OWN_NODE) {
	const newest = yield* newestNode
	if (Option.contains(yield* refusal(name, 'refused-node'), newest.version)) return own
	return Order.isGreaterThan(releaseOrder)(newest.version, own.version) ? newest : own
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

const startRelease = Effect.fnUntraced(function* (name: string, port: string, release: string) {
	yield* linkRelease(name, 'current', release)
	yield* restartService(name)
	yield* confirmRelease(name, port, Array.headNonEmpty(String.split(release, '+')))
})

// Runs a release that never served here. One that does not answer gives way to the one before it, which has to answer too: it runs on data the newer one may have migrated. When neither does, the machine may be at fault and the newer one is tried again. Only a trial goes back: a release that served once is never left for an older one.
const tryRelease = Effect.fnUntraced(function* (name: string, port: string, release: string, before: string) {
	const started = yield* Effect.exit(startRelease(name, port, release))
	if (Exit.isSuccess(started)) return yield* linkRelease(name, 'proven', release)
	const restored = yield* Effect.exit(startRelease(name, port, before))
	if (Exit.isSuccess(restored)) yield* refuseRelease(name, release, before)
	return yield* AppError.make({
		cause: Option.some(started.cause),
		message: `${name} ${release} did not start serving: ${excerpt(Cause.pretty(started.cause))}. ${name} ${before} ${Exit.isSuccess(restored) ? 'is serving again' : `did not start again either; the service is down: ${excerpt(Cause.pretty(restored.cause))}`}`
	})
}, Effect.uninterruptible)

// Puts a release in its folder once `fill` has the whole package, which it may not get, and once it loads there: started as the units do, by its first line on its own Node. The two links' releases stay, and every other goes.
const placeRelease = Effect.fnUntraced(function* <E, R>(
	name: string,
	release: string,
	options: {readonly before: Option.Option<string>; readonly node: typeof OWN_NODE},
	fill: (staging: string, folder: string) => Effect.Effect<boolean, E, R>
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const releases = path.join(yield* serviceDirectory(name), 'releases')
	const kept = [yield* linkedRelease(name, 'current'), yield* linkedRelease(name, 'proven')]
	yield* fs.makeDirectory(releases, {recursive: true})
	const staging = yield* Effect.acquireRelease(
		fs.makeTempDirectory({directory: releases, prefix: '.staging-'}),
		folder =>
			Effect.ignore(fs.remove(folder, {force: true, recursive: true}), {
				log: 'Warn',
				message: 'An npm staging directory was left behind'
			})
	)
	const folder = path.join(staging, 'node_modules', '@deslop', name)
	if (!(yield* fill(staging, folder))) return false
	yield* keepNode(folder, options.node)
	yield* pipe(
		yield* fs.readDirectory(releases),
		Array.difference([...Array.getSomes(kept), path.basename(staging)]),
		Effect.forEach(entry => fs.remove(path.join(releases, entry), {recursive: true}), {concurrency: 1})
	)
	yield* fs.rename(staging, path.join(releases, release))
	const placed = yield* releaseAt(name, release)
	yield* Effect.tapError(
		executeProcess('env', [`PATH=${path.join(placed, 'bin')}`, path.join(placed, 'dist', 'server.js'), '--version']),
		() =>
			Option.match(options.before, {onNone: () => Effect.void, onSome: served => refuseRelease(name, release, served)})
	)
	return true
}, Effect.scoped)

// The units run a copy of the package it is installed from, since npm may replace or remove the original at any time. What served here stays, for the new one to give way to.
export const installRelease = Effect.fn('Update.installRelease')(function* (
	name: string,
	port: string,
	args: string[],
	from: {readonly packageRoot: string; readonly program?: typeof OWN_NODE; readonly version: AppVersion}
) {
	const fs = yield* FileSystem.FileSystem
	const before = yield* linkedRelease(name, 'proven')
	const node = yield* nodeFor(name, from.program ?? OWN_NODE)
	const release = releaseOf(from.version, node)
	// Only one that a link leads to is known to be whole.
	const whole = [...Option.toArray(before), ...Option.toArray(yield* linkedRelease(name, 'current'))]
	if (!Array.contains(whole, release)) {
		const original = yield* fs.realPath(from.packageRoot)
		yield* placeRelease(name, release, {before, node}, (_, folder) => Effect.as(fs.copy(original, folder), true))
	}
	const served = Option.getOrElse(before, () => release)
	// Nothing to give way to: a first install, or one over a release whose updater knows nothing of these links. They come before the units that need them.
	if (served === release) yield* linkRelease(name, 'current', release)
	yield* linkRelease(name, 'proven', served)
	yield* installApp(name, args)
	yield* served === release ? startRelease(name, port, release) : tryRelease(name, port, release, served)
	return `${name} ${release} installed\n`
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

// Never two processes: the service manager stops the old one before starting the new. An update killed at any step leaves the links to say what was proven. Callers hold the lifecycle lock.
export const updateRelease = Effect.fn('Update.updateRelease')(function* (
	name: string,
	port: string,
	program: typeof OWN_NODE = OWN_NODE
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const before = yield* provenRelease(name, program)
	yield* refreshApp(name)
	const running = Option.getOrElse(yield* linkedRelease(name, 'current'), () => before)
	const [version, node = program.version] = String.split(running, '+')
	// What answers may still be the release before, on its own Node, so one on trial is started again.
	if (running !== before) yield* tryRelease(name, port, running, before)
	const answered = yield* Effect.exit(confirmRelease(name, port, version))
	const serving = yield* Effect.exit(Exit.isSuccess(answered) ? Effect.void : startRelease(name, port, running))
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
	// The release that runs stays, which is no fault as long as it serves.
	const stay = Effect.fnUntraced(function* (why: string) {
		if (Exit.isSuccess(serving)) return `${name} ${why}\n`
		return yield* AppError.make({
			cause: Option.some(serving.cause),
			message: `${name} ${running} does not serve, and no newer release can be tried (${why}): ${excerpt(Cause.pretty(serving.cause))}`
		})
	})
	const current = yield* releaseAt(name, running)
	const next = yield* nodeFor(name, {file: path.join(current, 'bin', 'node'), version: node})
	const refused = yield* refusal(name, 'refused-release')
	const wanted = releaseOf(latest, next)
	// One that was refused gives a newer Node its own trial, with the version that serves.
	const release = Option.contains(refused, wanted) ? releaseOf(version, next) : wanted
	if (release === running || Option.contains(refused, release)) {
		if (latest !== version) {
			return yield* stay(
				`${latest} did not serve when it was tried; ${version} stays until a newer release is published`
			)
		}
		return yield* stay(`${version} ${Exit.isSuccess(answered) ? 'is current' : 'was not serving; it is serving now'}`)
	}
	if (
		!(yield* placeRelease(name, release, {before: Option.some(running), node: next}, (staging, folder) =>
			release === wanted && latest !== version
				? downloadRelease(staging, {name, published: Record.get(list.time, latest), version: latest})
				: Effect.as(fs.copy(current, folder), true)
		))
	) {
		return yield* stay(`${latest} is not on npm's servers yet; ${version} stays until the next update`)
	}
	yield* tryRelease(name, port, release, running)
	return `Updated ${name} from ${running} to ${release}\n`
})
