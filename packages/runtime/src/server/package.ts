import {cwd} from 'node:process'
import {fileURLToPath} from 'node:url'

import {Boolean, Effect, FileSystem, Path, Schema, String, pipe} from 'effect'

import {PackageMetadata} from '#shared/schema.ts'

// The bundle is `dist/server.js`, so its package sits one directory up, wherever npm installed it; unbundled, as in tests, it is the package being run.
export const packageRoot = pipe(
	import.meta.url,
	String.endsWith('.ts'),
	Boolean.match({onFalse: () => fileURLToPath(new URL('..', import.meta.url)), onTrue: cwd})
)

export const packageMetadata = Effect.gen(function* () {
	const file = (yield* Path.Path).join(packageRoot, 'package.json')
	return yield* Schema.decodeEffect(Schema.fromJsonString(PackageMetadata))(
		yield* (yield* FileSystem.FileSystem).readFileString(file)
	)
})

export const appName = Effect.map(packageMetadata, metadata => String.replace(metadata.name, '@deslop/', ''))
