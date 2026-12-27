#!/usr/bin/env node
import {registerHooks} from 'node:module'

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Effect, FileSystem, Path, Predicate, Record, Schema, String, pipe} from 'effect'
import type {PlatformError} from 'effect'

import type {ChildProcessSpawner} from 'effect/process'
import {build} from 'vite-plus'
import type {Plugin} from 'vite-plus'
import {build as pack} from 'vite-plus/pack'

// Browsers with a native light-dark(): an older target lowers it to a prefers-color-scheme query, so a page whose scheme its host or gallery sets would still follow the device.
const CSS_TARGET = ['chrome123', 'edge123', 'firefox120', 'safari17.5']

type AppConfig = typeof AppConfig.Type
// What an app's manifest says of its server, and of its web page where the house's needs more than its title.
export const AppConfig = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Struct({
			heap: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(512))),
			title: Schema.String,
			tools: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
			web: Schema.Struct({
				preload: Schema.Array(Schema.Literals(['account', 'runtime'])).pipe(
					Schema.withDecodingDefaultKey(Effect.succeed([]))
				)
			}).pipe(Schema.withDecodingDefaultKey(Effect.succeed({})))
		})
	})
)

function escaped(value: string) {
	return pipe(value, String.replaceAll('&', '&amp;'), String.replaceAll('<', '&lt;'), String.replaceAll('"', '&quot;'))
}

// A page with a design of its own exports it as `document`: the whole HTML, and what else its build adds.
type OwnDocument = {
	readonly html: Effect.Effect<
		string | Readonly<Record<string, string>>,
		PlatformError.PlatformError | Schema.SchemaError,
		ChildProcessSpawner.ChildProcessSpawner
	>
	readonly plugins: Plugin[]
}

class BuildError extends Schema.TaggedError<BuildError, {readonly brand: unique symbol}>()('BuildError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

const buildClient = Effect.fnUntraced(function* (config: AppConfig['config']) {
	const path = yield* Path.Path
	const fs = yield* FileSystem.FileSystem
	const own = path.resolve('src/web/document.ts')
	// An app without a document of its own gets the house's, which the shell fills.
	const page = yield* (yield* fs.exists(own))
		? Effect.gen(function* () {
				// Public views import the same icon modules as the browser. Match the server pack's asset loaders.
				const hooks = registerHooks({
					load(url, context, next) {
						if (String.endsWith(url, '.css')) return {format: 'module', shortCircuit: true, source: ''}
						return next(url, String.endsWith(url, '.svg') ? {...context, format: 'text'} : context)
					}
				})
				return yield* Effect.ensuring(
					Effect.tryPromise<{readonly document: OwnDocument}, BuildError>({
						catch: cause => BuildError.make({cause, message: `Failed to import ${own}`}),
						try: () => import(own)
					}),
					Effect.sync(() => hooks.deregister())
				)
			})
		: Effect.succeed({
				document: {
					html: Effect.succeed(`<!doctype html>
<html data-design="house" lang="en">
	<head>
		<meta charset="UTF-8" />
		<meta name="color-scheme" content="light dark" />
		<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content" />
		<link rel="icon" href="/src/icon.svg" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="manifest" href="/manifest.webmanifest" />
		<link rel="preload" as="font" type="font/woff2" fetchpriority="low" href="../../packages/components/src/web/fonts/geist-pixel-square-latin.woff2" crossorigin />
		${pipe(
			config.web.preload,
			Array.map(name => `<link rel="preload" href="/api/${name}" as="fetch" crossorigin />`),
			Array.join('\n\t\t')
		)}
		<title>${escaped(config.title)}</title>
	</head>
	<body>
		<div id="root"></div><div class="ui-startup" role="status" aria-label="Loading ${escaped(config.title)}"></div>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`),
					plugins: []
				}
			})
	const html = yield* page.document.html
	const pages = Record.mapKeys(Predicate.isString(html) ? {'index.html': html} : html, file => path.resolve(file))
	const icon = yield* fs.readFile('src/web/apple-touch-icon.png')
	const fontLicense = yield* fs.readFile('../../packages/components/src/web/fonts/OFL.txt')
	// Every web page draws Phosphor's icons, so each ships its licence.
	const iconLicense = yield* fs.readFile('../../packages/components/node_modules/@phosphor-icons/core/LICENSE')
	yield* Effect.tryPromise({
		catch: cause => BuildError.make({cause, message: 'Vite build failed'}),
		try: () =>
			build({
				build: {
					cssCodeSplit: false,
					cssTarget: CSS_TARGET,
					outDir: 'dist/client',
					rolldownOptions: {input: Record.keys(pages)}
				},
				plugins: [
					{
						buildStart() {
							this.emitFile({fileName: 'OFL.txt', source: fontLicense, type: 'asset'})
							this.emitFile({fileName: 'apple-touch-icon.png', source: icon, type: 'asset'})
							this.emitFile({fileName: 'phosphor-license.txt', source: iconLicense, type: 'asset'})
						},
						load: id => pages[id],
						name: 'app-document',
						resolveId: id => (Record.has(pages, id) ? id : undefined)
					},
					...page.document.plugins
				],
				publicDir: 'src/web/public'
			})
	})
})

const buildApp = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const manifest = yield* Schema.decodeEffect(AppConfig)(yield* fs.readFileString('package.json'))
	// Vite and the pack replace what they write; a part the app no longer has leaves nothing behind.
	yield* (yield* fs.exists('src/web'))
		? buildClient(manifest.config)
		: fs.remove('dist/client', {force: true, recursive: true})
	yield* Effect.tryPromise({
		catch: cause => BuildError.make({cause, message: 'Server pack failed'}),
		try: () =>
			pack({
				banner: `#!/usr/bin/env -S node --max-old-space-size=${manifest.config.heap} --report-on-fatalerror`,
				// The client built beside it stays.
				clean: false,
				copy: Array.map(manifest.config.tools, from => ({from, to: 'bin'})),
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
