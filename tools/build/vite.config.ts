import {registerHooks} from 'node:module'

import {Effect, FileSystem, Option, Path, Predicate, Record, Schema, String, pipe} from 'effect'
import type {PlatformError} from 'effect'

import type {ChildProcessSpawner} from 'effect/process'
import {build, defineConfig} from 'vite-plus'
import type {Plugin} from 'vite-plus'

// Browsers with a native light-dark(): an older target lowers it to a prefers-color-scheme query, so a page whose scheme its host or gallery sets would still follow the device.
export const CSS_TARGET = ['chrome123', 'edge123', 'firefox120', 'safari17.5']

const shared = defineConfig({
	build: {cssCodeSplit: false, cssTarget: CSS_TARGET, outDir: 'dist/client'},
	publicDir: 'src/web/public'
})
export default shared

// A page with a design of its own exports it as `document`: the whole HTML, and what else its build adds.
type DocumentOptions = {
	readonly color?: string
	readonly html: Effect.Effect<
		string | Readonly<Record<string, string>>,
		PlatformError.PlatformError | Schema.SchemaError,
		ChildProcessSpawner.ChildProcessSpawner
	>
	readonly plugins: Plugin[]
}

export class BuildError extends Schema.TaggedError<BuildError, {readonly brand: unique symbol}>()('BuildError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

export const buildClient = Effect.fn('Build.client')(function* (config: {
	readonly hostname: Option.Option<string>
	readonly title: string
}) {
	const path = yield* Path.Path
	const fs = yield* FileSystem.FileSystem
	const own = path.resolve('src/web/document.ts')
	// An app without a document of its own gets the house's, which the shell fills.
	const page: {readonly document: DocumentOptions} = yield* (yield* fs.exists(own))
		? Effect.gen(function* () {
				// Public views import the same icon modules as the browser. Match the server pack's asset loaders.
				const hooks = registerHooks({
					load(url, context, next) {
						if (String.endsWith(url, '.css')) return {format: 'module', shortCircuit: true, source: ''}
						return next(url, String.endsWith(url, '.svg') ? {...context, format: 'text'} : context)
					}
				})
				return yield* Effect.ensuring(
					Effect.tryPromise<{readonly document: DocumentOptions}, BuildError>({
						catch: cause => BuildError.make({cause, message: `Failed to import ${own}`}),
						try: () => import(own)
					}),
					Effect.sync(() => hooks.deregister())
				)
			})
		: Effect.succeed({
				document: {
					html: Effect.map(fs.readFileString(path.join(import.meta.dirname, 'index.html')), html =>
						String.replaceAll(
							html,
							'%APP_TITLE%',
							pipe(
								config.title,
								String.replaceAll('&', '&amp;'),
								String.replaceAll('<', '&lt;'),
								String.replaceAll('"', '&quot;')
							)
						)
					),
					plugins: []
				}
			})
	const html = yield* page.document.html
	const manifest = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
		background_color: page.document.color,
		display: 'standalone',
		icons: [{purpose: 'any', src: '/apple-touch-icon.png', type: 'image/png'}],
		id: '/',
		name: config.title,
		scope: '/',
		short_name: config.title,
		start_url: '/',
		theme_color: page.document.color
	})
	const pages = pipe(
		Predicate.isString(html) ? {'index.html': html} : html,
		Record.map((markup, file) =>
			Option.match(config.hostname, {
				onNone: () => markup,
				onSome: host =>
					String.replace(
						markup,
						'\t</head>',
						`\t\t<link rel="canonical" href="https://${host}/${file === 'index.html' ? '' : String.replace(file, /\.html$/u, '')}" />\n\t</head>`
					)
			})
		),
		Record.mapKeys(file => path.resolve(file))
	)
	const icon = yield* fs.readFile('src/web/apple-touch-icon.png')
	const fontLicense = yield* fs.readFile('../../packages/components/src/web/fonts/OFL.txt')
	// Every web page draws Phosphor's icons, so each ships its licence.
	const iconLicense = yield* fs.readFile('../../packages/components/node_modules/@phosphor-icons/core/LICENSE')
	yield* Effect.tryPromise({
		catch: cause => BuildError.make({cause, message: 'Vite build failed'}),
		try: () =>
			build({
				...shared,
				build: {...shared.build, rolldownOptions: {input: Record.keys(pages)}},
				configFile: false,
				plugins: [
					{
						buildStart() {
							this.emitFile({fileName: 'manifest.webmanifest', source: manifest, type: 'asset'})
							this.emitFile({fileName: 'OFL.txt', source: fontLicense, type: 'asset'})
							this.emitFile({fileName: 'apple-touch-icon.png', source: icon, type: 'asset'})
							this.emitFile({fileName: 'phosphor-license.txt', source: iconLicense, type: 'asset'})
						},
						load: id => pages[id],
						name: 'app-document',
						resolveId: id => (Record.has(pages, id) ? id : undefined)
					},
					...page.document.plugins
				]
			})
	})
})
