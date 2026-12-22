import {execPath} from 'node:process'

import {SqliteClient} from '@effect/sql-sqlite-node'

import {
	Array,
	Cause,
	Config,
	Effect,
	Exit,
	FileSystem,
	Function,
	Match,
	Option,
	Order,
	Path,
	Predicate,
	Schedule,
	Schema,
	String,
	pipe
} from 'effect'

import {HttpClientRequest, HttpClientResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import {SqlError} from 'effect/sql'

import {AppError, excerpt, executeProcess} from '#server/process.ts'
import {restartService} from '#server/services.ts'
import {fetchDecoded} from '#shared/fetch.ts'
import {AppVersion, RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'

// The file the unit starts, inside a release.
const ENTRYPOINT = 'dist/server.js'

// Compare the numeric components of stable versions, including when a registry mirror lags.
const releaseOrder = Order.mapInput(Order.Array(Order.BigInt), (version: AppVersion) =>
	pipe(
		version,
		String.split('.'),
		Array.map(part => BigInt(part))
	)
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
						exitCode: Option.none(),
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

// The configured address first, then where the app may listen instead.
export type Addresses = Array.NonEmptyReadonlyArray<string>

// Where the updater asks for the version, built before anything is installed. Without a domain an app listens on loopback alone while Tailscale is offline, so that is asked too when nothing listens at the configured address.
export function runtimeUrls(host: string, port: string, domain: Option.Option<string>) {
	const authority: string = pipe(
		Match.value(host),
		Match.when('0.0.0.0', Function.constant('127.0.0.1')),
		Match.when('::', Function.constant('[::1]')),
		Match.when(
			value => String.includes(value, ':') && !String.startsWith(value, '['),
			value => `[${value}]`
		),
		Match.orElse((value: string) => value)
	)
	return pipe(
		Option.liftThrowable(() => new URL(RUNTIME_PATH, `http://${authority}:${port}`).href)(),
		Option.map(configured =>
			Array.dedupe(
				Option.isSome(domain)
					? Array.make(configured)
					: Array.make(configured, new URL(RUNTIME_PATH, `http://127.0.0.1:${port}`).href)
			)
		),
		Effect.fromOption,
		Effect.mapError(() =>
			AppError.make({exitCode: Option.none(), message: `The service's host ${host} and port ${port} name no address`})
		)
	)
}

// The updater runs npm beside the Node that runs the service; a Node without it can never update.
export const updaterNpm = Effect.gen(function* () {
	const path = yield* Path.Path
	const npm = path.resolve(path.dirname(execPath), '../lib/node_modules/npm/bin/npm-cli.js')
	if (!(yield* (yield* FileSystem.FileSystem).exists(npm))) {
		return yield* AppError.make({
			exitCode: Option.none(),
			message: `${execPath} does not include npm; install Node with Vite+`
		})
	}
	return npm
})

// `current` is what the unit runs; `serving` is the last release that answered as itself, which every rollback returns to.
export const linkRelease = Effect.fn('Update.linkRelease')(function* (name: string, link: string, target: string) {
	const fs = yield* FileSystem.FileSystem
	const directory = yield* serviceDirectory(name)
	const linked = (yield* Path.Path).join(directory, link)
	yield* fs.makeDirectory(directory, {mode: 0o700, recursive: true})
	yield* fs.remove(`${linked}.next`, {force: true})
	yield* fs.symlink(target, `${linked}.next`)
	yield* fs.rename(`${linked}.next`, linked)
	return linked
})

const serving = Effect.fnUntraced(function* (urls: Addresses, name: string, version: AppVersion) {
	function ask(address: string) {
		return Effect.filterOrFail(
			fetchDecoded(
				HttpClientRequest.get(address),
				response =>
					Effect.flatMap(HttpClientResponse.filterStatusOk(response), HttpClientResponse.schemaBodyJson(RuntimeConfig)),
				'30 seconds'
			),
			release => release.name === name && release.version === version,
			() => AppError.make({exitCode: Option.none(), message: `${name} ${version} is not serving yet`})
		)
	}
	return yield* Array.reduce(Array.tailNonEmpty(urls), ask(Array.headNonEmpty(urls)), (asked, address) =>
		// An answer of any kind is this service's own; only silence sends the question on.
		Effect.catchTag(asked, 'HttpClientError', error =>
			Predicate.isUndefined(error.response) ? ask(address) : Effect.fail(error)
		)
	).pipe(
		// A request is never cut short: a slow answer gets the whole window a restarted service gets, and only a refused or wrong one is asked for again.
		Effect.retry({
			schedule: Schedule.spaced('1 second'),
			while: error => Array.contains(['HttpClientError', 'SchemaError', 'AppError'], error._tag)
		}),
		Effect.timeout('30 seconds')
	)
})

const versionIn = Effect.fnUntraced(function* (directory: string) {
	const fs = yield* FileSystem.FileSystem
	return (yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({version: AppVersion})))(
		yield* fs.readFileString((yield* Path.Path).join(directory, 'package.json'))
	)).version
})

// The version whose promotion is not confirmed: written before its restart and removed once it serves, so one that failed, or whose update was killed midway, is not promoted again by every timer run.
const unconfirmedFile = Effect.fnUntraced(function* (name: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'unconfirmed')
})

