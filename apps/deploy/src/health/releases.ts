import {Array, DateTime, Effect, FileSystem, Function, Option, Path, Record, String, Tuple, pipe} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'

// The release each app runs and when it was installed: the folder its `current` link leads to. An app never released, as on a scratch machine, has none.
export const readReleases = Effect.fn('Releases.readReleases')(function* (home: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const [found, unread] = yield* Effect.partition(
		APP_NAMES,
		Effect.fnUntraced(function* (app) {
			const directory = path.join(home, '.deslop', app)
			const version = pipe(
				yield* fs.readLink(path.join(directory, 'current')),
				String.match(/\/releases\/(?<version>[^/]+)/u),
				Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['version'])),
				Option.getOrElse(Function.constant(''))
			)
			return Option.map((yield* fs.stat(path.join(directory, 'releases', version))).mtime, at =>
				Tuple.make(app, {at: DateTime.fromDateUnsafe(at), version})
			)
		}),
		{concurrency: 'unbounded'}
	)
	yield* Effect.annotateCurrentSpan('unreleased', unread.length)
	return Record.fromEntries(Array.getSomes(found))
})
