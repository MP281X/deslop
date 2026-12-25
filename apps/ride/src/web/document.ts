import {Array, Effect, Option, Record, String, pipe} from 'effect'

import type {Plugin} from 'vite-plus'

const plugins = [
	{
		name: 'ride-document',
		// The clay everybody sees first, fetched alongside the script: it is larger than everything else together. The first giant waits for it, or both come later.
		transformIndexHtml: (_html, context) =>
			pipe(
				Record.keys({...context.bundle}),
				Array.filter(name => pipe(name, String.match(/(?:rider|scenery)[^/]*\.bin$/u), Option.isSome)),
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
		<meta name="color-scheme" content="only light" />
		<meta name="theme-color" content="#4073d9" />
		<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
		<title>Ride</title>
		<link rel="icon" href="/src/icon.svg" />
		<link rel="stylesheet" href="/src/menu/view.css" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="manifest" href="/manifest.webmanifest" />
	</head>
	<body class="demo">
		<canvas></canvas>
		<div id="thumb"></div>
		<div id="root"></div>
		<a id="sorry" href="/">The ride did not start here.<br />Tap to try again.</a>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`),
	plugins
}
