import {Array, Effect, FileSystem, Function, Option, Schema, String, pipe} from 'effect'

const ICON_LINKS = [
	'<link rel="icon" href="/src/web/icon.svg" />',
	'<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
	'<link rel="manifest" href="/manifest.webmanifest" />'
]

const DETAILS = {
	app: "query.has('app') && query.get('pane') !== 'apps'",
	chapter: "query.has('chapter')",
	flight: `query.get('pane') === 'detail' || (query.get('pane') !== 'list' && /^\\/(day|flight)\\//.test(location.pathname))`,
	note: "query.get('pane') === 'detail' || (!query.has('pane') && query.has('note'))",
	person: "query.get('pane') === 'detail' || (!query.has('pane') && query.has('person'))",
	trace: "['pane', 'operation', 'trace', 'span'].some(key => query.has(key))"
}

const PROFILE_HEAD = [
	'<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />',
	'<meta name="apple-mobile-web-app-capable" content="yes" />',
	'<meta charset="UTF-8" />',
	'<meta name="color-scheme" content="light dark" />',
	'<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />',
	'<meta name="theme-color" content="#0d0c0c" media="(prefers-color-scheme: dark)" />',
	'<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
	...ICON_LINKS,
	`<script>
			if (!/^\\/cv\\/?$/u.test(location.pathname)) {
		document.head.append(
			Object.assign(document.createElement('link'), {
				as: 'fetch',
				crossOrigin: 'anonymous',
				href: '/api/runtime',
				rel: 'preload'
			})
		)
			}
		</script>`
]

type Web = typeof Web.Type
const Web = Schema.Struct({
	document: Schema.OptionFromOptional(Schema.Literal('profile')),
	heap: Schema.OptionFromOptional(Schema.Int),
	icon: Schema.String,
	preload: Schema.OptionFromOptional(Schema.Array(Schema.Literals(['account', 'runtime']))),
	startup: Schema.OptionFromOptional(
		Schema.Struct({
			busy: Schema.OptionFromOptional(Schema.Literal(true)),
			detail: Schema.OptionFromOptional(Schema.Literals(['app', 'chapter', 'flight', 'note', 'person', 'trace'])),
			label: Schema.String
		})
	),
	styles: Schema.OptionFromOptional(
		Schema.Array(Schema.Literals(['article', 'boarding-pass', 'book-reader', 'waterfall']))
	),
	title: Schema.String,
	tools: Schema.OptionFromOptional(Schema.Array(Schema.String)),
	viewport: Schema.OptionFromOptional(Schema.Literal('stash'))
})

export type WebManifest = typeof WebManifest.Type
export const WebManifest = Schema.Struct({config: Schema.Struct({web: Web})})
const webOptions = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	return (yield* Schema.decodeEffect(Schema.fromJsonString(WebManifest))(yield* fs.readFileString('package.json')))
		.config.web
})

function escaped(value: string) {
	return pipe(value, String.replaceAll('&', '&amp;'), String.replaceAll('<', '&lt;'), String.replaceAll('"', '&quot;'))
}

function houseHead(web: Web) {
	const viewport = Option.contains(web.viewport, 'stash')
		? 'width=device-width, initial-scale=1, viewport-fit=cover'
		: 'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content'
	return [
		'<meta charset="UTF-8" />',
		`<meta name="viewport" content="${viewport}" />`,
		...ICON_LINKS,
		...pipe(
			web.preload,
			Option.getOrElse(Array.empty),
			Array.map(name => `<link rel="preload" href="/api/${name}" as="fetch" crossorigin />`)
		),
		...Array.map(
			['startup', ...Option.getOrElse(web.styles, Array.empty)],
			name => `<link rel="stylesheet" href="../../packages/components/src/web/${name}.css" />`
		),
		`<title>${escaped(web.title)}</title>`
	]
}

function startupMarkup(startup: Option.Option.Value<Web['startup']>) {
	const busy = Option.contains(startup.busy, true) ? ' aria-busy="true"' : ''
	const list = `
		<div class="design-startup" role="status" aria-label="${escaped(startup.label)}"${busy}>
			<div class="design-start-list" aria-hidden="true"></div>`
	const detail = Option.match(startup.detail, {
		onNone: () => ({markup: '', route: ''}),
		onSome: mode => ({
			markup: `
			<div class="design-start-detail" aria-hidden="true"></div>`,
			route: `
			const query = new URLSearchParams(location.search)
			document.querySelector('.design-startup').toggleAttribute('data-detail', ${DETAILS[mode]})`
		})
	})
	return `${list}${detail.markup}
		</div>
		<script>
			function revealFirstLoad() {
				const page = document.documentElement
				if (page.getAttribute('data-design-first-load') === 'waiting') {
					page.setAttribute('data-design-first-load', 'shown')
				}
			}
			setTimeout(revealFirstLoad, Math.max(0, Math.ceil(300 - performance.now())))${detail.route}
		</script>`
}

function frameOf(web: Web) {
	if (Option.contains(web.document, 'profile')) {
		return {head: PROFILE_HEAD, html: '<html lang="en">', root: '<div id="root" class="portfolio-shell"></div>'}
	}
	const html = Option.isNone(web.startup)
		? '<html data-design="house" lang="en">'
		: '<html data-design="house" data-design-first-load="waiting" lang="en">'
	return {head: houseHead(web), html, root: '<div id="root"></div>'}
}

function documentSource(web: Web) {
	const frame = frameOf(web)
	return `<!doctype html>
${frame.html}
	<head>
		${Array.join(frame.head, '\n\t\t')}
	</head>
	<body>
		${frame.root}${Option.match(web.startup, {onNone: Function.constant(''), onSome: startupMarkup})}
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`
}

// The config holds nothing read from the manifest: `appBuild` reads it whole at load, so a later change to either never leaves a written config stale.
export function viteSource(document: Option.Option<'profile'>) {
	if (!Option.contains(document, 'profile')) {
		return `import {appBuild} from '@deslop/build/vite'

import manifest from './package.json' with {type: 'json'}

export default appBuild(manifest)
`
	}
	return `import {appBuild} from '@deslop/build/vite'

import manifest from './package.json' with {type: 'json'}
import {profilePlugins} from './src/profile/document.ts'

export default appBuild(manifest, profilePlugins)
`
}

export const configureWeb = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const web = yield* webOptions
	yield* fs.makeDirectory('public', {recursive: true})
	yield* fs.copyFile(web.icon, 'public/apple-touch-icon.png')
	if (Option.contains(web.document, 'profile')) {
		yield* fs.copyFile('src/profile/phosphor-license.txt', 'public/phosphor-license.txt')
	}
	yield* fs.writeFileString('vite.config.ts', viteSource(web.document))
	yield* fs.writeFileString('index.html', documentSource(web))
	yield* fs.writeFileString(
		'tsconfig.json',
		Option.contains(web.document, 'profile')
			? '{"extends": "@deslop/lint/tsconfig.json"}\n'
			: '{\n\t"extends": "@deslop/lint/tsconfig.json",\n\t"include": ["**/*", "../../packages/runtime/src/iphone/react-native.d.ts"]\n}\n'
	)
})
