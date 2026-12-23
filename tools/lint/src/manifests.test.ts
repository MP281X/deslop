import {assert, it} from '@effect/vitest'

import {Effect, Schema} from 'effect'

import {Workspace, catalogSourceFindings, dependencyFindings, partFindings, sideEffectFindings} from './manifests.ts'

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

it('takes the newest release or a pin in the catalog, and no patch, fork, EAS, AI wrapper or stdio bridge', () => {
	assert.deepStrictEqual(
		dependencyFindings('apps/notes/package.json', {
			'@deslop/runtime': 'workspace:*',
			effect: 'latest',
			'react-native': 'catalog:'
		}),
		[]
	)
	assert.lengthOf(
		dependencyFindings('apps/notes/package.json', {
			'@ai-sdk/openai': 'latest',
			'eas-cli': 'latest',
			effect: '^4.2.0',
			'mcp-remote': 'latest',
			'react-native': 'github:someone/react-native'
		}),
		5
	)
	assert.deepStrictEqual(
		catalogSourceFindings('catalog:\n  tsrs: 7.1.0-rc.5\n  vite: npm:@voidzero-dev/core@8.4.4\n'),
		[]
	)
	assert.lengthOf(
		catalogSourceFindings(
			'catalog:\n  effect: github:someone/effect\n  wrapper: npm:ai@latest\npatchedDependencies:\n  effect@4.2.1: patches/effect.patch\n'
		),
		3
	)
})
