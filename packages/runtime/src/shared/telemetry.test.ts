import {assert, it} from '@effect/vitest'

import {Context, Effect, Layer} from 'effect'

import {Headers} from 'effect/http'

import {layerTelemetryRedaction} from './telemetry.ts'

it.effect(
	'redacts credential headers from telemetry',
	Effect.fnUntraced(function* () {
		const names = Context.get(yield* Layer.build(layerTelemetryRedaction), Headers.CurrentRedactedNames)
		assert.include(names, 'authorization')
		assert.include(names, 'cookie')
		assert.include(names, 'set-cookie')
		assert.include(names, 'x-api-key')
	})
)
