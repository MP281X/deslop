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

// npm puts the package inside the folder named after its version.
const releaseAt = Effect.fnUntraced(function* (name: string, version: AppVersion) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'releases', version, 'node_modules', '@deslop', name)
})

// Names the release on trial by its version.
const trialLink = Effect.fnUntraced(function* (name: string) {
	return (yield* Path.Path).join(yield* serviceDirectory(name), 'trial')
})

// Makes `release` what the unit runs, in one step: there is always a whole link.
export const linkRelease = Effect.fn('Update.linkRelease')(function* (name: string, release: string) {
	const fs = yield* FileSystem.FileSystem
	const current = (yield* Path.Path).join(yield* serviceDirectory(name), 'current')
	yield* fs.remove(`${current}.next`, {force: true})
	yield* fs.symlink(release, `${current}.next`)
	yield* fs.rename(`${current}.next`, current)
	return current
})

// Waits for the running service to answer as this release.
export const confirmRelease = Effect.fn('Update.confirmRelease')(function* (
	name: string,
	urls: Addresses,
	version: AppVersion
) {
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

const startRelease = Effect.fnUntraced(function* (name: string, urls: Addresses, version: AppVersion) {
	yield* restartService(name)
	yield* confirmRelease(name, urls, version)
})

// Runs a release that never served here. One that does not answer gives way to the one before it, which has to answer too: it runs on data the newer one may have migrated. The trial ends either way, and only a trial goes back: a release that served once is never left for an older one.
const tryRelease = Effect.fnUntraced(function* (
	name: string,
	urls: Addresses,
	version: AppVersion,
	before: AppVersion
) {
	const fs = yield* FileSystem.FileSystem
	const trial = yield* trialLink(name)
	const started = yield* Effect.exit(startRelease(name, urls, version))
	if (Exit.isFailure(started)) yield* linkRelease(name, yield* releaseAt(name, before))
	yield* fs.remove(trial)
	if (Exit.isSuccess(started)) return
	const restored = yield* Effect.exit(startRelease(name, urls, before))
	return yield* AppError.make({
		cause: Option.some(started.cause),
		exitCode: Option.none(),
		message: `${name} ${version} did not start serving: ${excerpt(Cause.pretty(started.cause))}. ${name} ${before} ${Exit.isSuccess(restored) ? 'is serving again' : `did not start again either; the service is down: ${excerpt(Cause.pretty(restored.cause))}`}`
	})
}, Effect.uninterruptible)

// The version the unit runs. `service install` links the package it was run from, wherever that is, so the first update takes a copy of its own; whatever was here before gives way to it.
const runningVersion = Effect.fnUntraced(function* (name: string, releases: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const current = yield* fs.readLink(path.join(path.dirname(releases), 'current'))
	const [folder] = String.split(path.relative(releases, current), path.sep)
	if (Schema.is(AppVersion)(folder)) return folder
	const version = (yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({version: AppVersion})))(
		yield* fs.readFileString(path.join(current, 'package.json'))
	)).version
	yield* fs.remove(releases, {force: true, recursive: true})
	const copy = path.join(releases, '.copy')
	yield* fs.copy(current, path.join(copy, 'node_modules', '@deslop', name))
	yield* fs.rename(copy, path.join(releases, version))
	yield* linkRelease(name, yield* releaseAt(name, version))
	return version
})

// `releases` holds the release that runs and at most one more: the one before it, or a newer one that did not serve. The link `trial` names a release from before its folder exists until it has answered or given way, so an update killed at any step leaves the next one knowing what was proven. Never two processes: the service manager stops the old one before starting the new. Callers hold the lifecycle lock.
export const updateRelease = Effect.fn('Update.updateRelease')(function* (name: string, urls: Addresses) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const releases = path.join(yield* serviceDirectory(name), 'releases')
	const running = yield* runningVersion(name, releases)
	const others = pipe(
		yield* fs.readDirectory(releases),
		Array.filter(Schema.is(AppVersion)),
		Array.filter(version => version !== running)
	)
	const trial = yield* trialLink(name)
	const tried = yield* Effect.option(fs.readLink(trial))
	const before = Option.filter(Array.head(others), () => Option.contains(tried, running))
	const answered = yield* Effect.exit(confirmRelease(name, urls, running))
	if (Option.isSome(before)) {
		yield* Exit.isSuccess(answered) ? fs.remove(trial) : tryRelease(name, urls, running, before.value)
	}
	const serving = yield* Effect.exit(
		Exit.isSuccess(answered) || Option.isSome(before) ? Effect.void : startRelease(name, urls, running)
	)
	const latest = (yield* fetchDecoded(
		HttpClientRequest.get(`https://registry.npmjs.org/@deslop%2f${name}/latest`),
		response =>
			Effect.flatMap(
				HttpClientResponse.filterStatusOk(response),
				HttpClientResponse.schemaBodyJson(Schema.Struct({version: AppVersion}))
			),
		'15 seconds'
	)).version
	const failed = Array.contains(others, latest) && !Option.contains(tried, latest)
	if (failed || !Order.isGreaterThan(releaseOrder)(latest, running)) {
		if (Exit.isFailure(serving)) {
			return yield* AppError.make({
				cause: Option.some(serving.cause),
				exitCode: Option.none(),
				message: `${name} ${running} does not serve and there is no newer release to try: ${excerpt(Cause.pretty(serving.cause))}`
			})
		}
		if (failed) {
			return `${name} ${latest} did not serve when it was tried; ${running} stays until a newer release is published\n`
		}
		return `${name} ${running} ${Exit.isSuccess(answered) ? 'is current' : 'was not serving; it is serving now'}\n`
	}
	// npm writes into a fresh directory that becomes the release only once it holds the whole package.
	const staging = yield* fs.makeTempDirectory({directory: releases, prefix: '.staging-'})
	yield* Effect.ensuring(
		Effect.gen(function* () {
			yield* executeProcess(
				execPath,
				[
					yield* updaterNpm,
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
			yield* pipe(
				yield* fs.readDirectory(releases),
				Array.difference([running, path.basename(staging)]),
				Effect.forEach(entry => fs.remove(path.join(releases, entry), {recursive: true}), {concurrency: 1})
			)
			yield* fs.remove(trial, {force: true})
			yield* fs.symlink(latest, trial)
			yield* fs.rename(staging, path.join(releases, latest))
		}),
		Effect.ignore(fs.remove(staging, {force: true, recursive: true}), {
			log: 'Warn',
			message: 'An npm staging directory was left behind'
		})
	)
	// One that cannot even load would take the updater down with it, since the timer runs `current` too.
	const release = yield* releaseAt(name, latest)
	yield* Effect.tapError(executeProcess(execPath, [path.join(release, 'dist', 'server.js'), '--version']), () =>
		fs.remove(trial)
	)
	yield* linkRelease(name, release)
	yield* tryRelease(name, urls, latest, running)
	return `Updated ${name} from ${running} to ${latest}\n`
})
