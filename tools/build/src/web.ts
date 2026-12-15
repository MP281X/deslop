#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {Array, Effect, FileSystem, Hash, Option, Path, Record, Schema, String, pipe} from 'effect'

import {build} from 'vite-plus'
import type {Plugin, PluginOption} from 'vite-plus'
import {build as pack} from 'vite-plus/pack'

import {designVariables, Scheme, webPalettes} from '@deslop/components/tokens'
import {offlineWorker} from '@deslop/runtime/web/offline'

const HOUSE = 'html[data-design="house"]'

const ICON_LINKS = [
	'<link rel="icon" href="/src/web/icon.svg" />',
	'<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
	'<link rel="manifest" href="/manifest.webmanifest" />'
]

const PROFILE_HEAD = [
	'<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
	'<meta name="apple-mobile-web-app-capable" content="yes" />',
	'<meta charset="UTF-8" />',
	'<meta name="color-scheme" content="light dark" />',
	'<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />',
	'<meta name="theme-color" content="#0d0c0c" media="(prefers-color-scheme: dark)" />',
	'<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
	...ICON_LINKS
]

class Web extends Schema.Class<Web, {readonly brand: unique symbol}>('build/Web')({
	document: Schema.OptionFromOptional(Schema.Literals(['profile', 'rendered'])),
	heap: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(512))),
	// `default` leaves the on-screen keyboard over the page instead of resizing it.
	interactiveWidget: Schema.OptionFromOptional(Schema.Literal('default')),
	preload: Schema.Array(Schema.Literals(['account', 'runtime'])).pipe(
		Schema.withDecodingDefaultKey(Effect.succeed([]))
	),
	title: Schema.String,
	tools: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
}) {}

export type WebManifest = typeof WebManifest.Type
export const WebManifest = Schema.fromJsonString(Schema.Struct({config: Schema.Struct({web: Web})}))

function escaped(value: string) {
	return pipe(value, String.replaceAll('&', '&amp;'), String.replaceAll('<', '&lt;'), String.replaceAll('"', '&quot;'))
}

function houseHead(web: Web) {
	return [
		'<meta charset="UTF-8" />',
		`<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover${
			Option.contains(web.interactiveWidget, 'default') ? '' : ', interactive-widget=resizes-content'
		}" />`,
		...ICON_LINKS,
		...Array.map(web.preload, name => `<link rel="preload" href="/api/${name}" as="fetch" crossorigin />`),
		`<title>${escaped(web.title)}</title>`
	]
}

function frameOf(web: Web) {
	if (Option.contains(web.document, 'profile')) {
		return {head: PROFILE_HEAD, html: '<html lang="en">', root: '<div id="root" class="portfolio-shell"></div>'}
	}
	return {
		head: houseHead(web),
		html: '<html data-design="house" lang="en">',
		root: `<div id="root"></div><div class="design-startup" role="status" aria-label="Loading ${escaped(web.title)}"></div>`
	}
}

function preference(scheme: Scheme) {
	return `(prefers-color-scheme: ${scheme})`
}

function tokens(scheme: Scheme) {
	return pipe(
		designVariables(scheme),
		Array.map(entry => `${entry[0]}:${entry[1]}`),
		Array.join(';')
	)
}

const FIRST_PAINT = `${HOUSE}{${tokens('light')};color-scheme:light dark;background:var(--canvas);color:var(--ink)}
${HOUSE} body{margin:0}
@media ${preference('dark')}{${HOUSE}{${tokens('dark')}}}`