const unconfirmedVersion = Effect.fnUntraced(function* (name: string) {
	const file = yield* unconfirmedFile(name)
	return Option.map(yield* Effect.option((yield* FileSystem.FileSystem).readFileString(file)), String.trim)
})

const markUnconfirmed = Effect.fnUntraced(function* (name: string, version: AppVersion) {
	const fs = yield* FileSystem.FileSystem
	const file = yield* unconfirmedFile(name)
	yield* fs.writeFileString(`${file}.next`, version, {mode: 0o600})
	yield* fs.rename(`${file}.next`, file)
})

const markServing = Effect.fnUntraced(function* (name: string, version: AppVersion) {
	if (!Option.contains(yield* unconfirmedVersion(name), version)) return
	yield* (yield* FileSystem.FileSystem).remove(yield* unconfirmedFile(name), {force: true})
})

// Waits for the linked release to answer as itself and records it as the last one that served.
export const confirmRelease = Effect.fn('Update.confirmRelease')(function* (name: string, urls: Addresses) {
	const path = yield* Path.Path
	const linked = yield* (yield* FileSystem.FileSystem).readLink(path.join(yield* serviceDirectory(name), 'current'))
	const version = yield* versionIn(linked)
	yield* serving(urls, name, version)
	yield* linkRelease(name, 'serving', linked)
	yield* markServing(name, version)
})

function startRelease(name: string, urls: Addresses, release: string) {
	return linkRelease(name, 'current', release).pipe(
		Effect.andThen(restartService(name)),
		Effect.andThen(confirmRelease(name, urls))
	)
}

// A release is on disk only when its package and the file the unit starts are both there; a folder or a dangling link in that file's place is not one.
const releaseExists = Effect.fnUntraced(function* (release: string) {
	if (Option.isNone(yield* Effect.option(versionIn(release)))) return false
	return Option.exists(
		yield* Effect.option((yield* FileSystem.FileSystem).stat((yield* Path.Path).join(release, ENTRYPOINT))),
		entry => entry.type === 'File'
	)
})

const describeRelease = Effect.fnUntraced(function* (name: string, release: string) {
	const version = yield* Effect.option(versionIn(release))
	if (Option.isNone(version)) return `${name} at ${release}`
	return `${name} ${version.value}`
})

// Starts the release and proves it answers; one that does not is replaced by the recorded one, proven the same way.
const promoteRelease = Effect.fnUntraced(function* (
	name: string,
	urls: Addresses,
	target: string,
	recorded: Option.Option<string>
) {
	const promoted = yield* Effect.exit(startRelease(name, urls, target))
	if (Exit.isSuccess(promoted)) return
	// The recorded release runs again on the data the new one may have migrated, so it is proven, not assumed.
	const restored = yield* pipe(
		recorded,
		Option.filter(release => release !== target),
		Option.match({
			onNone: () => Effect.succeed('No other release is recorded as serving; the service is down'),
			onSome: Effect.fnUntraced(function* (release) {
				// `current` moves only onto a release that is on disk with its entry file, so the next run can still start the one that failed.
				if (!(yield* releaseExists(release))) {
					return `The release recorded as serving at ${release} is missing or has no ${ENTRYPOINT}, so ${name} stays linked to ${yield* describeRelease(name, target)} and is down`
				}
				const exit = yield* Effect.exit(startRelease(name, urls, release))
				const label = yield* describeRelease(name, release)
				return Exit.match(exit, {
					onFailure: cause =>
						`${label} did not start serving again either; the service is down: ${excerpt(Cause.pretty(cause))}`,
					onSuccess: () => `${label} is serving again`
				})
			})
		})
	)
	return yield* AppError.make({
		cause: Option.some(promoted.cause),
		exitCode: Option.none(),
		message: `${yield* describeRelease(name, target)} did not start serving: ${excerpt(Cause.pretty(promoted.cause))}. ${restored}`
	})
})

// A `current` that names a deleted release is replaced by the one recorded as serving; with neither on disk nothing moves.
const releaseToRun = Effect.fnUntraced(function* (name: string, current: string, recorded: Option.Option<string>) {
	if (yield* releaseExists(current)) return current
	function missing(rest: string) {
		return AppError.make({
			exitCode: Option.none(),
			message: `The ${name} release at ${current} is missing or has no ${ENTRYPOINT}, and ${rest}`
		})
	}
	if (Option.isNone(recorded)) return yield* missing('none is recorded as serving')
	if (yield* releaseExists(recorded.value)) return recorded.value
	return yield* missing(`so is the one recorded as serving at ${recorded.value}`)
})

