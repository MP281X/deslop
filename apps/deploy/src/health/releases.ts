import {Config, DateTime, Effect, FileSystem, Path, Record, String, Tuple, pipe} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'

// The installed release and its folder time, not necessarily what is running: the folder its `current` link leads to. An app never released, as on a scratch machine, has none.
export const releaseReader = Effect.gen(function* () {
	const home = yield* Config.String('HOME')
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	return Effect.fn('Releases.readReleases')(function* (apps: readonly string[] = APP_NAMES) {
		const [found, unread] = yield* Effect.partition(
			apps,
			Effect.fnUntraced(function* (app) {
				const current = yield* fs.readLink(path.join(home, '.deslop', app, 'current'))
				// The folder's name goes on with the Node it runs on, after a plus.
				const release = yield* pipe(current, String.match(/^.*\/releases\/(?<version>[^/+]+)[^/]*/u), Effect.fromOption)
				return Tuple.make(app, {
					at: DateTime.fromDateUnsafe(yield* Effect.fromOption((yield* fs.stat(release[0])).mtime)),
					version: release.groups?.['version'] ?? ''
				})
			}),
			{concurrency: 'unbounded'}
		)
		yield* Effect.annotateCurrentSpan('unreleased', unread.length)
		return Record.fromEntries(found)
	})
})
