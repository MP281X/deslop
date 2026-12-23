import {Effect} from 'effect'

import type {Plugin} from 'vite-plus'

import {drawPoster} from '@deslop/components/web/purcit'

import {FestivalPage} from '#festival/view.ts'

const page = Effect.map(
	drawPoster(FestivalPage),
	poster => `<!doctype html>
<html lang="it">
	<head>
		<meta charset="UTF-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
		<meta name="theme-color" content="#fff0d6" />
		<title>El Purcît in Ostarie</title>
		<meta name="description" content="El Purcît in Ostarie, la sagra di San Biagio a Martignacco, in provincia di Udine. Mappa del paese e aggiornamenti sulla festa." />
		<link rel="icon" href="/src/web/icon.svg" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="stylesheet" href="@deslop/components/web/purcit.css" />
	</head>
	<body>${poster}</body>
</html>
`
)

// The whole page in place of the build's frame, whose script it leaves out.
export const profilePlugins = [
	{
		config: () => ({publicDir: 'src/web/public'}),
		name: 'festival-document',
		// oxlint-disable-next-line eslint/no-restricted-properties -- Vite awaits the page outside the build's own Effect
		transformIndexHtml: {handler: () => Effect.runPromise(page), order: 'pre'}
	}
] satisfies Plugin[]
