import {Config, Effect, Number, Option, Path} from 'effect'

import {Port} from '@deslop/runtime/shared/schema'

import {DeployError} from './contract.ts'

export const scratchControlRefusal = Effect.fail(
	DeployError.make({cause: Option.none(), message: 'Scratch Deploy cannot change host controls'})
)

export const liveHostControls = Effect.fn('Controls.liveHostControls')(function* (directory: string) {
	const home = yield* Config.option(Config.String('HOME'))
	const path = yield* Path.Path
	// Only the installed data directory can control the host, never checkout or probe data.
	if (!Option.exists(home, value => directory === path.join(value, '.deslop', 'deploy'))) return false
	// These ports are reserved for scratch servers, even outside a checkout.
	return !Option.exists(
		Number.parse(yield* Config.schema(Port, 'PORT')),
		Number.between({maximum: 29_999, minimum: 20_000})
	)
})
