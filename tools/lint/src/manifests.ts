import {
	Array,
	Effect,
	Equal,
	FileSystem,
	Function,
	Option,
	Path,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {APP_CATALOG, appCatalog, writeAppCatalog} from '@deslop/create/app-catalog'

import {report, workspaceFiles} from '#workspace-files.ts'

import {PHONE_ENTRY, appWorkspace, entryPoints} from '#lib/side-effects.ts'

// Expo's own build service, wrappers around the AI SDKs, and bridges from stdio to a remote MCP server.
const BANNED = /^(?:eas-cli|ai|@ai-sdk\/.+|langchain|@langchain\/.+|mcp-remote|mcp-proxy|supergateway)$/u

// The bin locator under tools/create and native module metadata do not own any JavaScript.
const WORKSPACE = /^(?:(?:apps|packages|tools)\/[^/]+|tools\/create\/app\/template)$/u

const HOSTNAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u

export type Workspace = typeof Workspace.Type
export const Workspace = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Unknown)),
		cpu: Schema.OptionFromOptionalKey(Schema.Unknown),
		dependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		devDependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		expo: Schema.OptionFromOptionalKey(Schema.Unknown),
		imports: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		main: Schema.OptionFromOptionalKey(Schema.String),
		optionalDependencies: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		os: Schema.OptionFromOptionalKey(Schema.Unknown),
		scripts: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.String)),
		sideEffects: Schema.OptionFromOptionalKey(Schema.Union([Schema.Boolean, Schema.Array(Schema.String)]))
	})
)
export const Installed = Schema.fromJsonString(Schema.Struct({version: Schema.String}))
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
							`${manifest}: ${entry[0]} ${installed} is outside Expo's ${entry[1]}; update the lockfile with Expo and its native modules together.`
						)
			}),
			{concurrency: 1}
		),
		Effect.map(Array.getSomes)
	)
})

// An app is built from its entry points, which run whatever they declare, and nothing imports it.
function sideEffects(folder: string) {
	const entries = entryPoints(folder)
	if (appWorkspace(folder)) return false
	if (folder === 'packages/components') return ['**/*.css', PHONE_ENTRY]
	return Array.isArrayNonEmpty(entries) ? entries : false
}

export function sideEffectFindings(folder: string, workspace: Workspace) {
	if (Option.isNone(String.match(folder, WORKSPACE))) return []
	const expected = sideEffects(folder)
	if (Option.contains(workspace.sideEffects, expected)) return []
	const value = expected === false ? 'false' : `["${Array.join(expected, '", "')}"]`
	return [`${folder}/package.json: set sideEffects to ${value}.`]
}

// A part exists when its folder does: the manifest then says what that part needs, and nothing of a part the app lacks.
export function partFindings(folder: string, workspace: Workspace, parts: {readonly iphone: boolean}) {
	if (!appWorkspace(folder) || Option.isNone(String.match(folder, WORKSPACE))) return []
	const sections = pipe(workspace.config, Option.map(Record.keys), Option.getOrElse(Array.empty<string>))
	// The phone's export first, as it reads what already stands in dist; Vite+ runs it only when what it read has changed.
	const scripts = {
		build: Option.some(parts.iphone ? 'vp run --cache iphone && deslop-server' : 'deslop-server'),
		iphone: Option.liftPredicate('deslop-iphone', () => parts.iphone)
	}
	const main = Option.liftPredicate('src/iphone/main.ts', () => parts.iphone)
	return pipe(
		[
			{
				message: 'keep only port, title and optionally hostname in config.',
				wrong:
					!Array.contains(sections, 'port') ||
					!Array.contains(sections, 'title') ||
					Array.some(sections, key => !Array.contains<string>(['hostname', 'port', 'title'], key))
			},
			{
				message: 'set config.hostname to a lowercase DNS name with a dot, without a scheme or path.',
				wrong: pipe(
					workspace.config,
					Option.flatMap(Record.get('hostname')),
					Option.exists(value => !Predicate.isString(value) || Option.isNone(String.match(value, HOSTNAME)))
				)
			},
			...Array.map(['cpu', 'os', 'expo'] as const, key => ({
				message: `remove ${key}: the build is shared by all apps.`,
				wrong: Option.isSome(workspace[key])
			})),
			{
				message: Option.match(main, {
					onNone: Function.constant('remove main: the app has no src/iphone.'),
					onSome: entry => `set main to ${entry}, which Expo starts.`
				}),
				wrong: !Equal.equals(workspace.main, main)
			},
			...Array.map(['build', 'iphone'] as const, name => ({
				message: Option.match(scripts[name], {
					onNone: Function.constant(`remove scripts.${name}: the app has no src/iphone.`),
					onSome: script => `set scripts.${name} to "${script}", which builds the parts the app has.`
				}),
				wrong: !pipe(workspace.scripts, Option.flatMap(Record.get(name)), Equal.equals(scripts[name]))
			}))
		],
		Array.filter(Struct.get('wrong')),
		Array.map(finding => `${folder}/package.json: ${finding.message}`)
	)
}

// Every dependency follows the newest release; the lockfile holds it still.
export function dependencyFindings(manifest: string, dependencies: Record<string, string>) {
	return Array.flatMap(Record.toEntries(dependencies), entry => {
		if (Option.isSome(String.match(entry[0], BANNED))) {
			return [`${manifest}: remove ${entry[0]}: no EAS, AI wrapper packages or stdio bridges.`]
		}
		return Array.contains(['latest', 'workspace:*'], entry[1])
			? []
			: [`${manifest}: set ${entry[0]} to latest; keep the version in the lockfile.`]
	})
}

// A patched or forked dependency would need our own upkeep on every release, and an alias hides a banned one.
export function workspaceSourceFindings(workspace: string) {
	return pipe(
		String.split(workspace, '\n'),
		Array.filter(
			row =>
				Option.isSome(
					String.match(
						row,
						/^(?:catalogs?:|patchedDependencies:|\s+\S+:\s+['"]?(?:git|github|gitlab|file|link|https?)[:+])/u
					)
				) ||
				pipe(
					String.match(row, /npm:(?<name>@?[^@\s'"]+)/u),
					Option.flatMapNullishOr(alias => alias.groups?.['name']),
					Option.exists(name => Option.isSome(String.match(name, BANNED)))
				)
		),
		Array.map(
			row => `pnpm-workspace.yaml: remove "${String.trim(row)}": no catalogs, patched, forked or banned dependencies.`
		)
	)
}

const manifestFindings = Effect.fnUntraced(function* (manifest: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const folder = path.dirname(manifest)
	const workspace: Workspace = yield* readJson(Workspace, manifest)
	const iphone = yield* fs.exists(path.join(folder, 'src/iphone'))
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
		...Array.flatMap([workspace.dependencies, workspace.devDependencies, workspace.optionalDependencies], section =>
			dependencyFindings(manifest, Option.getOrElse(section, Record.empty))
		),
		...sideEffectFindings(folder, workspace),
		...partFindings(folder, workspace, {iphone}),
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
		...workspaceSourceFindings(yield* (yield* FileSystem.FileSystem).readFileString('pnpm-workspace.yaml'))
	]
	const manifests = yield* pipe(
		yield* workspaceFiles(['--', 'package.json', '*/package.json']),
		Effect.forEach(manifestFindings, {concurrency: 1}),
		Effect.map(Array.flatten)
	)
	yield* report([...catalog, ...manifests])
})
