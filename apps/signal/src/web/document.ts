import {gunzipSync} from 'node:zlib'

import {Array, Effect, FileSystem, Path, String, Option, Record, Schema, Struct, Tuple} from 'effect'

import type {Plugin} from 'vite-plus'

import {readLagoon} from '#rules/lagoon.ts'
import {DISTRICT, FIELD, fieldKey, REALM} from '#rules/survey.ts'
import {courtsOf, EMPTY_PLANS, Plans, watchesOf} from '#rules/watershed.ts'
import {PIECES} from '#stage/drawing.ts'

const REST_PARTS = ['still', 'back', 'low', 'up'] as const
const DEFINE: {SIGNAL_PLANS: Plans} = {SIGNAL_PLANS: EMPTY_PLANS}

const inlineWebp = Effect.fnUntraced(function* (file: string, id: string, extraClass: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const bytes = yield* fs.readFile(path.resolve(import.meta.dirname, `../../art/${file}.webp`))
	return `<img id="${id}"${String.isNonEmpty(extraClass) ? ` class="${extraClass}"` : ''} alt="" src="data:image/webp;base64,${Buffer.from(bytes).toString('base64')}" />`
})

// Build the same plans as the server, once per client bundle. Its content hash covers both the seed
// and the generator. Beyond the starting districts the country surveys normally.
const plans = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const parcel = yield* fs.readFile('src/bin/lagoon.bin')
	const lagoon = yield* readLagoon(Uint8Array.from(gunzipSync(parcel)).buffer)
	const span = Array.range(-6, 5)
	const places = {
		...EMPTY_PLANS,
		courts: courtsOf(lagoon.country.map, (5 * REALM) / DISTRICT),
		towns: Record.fromEntries(
			Array.cartesianWith(span, span, (i, j) => {
				const town = lagoon.country.map.realm(i * REALM, j * REALM).value.town
				return Tuple.make(
					fieldKey(i, j).toString(),
					Array.map(Option.getOrUndefined(town)?.places ?? [], place => Array.map(place, Struct.get('options')))
				)
			})
		),
		watches: watchesOf(lagoon.country.map, (5 * REALM) / FIELD)
	} satisfies Plans
	lagoon.country.map.plans = places
	const exits = Record.fromEntries(
		Array.cartesianWith(span, span, (i, j) => Tuple.make(fieldKey(i, j).toString(), lagoon.country.map.exitsOf(i, j)))
	)
	lagoon.country.map.plans = {...places, exits}
	const result = {...lagoon.country.map.plans, drains: lagoon.country.map.drainsOf((5 * REALM) / DISTRICT)}
	// A cold crossing asks the lobby to validate the same destination.
	yield* fs.makeDirectory('dist', {recursive: true})
	yield* fs.writeFileString('dist/plans.json', yield* Schema.encodeEffect(Schema.fromJsonString(Plans))(result))
	return result
})

export const document = {
	html: Effect.gen(function* () {
		DEFINE.SIGNAL_PLANS = yield* plans
		const openingImgs = yield* Effect.forEach(
			PIECES,
			piece => inlineWebp(`opening-${piece.id}`, `part-${piece.id}`, ''),
			{concurrency: PIECES.length}
		)
		const restImgs = yield* Effect.forEach(
			REST_PARTS,
			part => inlineWebp(`rest-${part}`, part, part === 'still' ? '' : 'head'),
			{concurrency: REST_PARTS.length}
		)
		const bladeImg = yield* inlineWebp('rest-sword', 'blade', '')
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
			<div id="actor">${Array.join(openingImgs, '')}</div>
			<div id="brush" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div id="amount"></div></div>
			<div id="torn"></div>
			<div id="rest">${Array.join(restImgs, '')}<img id="ink" alt="" /><div id="full" role="status">World full. Waiting for a place…</div><div id="again" role="status">The world does not answer. Tap to try again.</div><div id="need">Needs iOS 26 or a newer browser</div><div id="sheath">${bladeImg}</div></div>
		</div>
		<a id="sorry" href="/">The world did not load here.<br />Tap to try again.</a>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`
	}),
	plugins: [
		{
			config() {
				return {define: DEFINE}
			},
			name: 'signal-plans'
		}
	] satisfies Plugin[]
}
