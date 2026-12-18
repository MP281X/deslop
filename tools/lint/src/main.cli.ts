#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Number, Array, Effect, FileSystem, Option, Path, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import {Command, Flag} from 'effect/cli'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {checkManifests} from '#manifests.ts'

import {BLUE_MESSAGE, blueColour} from '#lib/blue.ts'
import {stylesheetFindings} from '#lib/design-scale.ts'
import {swiftSymbolOnly} from '#lib/system-controls.ts'

// The design system's sheets, and its one token sheet, where every colour is declared.
const SYSTEM_DIR = 'packages/components/src/web/'
const TOKENS = `${SYSTEM_DIR}tokens.css`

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
	if (Predicate.isUndefined(relative) || file === 'tools/create/app/template/tsconfig.json') return undefined
	if (Option.isSome(String.match(relative, /^(?:index\.html|tsconfig\.json|vite\.config\.[^/]+|public\/)/u))) {
		return 'Remove the app build file. Installation sets up TypeScript and tools/build builds from the manifest and src.'
	}
	if (String.endsWith(relative, '.css')) return 'Keep stylesheets in packages/components/src/web.'
	if (String.startsWith(relative, 'bin/')) {
		return 'Put tool binaries and notices in their feature folder under src; tools/build publishes bin/.'
	}
	const native = nativePlacement(relative, groups?.['name'] ?? 'template-app')
	if (Predicate.isNotUndefined(native)) return native
	if (!String.startsWith(relative, 'src/') && !Array.contains(['package.json', 'AGENTS.md', 'README.md'], relative)) {
		return 'Keep the app root to package.json, src, AGENTS.md and README.md. Document local environment settings in AGENTS.md.'
	}
	return undefined
}

const workspaceFiles = Effect.fnUntraced(function* (...paths: readonly string[]) {
	return pipe(
		yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
			ChildProcess.make('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths], {
				forceKillAfter: '5 seconds'
			})
		),
		String.split('\0'),
		Array.filter(String.isNonEmpty)
	)
})

const checkAppFiles = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const findings = yield* pipe(
		yield* workspaceFiles('apps', 'tools/create/app/template'),
		Effect.forEach(
			Effect.fnUntraced(function* (file) {
				const message = appPlacement(file)
				if (Predicate.isUndefined(message) || !(yield* fs.exists(file))) return Option.none()
				return Option.some(`${file}: ${message}`)
			}),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})

