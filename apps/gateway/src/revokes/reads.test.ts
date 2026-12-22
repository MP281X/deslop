import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Fiber, Option, Ref, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {UNDO_SHOWN} from '@deslop/components/undo'
import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {revoker} from '#reads'

import {Revocable, SignedBrowser} from './shared.ts'

function browser(id: string) {
	const session = SignedBrowser.make({
		at: DateTime.makeUnsafe(0),
		current: false,
		id: SessionId.make(id),
		person: UserId.make('github:1'),
		title: 'Safari'
	})
	return Revocable.cases.Session.make({id: session.id, session})
}

it.effect(
	'a revoke that hangs holds up its own Undo only, and puts its browser back once nobody answers',
	Effect.fnUntraced(function* () {
		const sent = yield* Ref.make(Array.empty<string>())
		function send(act: string, id: string) {
			return pipe(
				sent,
				Ref.update(Array.append(`${act} ${id}`)),
				Effect.andThen(id === 'hung' && act === 'end' ? Effect.never : Effect.void)
			)
		}
		const revoke = yield* revoker({
			endSession: input => send('end', input.id),
			removeKey: () => Effect.void,
			restore: input => send('restore', input.id),
			restoreKey: () => Effect.void,
			revoke: () => Effect.void
		})
		const hung = yield* Effect.forkChild(revoke({attempt: 1, own: true, row: browser('hung'), undo: false}), {
			startImmediately: true
		})
		const undo = yield* Effect.forkChild(revoke({attempt: 1, own: true, row: browser('hung'), undo: true}), {
			startImmediately: true
		})
		assert.isTrue(Option.isNone(yield* revoke({attempt: 2, own: true, row: browser('other'), undo: false})))
		assert.deepStrictEqual(yield* Ref.get(sent), ['end hung', 'end other'])
		yield* TestClock.adjust(UNDO_SHOWN)
		// Put back on the list, as one never sent is.
		assert.deepStrictEqual(Option.map(yield* Fiber.join(hung), Struct.get('kind')), Option.some('unsent'))
		assert.isTrue(Option.isNone(yield* Fiber.join(undo)))
		assert.deepStrictEqual(yield* Ref.get(sent), ['end hung', 'end other', 'restore hung'])
	})
)
