import {assert, it} from '@effect/vitest'

import {Effect, Function, Stream, pipe} from 'effect'

import {AuthError} from '@deslop/runtime/shared/auth'

import {boundedBody} from './body.ts'

const ANSWER_LIMIT = 8 * 1024 * 1024

function read(...sizes: readonly number[]) {
	return pipe(
		Stream.fromIterable(sizes),
		Stream.map(size => new Uint8Array(size)),
		Stream.toReadableStreamEffect(),
		Effect.flatMap(body =>
			Stream.runFold(
				Stream.fromReadableStream({
					evaluate: () => boundedBody(body),
					onError: cause => AuthError.make({cause, message: 'Cannot read the answer'})
				}),
				Function.constant(0),
				(total, bytes) => total + bytes.byteLength
			)
		)
	)
}

it.effect(
	'streams bytes up to the exact MCP and OAuth answer limit, then fails',
	Effect.fnUntraced(function* () {
		assert.strictEqual(yield* read(ANSWER_LIMIT), ANSWER_LIMIT)
		assert.deepStrictEqual(
			(yield* Effect.flip(read(ANSWER_LIMIT, 1))).cause,
			AuthError.make({message: 'The MCP server answered more than 8 MiB'})
		)
	})
)
