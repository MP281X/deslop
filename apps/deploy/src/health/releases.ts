import {
	Array,
	Config,
	DateTime,
	HashSet,
	Struct,
	Ref,
	Effect,
	FileSystem,
	Path,
	Record,
	String,
	Tuple,
	pipe,
	Schema,
	Option
} from 'effect'

import {FetchHttpClient, HttpClientRequest} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {APP_NAMES} from '@deslop/components/apps'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {PackageMetadata, RUNTIME_PATH, RuntimeConfig} from '@deslop/runtime/shared/schema'

import type {AppStarts} from '#inventory/contract.ts'

// The installed release and its folder time, not necessarily what is running: the folder its `current` link leads to. An app never released, as on a scratch machine, has none.
export const releaseReader = Effect.gen(function* () {
	const services = yield* Effect.context<HttpClient.HttpClient>()
	const home = yield* Config.String('HOME')
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const answered = yield* Ref.make(HashSet.empty<string>())
	const confirms = Effect.fnUntraced(function* (
		app: string,
		read: {readonly at: DateTime.Utc; readonly current: string; readonly starts: AppStarts; readonly version: string}
	) {
		const key = `${read.current}:${DateTime.toEpochMillis(read.at)}`
		if (HashSet.has(yield* Ref.get(answered), key)) return true

		if (
			!pipe(
				read.starts,
				Array.findFirst(found => found.app === app),
				Option.map(Struct.get('crashes')),
				Option.flatMap(Array.last),
				Option.exists(crash => DateTime.isLessThan(crash.at, read.at))
			)
		) {
			return false
		}
		const manifest = yield* Schema.decodeEffect(Schema.fromJsonString(PackageMetadata))(
			yield* fs.readFileString(path.join(read.current, 'package.json'))
		)
		const runtime = yield* fetchDecoded(
			HttpClientRequest.get(`http://127.0.0.1:${manifest.config.port}${RUNTIME_PATH}`),
			okJson(RuntimeConfig),
			'2 seconds'
		).pipe(Effect.provideContext(services), Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}))
		if (runtime.name !== app || runtime.version !== read.version) return false
		yield* Ref.update(answered, HashSet.add(key))
		return true
	}, Effect.option)
	return Effect.fn('Releases.readReleases')(function* (starts: AppStarts) {
		const [found, unread] = yield* Effect.partition(
			APP_NAMES,
			Effect.fnUntraced(function* (app) {
				const current = yield* fs.readLink(path.join(home, '.deslop', app, 'current'))
				// The folder's name goes on with the Node it runs on, after a plus.
				const release = yield* pipe(current, String.match(/^.*\/releases\/(?<version>[^/+]+)[^/]*/u), Effect.fromOption)
				const at = DateTime.fromDateUnsafe(yield* Effect.fromOption((yield* fs.stat(release[0])).mtime))
				const version = release.groups?.['version'] ?? ''
				// The updater switches current after --version, before the service starts. Only an answer from that version retires a crash.
				const confirmed = Option.contains(yield* confirms(app, {at, current, starts, version}), true)
				return Tuple.make(app, {at, confirmed, version})
			}),
			{concurrency: 'unbounded'}
		)
		yield* Effect.annotateCurrentSpan('unreleased', unread.length)
		return Record.fromEntries(found)
	})
})
