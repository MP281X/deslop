import {execPath} from 'node:process'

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
import {restartService} from '#server/services.ts'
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

// The updater runs npm beside the Node that runs the service; a Node without it can never update.
export const updaterNpm = Effect.gen(function* () {
	const path = yield* Path.Path
	const npm = path.resolve(path.dirname(execPath), '../lib/node_modules/npm/bin/npm-cli.js')
	if (!(yield* (yield* FileSystem.FileSystem).exists(npm))) {
		return yield* AppError.make({message: `${execPath} does not include npm; install Node with Vite+`})
	}
	return npm
})

// npm puts the package inside the folder named after its version.
const releaseAt = Effect.fnUntraced(function* (name: string, version: AppVersion) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'releases', version, 'node_modules', '@deslop', name)
})

// Names the release on trial by its version.
const trialLink = Effect.fnUntraced(function* (name: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'trial')
})

// In one step: there is always a whole link.
const replaceLink = Effect.fnUntraced(function* (link: string, target: string) {
	const fs = yield* FileSystem.FileSystem
	yield* fs.remove(`${link}.next`, {force: true})
	yield* fs.symlink(target, `${link}.next`)
	yield* fs.rename(`${link}.next`, link)
})

// Makes the release what the unit runs.
const linkRelease = Effect.fnUntraced(function* (name: string, version: AppVersion) {
	yield* replaceLink((yield* Path.Path).join(yield* serviceDirectory(name), 'current'), yield* releaseAt(name, version))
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
	packageRoot: string
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* serviceDirectory(name)
	const current = path.join(root, 'current')
	const releases = path.join(root, 'releases')
	const trial = yield* trialLink(name)
	const placed = yield* Effect.option(fs.realPath(yield* releaseAt(name, version)))
	const running = yield* Effect.option(fs.realPath(current))
	// Only the release that runs is known to be whole; any other folder may be half cleared.
	if (Option.isNone(placed) || !Option.contains(running, placed.value)) {
		yield* fs.makeDirectory(releases, {recursive: true})
		const staging = yield* fs.makeTempDirectory({directory: releases, prefix: '.staging-'})
		yield* fs.copy(yield* fs.realPath(packageRoot), path.join(staging, 'node_modules', '@deslop', name))
		yield* replaceLink(trial, version)
		yield* fs.remove(path.join(releases, version), {force: true, recursive: true})
		yield* fs.rename(staging, path.join(releases, version))
	}
	yield* linkRelease(name, version)
	// Before the others are cleared: the timer must not go back to one that is half gone.
	yield* fs.remove(trial, {force: true})
	yield* pruneReleases(releases, [version])
	return current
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

const startRelease = Effect.fnUntraced(function* (name: string, port: string, version: AppVersion) {
	yield* restartService(name)
	yield* confirmRelease(name, port, version)
})

// Runs a release that never served here. One that does not answer gives way to the one before it, which has to answer too: it runs on data the newer one may have migrated. The trial ends once either answers; when neither does, the machine may be at fault and the newer one is tried again. Only a trial goes back: a release that served once is never left for an older one.
const tryRelease = Effect.fnUntraced(function* (name: string, port: string, version: AppVersion, before: AppVersion) {
	const fs = yield* FileSystem.FileSystem
	const trial = yield* trialLink(name)
	const started = yield* Effect.exit(startRelease(name, port, version))
	if (Exit.isSuccess(started)) return yield* fs.remove(trial)
	yield* linkRelease(name, before)
	const restored = yield* Effect.exit(startRelease(name, port, before))
	if (Exit.isSuccess(restored)) yield* fs.remove(trial)
	return yield* AppError.make({
		cause: Option.some(started.cause),
		message: `${name} ${version} did not start serving: ${excerpt(Cause.pretty(started.cause))}. ${name} ${before} ${Exit.isSuccess(restored) ? 'is serving again' : `did not start again either; the service is down: ${excerpt(Cause.pretty(restored.cause))}`}`
	})
}, Effect.uninterruptible)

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
				yield* updaterNpm,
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
export const updateRelease = Effect.fn('Update.updateRelease')(function* (name: string, port: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const releases = path.join(yield* serviceDirectory(name), 'releases')
	const current = yield* fs.readLink(path.join(path.dirname(releases), 'current'))
	const running = yield* pipe(
		path.relative(releases, current),
		String.split(path.sep),
		Array.headNonEmpty,
		Schema.decodeEffect(AppVersion)
	)
	const others = pipe(
		yield* fs.readDirectory(releases),
		Array.filter(Schema.is(AppVersion)),
		Array.filter(version => version !== running)
	)
	const trial = yield* trialLink(name)
	const tried = yield* Effect.option(fs.readLink(trial))
	const before = Option.filter(Array.head(others), () => Option.contains(tried, running))
	const answered = yield* Effect.exit(confirmRelease(name, port, running))
	if (Option.isSome(before)) {
		yield* Exit.isSuccess(answered) ? fs.remove(trial) : tryRelease(name, port, running, before.value)
	}
	const serving = yield* Effect.exit(
		Exit.isSuccess(answered) || Option.isSome(before) ? Effect.void : startRelease(name, port, running)
	)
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
		Array.reduce(running, Order.max(releaseOrder))
	)
	// The release that runs stays, which is no fault as long as it serves.
	const stay = Effect.fnUntraced(function* (why: string) {
		if (Exit.isSuccess(serving)) return `${name} ${why}\n`
		return yield* AppError.make({
			cause: Option.some(serving.cause),
			message: `${name} ${running} does not serve, and no newer release can be tried (${why}): ${excerpt(Cause.pretty(serving.cause))}`
		})
	})
	if (Array.contains(others, latest) && !Option.contains(tried, latest)) {
		return yield* stay(`${latest} did not serve when it was tried; ${running} stays until a newer release is published`)
	}
	if (!Order.isGreaterThan(releaseOrder)(latest, running)) {
		return yield* stay(`${running} ${Exit.isSuccess(answered) ? 'is current' : 'was not serving; it is serving now'}`)
	}
	// npm writes into a fresh directory that becomes the release only once it holds the whole package.
	const staging = yield* Effect.acquireRelease(
		fs.makeTempDirectory({directory: releases, prefix: '.staging-'}),
		folder =>
			Effect.ignore(fs.remove(folder, {force: true, recursive: true}), {
				log: 'Warn',
				message: 'An npm staging directory was left behind'
			})
	)
	if (!(yield* downloadRelease(staging, {name, published: Record.get(list.time, latest), version: latest}))) {
		return yield* stay(`${latest} is not on npm's servers yet; ${running} stays until the next update`)
	}
	yield* replaceLink(trial, latest)
	// It becomes the release only once everything else is gone.
	yield* pruneReleases(releases, [running, path.basename(staging)])
	yield* fs.rename(staging, path.join(releases, latest))
	// One that cannot even load would take the updater down with it, since the timer runs `current` too.
	const release = yield* releaseAt(name, latest)
	yield* Effect.tapError(executeProcess(execPath, [path.join(release, 'dist', 'server.js'), '--version']), () =>
		fs.remove(trial)
	)
	yield* linkRelease(name, latest)
	yield* tryRelease(name, port, latest, running)
	return `Updated ${name} from ${running} to ${latest}\n`
}, Effect.scoped)
