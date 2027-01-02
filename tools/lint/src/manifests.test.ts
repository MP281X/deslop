import {assert, it} from '@effect/vitest'

import {Effect, Schema} from 'effect'

import {Workspace, workspaceSourceFindings, dependencyFindings, partFindings, sideEffectFindings} from './manifests.ts'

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
		assert.isNotEmpty(sideEffectFindings('packages/runtime', yield* Schema.decodeEffect(Workspace)('{}')))
		assert.deepStrictEqual(sideEffectFindings('apps/notes', pure), [])
		assert.isNotEmpty(sideEffectFindings('tools/create/app/template', components))
		assert.isNotEmpty(sideEffectFindings('tools/build', pure))
		assert.isNotEmpty(sideEffectFindings('tools/create', pure))
		assert.isEmpty(
			sideEffectFindings('tools/lint', yield* Schema.decodeEffect(Workspace)('{"sideEffects":["./src/main.cli.ts"]}'))
		)
	})
)

it.effect(
	'asks an app for what its parts need and for nothing of the parts it lacks',
	Effect.fnUntraced(function* () {
		const phone = yield* Schema.decodeEffect(Workspace)(
			'{"config":{"port":5100,"title":"Notes"},"main":"src/iphone/main.ts","scripts":{"build":"vp run --cache iphone && deslop-server","iphone":"deslop-iphone"}}'
		)
		const bare = yield* Schema.decodeEffect(Workspace)(
			'{"config":{"port":5100,"title":"Notes"},"scripts":{"build":"deslop-server"}}'
		)
		const own = yield* Schema.decodeEffect(Workspace)(
			'{"config":{"hostname":"notes.it","port":5100,"title":"Notes"},"scripts":{"build":"deslop-server"}}'
		)
		const badHost = yield* Schema.decodeEffect(Workspace)(
			'{"config":{"hostname":"https://Gateway.mp281x.xyz/","port":5100,"title":"Notes"},"scripts":{"build":"deslop-server"}}'
		)
		assert.deepStrictEqual(partFindings('apps/notes', phone, {iphone: true}), [])
		assert.deepStrictEqual(partFindings('apps/notes', bare, {iphone: false}), [])
		assert.deepStrictEqual(partFindings('apps/notes', own, {iphone: false}), [])
		assert.lengthOf(partFindings('apps/notes', badHost, {iphone: false}), 1)
		assert.lengthOf(partFindings('apps/notes', phone, {iphone: false}), 3)
		assert.lengthOf(partFindings('apps/notes', bare, {iphone: true}), 3)
		const drift = yield* Schema.decodeEffect(Workspace)(
			'{"config":{"port":5100,"title":"Notes","heap":512},"os":[],"cpu":[],"expo":{},"scripts":{"build":"deslop-server"}}'
		)
		assert.lengthOf(partFindings('apps/notes', drift, {iphone: false}), 4)
	})
)

it('takes the newest release, no catalog, and no patch, fork, EAS, AI wrapper or stdio bridge', () => {
	assert.deepStrictEqual(
		dependencyFindings('apps/notes/package.json', {
			'@deslop/runtime': 'workspace:*',
			effect: 'latest',
			'react-native': 'latest'
		}),
		[]
	)
	assert.lengthOf(
		dependencyFindings('apps/notes/package.json', {
			'@ai-sdk/openai': 'latest',
			'eas-cli': 'latest',
			effect: '^4.2.0',
			'mcp-remote': 'latest',
			'react-native': 'github:someone/react-native',
			vitest: 'catalog:'
		}),
		6
	)
	assert.deepStrictEqual(workspaceSourceFindings('overrides:\n  vite: npm:@voidzero-dev/core@latest\n'), [])
	assert.lengthOf(
		workspaceSourceFindings(
			'catalog:\n  effect: github:someone/effect\n  wrapper: npm:ai@latest\npatchedDependencies:\n  effect@4.2.1: patches/effect.patch\n'
		),
		4
	)
})
