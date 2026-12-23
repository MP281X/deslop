import {Effect} from 'effect'

import {drawPoster} from '@deslop/components/web/purcit'

import {FestivalPage} from '#festival/view.ts'

// Drawn whole as it is built: it names no script, so visitors receive none.
export const document = {
	html: Effect.map(
		drawPoster(FestivalPage),
		poster => `<!doctype html>
<html lang="it">
	<head>
		<meta charset="UTF-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
		<meta name="theme-color" content="#fff0d6" />
		<title>El Purcît in Ostarie</title>
		<meta name="description" content="El Purcît in Ostarie, la sagra di San Biagio a Martignacco, in provincia di Udine. Mappa del paese e aggiornamenti sulla festa." />
		<link rel="icon" href="/src/icon.svg" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="stylesheet" href="@deslop/components/web/purcit.css" />
	</head>
	<body>${poster}</body>
</html>
`
	),
	plugins: []
}
