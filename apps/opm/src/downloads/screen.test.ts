import {assert, it} from '@effect/vitest'

import {Array, Effect, Fiber, Function, MutableRef, Option, Stream, Struct} from 'effect'

import {TestClock} from 'effect/testing'

import {downloadPage} from './screen.ts'

import {PageDevice, PageDeviceError} from '#chapters/shared.ts'

it.effect(
	'asks again for a page that did not come until its file is there',
	Effect.fnUntraced(function* () {
		const attempts = MutableRef.make(0)
		const device: PageDevice['Service'] = {
			drop: () => Effect.void,
			open: () =>
				Effect.suspend(() =>
					MutableRef.incrementAndGet(attempts) === 1
						? Effect.fail(PageDeviceError.make({cause: 'lost', refused: false}))
						: Effect.delay(Effect.succeed('file:///page'), '35 seconds')
				)
		}
		const reading = yield* downloadPage({attempt: 0, index: 2, renderer: 1, src: 'https://example.com/1.png'}).pipe(
			Stream.runCollect,
			Effect.provideService(PageDevice, device),
			Effect.forkChild
		)
		yield* TestClock.adjust('500 millis')
		assert.strictEqual(MutableRef.get(attempts), 1)
		yield* TestClock.adjust('40 seconds')
		assert.deepStrictEqual(
			Array.map(yield* Fiber.join(reading), page => Option.getOrElse(page.uri, Function.constant(''))),
			['', 'file:///page']
		)
	})
)

it.effect(
	'asks for a page its host does not have only once',
	Effect.fnUntraced(function* () {
		const told = yield* downloadPage({attempt: 0, index: 2, renderer: 1, src: 'https://example.com/1.png'}).pipe(
			Stream.runCollect,
			Effect.provideService(PageDevice, {
				drop: () => Effect.void,
				open: () => Effect.fail(PageDeviceError.make({cause: 'gone', refused: true}))
			})
		)
		assert.deepStrictEqual(Array.map(told, Struct.get('refused')), [true])
	})
)
