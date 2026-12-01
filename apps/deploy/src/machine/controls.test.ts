import {assert, it} from '@effect/vitest'

import {ConfigProvider, Effect, Path} from 'effect'

import {liveHostControls} from './controls.ts'

function controls(directory: string, port?: string) {
	return Effect.provideService(
		liveHostControls(directory),
		ConfigProvider.ConfigProvider,
		ConfigProvider.fromUnknown({HOME: '/home/worker', PORT: port})
	)
}

it.layer(Path.layer)(test => {
	test.effect(
		'only installed data outside the scratch port range can control the host',
		Effect.fnUntraced(function* () {
			const installed = '/home/worker/.deslop/deploy'
			assert.isTrue(yield* controls(installed, '5102'))
			assert.isTrue(yield* controls(installed, '30000'))
			assert.isFalse(yield* controls('/checkout/.deslop/deploy', '5102'))
			assert.isFalse(yield* controls('/tmp/deploy-authorization-test'))
			assert.isFalse(yield* controls(installed, '20000'))
			assert.isFalse(yield* controls(installed, '29999'))
		})
	)
})
