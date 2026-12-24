import {Array, Effect, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import type {Plugin} from 'vite-plus'

import {Commit, CommitApp, Commits} from '#commits/shared.ts'
import {ProfileScreen} from '#profile/shared.ts'

function escaped(text: string) {
	return pipe(
		text,
		String.replaceAll('&', '&amp;'),
		String.replaceAll('<', '&lt;'),
		String.replaceAll('>', '&gt;'),
		String.replaceAll('"', '&quot;')
	)
}

// What a page's head says of it, to a search engine and wherever its address is shared.
function headOf(page: {
	readonly path: string
	readonly shared: string
	readonly summary: string
	readonly title: string
}) {
	return `<title>${escaped(page.title)}</title>
		<meta name="author" content="${escaped(ProfileScreen.name)}" />
		<meta name="description" content="${escaped(page.summary)}" />
		<meta property="og:type" content="profile" />
		<meta property="og:title" content="${escaped(page.shared)}" />
		<meta property="og:description" content="${escaped(page.summary)}" />
		<meta property="og:url" content="https://${ProfileScreen.profile.portfolio}${page.path}" />`
}

const PROFILE_HEAD = headOf({
	path: '/',
	shared: ProfileScreen.name,
	summary: `${ProfileScreen.profile.title}. ${ProfileScreen.summary}`,
	title: ProfileScreen.documentTitle
})
const CV_HEAD = headOf({
	path: ProfileScreen.cvPath,
	shared: ProfileScreen.cvTitle,
	summary: `${ProfileScreen.cvTitle}: ${ProfileScreen.profile.title}. ${ProfileScreen.summary}`,
	title: ProfileScreen.cvTitle
})

const plugins = [
	{
		// Vite builds one HTML entry: the CV route gets a copy whose head names the CV.
		generateBundle: {
			handler(_options, bundle) {
				const index = bundle['index.html']
				if (index?.type !== 'asset' || !Predicate.isString(index.source)) return
				this.emitFile({fileName: 'cv.html', source: String.replace(index.source, PROFILE_HEAD, CV_HEAD), type: 'asset'})
			},
			order: 'post'
		},
		name: 'portfolio-document',
		// The Latin faces the page draws in, fetched alongside the script so the first drawing already has them.
		transformIndexHtml: (_html, context) =>
			pipe(
				Record.keys({...context.bundle}),
				Array.filter(name =>
					Option.isSome(String.match(name, /^assets\/geist(?:-mono)?-latin-wght-normal-[\w-]+\.woff2$/u))
				),
				Array.map(name => ({
					attrs: {as: 'font', crossorigin: '', href: `/${name}`, rel: 'preload', type: 'font/woff2'},
					injectTo: 'head' as const,
					tag: 'link'
				}))
			)
	}
] satisfies Plugin[]

export const document = {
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
		<meta name="theme-color" content="#0d0c0c" media="(prefers-color-scheme: dark)" />
		<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
		<link rel="icon" href="/src/icon.svg" />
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
	plugins
}
