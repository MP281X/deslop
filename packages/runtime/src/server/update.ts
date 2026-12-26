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
import {refreshServices, restartService} from '#server/services.ts'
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
		Effect.findFirst(node => fs.exists(node.npm))
	)
	return yield* Effect.fromOption(newest, () =>
		AppError.make({message: 'Vite+ has no Node with npm here; install one with `vp env install`'})
	)
})

// A release is a version of the app with the Node it runs on, so the two are tried, kept and left together.
function releaseOf(version: AppVersion, node: typeof OWN_NODE) {
	return `${version}+${node.version}`
}

// The name ends there where an updater placed it that knew nothing of its Node.
function versionOf(release: string) {
	return Array.headNonEmpty(String.split(release, '+'))
}

// npm puts the package inside the release's folder.
const releaseAt = Effect.fnUntraced(function* (name: string, release: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'releases', release, 'node_modules', '@deslop', name)
})

// A hard link: Vite+ may remove the Node it came from, and this one still starts.
const keepNode = Effect.fnUntraced(function* (folder: string, node: typeof OWN_NODE) {
	const fs = yield* FileSystem.FileSystem
	const bin = (yield* Path.Path).join(folder, 'bin')
	yield* fs.makeDirectory(bin, {recursive: true})
	yield* fs.remove(`${bin}/node`, {force: true})
	yield* fs.link(node.file, `${bin}/node`)
})

// Names the release on trial.
const trialLink = Effect.fnUntraced(function* (name: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'trial')
})

// Names the Node that a release which served did not serve on. Only a trial of that Node cut short leaves it still to try.
const refusedLink = Effect.fnUntraced(function* (name: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'refused-node')
})

// The Node an install or update of the app takes: the newest here, unless `own` is as new or it was refused.
const nodeFor = Effect.fnUntraced(function* (name: string, own: typeof OWN_NODE) {
	const fs = yield* FileSystem.FileSystem
	const newest = yield* newestNode
	const refused = Option.contains(yield* Effect.option(fs.readLink(yield* refusedLink(name))), newest.version)
	const tried = yield* Effect.option(fs.readLink(yield* trialLink(name)))
	if (refused && !Option.exists(tried, String.endsWith(`+${newest.version}`))) return own
	return Order.isGreaterThan(releaseOrder)(newest.version, own.version) ? newest : own
})

// In one step: there is always a whole link.
const replaceLink = Effect.fnUntraced(function* (link: string, target: string) {
	const fs = yield* FileSystem.FileSystem
	yield* fs.remove(`${link}.next`, {force: true})
	yield* fs.symlink(target, `${link}.next`)
	yield* fs.rename(`${link}.next`, link)
})

// Makes the release what the unit runs.
const linkRelease = Effect.fnUntraced(function* (name: string, release: string) {
	yield* replaceLink((yield* Path.Path).join(yield* serviceDirectory(name), 'current'), yield* releaseAt(name, release))
})

// Clears every release and staging folder but `keep`.
const pruneReleases = Effect.fnUntraced(function* (releases: string, keep: readonly string[]) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	yield* pipe(
		yield* fs.readDirectory(releases),
		Array.difference(keep),
		Effect.forEach(entry => fs.remove(path.join(releases, entry), {recursive: true}), {concurrency: 1})
	)
})

// The unit runs a copy of the package it is installed from, since npm may replace or remove the original at any time. What runs now stays until the link has moved, and the release is on trial until then, so an install killed at any step leaves one to start.
export const installRelease = Effect.fn('Update.installRelease')(function* (
	name: string,
	version: AppVersion,
	packageRoot: string,
	own: typeof OWN_NODE = OWN_NODE
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* serviceDirectory(name)
	const current = path.join(root, 'current')
	const releases = path.join(root, 'releases')
	const trial = yield* trialLink(name)
	const node = yield* nodeFor(name, own)
	const release = releaseOf(version, node)
	const placed = yield* Effect.option(fs.realPath(yield* releaseAt(name, release)))
	const running = yield* Effect.option(fs.realPath(current))
	// Only the release that runs is known to be whole; any other folder may be half cleared.
	if (Option.isNone(placed) || !Option.contains(running, placed.value)) {
		yield* fs.makeDirectory(releases, {recursive: true})
		const staging = yield* fs.makeTempDirectory({directory: releases, prefix: '.staging-'})
		const folder = path.join(staging, 'node_modules', '@deslop', name)
		yield* fs.copy(yield* fs.realPath(packageRoot), folder)
		yield* keepNode(folder, node)
		yield* replaceLink(trial, release)
		yield* fs.remove(path.join(releases, release), {force: true, recursive: true})
		yield* fs.rename(staging, path.join(releases, release))
	}
	yield* linkRelease(name, release)
	// Before the others are cleared: the timer must not go back to one that is half gone.
	yield* fs.remove(trial, {force: true})
	yield* pruneReleases(releases, [release])
	return path.join(current, 'dist', 'server.js')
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
		// This CLI has no remote exporter; without disabling tracing it sends a sampled traceparent that bypasses HANDSHAKES.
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
	yield* restartService(name)
	yield* confirmRelease(name, port, versionOf(release))
})

