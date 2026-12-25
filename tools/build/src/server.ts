#!/usr/bin/env node

import {brotliCompressSync} from 'node:zlib'

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Effect, FileSystem, Hash, Option, Path, Record, Schema, String, pipe} from 'effect'
import type {PlatformError} from 'effect'

import type {ChildProcessSpawner} from 'effect/process'
import {build} from 'vite-plus'
import type {Plugin} from 'vite-plus'
import {build as pack} from 'vite-plus/pack'

import {offlineWorker} from '@deslop/runtime/web/offline'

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

// An app opened every day keeps the libraries it starts with across releases, which leave their file as it was.
const splitLibraries: Plugin = {
	config: () => ({
		build: {
			rolldownOptions: {
				output: {codeSplitting: {groups: [{name: 'library', tags: ['$initial'], test: /node_modules/u}]}}
			}
		}
	}),
	name: 'split-libraries'
}

// A library that says its licence in documentation keeps it, as a comment every build leaves in.
const keepLicences: Plugin = {
	name: 'keep-licences',
	transform: {
		filter: {code: /MIT License|Copyright \(c\)/iu},
		handler: String.replaceAll(/(?<=^[\t ]*)\/\*\*?(?!!)(?=(?:(?!\*\/)[^])*(?:MIT License|Copyright \(c\)))/gimu, '/*!')
	}
}

// A page with a design of its own exports it as `document`: the whole HTML, and what else its build adds.
type OwnDocument = {
	readonly html: Effect.Effect<
		string,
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
		? Effect.tryPromise<{readonly document: OwnDocument}, BuildError>({
				catch: cause => BuildError.make({cause, message: `Failed to import ${own}`}),
				try: () => import(own)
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
					plugins: [splitLibraries]
				}
			})
	const html = yield* page.document.html
	const indexPath = path.resolve('index.html')
	const icon = yield* fs.readFile('src/web/apple-touch-icon.png')
	const fontLicense = yield* fs.readFile('../../packages/components/src/web/fonts/OFL.txt')
	// Every web page draws Phosphor's icons, so each ships its licence.
	const iconLicense = yield* fs.readFile('../../packages/components/node_modules/@phosphor-icons/core/LICENSE')
	yield* Effect.tryPromise({
		catch: cause => BuildError.make({cause, message: 'Vite build failed'}),
		try: () =>
			build({
				build: {cssTarget: CSS_TARGET, outDir: 'dist/client'},
				plugins: [
					{
						buildStart() {
							this.emitFile({fileName: 'OFL.txt', source: fontLicense, type: 'asset'})
							this.emitFile({fileName: 'apple-touch-icon.png', source: icon, type: 'asset'})
							this.emitFile({fileName: 'phosphor-license.txt', source: iconLicense, type: 'asset'})
						},
						generateBundle: {
							handler(_options, bundle) {
								const index = bundle['index.html']
								if (index?.type !== 'asset') return this.error('Missing index.html for the offline cache')
								// Only a page's script registers the worker.
								if (!String.includes(html, '<script')) return
								const files = pipe(
									Record.keys<string, unknown>(bundle),
									Array.filter(String.startsWith('assets/')),
									Array.map(name => `/${name}`)
								)
								this.emitFile({
									fileName: 'offline.js',
									source: offlineWorker(`${Hash.array([index.source, ...files])}`, ['/index.html', ...files]),
									type: 'asset'
								})
							},
							order: 'post'
						},
						load: id => (id === indexPath ? html : undefined),
						name: 'app-document',
						resolveId: id => (id === indexPath ? id : undefined)
					},
					...page.document.plugins
				],
				publicDir: 'src/web/public'
			})
	})
	// Packed once and as small as brotli gets, which takes too long to do for each request.
	yield* fs.makeDirectory('dist/packed/assets', {recursive: true})
	yield* pipe(
		yield* fs.readDirectory('dist/client/assets'),
		Array.filter(name => Option.isSome(String.match(name, /\.(?:css|js|svg)$/u))),
		Effect.forEach(
			Effect.fnUntraced(function* (name) {
				const file = yield* fs.readFile(`dist/client/assets/${name}`)
				yield* fs.writeFile(`dist/packed/assets/${name}`, brotliCompressSync(file))
			}),
			{concurrency: 1}
		)
	)
})

const buildApp = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const manifest = yield* Schema.decodeEffect(AppConfig)(yield* fs.readFileString('package.json'))
	// Vite and the pack replace what they write; a part the app no longer has leaves nothing behind.
	yield* fs.remove('dist/packed', {force: true, recursive: true})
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
				// Half of a server is what its libraries say of themselves; only their licences ship.
				outputOptions: {comments: {jsdoc: false, legal: true}, entryFileNames: 'server.js'},
				plugins: [keepLicences]
			})
	})
	// The pages' own sheet, which the server's views name but never send.
	yield* fs.remove('dist/style.css', {force: true})
})

NodeRuntime.runMain(Effect.provide(buildApp, NodeServices.layer))
