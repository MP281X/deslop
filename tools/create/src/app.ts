import {Array, Effect, FileSystem, Number, Option, Path, Predicate, Schema, String, flow} from 'effect'

import {CliError} from 'effect/cli'

import {copyTemplate} from './copy-template.ts'

type Port = typeof Port.Type
const Port = Schema.Int.check(Schema.isBetween({maximum: 65_535, minimum: 1024}))

type AppPackage = typeof AppPackage.Type
const AppPackage = Schema.Struct({config: Schema.Struct({port: Port})})

export const createApp = Effect.fn('Create.createApp')(function* (input: {readonly name: string}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const apps = path.resolve(import.meta.dirname, '../../../apps')
	const root = path.join(apps, input.name)
	// Each app listens on its own default port, so any two run side by side: the next after the highest taken.
	const ports = yield* Effect.forEach(
		yield* fs.readDirectory(apps),
		app =>
			fs.readFileString(path.join(apps, app, 'package.json')).pipe(
				Effect.flatMap(content =>
					Effect.mapError(Schema.decodeEffect(Schema.fromJsonString(AppPackage))(content), cause =>
						CliError.UserError.make({
							cause,
							userMessage: `${path.join(apps, app, 'package.json')} needs config.port, an integer from 1024 to 65535.`
						})
					)
				),
				Effect.map(found => Option.some(found.config.port)),
				Effect.catchTag('PlatformError', cause => {
					if (Predicate.isTagged(cause.reason, 'NotFound')) return Effect.succeedNone
					return Effect.fail(cause)
				})
			),
		{concurrency: 'unbounded'}
	)
	const port = yield* Effect.mapError(
		Schema.decodeEffect(Port)(Array.max([5100, ...Array.getSomes(ports)], Number.Order) + 1),
		cause => CliError.UserError.make({cause, userMessage: 'No default port is left above the highest an app takes.'})
	)
	yield* copyTemplate({
		from: [path.join(import.meta.dirname, '../app/template')],
		rewrite: flow(
			// Bundle identifier segments start with a letter.
			String.replaceAll('templateBundleSlug', String.replaceAll(input.name, '-', '.x')),
			String.replaceAll('template-app', input.name),
			String.replaceAll('"port": 5100', `"port": ${port}`)
		),
		to: root
	})
})
