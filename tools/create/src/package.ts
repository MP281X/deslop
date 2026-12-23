import {Effect, Path, String, pipe} from 'effect'

import {copyTemplate} from './copy-template.ts'

export const createPackage = Effect.fn('Package.createPackage')(function* (input: {readonly name: string}) {
	const path = yield* Path.Path
	yield* copyTemplate({
		from: path.join(import.meta.dirname, '../package/template'),
		rewrite: content =>
			Effect.succeed(
				pipe(
					content,
					String.replaceAll('template-package', input.name),
					String.replaceAll('TemplatePackage', String.pascalCase(input.name))
				)
			),
		to: path.resolve(import.meta.dirname, '../../../packages', input.name)
	})
})
