import {Array, Effect, Equal, FileSystem, Function, Option, Path, Record, Schema, String, Struct, pipe} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {APP_CATALOG, appCatalog, writeAppCatalog} from '@deslop/create/app-catalog'

import {PHONE_ENTRY, appWorkspace, entryPoints} from '#lib/side-effects.ts'

// Expo's own update and build service, wrappers around the AI SDKs, and bridges from stdio to a remote MCP server.
const BANNED = /^(?:eas-cli|expo-updates|ai|@ai-sdk\/.+|langchain|@langchain\/.+|mcp-remote|mcp-proxy|supergateway)$/u

// Bin locators under tools/create and native module metadata do not own any JavaScript.
const WORKSPACE = /^(?:(?:apps|packages|tools)\/[^/]+|tools\/create\/(?:app|package)\/template)$/u

export type Workspace = typeof Workspace.Type
export const Workspace = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Unknown)),
		dependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		devDependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		expo: Schema.OptionFromOptionalKey(Schema.Unknown),
		imports: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		main: Schema.OptionFromOptionalKey(Schema.String),
		optionalDependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		scripts: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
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

// `present` are the workspace's entry points that exist: an app declares those of its parts, and its page's bundle beside the server's.
function sideEffects(folder: string, present: readonly string[]) {
	const entries = entryPoints(folder)
	if (appWorkspace(folder)) {
		const page = Array.contains(present, './src/web/main.ts') ? ['./dist/client/**/*.js', './dist/**/*.css'] : []
		return [...present, './dist/server.js', ...page]
	}
	if (folder === 'packages/components') return ['**/*.css', PHONE_ENTRY]
	if (folder === 'tools/lint') return [...entries, './dist/main.cli.js']
	return Array.isArrayNonEmpty(entries) ? entries : false
}

export function sideEffectFindings(folder: string, workspace: Workspace, present: readonly string[]) {
	if (Option.isNone(String.match(folder, WORKSPACE))) return []
	const expected = sideEffects(folder, present)
	if (Option.contains(workspace.sideEffects, expected)) return []
	const value = expected === false ? 'false' : `["${Array.join(expected, '", "')}"]`
	return [`${folder}/package.json: set sideEffects to ${value}.`]
}

// A part exists when its folder does: the manifest then says what that part needs, and nothing of a part the app lacks.
export function partFindings(
	folder: string,
	workspace: Workspace,
	parts: {readonly iphone: boolean; readonly web: boolean}
) {
	if (!appWorkspace(folder) || Option.isNone(String.match(folder, WORKSPACE))) return []
	const sections = pipe(workspace.config, Option.map(Record.keys), Option.getOrElse(Array.empty<string>))
	const build = parts.iphone ? 'deslop-server && deslop-iphone' : 'deslop-server'
	const main = Option.liftPredicate('src/iphone/main.ts', () => parts.iphone)
	return pipe(
		[
			{message: 'remove config.web: the app has no src/web.', wrong: !parts.web && Array.contains(sections, 'web')},
			{
				message: `${parts.iphone ? 'add' : 'remove'} config.iphone: the app has ${parts.iphone ? 'an' : 'no'} src/iphone.`,
				wrong: parts.iphone !== Array.contains(sections, 'iphone')
			},
			{
				message: Option.match(main, {
					onNone: Function.constant('remove main: the app has no src/iphone.'),
					onSome: entry => `set main to ${entry}, which Expo starts.`
				}),
				wrong: !Equal.equals(workspace.main, main)
			},
			{message: 'remove expo: the app has no src/iphone.', wrong: !parts.iphone && Option.isSome(workspace.expo)},
			{
				message: `set scripts.build to "${build}", which builds the parts the app has.`,
				wrong: !pipe(workspace.scripts, Option.flatMap(Record.get('build')), Option.contains(build))
			}
		],
		Array.filter(Struct.get('wrong')),
		Array.map(finding => `${folder}/package.json: ${finding.message}`)
	)
}

// Every dependency follows the newest release; a pin has one home and its reason beside it.
export function dependencyFindings(manifest: string, dependencies: Record<string, string>) {
	return Array.flatMap(Record.toEntries(dependencies), entry => {
		if (Option.isSome(String.match(entry[0], BANNED))) {
			return [`${manifest}: remove ${entry[0]}: no EAS, AI wrapper packages or stdio bridges.`]
		}
		return Array.contains(['latest', 'catalog:', 'workspace:*'], entry[1])
			? []
			: [
					`${manifest}: set ${entry[0]} to latest; a version that must stay pinned goes in the pnpm-workspace.yaml catalog with its reason.`
				]
	})
}

// A patched or forked dependency would need our own upkeep on every release, and an alias hides a banned one.
export function catalogSourceFindings(workspace: string) {
	return pipe(
		String.split(workspace, '\n'),
		Array.filter(
			row =>
				Option.isSome(
					String.match(row, /^(?:patchedDependencies:|\s+\S+:\s+['"]?(?:git|github|gitlab|file|link|https?)[:+])/u)
				) ||
				pipe(
					String.match(row, /npm:(?<name>@?[^@\s'"]+)/u),
					Option.flatMapNullishOr(alias => alias.groups?.['name']),
					Option.exists(name => Option.isSome(String.match(name, BANNED)))
				)
		),
		Array.map(row => `pnpm-workspace.yaml: remove "${String.trim(row)}": no patched, forked or banned dependencies.`)
	)
}

const manifestFindings = Effect.fnUntraced(function* (manifest: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const folder = path.dirname(manifest)
	const workspace: Workspace = yield* readJson(Workspace, manifest)
	const present = yield* Effect.filter(entryPoints(folder), entry => fs.exists(path.join(folder, entry)))
	const iphone = yield* fs.exists(path.join(folder, 'src/iphone'))
	const web = yield* fs.exists(path.join(folder, 'src/web'))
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
	return [
		...dependencyFindings(manifest, {
			...Option.getOrElse(workspace.optionalDependencies, Record.empty),
			...Option.getOrElse(workspace.devDependencies, Record.empty),
			...Option.getOrElse(workspace.dependencies, Record.empty)
		}),
		...sideEffectFindings(folder, workspace, present),
		...partFindings(folder, workspace, {iphone, web}),
		...imports,
		...expo
	]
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
	const catalog = [
		...(yield* catalogFindings),
		...catalogSourceFindings(yield* (yield* FileSystem.FileSystem).readFileString('pnpm-workspace.yaml'))
	]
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
