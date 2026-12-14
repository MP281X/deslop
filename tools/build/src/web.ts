#!/usr/bin/env node

import {NodeRuntime, NodeServices} from '@effect/platform-node'

import {
	Array,
	Effect,
	FileSystem,
	Function,
	Hash,
	Match,
	Option,
	Path,
	Predicate,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import {build} from 'vite-plus'
import type {Plugin, PluginOption} from 'vite-plus'
import {build as pack} from 'vite-plus/pack'

import {designVariables, Scheme, webPalettes} from '@deslop/components/styles'
import {offlineWorker} from '@deslop/runtime/web/offline'

import {webEntry} from './web-files.ts'

const HOUSE = 'html[data-design="house"]'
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

const FIRST_PAINT = `${HOUSE}{${tokens('light')};color-scheme:light dark;background:var(--design-canvas);color:var(--design-ink)}
${HOUSE} body{margin:0}
@media ${preference('dark')}{${HOUSE}{${tokens('dark')}}}`

class WebBuildError extends Schema.TaggedError<WebBuildError, {readonly brand: unique symbol}>()('WebBuildError', {
	cause: Schema.Defect(),
	message: Schema.String
}) {}

const checkProject = Effect.fnUntraced(function* (app: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const root = path.join('apps', app)
	if (!(yield* fs.exists(path.join(root, 'package.json')))) return
	const html = (yield* webEntry(root)).html
	const cssFile = Array.findFirst(
		yield* fs.readDirectory(path.join(root, 'src'), {recursive: true}),
		String.endsWith('.css')
	)
	const badLink = Array.findFirst(
		Array.fromIterable(String.matchAll(html, /<link\b[^>]*>/giu)),
		link =>
			Option.isSome(String.match(link[0], /\brel\s*=\s*["']stylesheet["']/iu)) &&
			Option.isNone(String.match(link[0], /\bhref=["']\.\.\/\.\.\/packages\/components\/src\/web\/[a-z-]+\.css["']/u))
	)
	const htmlOffender = Option.isSome(String.match(html, /<style\b|\sstyle\s*=/iu))
		? `${root}/package.json (<style> or style=)`
		: Option.match(badLink, {onNone: Function.constUndefined, onSome: link => `${root}/package.json (${link[0]})`})
	const offender = Option.match(cssFile, {onNone: () => htmlOffender, onSome: file => path.join(root, 'src', file)})
	if (Predicate.isNotUndefined(offender)) {
		return yield* Effect.fail(
			`${offender}: move web styles to packages/components/src/web/*.css; apps cannot define stylesheets or inline HTML styles.`
		)
	}
	// Each app augments Reactivity.Keys independently. A single program would merge all their keys.
	yield* fs.copyFile('tools/create/app/template/tsconfig.json', path.join(root, 'tsconfig.json'))
})

const buildApp = Effect.gen(function* () {
	const path = yield* Path.Path
	const entry = yield* webEntry('.')
	const fontLicense = yield* FileSystem.FileSystem.use(fs =>
		fs.readFile('../../packages/components/src/web/fonts/OFL.txt')
	)
	const indexPath = path.resolve('index.html')
	const plugins = Option.contains(entry.web.document, 'profile')
		? (yield* Effect.tryPromise<{profilePlugins: PluginOption[]}, WebBuildError>({
				catch: cause => WebBuildError.make({cause, message: 'Portfolio document failed'}),
				try: () => import(path.resolve('src/profile/document.ts'))
			})).profilePlugins
		: []
	const document: Plugin = {
		buildStart() {
			this.emitFile({fileName: 'OFL.txt', source: fontLicense, type: 'asset'})
			this.emitFile({fileName: 'apple-touch-icon.png', source: entry.icon, type: 'asset'})
			for (const source of Option.toArray(entry.license)) {
				this.emitFile({fileName: 'phosphor-license.txt', source, type: 'asset'})
			}
		},
		generateBundle: {
			handler(_options, bundle) {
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
		load: id => (id === indexPath ? entry.html : undefined),
		name: 'app-document',
		resolveId: id => (id === indexPath ? id : undefined),
		transformIndexHtml() {
			if (Option.contains(entry.web.document, 'profile')) return []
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
				build: {
					// Fetch only the symbol masks a page draws. The offline worker still keeps the complete set.
					assetsInlineLimit: file => (String.includes(file, '/web/symbols/') ? false : undefined),
					chunkSizeWarningLimit: 750,
					modulePreload: {polyfill: false},
					outDir: 'dist/client',
					target: 'esnext'
				},
				configFile: false,
				plugins: [document, ...plugins],
				publicDir: false
			})
	})
	yield* Effect.tryPromise({
		catch: cause => WebBuildError.make({cause, message: 'Server pack failed'}),
		try: () =>
			pack({
				banner: `#!/usr/bin/env -S node --max-old-space-size=${Option.getOrElse(entry.web.heap, Function.constant(512))} --report-on-fatalerror`,
				clean: false,
				config: false,
				copy: pipe(
					entry.web.tools,
					Option.getOrElse(Array.empty),
					Array.map(from => ({from, to: 'bin'}))
				),
				deps: {alwaysBundle: [/./u], onlyBundle: false},
				entry: ['src/server.ts'],
				format: 'esm',
				// The icon a server serves at /icon, as its SVG markup.
				loader: {'.css': 'empty', '.svg': 'text'},
				outDir: 'dist',
				outputOptions: {entryFileNames: 'server.js'},
				platform: 'node',
				target: 'node26'
			})
	})
})

const projects = Effect.flatMap(
	FileSystem.FileSystem.use(fs => fs.readDirectory('apps')),
	Effect.forEach(checkProject, {concurrency: 1, discard: true})
)

NodeRuntime.runMain(
	pipe(
		Match.value(process.argv[2]),
		Match.when('check', () => projects),
		Match.when(undefined, () => buildApp),
		Match.orElse(command => Effect.fail(`Unknown web command: ${command}`)),
		Effect.provide(NodeServices.layer)
	)
)
