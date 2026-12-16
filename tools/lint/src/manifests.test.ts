import {assert, it} from '@effect/vitest'

import {Effect, Schema} from 'effect'

import {Workspace, sideEffectFindings} from './manifests.ts'

it.effect(
	'checks the setup, styles and executable exceptions in workspaces and templates',
	Effect.fnUntraced(function* () {
		const pure = yield* Schema.decodeEffect(Workspace)('{"sideEffects":false}')
		const components = yield* Schema.decodeEffect(Workspace)('{"sideEffects":["**/*.css","./src/native/app.ts"]}')
		assert.deepStrictEqual(sideEffectFindings('packages/components', components), [])
		assert.isNotEmpty(sideEffectFindings('packages/components', pure))
		assert.isNotEmpty(
			sideEffectFindings('packages/components', yield* Schema.decodeEffect(Workspace)('{"sideEffects":["**/*.css"]}'))
		)
		assert.deepStrictEqual(sideEffectFindings('packages/runtime', pure), [])
		assert.isNotEmpty(sideEffectFindings('packages/runtime', components))
		assert.deepStrictEqual(sideEffectFindings('tools/create/package/template', pure), [])
		assert.isNotEmpty(sideEffectFindings('tools/create/package/template', yield* Schema.decodeEffect(Workspace)('{}')))
		const service = yield* Schema.decodeEffect(Workspace)(
			'{"config":{"service":true},"sideEffects":["./src/server.ts","./dist/server.js"]}'
		)
		assert.deepStrictEqual(sideEffectFindings('apps/identity', service), [])
		assert.isNotEmpty(
			sideEffectFindings(
				'apps/identity',
				yield* Schema.decodeEffect(Workspace)(
					'{"config":{"service":true},"sideEffects":["./src/server.ts","./dist/server.js","./src/iphone/main.ts"]}'
				)
			)
		)
		const phone = yield* Schema.decodeEffect(Workspace)('{"sideEffects":["./src/iphone/main.ts"]}')
		assert.isNotEmpty(sideEffectFindings('apps/notes', phone))
		assert.isNotEmpty(sideEffectFindings('tools/create/app/template', phone))
		assert.isNotEmpty(sideEffectFindings('tools/build', pure))
		assert.isNotEmpty(sideEffectFindings('tools/create', pure))
		assert.isNotEmpty(
			sideEffectFindings('tools/lint', yield* Schema.decodeEffect(Workspace)('{"sideEffects":["./src/main.cli.ts"]}'))
		)
	})
)
