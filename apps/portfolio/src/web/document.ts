import {Effect, Schema, String} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {drawPublicWeb} from '@deslop/components/web/page'

import {Commit, CommitApp, Commits} from '#commits/shared.ts'
import {CvDocument} from '#cv/view.ts'
import {ProfilePage} from '#presence/view.ts'
import {CV_HEAD, PROFILE_HEAD} from '#profile/head.ts'

const NIGHT = '#0d0c0c'

function page(head: string, body: string) {
	return `<!doctype html>
<html lang="en">
	<head>
		<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
		<meta name="apple-mobile-web-app-capable" content="yes" />
		<meta charset="UTF-8" />
		<meta name="color-scheme" content="light dark" />
		<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
		<meta name="theme-color" content="${NIGHT}" media="(prefers-color-scheme: dark)" />
		<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
		<link rel="icon" href="/src/icon.svg" />
		<link rel="preload" as="font" type="font/woff2" href="../../packages/components/src/web/fonts/geist-latin-wght-normal.woff2" crossorigin />
		<link rel="preload" as="font" type="font/woff2" href="../../packages/components/src/web/fonts/geist-mono-latin-wght-normal.woff2" crossorigin />
		<link rel="stylesheet" href="@deslop/components/web/tokens.css" />
		<link rel="stylesheet" href="@deslop/components/web/fonts.css" />
		<link rel="stylesheet" href="@deslop/components/web/icon.css" />
		<link rel="stylesheet" href="/src/profile/view.css" />
		<link rel="stylesheet" href="/src/cv/view.css" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
		<link rel="manifest" href="/manifest.webmanifest" />
		${head}
	</head>
	<body>
		${body}
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`
}
export const document = {
	color: NIGHT,
	// A release builds from the whole history, so each app's newest commit to its code is the one GitHub shows.
	html: Effect.gen(function* () {
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const commits = yield* Effect.forEach(
			CommitApp.literals,
			app =>
				Effect.flatMap(
					spawner.string(
						ChildProcess.make('git', ['log', '-1', '--format=%cI', '--', `../${String.toLowerCase(app)}/src`], {
							forceKillAfter: '5 seconds'
						})
					),
					at => Schema.decodeEffect(Commit)({app, at: String.trim(at)})
				),
			{concurrency: CommitApp.literals.length}
		)
		// The page takes the shared tokens, fonts and symbols under its own sheets, never the house shell's controls.
		const profile = yield* drawPublicWeb(elements => ProfilePage(elements, commits))
		const cv = yield* drawPublicWeb(CvDocument)

		return {
			'cv.html': page(CV_HEAD, `<div class="portfolio-shell">${cv.html}</div>`),
			'index.html': page(
				PROFILE_HEAD,
				`<div id="root" class="portfolio-shell">${profile.html}</div>
<script type="application/json" id="portfolio-state">${profile.state}</script>
<script type="application/json" id="portfolio-commits">${yield* Schema.encodeEffect(Commits)(commits)}</script>`
			)
		}
	}),
	plugins: []
}
