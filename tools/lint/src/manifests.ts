import {Array, Effect, FileSystem, Option, Path, Record, Schema, String, pipe} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {APP_CATALOG, appCatalog, writeAppCatalog} from '@deslop/create/app-catalog'

import {PHONE_ENTRY, appWorkspace, entryPoints} from '#lib/side-effects.ts'

// Bin locators under tools/create and native module metadata do not own any JavaScript.
const WORKSPACE = /^(?:(?:apps|packages|tools)\/[^/]+|tools\/create\/(?:app|package)\/template)$/u

export type Workspace = typeof Workspace.Type
export const Workspace = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.OptionFromOptionalKey(Schema.Struct({service: Schema.OptionFromOptionalKey(Schema.Literal(true))})),
		dependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		devDependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		imports: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		sideEffects: Schema.OptionFromOptionalKey(Schema.Union([Schema.Boolean, Schema.Array(Schema.String)]))
	})
)
export type Installed = typeof Installed.Type
export const Installed = Schema.fromJsonString(Schema.Struct({version: Schema.String}))
export type Bundled = typeof Bundled.Type
export const Bundled = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))

// `~1.2.3` and `1.2.3` keep the minor line; `^1.2.3` keeps the major, or the minor below 1.0.
function line(version: string) {
	const parts = pipe(version, String.replace(/^[~^]/u, ''), String.split('.'))
	return String.startsWith(version, '^') && parts[0] !== '0' ? parts[0] : `${parts[0]}.${parts[1]}`
}

const readJson = Effect.fnUntraced(function* <A>(schema: Schema.Codec<A, string>, file: string) {
	return yield* Schema.decodeEffect(schema)(yield* (yield* FileSystem.FileSystem).readFileString(file))
})

// A `*` target matches any name that starts with the text before it.
const targetExists = Effect.fnUntraced(function* (manifest: string, target: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const prefix = path.join(path.dirname(manifest), String.split(target, '*')[0])
	const folder = String.endsWith(prefix, '/') ? prefix : path.dirname(prefix)
	const start = String.endsWith(prefix, '/') ? '' : path.basename(prefix)
	if (!String.includes(target, '*')) return yield* fs.exists(prefix)
	if (!(yield* fs.exists(folder))) return false
	return Array.some(yield* fs.readDirectory(folder), String.startsWith(start))
})

// An alias whose target is gone outlives the folder it named.
const missingImports = Effect.fnUntraced(function* (manifest: string, imports: Record<string, string>) {
	return yield* pipe(
		Record.toEntries(imports),
		Effect.forEach(
			entry =>
				Effect.map(targetExists(manifest, entry[1]), exists =>
					exists ? Option.none() : Option.some(`${manifest}: "${entry[0]}" points at ${entry[1]}, which is gone.`)
				),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
})

// Expo's native code is built for one line of each module; `latest` can move a module past it on any install.
const offExpoLine = Effect.fnUntraced(function* (manifest: string, dependencies: Record<string, string>) {
	const path = yield* Path.Path
	const modules = path.join(path.dirname(manifest), 'node_modules')
	return yield* pipe(
		yield* readJson(Bundled, path.join(modules, 'expo', 'bundledNativeModules.json')),
		Record.toEntries,
		Array.filter(entry => Record.has(dependencies, entry[0])),
		Effect.forEach(
			Effect.fnUntraced(function* (entry) {
				const installed = (yield* readJson(Installed, path.join(modules, entry[0], 'package.json'))).version
				return line(installed) === line(entry[1])
					? Option.none()
					: Option.some(
							`${manifest}: ${entry[0]} ${installed} is outside Expo's ${entry[1]}; pin it in the pnpm-workspace.yaml catalog.`
						)
			}),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
})

function sideEffects(folder: string, workspace: Workspace) {
	if (appWorkspace(folder) && Option.exists(workspace.config, config => Option.isSome(config.service))) {
		return ['./src/server.ts', './dist/server.js']
	}
	const entries = entryPoints(folder)
	if (appWorkspace(folder)) return [...entries, './dist/server.js', './dist/client/**/*.js', './dist/**/*.css']
	if (folder === 'packages/components') return ['**/*.css', PHONE_ENTRY]
	if (folder === 'tools/lint') return [...entries, './dist/main.cli.js']
	return Array.isArrayNonEmpty(entries) ? entries : false
}

export function sideEffectFindings(folder: string, workspace: Workspace) {
	if (Option.isNone(String.match(folder, WORKSPACE))) return []
	const expected = sideEffects(folder, workspace)
	if (Option.contains(workspace.sideEffects, expected)) return []
	const value = expected === false ? 'false' : `["${Array.join(expected, '", "')}"]`
	return [`${folder}/package.json: set sideEffects to ${value}.`]
}

const manifestFindings = Effect.fnUntraced(function* (manifest: string) {
	const workspace: Workspace = yield* readJson(Workspace, manifest)
	const imports = yield* missingImports(manifest, Option.getOrElse(workspace.imports, Record.empty))
	// Apps keep Expo and React Native in devDependencies; a package's own dependencies win. The app template is never installed.
	const expo = yield* pipe(
		{
			...Option.getOrElse(workspace.devDependencies, Record.empty),
			...Option.getOrElse(workspace.dependencies, Record.empty)
		},
		Option.liftPredicate(dependencies => String.startsWith(manifest, 'apps/') && Record.has(dependencies, 'expo')),
		Option.match({
			onNone: () => Effect.succeed(Array.empty<string>()),
			onSome: dependencies => offExpoLine(manifest, dependencies)
		})
	)
	return [...sideEffectFindings((yield* Path.Path).dirname(manifest), workspace), ...imports, ...expo]
})

// The checked-in catalog matches what the manifests write.
const catalogFindings = Effect.gen(function* () {
	if ((yield* (yield* FileSystem.FileSystem).readFileString(APP_CATALOG)) === (yield* appCatalog('.'))) {
		return Array.empty<string>()
	}
	return [`${APP_CATALOG}: stale against apps/*/package.json; run \`deslop-lint manifests --fix\`.`]
})

// With fix, the catalog is written first, so only what it cannot settle is reported.
export const checkManifests = Effect.fn('Manifests.checkManifests')(function* (options: {readonly fix: boolean}) {
	if (options.fix) yield* writeAppCatalog('.')
	const catalog = yield* catalogFindings
	const manifests = yield* pipe(
		yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
			ChildProcess.make('git', ['ls-files', '-z', '--', 'package.json', '*/package.json'], {
				forceKillAfter: '5 seconds'
			})
		),
		String.split('\0'),
		Array.filter(String.isNonEmpty),
		Effect.forEach(manifestFindings, {concurrency: 1}),
		Effect.map(Array.flatten)
	)
	const findings = [...catalog, ...manifests]
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})
