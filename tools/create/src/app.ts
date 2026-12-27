import {Array, Effect, FileSystem, Number, Path, Predicate, Schema, String, Struct, flow} from 'effect'

import {CliError} from 'effect/cli'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {Port, appManifests, writeAppCatalog} from './app-catalog.ts'
import {Part, hasFile, partLines, partManifest} from './app-parts.ts'
import {copyTemplate} from './copy-template.ts'

// An app manifest the catalog cannot read, or a catalog it cannot write, as the generator's message.
function userError(cause: string | {readonly message: string}) {
	return CliError.UserError.make({cause, userMessage: Predicate.isString(cause) ? cause : cause.message})
}

export const createApp = Effect.fn('Create.createApp')(function* (input: {
	readonly name: string
	readonly part: readonly Part[]
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const repository = path.resolve(import.meta.dirname, '../../..')
	// Each app listens on its own default port, so any two run side by side: the next after the highest taken.
	const next = Number.increment(
		Array.max(
			[5100, ...Array.map(yield* Effect.mapError(appManifests(repository), userError), Struct.get('port'))],
			Number.Order
		)
	)
	// Ports 20000 through 29999 belong to scratch previews.
	const port = yield* Effect.mapError(
		Schema.decodeEffect(Port)(next >= 20_000 && next < 30_000 ? 30_000 : next),
		cause => CliError.UserError.make({cause, userMessage: 'No default port is left above the highest an app takes.'})
	)
	const app = path.join(repository, 'apps', input.name)
	const parts = Array.isReadonlyArrayNonEmpty(input.part) ? input.part : Part.literals
	const rename = flow(
		String.replaceAll('template-app', input.name),
		String.replaceAll(/"port":\s*5100/gu, `"port": ${port}`)
	)
	yield* copyTemplate({
		from: path.join(import.meta.dirname, '../app/template'),
		keep: entry => hasFile(entry, parts),
		rewrite: (content, entry) =>
			entry === 'package.json'
				? Effect.mapBoth(partManifest(content, parts), {onFailure: userError, onSuccess: rename})
				: Effect.succeed(rename(partLines(content, parts))),
		to: app
	})
	// A rewrite that missed the template's port would leave two apps on one; either failure removes the half-made app, so a rerun starts clean.
	yield* Effect.onError(
		Effect.gen(function* () {
			if (
				!Array.some(
					yield* Effect.mapError(appManifests(repository), userError),
					entry => entry.app === input.name && entry.port === port
				)
			) {
				return yield* userError(`${app}/package.json: the template no longer writes its port as "port": 5100.`)
			}
			if (Array.contains(parts, 'iphone')) {
				yield* fs.writeFileString(
					path.join(app, 'app.config.ts'),
					`import type {ExpoConfig} from 'expo/config'

import {iphoneConfig} from '@deslop/build/iphone-config'

import manifest from './package.json' with {type: 'json'}

export default iphoneConfig(manifest, {}) satisfies ExpoConfig
`
				)
			}
			// Fewer parts leave shorter lines, so the app is laid out again.
			const code = yield* Effect.mapError(
				(yield* ChildProcessSpawner.ChildProcessSpawner).exitCode(
					ChildProcess.make('vp', ['fmt', app], {cwd: repository, forceKillAfter: '5 seconds', stderr: 'inherit'})
				),
				userError
			)
			if (code !== 0) return yield* userError(`vp fmt exited with ${code}`)
			yield* Effect.mapError(writeAppCatalog(repository), userError)
		}),
		() => Effect.ignore(fs.remove(app, {recursive: true}), {log: 'Warn', message: `Could not remove ${app}`})
	)
})
