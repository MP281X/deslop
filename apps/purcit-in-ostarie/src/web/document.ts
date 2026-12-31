import {Effect, Function, Schema} from 'effect'

import {Component} from 'effect/ui'

import {drawPublicWeb} from '@deslop/components/web/page'

import {FestivalPage} from '#festival/view.ts'

// Drawn whole as it is built. The reader only keeps place on a fold and lets Escape close the menu.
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
		<title>El Purcît in Ostarie — Martignacco</title>
		<meta name="description" content="El Purcît in Ostarie, 24ª edizione: la festa di San Biagio a Martignacco (Udine), dal 29 gennaio al 7 febbraio 2027. Programma, menù, storia, foto e come arrivare." />
		<meta name="illustration-author" content="Threecharlie" />
		<meta name="illustration-source" content="https://commons.wikimedia.org/wiki/File:Chiesa_di_Santa_Maria_Assunta_(Martignacco)_01.jpg" />
		<meta name="illustration-license" content="CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)" />
		<meta name="illustration-credit" content="festa.avif: illustrazione generata e modificata a partire dalla fotografia Chiesa di Santa Maria Assunta (Martignacco) 01 di Threecharlie, distribuita con licenza CC BY-SA 4.0." />
		<link rel="icon" href="/src/icon.svg" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="preload" as="image" href="/src/festival/icons.avif" />
		<link rel="preload" as="font" type="font/woff2" crossorigin href="/src/festival/cormorant-garamond.woff2" />
		<link rel="stylesheet" href="/src/festival/view.css" />
		<script type="module" src="/src/web/main.ts"></script>
	</head>
	<body>${poster.html}</body>
</html>
`
	),
	plugins: []
}
