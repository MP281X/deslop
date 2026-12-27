import {Effect, Schema, String} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {Commit, CommitApp, Commits} from '#commits/shared.ts'
import {PROFILE_HEAD} from '#profile/head.ts'

const NIGHT = '#0d0c0c'

export const document = {
	color: NIGHT,
	// A release builds from the whole history, so each app's newest commit is the one GitHub shows.
	html: Effect.gen(function* () {
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
		const commits = yield* Effect.forEach(
			CommitApp.literals,
			app =>
				Effect.flatMap(
					spawner.string(
						ChildProcess.make('git', ['log', '-1', '--format=%cI', '--', `../${String.toLowerCase(app)}`], {
							forceKillAfter: '5 seconds'
						})
					),
					at => Schema.decodeEffect(Commit)({app, at: String.trim(at)})
				),
			{concurrency: CommitApp.literals.length}
		)
		// The page takes the shared tokens, fonts and symbols under its own sheets, never the house shell's controls.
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
		${PROFILE_HEAD}
	</head>
	<body>
		<div id="root" class="portfolio-shell"></div>
		<script type="application/json" id="portfolio-commits">${yield* Schema.encodeEffect(Commits)(commits)}</script>
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`
	}),
	plugins: []
}
