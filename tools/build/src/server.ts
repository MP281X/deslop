#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Effect, FileSystem, Schema} from 'effect'

import {build} from 'vite-plus/pack'

import {Hostname} from '@deslop/runtime/shared/schema'

import {BuildError, CSS_TARGET, buildClient} from '#vite.config.ts'

export const AppConfig = Schema.fromJsonString(
	Schema.Struct({config: Schema.Struct({hostname: Schema.OptionFromOptionalKey(Hostname), title: Schema.String})})
)

const buildApp = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const manifest = yield* Schema.decodeEffect(AppConfig)(yield* fs.readFileString('package.json'))
	// Vite and the pack replace what they write; a part the app no longer has leaves nothing behind.
	yield* (yield* fs.exists('src/web'))
		? buildClient(manifest.config)
		: fs.remove('dist/client', {force: true, recursive: true})
	yield* fs.remove('bin', {force: true, recursive: true})
	if (yield* fs.exists('src/bin')) yield* fs.copy('src/bin', 'bin')
	yield* Effect.tryPromise({
		catch: cause => BuildError.make({cause, message: 'Server pack failed'}),
		try: () =>
			build({
				banner: `#!/usr/bin/env -S node --max-old-space-size=2048 --report-on-fatalerror`,
				// The client built beside it stays.
				clean: false,
				css: {minify: true, target: CSS_TARGET},
				deps: {alwaysBundle: [/./u], onlyBundle: false},
				entry: ['src/server.ts'],
				// The icon a server serves at /icon, as its SVG markup.
				loader: {'.css': 'empty', '.png': 'dataurl', '.svg': 'text'},
				outputOptions: {entryFileNames: 'server.js'}
			})
	})
	// The pages' own sheet, which the server's views name but never send.
	yield* fs.remove('dist/style.css', {force: true})
})

NodeRuntime.runMain(Effect.provide(buildApp, NodeServices.layer))