// Never two processes: the service manager stops the old one before starting the new. Callers hold the lifecycle lock.
export const updateRelease = Effect.fn('Update.updateRelease')(function* (name: string, urls: Addresses) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = yield* serviceDirectory(name)
	const releases = path.join(root, 'releases')
	const current = yield* fs.readLink(path.join(root, 'current'))
	const recorded = yield* Effect.option(fs.readLink(path.join(root, 'serving')))
	const found = yield* releaseToRun(name, current, recorded)
	const unconfirmed = yield* unconfirmedVersion(name)
	// An update killed after it linked a release, or after that release failed to start, leaves the service on another one or down; it is brought back before anything is downloaded.
	const restarted =
		found !== current || Exit.isFailure(yield* Effect.exit(serving(urls, name, yield* versionIn(found))))
	// A down release never confirmed to serve does not go first: the recorded one does, and the unconfirmed one only if that fails.
	const fallback = Option.filter(recorded, release => release !== found)
	const linked =
		restarted &&
		Option.contains(unconfirmed, yield* versionIn(found)) &&
		Option.isSome(fallback) &&
		(yield* releaseExists(fallback.value))
			? fallback.value
			: found
	if (restarted) {
		yield* Effect.uninterruptible(promoteRelease(name, urls, linked, linked === found ? recorded : Option.some(found)))
	} else {
		yield* linkRelease(name, 'serving', linked)
	}
	const running = yield* versionIn(linked)
	yield* markServing(name, running)
	const latest = (yield* fetchDecoded(
		HttpClientRequest.get(`https://registry.npmjs.org/@deslop%2f${name}/latest`),
		response =>
			Effect.flatMap(
				HttpClientResponse.filterStatusOk(response),
				HttpClientResponse.schemaBodyJson(Schema.Struct({version: AppVersion}))
			),
		'15 seconds'
	)).version
	if (Order.isLessThan(releaseOrder)(latest, running)) {
		return `${name} ${running} stays because the registry offers an older release ${latest}\n`
	}
	if (latest === running) {
		return restarted ? `${name} ${running} was not serving; it is serving now\n` : `${name} ${running} is current\n`
	}
	if (Option.contains(unconfirmed, latest)) {
		return `${name} ${latest} did not serve when it was last promoted; ${running} stays until a newer release is published\n`
	}
	const npm = yield* updaterNpm
	const directory = path.join(releases, latest)
	yield* fs.makeDirectory(releases, {mode: 0o700, recursive: true})
	// npm writes into a fresh directory that becomes the release only once it holds the whole package.
	const staging = yield* fs.makeTempDirectory({directory: releases, prefix: '.staging-'})
	yield* Effect.ensuring(
		Effect.gen(function* () {
			yield* executeProcess(
				execPath,
				[
					npm,
					'install',
					'--prefix',
					staging,
					'--ignore-scripts',
					'--no-audit',
					'--no-fund',
					'--omit=dev',
					// npm's cached package metadata can predate the release /latest just named, which fails as "No matching version".
					'--prefer-online',
					'--registry=https://registry.npmjs.org',
					`@deslop/${name}@${latest}`
				],
				{timeout: '5 minutes'}
			)
			const installed = path.join(staging, 'node_modules', '@deslop', name)

			if (
				(yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({version: AppVersion})))(
					yield* fs.readFileString(path.join(installed, 'package.json'))
				)).version !== latest ||
				!(yield* releaseExists(installed))
			) {
				return yield* AppError.make({exitCode: Option.none(), message: `npm did not install ${name} ${latest}`})
			}
			yield* fs.remove(directory, {force: true, recursive: true})
			yield* fs.rename(staging, directory)
		}),
		Effect.ignore(fs.remove(staging, {force: true, recursive: true}), {
			log: 'Warn',
			message: 'An npm staging directory was left behind'
		})
	)
	// Written before the restart, so a run killed while promoting still finds it.
	yield* markUnconfirmed(name, latest)
	yield* Effect.uninterruptible(
		promoteRelease(name, urls, path.join(directory, 'node_modules', '@deslop', name), Option.some(linked))
	)
	// The release before the update stays, and never the one the unit runs or the one that last served.
	const kept = pipe(
		[
			linked,
			...(yield* Effect.forEach(['current', 'serving'], link => fs.readLink(path.join(root, link)), {concurrency: 1}))
		],
		Array.map(target => Array.headNonEmpty(String.split(path.relative(releases, target), path.sep))),
		Array.append(latest)
	)
	yield* pipe(
		yield* fs.readDirectory(releases),
		Array.difference(kept),
		Effect.forEach(entry => fs.remove(path.join(releases, entry), {recursive: true}), {concurrency: 1})
	)
	return `Updated ${name} from ${running} to ${latest}\n`
})
