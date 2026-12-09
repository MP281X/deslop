#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Console, Effect, FileSystem, Option, Path, Record, Schema, String, pipe} from 'effect'

import {Command} from 'effect/cli'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

// Printed before formatting and lint, for the agent fixing the diagnostics.
const TACTICS = `Fix each diagnostic at the cause its message names:
- No cast, wrapper, spread, suppression or file split just to pass; a documented exception carries its reason.
- Inline in evaluation order; move a declaration used before its definition up, never into a new module.
- Delete a whole unused declaration, never only its header.`

type Manifest = typeof Manifest.Type
const Manifest = Schema.fromJsonString(Schema.Struct({version: Schema.String}))

const checkAppStyle = Effect.fnUntraced(function* (app: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = path.join('apps', app)
	const html = yield* fs.readFileString(path.join(root, 'index.html'))
	if (
		Array.some(yield* fs.readDirectory(path.join(root, 'src'), {recursive: true}), String.endsWith('.css')) ||
		Option.isSome(String.match(html, /<style\b|\sstyle\s*=/iu)) ||
		Array.some(
			Array.fromIterable(String.matchAll(html, /<link\b[^>]*>/giu)),
			link =>
				Option.isSome(String.match(link[0], /\brel\s*=\s*["']stylesheet["']/iu)) &&
				Option.isNone(String.match(link[0], /\bhref=["']\.\.\/\.\.\/packages\/components\/src\/web\/[a-z-]+\.css["']/u))
		)
	) {
		return yield* Effect.fail(
			`${root}: draw web styles in packages/components/src/web, not app stylesheets or inline HTML styles.`
		)
	}
})

const checkAppStyles = Effect.fnUntraced(function* () {
	yield* pipe(
		yield* (yield* FileSystem.FileSystem).readDirectory('apps'),
		Array.filter(app => app !== 'portfolio'),
		Effect.forEach(checkAppStyle, {concurrency: 1})
	)
})

function nativePlacement(relative: string, name: string) {
	const module = `src/modules/${name}-native/`
	if (
		Option.isSome(String.match(relative, /^(?:app\.config\.[^/]+|metro\.config\.[^/]+|fingerprint\.config\.[^/]+)$/u))
	) {
		return 'Remove the checked-in Expo/Metro/fingerprint file; tools/build generates it.'
	}
	if (
		String.endsWith(relative, '.swift') &&
		(!String.startsWith(relative, module) ||
			pipe(relative, String.slice(String.length(module)), String.match(/^(?:ios|activities|share)\//u), Option.isNone))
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

function appPlacement(file: string) {
	const groups = Option.getOrUndefined(
		String.match(file, /^(?:apps\/(?<name>[^/]+)|tools\/create\/app\/template)\/(?<relative>.+)$/u)
	)?.groups
	const relative = groups?.['relative']
	if (relative === undefined) return undefined
	if (Option.isSome(String.match(relative, /^(?:index\.html|tsconfig\.json|vite\.config\.[^/]+|public\/)/u))) {
		return 'Remove the checked-in web build file; tools/build reads package.json and src to generate it.'
	}
	if (String.startsWith(relative, 'bin/')) {
		return 'Put tool binaries and notices in their feature folder under src; tools/build publishes bin/.'
	}
	const native = nativePlacement(relative, groups?.['name'] ?? 'template-app')
	if (native !== undefined) return native
	if (!String.startsWith(relative, 'src/') && !Array.contains(['package.json', 'AGENTS.md', 'README.md'], relative)) {
		return 'Keep the app root to package.json, src, AGENTS.md and README.md. Document local environment settings in AGENTS.md.'
	}
	return undefined
}

const checkAppFiles = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const findings = yield* pipe(
		yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
			ChildProcess.make('git', [
				'ls-files',
				'-z',
				'--cached',
				'--others',
				'--exclude-standard',
				'--',
				'apps',
				'tools/create/app/template'
			])
		),
		String.split('\0'),
		Effect.forEach(
			Effect.fnUntraced(function* (file) {
				const message = appPlacement(file)
				if (message === undefined || !(yield* fs.exists(file))) return Option.none()
				return Option.some(`${file}: ${message}`)
			}),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})

// An agent reads the repository's instructions together, so a sentence of eight or more words written twice is said once; each app's own AGENTS.md stands alone, so apps may repeat one another.
const checkAgentText = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const findings = pipe(
		Array.groupBy(
			yield* pipe(
				yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
					ChildProcess.make('git', [
						'ls-files',
						'-z',
						'--',
						'.claude/*.md',
						'.codex/*.md',
						'.gemini/*.md',
						'AGENTS.md',
						'*/AGENTS.md'
					])
				),
				String.split('\0'),
				Array.filter(String.isNonEmpty),
				Effect.forEach(file => Effect.map(fs.readFileString(file), text => ({file, text})), {concurrency: 1}),
				Effect.map(
					Array.flatMap(entry =>
						pipe(
							entry.text,
							String.split('\n'),
							Array.map((line, index) => ({at: `${entry.file}:${index + 1}`, line}))
						)
					)
				),
				Effect.map(
					Array.flatMap(entry =>
						pipe(
							String.split(entry.line, /(?<=[.;:])\s+/u),
							Array.map(sentence =>
								pipe(
									sentence,
									String.toLowerCase,
									String.replaceAll(/[^a-z0-9 ]/gu, ''),
									String.split(' '),
									Array.filter(String.isNonEmpty),
									Array.join(' ')
								)
							),
							Array.filter(sentence => Array.length(String.split(sentence, ' ')) >= 8),
							Array.map(sentence => ({at: entry.at, sentence}))
						)
					)
				)
			),
			entry => entry.sentence
		),
		Record.values,
		Array.filter(group => group.length > 1 && !Array.every(group, entry => String.startsWith(entry.at, 'apps/'))),
		Array.map(
			group =>
				`${pipe(
					group,
					Array.map(entry => entry.at),
					Array.join(', ')
				)}: say it once, in the file every reader loads.`
		)
	)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})

const command = pipe(
	Command.make('deslop-lint'),
	Command.withDescription('Lint tactics'),
	Command.withSubcommands([
		Command.make('app-styles', {}, checkAppStyles),
		Command.make('app-files', {}, () => checkAppFiles),
		Command.make('agent-text', {}, () => checkAgentText),
		Command.withDescription(
			Command.make('tactics', {}, () => Console.log(TACTICS)),
			'Print lint tactics for diagnostics autofix leaves'
		)
	])
)

// The release bumps the packed manifest after the build, so the version is read from the manifest beside the running file, in source and in dist alike.
const cli = Effect.gen(function* () {
	return yield* Command.run(command, {
		version: (yield* Schema.decodeEffect(Manifest)(
			yield* (yield* FileSystem.FileSystem).readFileString(
				yield* (yield* Path.Path).fromFileUrl(new URL('../package.json', import.meta.url))
			)
		)).version
	})
})

NodeRuntime.runMain(Effect.provide(cli, NodeServices.layer))