// Runs a release that never served here. One that does not answer gives way to the one before it, which has to answer too: it runs on data the newer one may have migrated. The trial ends once either answers; when neither does, the machine may be at fault and the newer one is tried again. Only a trial goes back: a release that served once is never left for an older one.
const tryRelease = Effect.fnUntraced(function* (name: string, port: string, release: string, before: string) {
	const fs = yield* FileSystem.FileSystem
	const trial = yield* trialLink(name)
	const started = yield* Effect.exit(startRelease(name, port, release))
	if (Exit.isSuccess(started)) return yield* fs.remove(trial)
	yield* linkRelease(name, before)
	const restored = yield* Effect.exit(startRelease(name, port, before))
	if (Exit.isSuccess(restored)) yield* fs.remove(trial)
	return yield* AppError.make({
		cause: Option.some(started.cause),
		message: `${name} ${release} did not start serving: ${excerpt(Cause.pretty(started.cause))}. ${name} ${before} ${Exit.isSuccess(restored) ? 'is serving again' : `did not start again either; the service is down: ${excerpt(Cause.pretty(restored.cause))}`}`
	})
}, Effect.uninterruptible)

// Fills `folder` with the release from npm, and says whether npm has it to give. It lists a release some minutes before every copy of the registry has its file, so for the first hour after publishing one that is missing is only not out yet.
const downloadRelease = Effect.fnUntraced(function* (
	folder: string,
	npm: string,
	release: {readonly name: string; readonly published: Option.Option<DateTime.Utc>; readonly version: AppVersion}
) {
	const hourAgo = DateTime.subtractDuration(yield* DateTime.now, Duration.hours(1))
	return yield* Effect.map(
		executeProcess(
			execPath,
			[
				npm,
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

// `releases` holds the release that runs and at most one more: the one before it, or a newer one that did not serve. The link `trial` names a release from before its folder exists until it has answered or given way, so an update killed at any step leaves the next one knowing what was proven. Never two processes: the service manager stops the old one before starting the new. Callers hold the lifecycle lock.
export const updateRelease = Effect.fn('Update.updateRelease')(function* (
	name: string,
	args: readonly string[],
	port: string,
	program: typeof OWN_NODE = OWN_NODE
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* serviceDirectory(name)
	const releases = path.join(root, 'releases')
	const link = path.join(root, 'current')
	const current = yield* fs.readLink(link)
	const running = pipe(path.relative(releases, current), String.split(path.sep), Array.headNonEmpty)
	const version = yield* Schema.decodeEffect(AppVersion)(versionOf(running))
	const others = pipe(
		yield* fs.readDirectory(releases),
		Array.filter(release => Schema.is(AppVersion)(versionOf(release))),
		Array.filter(release => release !== running)
	)
	const trial = yield* trialLink(name)
	const tried = yield* Effect.option(fs.readLink(trial))
	const before = Option.filter(Array.head(others), () => Option.contains(tried, running))
	// What answers may still be the release before, on its own Node, so one on trial is started again.
	if (Option.isSome(before)) yield* tryRelease(name, port, running, before.value)
	// The units start only a release that has its Node. Where none was kept, server and updater run on the one of the install.
	const own = {
		file: path.join(current, 'bin', 'node'),
		version: pipe(
			String.split(running, '+'),
			Array.get(1),
			Option.getOrElse(() => program.version)
		)
	}
	if (!(yield* fs.exists(own.file))) yield* keepNode(current, program)
	yield* refreshServices(name, [path.join(link, 'dist', 'server.js'), ...args])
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
	const node = yield* nodeFor(name, own)
	const wanted = releaseOf(latest, node)
	// One that did not serve gives a newer Node its own trial, with the version that does.
	const failed = Array.contains(others, wanted) && !Option.contains(tried, wanted)
	const next = failed ? releaseOf(version, node) : wanted
	if (next === releaseOf(version, own)) {
		if (failed) {
			return yield* stay(
				`${latest} did not serve when it was tried; ${version} stays until a newer release is published`
			)
		}
		return yield* stay(`${version} ${Exit.isSuccess(answered) ? 'is current' : 'was not serving; it is serving now'}`)
	}
	// Filled in a fresh directory that becomes the release only once it holds the whole package.
	const staging = yield* Effect.acquireRelease(
		fs.makeTempDirectory({directory: releases, prefix: '.staging-'}),
		folder =>
			Effect.ignore(fs.remove(folder, {force: true, recursive: true}), {
				log: 'Warn',
				message: 'An npm staging directory was left behind'
			})
	)
	const folder = path.join(staging, 'node_modules', '@deslop', name)
	const alone = versionOf(next) === version
	if (alone) {
		yield* fs.copy(current, folder)
	} else if (
		!(yield* downloadRelease(staging, (yield* newestNode).npm, {
			name,
			published: Record.get(list.time, latest),
			version: latest
		}))
	) {
		return yield* stay(`${latest} is not on npm's servers yet; ${version} stays until the next update`)
	}
	yield* keepNode(folder, node)
	yield* replaceLink(trial, next)
	if (alone) yield* replaceLink(yield* refusedLink(name), node.version)
	// It becomes the release only once everything else is gone.
	yield* pruneReleases(releases, [running, path.basename(staging)])
	yield* fs.rename(staging, path.join(releases, next))
	// One that cannot even load would take the updater down with it, since the timer runs `current` too. Started as the units do: by its first line, on its own Node.
	const release = yield* releaseAt(name, next)
	yield* Effect.tapError(
		executeProcess('env', [`PATH=${path.join(release, 'bin')}`, path.join(release, 'dist', 'server.js'), '--version']),
		() => fs.remove(trial)
	)
	yield* linkRelease(name, next)
	yield* tryRelease(name, port, next, running)
	if (alone) yield* fs.remove(yield* refusedLink(name))
	return `Updated ${name} from ${running} to ${next}\n`
}, Effect.scoped)
