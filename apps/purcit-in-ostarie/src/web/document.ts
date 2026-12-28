import {Effect, Function, Schema} from 'effect'

import {Component} from 'effect/ui'

import {drawPublicWeb} from '@deslop/components/web/page'

import {FestivalPage} from '#festival/view.ts'

// Drawn whole as it is built: it names no script, so visitors receive none.
export const document = {
	html: Effect.map(
		drawPublicWeb(elements =>
			Component.withElements(elements)({message: Schema.Never, model: Schema.Null, name: 'Poster'}).make({
				init: Function.constNull,
				update: Function.constNull,
				view: FestivalPage
			})
		),
		poster => `<!doctype html>
<html lang="it">
	<head>
		<meta charset="UTF-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
		<meta name="color-scheme" content="only light" />
		<meta name="theme-color" content="#faf4ea" />
		<title>El Purcît in Ostarie</title>
		<meta name="description" content="24ª edizione di El Purcît in Ostarie, la festa di San Biagio a Martignacco, in provincia di Udine, dal 29 gennaio al 7 febbraio 2027. Il programma, il menù, la storia e come arrivare." />
		<link rel="icon" href="/src/icon.svg" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="stylesheet" href="/src/festival/view.css" />
	</head>
	<body>${poster.html}</body>
</html>
`
	),
	plugins: []
}
