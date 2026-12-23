import {Array, Effect, FileSystem, Option, Order, Path, Predicate, Schema, Struct, pipe} from 'effect'

export const APP_CATALOG = 'packages/components/src/shared/apps.gen.ts'

export type Port = typeof Port.Type
export const Port = Schema.Int.check(Schema.isBetween({maximum: 65_535, minimum: 1024}))

export type AppManifest = typeof AppManifest.Type
export const AppManifest = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Struct({
			iphone: Schema.OptionFromOptionalKey(Schema.Struct({signIn: Schema.OptionFromOptionalKey(Schema.Boolean)})),
			port: Port,
			title: Schema.String
		}),
		name: Schema.String
	})
)

// An app folder without a manifest holds nothing but leftovers; a manifest that does not decode, or names another app, fails.
const appManifest = Effect.fnUntraced(function* (apps: string, app: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const file = path.join(apps, app, 'package.json')
	const content = yield* fs.readFileString(file).pipe(
		Effect.asSome,
		Effect.catchTag('PlatformError', cause => {
			if (Predicate.isTagged(cause.reason, 'NotFound')) return Effect.succeedNone
			return Effect.fail(cause)
		})
	)
	if (Option.isNone(content)) return Option.none()
	const manifest = yield* Effect.mapError(
		Schema.decodeEffect(AppManifest)(content.value),
		cause => `${file}: ${cause.message}`
	)
	if (manifest.name !== `@deslop/${app}`) {
		return yield* Effect.fail(`${file}: name it @deslop/${app}, after its folder.`)
	}
	return Option.some({
		app,
		port: manifest.config.port,
		signIn: pipe(manifest.config.iphone, Option.flatMap(Struct.get('signIn')), Option.contains(true)),
		title: manifest.config.title,
		web: yield* fs.exists(path.join(apps, app, 'src/web'))
	})
})

// Every top-level apps/*/package.json, in name order.
export const appManifests = Effect.fn('AppCatalog.appManifests')(function* (root: string) {
	const apps = (yield* Path.Path).join(root, 'apps')
	return Array.getSomes(
		yield* pipe(
			yield* (yield* FileSystem.FileSystem).readDirectory(apps),
			Array.sort(Order.String),
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The generated catalog must include every app. One unreadable manifest invalidates the entire catalog.
			Effect.forEach(app => appManifest(apps, app), {concurrency: 'unbounded'})
		)
	)
})

function tuple(names: readonly string[]) {
	return `[${pipe(
		names,
		Array.map(name => `'${name}'`),
		Array.join(', ')
	)}] as const`
}

// The catalog's text, from the app manifests.
export const appCatalog = Effect.fn('AppCatalog.appCatalog')(function* (root: string) {
	const entries = yield* appManifests(root)
	return `// Written from apps/*/package.json by tools/create/src/app-catalog.ts; \`vp create app\` and \`deslop-lint manifests --fix\` rewrite it.

// Every app: each has a server.
export const APP_NAMES = ${tuple(Array.map(entries, Struct.get('app')))}

// The apps with a web page: a \`src/web\` folder.
export const WEB_APPS = ${tuple(pipe(entries, Array.filter(Struct.get('web')), Array.map(Struct.get('app'))))}

// The apps whose iPhone app signs in through Gateway: \`config.iphone.signIn\` in their manifest.
export const SIGN_IN_APPS = ${tuple(pipe(entries, Array.filter(Struct.get('signIn')), Array.map(Struct.get('app'))))}

// Each app's name as a person reads it: \`config.title\` in its manifest.
export const APP_TITLES = {${pipe(
		entries,
		Array.map(entry => `'${entry.app}': '${entry.title}'`),
		Array.join(', ')
	)}} as const satisfies Record<(typeof APP_NAMES)[number], string>

// Each app's port: \`config.port\` in its manifest. On a host without a domain the apps share the host, one port each.
export const APP_PORTS = {${pipe(
		entries,
		Array.map(entry => `'${entry.app}': ${entry.port}`),
		Array.join(', ')
	)}} as const satisfies Record<(typeof APP_NAMES)[number], number>
`
})

export const writeAppCatalog = Effect.fn('AppCatalog.writeAppCatalog')(function* (root: string) {
	yield* (yield* FileSystem.FileSystem).writeFileString(
		(yield* Path.Path).join(root, APP_CATALOG),
		yield* appCatalog(root)
	)
})
