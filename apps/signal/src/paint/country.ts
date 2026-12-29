import {Effect} from 'effect'

import birds from './birds.wgsl?raw'
import {program} from './outdoors.ts'

import type {Engine} from '#render/engine.ts'

export const makeBirds = Effect.fnUntraced(function* (engine: Engine) {
	const flock = yield* program(engine, {buffers: [], code: birds, fragment: 'f', groups: [], vertex: 'v'})
	return (pass: GPURenderPassEncoder) => {
		pass.setPipeline(flock)
		pass.draw(12, 72)
	}
})
