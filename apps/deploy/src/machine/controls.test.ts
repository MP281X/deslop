import {assert, it} from '@effect/vitest'

import {ConfigProvider, Effect, Option, Path} from 'effect'

import {liveHostControls} from './controls.ts'

function controls(directory: string, port: Option.Option<string>) {
	return Effect.provideService(
		liveHostControls(directory),
		ConfigProvider.ConfigProvider,
		ConfigProvider.fromUnknown({HOME: '/home/worker', PORT: Option.getOrUndefined(port)})
	)
}

it.layer(Path.layer)(test => {
	test.effect(
		'only installed data outside the scratch port range can control the host',
		Effect.fnUntraced(function* () {
			const installed = '/home/worker/.deslop/deploy'
			assert.isTrue(yield* controls(installed, Option.some('5102')))
			assert.isTrue(yield* controls(installed, Option.some('30000')))
			assert.isFalse(yield* controls('/checkout/.deslop/deploy', Option.some('5102')))
			assert.isFalse(yield* controls('/tmp/deploy-authorization-test', Option.none()))
			assert.isFalse(yield* controls(installed, Option.some('20000')))
			assert.isFalse(yield* controls(installed, Option.some('29999')))
		})
	)
})
