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
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- A game under two thumbs: a pinch in a fight is never meant, and the owner asked for no zoom of any kind.
	html: Effect.succeed(`<!doctype html>
<html lang="en">
	<head>
		<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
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
		<canvas id="hands"></canvas>
		<button id="again" type="button" aria-label="Show the controls again">
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 9a3.5 3.5 0 1 1 5 3.2c-1 .5-1.5 1-1.5 2.3M12 18.4v.1" /></svg>
		</button>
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
