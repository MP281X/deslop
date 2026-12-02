import {Array, Boolean, Effect, FileSystem, Function, Option, Path, Schema, String, pipe} from 'effect'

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
	document: Schema.optional(Schema.Literal('profile')),
	heap: Schema.optional(Schema.Int),
	icon: Schema.String,
	preload: Schema.optional(Schema.Array(Schema.Literals(['account', 'runtime']))),
	startup: Schema.optional(
		Schema.Struct({
			busy: Schema.optional(Schema.Literal(true)),
			detail: Schema.optional(Schema.Literals(['app', 'chapter', 'flight', 'note', 'person', 'trace'])),
			label: Schema.String
		})
	),
	styles: Schema.optional(
		Schema.Array(Schema.Literals(['article', 'boarding-pass', 'book-reader', 'key-list', 'waterfall']))
	),
	title: Schema.String,
	tools: Schema.optional(Schema.Array(Schema.String)),
	viewport: Schema.optional(Schema.Literal('stash'))
})

type Manifest = typeof Manifest.Type
const Manifest = Schema.fromJsonString(Schema.Struct({config: Schema.Struct({web: Web})}))
const webOptions = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	return (yield* Schema.decodeEffect(Manifest)(yield* fs.readFileString('package.json'))).config.web
})

function escaped(value: string) {
	return pipe(value, String.replaceAll('&', '&amp;'), String.replaceAll('<', '&lt;'), String.replaceAll('"', '&quot;'))
}

function houseHead(web: Web) {
	const viewport = Boolean.match(web.viewport === 'stash', {
		onFalse: Function.constant(
			'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content'
		),
		onTrue: Function.constant('width=device-width, initial-scale=1, viewport-fit=cover')
	})
	return [
		'<meta charset="UTF-8" />',
		`<meta name="viewport" content="${viewport}" />`,
		...ICON_LINKS,
		...Array.map(web.preload ?? [], name => `<link rel="preload" href="/api/${name}" as="fetch" crossorigin />`),
		...Array.map(
			['startup', ...(web.styles ?? [])],
			name => `<link rel="stylesheet" href="../../packages/components/src/web/${name}.css" />`
		),
		`<title>${escaped(web.title)}</title>`
	]
}

function startupMarkup(startup: Web['startup']) {
	if (startup === undefined) return ''
	const busy = Boolean.match(startup.busy === true, {
		onFalse: Function.constant(''),
		onTrue: Function.constant(' aria-busy="true"')
	})
	const list = `
		<div class="design-startup" role="status" aria-label="${escaped(startup.label)}"${busy}>
			<div class="design-start-list" aria-hidden="true"></div>`
	const detail = Option.match(Option.fromUndefinedOr(startup.detail), {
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

function documentSource(web: Web) {
	const frame = Boolean.match(web.document === 'profile', {
		onFalse: () => ({
			head: houseHead(web),
			html: Boolean.match(web.startup === undefined, {
				onFalse: Function.constant('<html data-design="house" data-design-first-load="waiting" lang="en">'),
				onTrue: Function.constant('<html data-design="house" lang="en">')
			}),
			root: '<div id="root"></div>'
		}),
		onTrue: () => ({
			head: PROFILE_HEAD,
			html: '<html lang="en">',
			root: '<div id="root" class="portfolio-shell"></div>'
		})
	})
	return `<!doctype html>
${frame.html}
	<head>
		${Array.join(frame.head, '\n\t\t')}
	</head>
	<body>
		${frame.root}${startupMarkup(web.startup)}
		<script type="module" src="/src/web/main.ts"></script>
	</body>
</html>
`
}

function viteSource(web: Web) {
	const heap = web.heap ?? 512
	if (web.document !== 'profile') {
		return `import {appBuild} from '@deslop/build/vite'

export default appBuild(${heap})
`
	}
	return `import {appBuild} from '@deslop/build/vite'

import {profilePlugins} from './src/profile/document.ts'

const base = appBuild(${heap})
export default {...base, plugins: [...base.plugins, ...profilePlugins]}
`
}

export const configureWeb = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const web = yield* webOptions
	yield* fs.makeDirectory('public', {recursive: true})
	yield* fs.copyFile(web.icon, 'public/apple-touch-icon.png')
	if (web.document === 'profile') {
		yield* fs.copyFile('src/profile/phosphor-license.txt', 'public/phosphor-license.txt')
	}
	yield* fs.writeFileString('vite.config.ts', viteSource(web))
	yield* fs.writeFileString('index.html', documentSource(web))
	yield* fs.writeFileString(
		'tsconfig.json',
		Boolean.match(web.document === 'profile', {
			onFalse: Function.constant(
				'{\n\t"extends": "@deslop/coding-standards/tsconfig.json",\n\t"include": ["**/*", "../../packages/runtime/src/iphone/react-native.d.ts"]\n}\n'
			),
			onTrue: Function.constant('{"extends": "@deslop/coding-standards/tsconfig.json"}\n')
		})
	)
})

export const publishTools = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const web = yield* webOptions
	if (web.tools === undefined) return
	yield* fs.makeDirectory('bin', {recursive: true})
	for (const source of web.tools) {
		yield* fs.copyFile(source, path.join('bin', path.basename(source)))
	}
})
