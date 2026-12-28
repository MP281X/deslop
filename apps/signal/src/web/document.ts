import {Array, Effect, FileSystem, Path, String} from 'effect'

import type {Plugin} from 'vite-plus'

const OPENING_PARTS = ['boots', 'belt', 'mantle', 'mask', 'hood', 'sword'] as const
const REST_PARTS = ['still', 'back', 'low', 'up'] as const

function inlineWebp(fs: FileSystem.FileSystem, path: Path.Path, file: string, id: string, extraClass = '') {
	return Effect.map(
		fs.readFile(path.resolve(import.meta.dirname, `../../art/${file}.webp`)),
		bytes =>
			`<img id="${id}"${String.isNonEmpty(extraClass) ? ` class="${extraClass}"` : ''} alt="" src="data:image/webp;base64,${Buffer.from(bytes).toString('base64')}" />`
	)
}

export const document = {
	html: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const openingImgs = yield* Effect.forEach(
			OPENING_PARTS,
			part => inlineWebp(fs, path, `opening-${part}`, `part-${part}`),
			{concurrency: OPENING_PARTS.length}
		)
		const restImgs = yield* Effect.forEach(
			REST_PARTS,
			part => inlineWebp(fs, path, `rest-${part}`, part, part === 'still' ? '' : 'head'),
			{concurrency: REST_PARTS.length}
		)
		const bladeImg = yield* inlineWebp(fs, path, 'rest-sword', 'blade')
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
		<button type="button" id="sources" popovertarget="credits" aria-label="Map credits">
			<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
		</button>
		<nav id="credits" popover aria-label="Map credits">
			<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
			<a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a>
			<a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>
			<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">Terrain Tiles, Mapzen</a>
		</nav>
		<div id="cover">
			<div id="backdrop"></div>
			<div id="actor">${Array.join(openingImgs, '')}</div>
			<div id="brush" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div id="amount"></div></div>
			<div id="torn"></div>
			<div id="rest">${Array.join(restImgs, '')}<img id="ink" alt="" /><div id="need">Needs iOS 26 or a newer browser</div><div id="sheath">${bladeImg}</div></div>
		</div>
		<a id="sorry" href="/">The world did not load here.<br />Tap to try again.</a>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`
	}),
	plugins: Array.empty<Plugin>()
}
