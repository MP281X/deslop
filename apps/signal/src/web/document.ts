import {Array, Effect, FileSystem, Path} from 'effect'

import type {Plugin} from 'vite-plus'

const OPENING_PARTS = ['boots', 'belt', 'mantle', 'mask', 'hood', 'sword', 'gauntlets'] as const

export const document = {
	html: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		// oxlint-disable-next-line repository/allow-zoom -- A game under two thumbs: a pinch in a fight is never meant, and the owner asked for no zoom of any kind.
		return `<!doctype html>
<html lang="en">
	<head>
		<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
		<meta name="apple-mobile-web-app-capable" content="yes" />
		<meta charset="UTF-8" />
		<meta name="color-scheme" content="only dark" />
		<meta name="theme-color" content="#0d0e10" />
		<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
		<title>Signal</title>
		<link rel="icon" href="/src/icon.svg" />
		<link rel="stylesheet" href="/src/menu/view.css" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="manifest" href="/manifest.webmanifest" />
	</head>
	<body>
		<div id="screen"></div>
		<div id="cover">
			<div id="backdrop"></div>
			<div id="actor">${Array.join(
				yield* Effect.forEach(
					OPENING_PARTS,
					part =>
						Effect.map(
							fs.readFile(path.resolve(import.meta.dirname, `../../art/opening-${part}.webp`)),
							bytes =>
								`<img id="part-${part}" alt="" src="data:image/webp;base64,${Buffer.from(bytes).toString('base64')}" />`
						),
					{concurrency: OPENING_PARTS.length}
				),
				''
			)}</div>
			<div id="brush" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div id="amount"></div></div>
			<div id="problem" role="alert"><strong></strong><span></span></div>
		</div>
		<a id="sorry" href="/">The world did not load here.<br />Tap to try again.</a>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`
	}),
	plugins: Array.empty<Plugin>()
}
