#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Console, Effect, FileSystem, Option, Path, Schema, String, pipe} from 'effect'

import {Command} from 'effect/cli'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

// Printed before formatting and lint, for the agent fixing the diagnostics.
const TACTICS = `Fix each diagnostic at the cause its message names:
- No cast, wrapper, spread, suppression or file split just to pass; a documented exception carries its reason.
- Inline in evaluation order; move a declaration used before its definition up, never into a new module.
- Delete a whole unused declaration, never only its header.`

type Manifest = typeof Manifest.Type
const Manifest = Schema.fromJsonString(Schema.Struct({version: Schema.String}))

const checkAppStyles = Effect.fnUntraced(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	yield* pipe(
		yield* fs.readDirectory('apps'),
		Array.filter(app => app !== 'portfolio'),
		Effect.forEach(
			app =>
				Effect.gen(function* () {
					const root = path.join('apps', app)
					const html = yield* fs.readFileString(path.join(root, 'index.html'))
					if (
						Array.some(yield* fs.readDirectory(path.join(root, 'src'), {recursive: true}), String.endsWith('.css')) ||
						Option.isSome(String.match(html, /<style\b|\sstyle\s*=/iu)) ||
						Array.some(
							Array.fromIterable(String.matchAll(html, /<link\b[^>]*>/giu)),
							link =>
								Option.isSome(String.match(link[0], /\brel\s*=\s*["']stylesheet["']/iu)) &&
								Option.isNone(
									String.match(link[0], /\bhref=["']\.\.\/\.\.\/packages\/components\/src\/web\/[a-z-]+\.css["']/u)
								)
						)
					) {
						return yield* Effect.fail(
							`${root}: draw web styles in packages/components/src/web, not app stylesheets or inline HTML styles.`
						)
					}
				}),
			{concurrency: 1}
		)
	)
})

function nativePlacement(file: string) {
	const [, name, relative] = pipe(
		file,
		String.match(/^(?:apps\/([^/]+)|tools\/create-app\/template)\/(.+)$/u),
		Option.getOrElse(() => [])
	)
	if (relative === undefined) return undefined
	const module = `src/modules/${name ?? 'template-app'}-native/`
	if (
		Option.isSome(
			String.match(
				relative,
				/^(?:app\.config\.[^/]+|metro\.config\.[^/]+|fingerprint\.config\.[^/]+|bin\/iphone\.ts)$/u
			)
		)
	) {
		return 'Remove the checked-in Expo/Metro/fingerprint/entry file; tools/build generates it.'
	}
	if (
		String.endsWith(relative, '.swift') &&
		(!String.startsWith(relative, module) ||
			Option.isNone(String.match(String.slice(relative, String.length(module)), /^(?:ios|activities|share)\//u)))
	) {
		return `Put Swift sources in ${module} under ios, activities or share according to which target compiles them.`
	}
	if (
		String.startsWith(relative, 'modules/') ||
		(String.startsWith(relative, 'src/modules/') && !String.startsWith(relative, module))
	) {
		return `Put the native module in ${module}.`
	}
	if (
		String.startsWith(relative, 'targets/') ||
		(String.startsWith(relative, 'src/targets/') &&
			Option.isNone(String.match(relative, /^src\/targets\/(?:activities|share)\//u)))
	) {
		return 'Put target descriptors and assets in src/targets/activities or src/targets/share.'
	}
	return undefined
}

const checkAppNative = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const files = yield* spawner.string(
		ChildProcess.make('git', [
			'ls-files',
			'-z',
			'--cached',
			'--others',
			'--exclude-standard',
			'--',
			'apps',
			'tools/create-app/template'
		])
	)
	const findings = yield* pipe(
		files,
		String.split('\0'),
		Effect.forEach(
			Effect.fnUntraced(function* (file) {
				const message = nativePlacement(file)
				if (message === undefined || !(yield* fs.exists(file))) return Option.none()
				return Option.some(`${file}: ${message}`)
			}),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})

const command = pipe(
	Command.make('coding-standards'),
	Command.withDescription('Lint tactics'),
	Command.withSubcommands([
		Command.make('app-styles', {}, checkAppStyles),
		Command.make('app-native', {}, () => checkAppNative),
		Command.withDescription(
			Command.make('tactics', {}, () => Console.log(TACTICS)),
			'Print lint tactics for diagnostics autofix leaves'
		)
	])
)

// The release bumps the packed manifest after the build, so the version is read from the manifest beside the running file, in source and in dist alike.
const cli = Effect.gen(function* () {
	const manifest = yield* Schema.decodeEffect(Manifest)(
		yield* (yield* FileSystem.FileSystem).readFileString(
			yield* (yield* Path.Path).fromFileUrl(new URL('../package.json', import.meta.url))
		)
	)
	return yield* Command.run(command, {version: manifest.version})
})

NodeRuntime.runMain(Effect.provide(cli, NodeServices.layer))
