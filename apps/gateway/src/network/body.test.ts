import {assert, it} from '@effect/vitest'

import {Effect, Function, Option, Stream} from 'effect'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {boundedBody} from './body.ts'

const ANSWER_LIMIT = 8 * 1024 * 1024

function read(...sizes: readonly number[]) {
	return Stream.fromIterable(sizes).pipe(
		Stream.map(size => new Uint8Array(size)),
		Stream.toReadableStreamEffect(),
		Effect.flatMap(body =>
			Stream.runFold(
				Stream.fromReadableStream({
					evaluate: () => boundedBody(body),
					onError: cause =>
						AuthError.make({
							cause: Option.some(cause),
							message: 'Cannot read the answer',
							reason: AuthReason.cases.Failed.make({})
						})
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
			Option.some(
				AuthError.make({
					cause: Option.none(),
					message: 'The MCP server answered more than 8 MiB',
					reason: AuthReason.cases.Failed.make({})
				})
			)
		)
	})
)
