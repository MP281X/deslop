import {Array, Effect, FileSystem, Option, Order, Path, Predicate, Schema, Struct, pipe} from 'effect'

export const APP_CATALOG = 'packages/components/src/shared/apps.gen.ts'

export type Port = typeof Port.Type
export const Port = Schema.Int.check(Schema.isBetween({maximum: 65_535, minimum: 1024}))

export type AppManifest = typeof AppManifest.Type
export const AppManifest = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Union([
			Schema.Struct({port: Port, service: Schema.Literal(true)}),
			Schema.Struct({
				iphone: Schema.Struct({signIn: Schema.OptionFromOptionalKey(Schema.Boolean)}),
				port: Port,
				web: Schema.Struct({title: Schema.String})
			})
		]),
		name: Schema.String
	})
)

// An app folder without a manifest holds nothing but leftovers; a manifest that does not decode, or names another app, fails.
const appManifest = Effect.fnUntraced(function* (apps: string, app: string) {
	const fs = yield* FileSystem.FileSystem
	const file = (yield* Path.Path).join(apps, app, 'package.json')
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
	if (Predicate.hasProperty(manifest.config, 'service')) {
		return Option.some({app, port: manifest.config.port, service: true, signIn: false, title: app})
	}
	return Option.some({
		app,
		port: manifest.config.port,
		service: false,
		signIn: Option.contains(manifest.config.iphone.signIn, true),
		title: manifest.config.web.title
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
	const services = yield* appManifests(root)
	const entries = Array.filter(services, entry => !entry.service)
	return `// Written from apps/*/package.json by tools/create/src/app-catalog.ts; \`vp create app\` and \`deslop-lint manifests --fix\` rewrite it.

// Service names include backends that emit telemetry without shipping a user interface.
export const SERVICE_NAMES = ${tuple(Array.map(services, Struct.get('app')))}

// Apps with a web client and an iPhone target.
export const APP_NAMES = ${tuple(Array.map(entries, Struct.get('app')))}

// The apps whose iPhone app signs in through Gateway: \`config.iphone.signIn\` in their manifest.
export const SIGN_IN_APPS = ${tuple(pipe(entries, Array.filter(Struct.get('signIn')), Array.map(Struct.get('app'))))}

// Each app's name as a person reads it: \`config.web.title\` in its manifest.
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
