import {Array, Effect, Option, Record, String, pipe} from 'effect'

import type {Plugin} from 'vite-plus'

const plugins = [
	{
		name: 'ride-document',
		// Preload the skinned figures and motion clip bundle alongside the script.
		transformIndexHtml: (_html, context) =>
			pipe(
				Record.keys({...context.bundle}),
				Array.filter(name => pipe(name, String.match(/(?:hero|doorman|motion)[^/]*\.bin$/u), Option.isSome)),
				Array.map(name => ({
					attrs: {as: 'fetch', crossorigin: '', href: `/${name}`, rel: 'preload'},
					injectTo: 'head' as const,
					tag: 'link'
				}))
			)
	}
] satisfies Plugin[]

export const document = {
	html: Effect.succeed(`<!doctype html>
<html lang="en">
	<head>
		<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
		<meta name="apple-mobile-web-app-capable" content="yes" />
		<meta charset="UTF-8" />
		<meta name="color-scheme" content="only dark" />
		<meta name="theme-color" content="#0b0b0b" />
		<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
		<title>Doorman</title>
		<link rel="icon" href="/src/icon.svg" />
		<link rel="stylesheet" href="/src/menu/view.css" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="manifest" href="/manifest.webmanifest" />
	</head>
	<body>
		<canvas id="c"></canvas>
		<canvas id="hud"></canvas>
		<button id="full" type="button" aria-label="Full screen">
			<svg viewBox="0 0 24 24" aria-hidden="true">
				<path class="in" d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
				<path class="out" d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
			</svg>
		</button>
		<div id="root"></div>
		<a id="sorry" href="/">The tower did not load here.<br />Tap to try again.</a>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`),
	plugins
}
