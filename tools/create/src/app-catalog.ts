import {Array, Effect, FileSystem, Option, Order, Path, Predicate, Schema, Struct, pipe} from 'effect'

export const APP_CATALOG = 'packages/components/src/shared/apps.gen.ts'

export const Port = Schema.Int.check(Schema.isBetween({maximum: 65_535, minimum: 1024}))

export const AppManifest = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Struct({port: Port, title: Schema.String}),
		name: Schema.String,
		private: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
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
	const iphone = yield* fs.exists(path.join(apps, app, 'src/iphone'))
	return Option.some({app, iphone, port: manifest.config.port, private: manifest.private, title: manifest.config.title})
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
	const entries = Array.filter(yield* appManifests(root), entry => !entry.private)
	// Only a newly generated app still using the template's actual artwork gets its two renditions.
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const template = yield* fs.readFileString(path.join(root, 'tools/create/app/template/src/icon.svg'))
	const starters = yield* Effect.filter(entries, entry =>
		Effect.map(fs.readFileString(path.join(root, 'apps', entry.app, 'src/icon.svg')), svg => svg === template)
	)
	function defaults(value: string) {
		return pipe(
			starters,
			Array.map(entry => `'${entry.app}': ${value}`),
			Array.join(', ')
		)
	}
	return `// Written from apps/*/package.json by tools/create/src/app-catalog.ts; \`vp create app\` and \`deslop-lint manifests --fix\` rewrite it.

// Every app: each has a server.
export const APP_NAMES = ${tuple(Array.map(entries, Struct.get('app')))}
export type AppName = (typeof APP_NAMES)[number]

// The apps with an iPhone app, which signs in through Gateway: a \`src/iphone\` folder.
export const SIGN_IN_APPS = ${tuple(pipe(entries, Array.filter(Struct.get('iphone')), Array.map(Struct.get('app'))))}

// Each app's name as a person reads it: \`config.title\` in its manifest.
export const APP_TITLES = {${pipe(
		entries,
		Array.map(entry => `'${entry.app}': '${entry.title}'`),
		Array.join(', ')
	)}} as const satisfies Record<AppName, string>

// The starter art goes away as soon as the app gets its own icon.
export const STARTER_ICONS = {${defaults("'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAACX0lEQVR4Aeyar0pEQRTGD5ss+wIWo8kk2MSkoEXfQZsgWMSiQYtYBMGm76BFQZPYBJPJaPEZbMoXPrgsMzt7Z87Mnd17hB9nd/6cmf3O52HROxgOh399ZiA9/zEBem4AMQeYA3qugP0K1G6Aj90FIVubGwI072wO0FRzGnMlO+DtZk5ISICV4wcBoXW0POLJz6KQx6dnAaH9beaTBWhzWI1rkwVY3f8V4vqAS7fXQt4vtgW41mEMFQd4XYpkAUpdNNc5vRNgVMgsAqDRkc+9AyGjh+M9LE/wHrDpIaLpEcxpk0UA7UvmzGcCaKp7evgiAJ2euPLT8oiu+ZJj5gBNtc+u1gX4cqLiwDePpgfY9BB9a7XGzQFaSk5rnuwOgOVJjSJlF6DGD928kwnQVEPrNS2PGMqJrk/Q9UFoj+a8OUBTTVQcaObMncsckFvhrvOHzk92ACxPQoe55s/nv4Qwjy/ifwLAlSd2LFmA2INr2WcCpFZi+e5b2tLmTH5HQMR3BNBmf2itOSCkkOY8m1soJ6pNUHES2hczbw6IUW2W9lTlgFK2bxawKgGaFyv12gTIrTQ7P6LrLNoeMWe3d52NMXMAVCgNqk1YdUTXPV53LoW45lPHzAGpCta2v+19sjgADY80LzSp7fnQFeLa/ZGQZi6t11kE0LpciTwmQG6VaXtEdHrgOxOWB3zqDNG3VmvcHKClJPKw8aHaBBUnWDMOVBz41vDBK998zLg5IEa1Wdqj6gD+cZSWR9QUa9yDV7HnqAoQe4ku95kAXapfw9nmgBqq0OUdzAFdqq9xdmqOfwAAAP//uci37gAAAAZJREFUAwCY5mcQVPLjMwAAAABJRU5ErkJggg=='")}} as const
export const STARTER_MARKS = {${defaults("'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAABjElEQVR4AeyWPUoEQRCFZ7yDiQfQxECMxFCPILiRgqGZiZFooBiZmBkKGq3gETQUIzEw0QOYeIiWTyioLcep6t6WhWUXHj3VP/W+KmZ3e66Z8GcGMH0d+DhYToPtrR9FXi+3A68388km2jx/TMjOY378udQM7+5bZNe7Yheg61DNORdgZfer1Ybrw+v0cLTRIpmnciRxzugC6GS0/WmwNwKkjaX9+oz3HAK4OHlOSFdNYm1OXKIQQEni6JkQwOHpWoskKZUjiWk9ir75co4xBMBGkTaWuXHGLIAuc6m8pHrAswA4UFshACpHtc3J5wJ4xmcL7w17tKr+FyxevrV/iQqsct8JtwPWoHZcBCDttjBSvZ3vi4sAbEKMUclXMRuA6jWAGJeYkycbgEM1NRaAVK+BXnauft2g9Lp9zgKQ9mOMbNu5vq3e7o/cF6yhjbMAOCzG2hxjZG9P7PeUDeAlzF0PAdB6JNVbEypHMs/VDUncN4YA5KdYt70vKVc31LdH1kIAsvk/xukH8Lr2DQAA//9atPeRAAAABklEQVQDAPhmv0HbbCHFAAAAAElFTkSuQmCC'")}} as const
export const STARTER_TINTS = {${defaults("{dark: '#ff9a5c', light: '#a84810'}")}} as const
`
})

export const writeAppCatalog = Effect.fn('AppCatalog.writeAppCatalog')(function* (root: string) {
	yield* (yield* FileSystem.FileSystem).writeFileString(
		(yield* Path.Path).join(root, APP_CATALOG),
		yield* appCatalog(root)
	)
})
