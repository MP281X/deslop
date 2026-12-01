// oxlint-disable-next-line effecttsgo/node-builtin-import -- Vite runs in Node; hash the emitted HTML and asset names to version the offline shell.
import {createHash} from 'node:crypto'

import {Array, Option, Record, String, pipe} from 'effect'

import type {UserConfig} from 'vite-plus'

import {designVariables, palettes, Scheme} from '@deslop/components/styles'

import {offlineWorker} from '#web/offline.ts'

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

function serverPack(heapMiB: number) {
	return {
		banner: `#!/usr/bin/env -S node --max-old-space-size=${heapMiB} --report-on-fatalerror`,
		clean: false,
		deps: {alwaysBundle: [/./u], onlyBundle: false},
		entry: ['src/server.ts'],
		format: 'esm',
		// The icon a server serves at /icon, as its SVG markup.
		loader: {'.svg': 'text'},
		outDir: 'dist',
		outputOptions: {entryFileNames: 'server.js'},
		platform: 'node',
		target: 'node26'
	} satisfies UserConfig['pack']
}

// The web client's build and the server pack that an app on the runtime's shell shares: the server starts at src/server.ts.
export function appBuild(heapMiB: number) {
	return {
		build: {
			chunkSizeWarningLimit: 750,
			modulePreload: {polyfill: false},
			outDir: 'dist/client',
			rolldownOptions: {output: {codeSplitting: {groups: [{name: 'effect', test: /node_modules[\\/]effect[\\/]/u}]}}},
			target: 'esnext'
		},
		pack: serverPack(heapMiB),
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
							source: offlineWorker(
								createHash('sha256').update(index.source).update(Array.join(files, '\n')).digest('hex'),
								['/index.html', ...files]
							),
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
					if (Option.isNone(String.match(/<html\b[^>]*\bdata-design="house"(?=\s|>)/u)(html))) return []
					return [
						{children: FIRST_PAINT, injectTo: 'head', tag: 'style'},
						...Array.map(Scheme.literals, scheme => ({
							attrs: {content: palettes[scheme].canvas, media: preference(scheme), name: 'theme-color'},
							injectTo: 'head' as const,
							tag: 'meta'
						}))
					]
				}
			}
		]
	} satisfies UserConfig
}
