import {assert, it} from '@effect/vitest'

import {Effect, Schema} from 'effect'

import {Workspace, partFindings, sideEffectFindings} from './manifests.ts'

it.effect(
	'checks the setup, styles and executable exceptions in workspaces and templates',
	Effect.fnUntraced(function* () {
		const pure = yield* Schema.decodeEffect(Workspace)('{"sideEffects":false}')
		const components = yield* Schema.decodeEffect(Workspace)('{"sideEffects":["**/*.css","./src/native/app.ts"]}')
		assert.deepStrictEqual(sideEffectFindings('packages/components', components, []), [])
		assert.isNotEmpty(sideEffectFindings('packages/components', pure, []))
		assert.isNotEmpty(
			sideEffectFindings(
				'packages/components',
				yield* Schema.decodeEffect(Workspace)('{"sideEffects":["**/*.css"]}'),
				[]
			)
		)
		assert.deepStrictEqual(sideEffectFindings('packages/runtime', pure, []), [])
		assert.isNotEmpty(sideEffectFindings('packages/runtime', components, []))
		assert.deepStrictEqual(sideEffectFindings('tools/create/package/template', pure, []), [])
		assert.isNotEmpty(
			sideEffectFindings('tools/create/package/template', yield* Schema.decodeEffect(Workspace)('{}'), [])
		)
		const phone = yield* Schema.decodeEffect(Workspace)('{"sideEffects":["./src/iphone/main.ts"]}')
		assert.isNotEmpty(sideEffectFindings('apps/notes', phone, ['./src/iphone/main.ts', './src/server.ts']))
		// An app declares only the entry points of the parts it has.
		const bare = yield* Schema.decodeEffect(Workspace)('{"sideEffects":["./src/server.ts","./dist/server.js"]}')
		assert.deepStrictEqual(sideEffectFindings('apps/notes', bare, ['./src/server.ts']), [])
		assert.isNotEmpty(sideEffectFindings('apps/notes', bare, ['./src/server.ts', './src/web/main.ts']))
		assert.isNotEmpty(
			sideEffectFindings('tools/create/app/template', phone, ['./src/iphone/main.ts', './src/server.ts'])
		)
		assert.isNotEmpty(sideEffectFindings('tools/build', pure, []))
		assert.isNotEmpty(sideEffectFindings('tools/create', pure, []))
		assert.isNotEmpty(
			sideEffectFindings(
				'tools/lint',
				yield* Schema.decodeEffect(Workspace)('{"sideEffects":["./src/main.cli.ts"]}'),
				[]
			)
		)
	})
)

it.effect(
	'asks an app for what its parts need and for nothing of the parts it lacks',
	Effect.fnUntraced(function* () {
		const phone = yield* Schema.decodeEffect(Workspace)(
			'{"config":{"iphone":{}},"expo":{},"main":"src/iphone/main.ts","scripts":{"build":"deslop-server && deslop-iphone"}}'
		)
		const bare = yield* Schema.decodeEffect(Workspace)('{"config":{"port":5100},"scripts":{"build":"deslop-server"}}')
		assert.deepStrictEqual(partFindings('apps/notes', phone, {iphone: true, web: false}), [])
		assert.deepStrictEqual(partFindings('apps/notes', bare, {iphone: false, web: true}), [])
		assert.lengthOf(partFindings('apps/notes', phone, {iphone: false, web: true}), 4)
		assert.lengthOf(partFindings('apps/notes', bare, {iphone: true, web: true}), 3)
	})
)
