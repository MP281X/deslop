import {Array, Effect, Option, Record, String, pipe} from 'effect'

import type {Plugin} from 'vite-plus'

const plugins = [
	{
		name: 'signal-document',
		// The first world comes with the page, not after its script.
		transformIndexHtml: (_html, context) =>
			pipe(
				Record.keys({...context.bundle}),
				Array.filter(name => pipe(name, String.match(/city[^/]*\.bin$/u), Option.isSome)),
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
		<meta name="theme-color" content="#15131a" />
		<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
		<title>Signal</title>
		<link rel="icon" href="/src/icon.svg" />
		<link rel="stylesheet" href="/src/menu/view.css" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="manifest" href="/manifest.webmanifest" />
	</head>
	<body>
		<!-- The knight's moves were obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. -->
		<div id="screen"></div>
		<div id="root"></div>
		<a id="sorry" href="/">The world did not load here.<br />Tap to try again.</a>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`),
	plugins
}
