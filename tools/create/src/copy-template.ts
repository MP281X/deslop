import {Array, Console, Effect, FileSystem, Function, Path, pipe} from 'effect'

import {CliError} from 'effect/cli'

export type Rewrite = (content: string, entry: string) => Effect.Effect<string, CliError.CliError>

const copyEntry = Effect.fnUntraced(function* (input: {
	directory: string
	entry: string
	rewrite: Rewrite
	root: string
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const from = path.join(input.directory, input.entry)
	const to = path.join(input.root, input.entry)
	if ((yield* fs.stat(from)).type === 'Directory') return
	yield* fs.makeDirectory(path.dirname(to), {recursive: true})
	if (path.extname(input.entry) === '.png') return yield* fs.copyFile(from, to)
	yield* fs.writeFileString(to, yield* input.rewrite(yield* fs.readFileString(from), input.entry))
})

export const copyTemplate = Effect.fn('CopyTemplate.copyTemplate')(function* (input: {
	from: string
	// Whether a file of the template is copied; every one by default.
	keep?: (entry: string) => boolean
	rewrite: Rewrite
	to: string
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	if (yield* fs.exists(input.to)) {
		return yield* CliError.UserError.make({cause: input.to, userMessage: `${input.to} already exists.`})
	}
	yield* Effect.scoped(
		Effect.gen(function* () {
			const root = path.join(
				// Vite+ finds written manifests under apps/. Stage outside it so it never formats a vanished directory.
				yield* fs.makeTempDirectoryScoped({
					directory: path.resolve(import.meta.dirname, '../../..'),
					prefix: '.scaffold-'
				}),
				path.basename(input.to)
			)
			yield* fs.makeDirectory(root)

			yield* pipe(
				yield* fs.readDirectory(input.from, {recursive: true}),
				Array.filter(input.keep ?? Function.constTrue),
				// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- A failed copy must abort before the temporary tree is renamed to the destination.
				Effect.forEach(entry => copyEntry({directory: input.from, entry, rewrite: input.rewrite, root}), {
					concurrency: 'unbounded'
				})
			)
			yield* fs.rename(root, input.to)
		})
	)
	yield* Console.log(`Created ${input.to}`)
})
