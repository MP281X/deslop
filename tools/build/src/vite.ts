import {Array, Function, Hash, Option, Record, Schema, String, pipe} from 'effect'

import type {PluginOption, UserConfig} from 'vite-plus'

import {designVariables, Scheme, webPalettes} from '@deslop/components/styles'
import {offlineWorker} from '@deslop/runtime/web/offline'

import {WebManifest} from './web-files.ts'

const HOUSE = 'html[data-design="house"]'
function preference(scheme: Scheme) {
	return `(prefers-color-scheme: ${scheme})`
}

function tokens(scheme: Scheme) {
	return pipe(
		designVariables(webPalettes[scheme]),
		Array.map(entry => `${entry[0]}:${entry[1]}`),
		Array.join(';')
	)
}

const FIRST_PAINT = `${HOUSE}{${tokens('light')};color-scheme:light dark;background:var(--design-canvas);color:var(--design-ink)}
${HOUSE} body{margin:0}
@media ${preference('dark')}{${HOUSE}{${tokens('dark')}}}`

// The web client's build and the server pack that an app on the runtime's shell shares: the server starts at src/server.ts, and the release tools it runs land in bin. It reads the app's manifest each time Vite loads the config, so a config written before a change here still builds.
export function appBuild(manifest: unknown, plugins: readonly PluginOption[] = []) {
	const web = Schema.decodeUnknownSync(WebManifest)(manifest).config.web
	return {
		build: {
			// Fetch only the symbol masks a page draws. The offline worker still keeps the complete set.
			assetsInlineLimit: file => (String.includes(file, '/web/symbols/') ? false : undefined),
			chunkSizeWarningLimit: 750,
			modulePreload: {polyfill: false},
			outDir: 'dist/client',
			target: 'esnext'
		},
		pack: {
			banner: `#!/usr/bin/env -S node --max-old-space-size=${Option.getOrElse(web.heap, Function.constant(512))} --report-on-fatalerror`,
			clean: false,
			copy: [
				{from: '../../packages/components/src/web/fonts/OFL.txt', to: 'dist/client'},
				...pipe(
					web.tools,
					Option.getOrElse(Array.empty),
					Array.map(from => ({from, to: 'bin'}))
				)
			],
			deps: {alwaysBundle: [/./u], onlyBundle: false},
			entry: ['src/server.ts'],
			format: 'esm',
			// The icon a server serves at /icon, as its SVG markup.
			loader: {'.css': 'empty', '.svg': 'text'},
			outDir: 'dist',
			outputOptions: {entryFileNames: 'server.js'},
			platform: 'node',
			target: 'node26'
		} satisfies UserConfig['pack'],
		plugins: [
			{
				apply: 'build',
				generateBundle: {
					handler(_options, bundle) {
						const index = bundle['index.html']
						if (index?.type !== 'asset') return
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
				name: 'offline-static-assets'
			},
			{
				name: 'house-appearance',
				transformIndexHtml(html) {
					if (Option.isNone(String.match(html, /<html\b[^>]*\bdata-design="house"(?=\s|>)/u))) return []
					return [
						{children: FIRST_PAINT, injectTo: 'head', tag: 'style'},
						...Array.map(Scheme.literals, scheme => ({
							attrs: {content: webPalettes[scheme].canvas, media: preference(scheme), name: 'theme-color'},
							injectTo: 'head' as const,
							tag: 'meta'
						}))
					]
				}
			},
			...plugins
		]
	} satisfies UserConfig
}