class WebBuildError extends Schema.TaggedError<WebBuildError, {readonly brand: unique symbol}>()('WebBuildError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

class PageModule extends Schema.Class<PageModule, {readonly brand: unique symbol}>('build/PageModule')({
	page: Schema.declare((value): value is Effect.Effect<unknown> => Effect.isEffect(value))
}) {}
class Page extends Schema.Class<Page, {readonly brand: unique symbol}>('build/Page')({
	body: Schema.NonEmptyString,
	description: Schema.NonEmptyString,
	lang: Schema.NonEmptyString,
	stylesheet: Schema.NonEmptyString,
	theme: Schema.NonEmptyString
}) {}

// Render the entire public document at build time without shipping the renderer to visitors.
const renderedFrame = Effect.fnUntraced(function* (entry: string, title: string) {
	const content = yield* Effect.tryPromise<unknown, WebBuildError>({
		catch: cause => WebBuildError.make({cause, message: `Failed to import ${entry}`}),
		try: () => import(entry)
	}).pipe(
		Effect.flatMap(Schema.decodeUnknownEffect(PageModule)),
		Effect.flatMap(module => module.page),
		Effect.flatMap(Schema.decodeUnknownEffect(Page)),
		Effect.mapError(cause => WebBuildError.make({cause, message: `Failed to render page from ${entry}`}))
	)
	return {
		head: [
			'<meta charset="UTF-8" />',
			'<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
			...ICON_LINKS,
			`<title>${escaped(title)}</title>`,
			`<meta name="description" content="${escaped(content.description)}" />`,
			`<meta name="theme-color" content="${escaped(content.theme)}" />`,
			`<link rel="stylesheet" href="${escaped(content.stylesheet)}" />`
		],
		html: `<html lang="${escaped(content.lang)}">`,
		root: content.body
	}
})

const buildApp = Effect.gen(function* () {
	const path = yield* Path.Path
	const fs = yield* FileSystem.FileSystem
	const web = (yield* Schema.decodeEffect(WebManifest)(yield* fs.readFileString('package.json'))).config.web
	const rendered = Option.contains(web.document, 'rendered')
	const frame = yield* rendered
		? renderedFrame(path.resolve('src/web/main.ts'), web.title)
		: Effect.succeed(frameOf(web))
	const html = `<!doctype html>
${frame.html}
	<head>
		${Array.join(frame.head, '\n\t\t')}
	</head>
	<body>
		${frame.root}
		${rendered ? '' : '<script type="module" src="/src/web/main.ts"></script>'}
	</body>
</html>
`
	const icon = yield* fs.readFile('src/web/apple-touch-icon.png')
	const fontLicense = yield* fs.readFile('../../packages/components/src/web/fonts/OFL.txt')
	const license = Option.contains(web.document, 'profile')
		? Option.some(yield* fs.readFile('src/profile/phosphor-license.txt'))
		: Option.none()
	const indexPath = path.resolve('index.html')
	const plugins = Option.contains(web.document, 'profile')
		? (yield* Effect.tryPromise<{profilePlugins: PluginOption[]}, WebBuildError>({
				catch: cause => WebBuildError.make({cause, message: 'Portfolio document failed'}),
				try: () => import(path.resolve('src/profile/document.ts'))
			})).profilePlugins
		: []
	const document: Plugin = {
		buildStart() {
			this.emitFile({fileName: 'OFL.txt', source: fontLicense, type: 'asset'})
			this.emitFile({fileName: 'apple-touch-icon.png', source: icon, type: 'asset'})
			for (const source of Option.toArray(license)) {
				this.emitFile({fileName: 'phosphor-license.txt', source, type: 'asset'})
			}
		},
		generateBundle: {
			handler(_options, bundle) {
				if (rendered) return
				const index = bundle['index.html']
				if (index?.type !== 'asset') return this.error('Missing index.html for the offline cache')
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
		resolveId: id => (id === indexPath ? id : undefined),
		transformIndexHtml() {
			if (Option.isSome(web.document)) return []
			return [
				{children: FIRST_PAINT, injectTo: 'head', tag: 'style'},
				...Array.map(Scheme.literals, scheme => ({
					attrs: {content: webPalettes[scheme].canvas, media: preference(scheme), name: 'theme-color'},
					injectTo: 'head' as const,
					tag: 'meta'
				}))
			]
		}
	}
	yield* Effect.tryPromise({
		catch: cause => WebBuildError.make({cause, message: 'Vite build failed'}),
		try: () =>
			build({
				build: {modulePreload: !rendered, outDir: 'dist/client'},
				plugins: [document, ...plugins],
				publicDir: rendered ? 'src/web/public' : 'public'
			})
	})
	yield* Effect.tryPromise({
		catch: cause => WebBuildError.make({cause, message: 'Server pack failed'}),
		try: () =>
			pack({
				banner: `#!/usr/bin/env -S node --max-old-space-size=${web.heap} --report-on-fatalerror`,
				// Server and web share dist. Keep the client and the executable name in package.json.
				clean: false,
				copy: Array.map(web.tools, from => ({from, to: 'bin'})),
				deps: {alwaysBundle: [/./u], onlyBundle: false},
				entry: ['src/server.ts'],
				// The icon a server serves at /icon, as its SVG markup.
				loader: {'.css': 'empty', '.png': 'dataurl', '.svg': 'text'},
				outputOptions: {entryFileNames: 'server.js'}
			})
	})
})

NodeRuntime.runMain(Effect.provide(buildApp, NodeServices.layer))