// An agent reads the repository's instructions together, so a sentence of eight or more words written twice is said once; each app's own AGENTS.md stands alone, as does the app template's that `vp create app` copies, so apps may repeat one another.
const checkAgentText = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const findings = pipe(
		Array.groupBy(
			yield* pipe(
				yield* workspaceFiles('agents/*.md', 'AGENTS.md', '*/AGENTS.md'),
				Effect.filter(fs.exists),
				Effect.flatMap(
					Effect.forEach(file => Effect.map(fs.readFileString(file), text => ({file, text})), {concurrency: 1})
				),
				Effect.map(
					Array.flatMap(entry =>
						pipe(
							entry.text,
							String.split('\n'),
							Array.map((line, index) => ({at: `${entry.file}:${Number.increment(index)}`, line}))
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
			Struct.get('sentence')
		),
		Record.values,
		Array.filter(
			group =>
				group.length > 1 &&
				!Array.every(
					group,
					entry => String.startsWith(entry.at, 'apps/') || String.startsWith(entry.at, 'tools/create/app/template/')
				)
		),
		Array.map(
			group =>
				`${pipe(
					group,
					Array.map(Struct.get('at')),
					Array.join(', ')
				)}: duplicate sentence "${group[0].sentence}" — keep it once in the file every reader loads.`
		)
	)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})

// Why a stylesheet may not exist: the system is the sheets system.css imports, and an app's look is the primitives' (a creative app keeps its own sheet beside them), so any other sheet restyles them.
function strayStylesheet(file: string, system: readonly string[]) {
	const name = String.slice(file, SYSTEM_DIR.length)
	if (
		String.startsWith(file, SYSTEM_DIR) &&
		// Portfolio is a public document with its own layout: its sheets keep to the shared tokens, fonts and icons.
		(Array.contains(system, name) || String.startsWith(name, 'portfolio'))
	) {
		return undefined
	}
	return `${file}: a stylesheet outside the system restyles the primitives. Compose them from @deslop/components/web, and add a missing one to the system there.`
}

// Every stylesheet's sizes, weights, radii, spacing and colours sit on the design scale and the tokens, and no app has its own; a stylesheet a module writes is checked by the design-scale rule. No stylesheet or Swift source is blue, and no Swift control draws an action's symbol alone.
const checkStyles = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const system = [
		'system.css',
		...Array.flatMap(
			Array.fromIterable(
				String.matchAll(yield* fs.readFileString(`${SYSTEM_DIR}system.css`), /@import '\.\/(?<name>[^']+)'/gu)
			),
			found => Option.toArray(Option.fromUndefinedOr(found.groups?.['name']))
		)
	]
	// The token sheet and every Swift source write colours too, and none of them is blue; no Swift control draws an action's symbol alone.
	const blue = yield* pipe(
		[TOKENS, ...(yield* workspaceFiles('apps/**/*.swift', 'packages/*/ios/**/*.swift', 'tools/create/**/*.swift'))],
		Effect.forEach(
			Effect.fnUntraced(function* (file) {
				if (!(yield* fs.exists(file))) return []
				const text = yield* fs.readFileString(file)
				return [
					...pipe(
						text,
						String.split('\n'),
						Array.flatMap((line, index) =>
							Option.isSome(String.match(String.trim(line), /^(?:\/\/|\/\*|\*)/u)) || Option.isNone(blueColour(line))
								? []
								: [`${file}:${Number.increment(index)}: ${BLUE_MESSAGE}`]
						)
					),
					// A Swift control shows its word beside its symbol, as `action-symbol` asks of the TypeScript ones.
					...(String.endsWith(file, '.swift') ? swiftSymbolOnly(file, text) : [])
				]
			}),
			{concurrency: 1}
		),
		Effect.map(Array.flatten)
	)
	const findings = yield* pipe(
		yield* workspaceFiles('apps/**/*.css', 'packages/*/src/**/*.css', 'tools/create/**/*.css'),
		Effect.forEach(
			Effect.fnUntraced(function* (file) {
				if (file === TOKENS || !(yield* fs.exists(file))) return []
				const css = yield* fs.readFileString(file)
				return [
					...Option.toArray(Option.fromUndefinedOr(strayStylesheet(file, system))),
					...Array.map(stylesheetFindings(css), finding => `${file}:${finding.line}: ${finding.message}`)
				]
			}),
			{concurrency: 1}
		),
		Effect.map(Array.flatten),
		Effect.map(Array.appendAll(blue))
	)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})

const command = pipe(
	Command.make('deslop-lint'),
	Command.withDescription('Workspace lint checks'),
	Command.withSubcommands([
		Command.make('app-files', {}, () => checkAppFiles),
		Command.make('agent-text', {}, () => checkAgentText),
		Command.make('styles', {}, () => checkStyles),
		Command.make(
			'manifests',
			{
				fix: pipe(
					Flag.Boolean('fix'),
					Flag.withDefault(false),
					Flag.withDescription('Rewrite the app catalog from the manifests first.')
				)
			},
			checkManifests
		)
	])
)

// The release bumps the packed manifest after the build, so the version is read from the manifest beside the running file, in source and in dist alike.
const cli = Effect.gen(function* () {
	return yield* Command.run(command, {
		version: (yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({version: Schema.String})))(
			yield* (yield* FileSystem.FileSystem).readFileString(
				yield* (yield* Path.Path).fromFileUrl(new URL('../package.json', import.meta.url))
			)
		)).version
	})
})

NodeRuntime.runMain(Effect.provide(cli, NodeServices.layer))
