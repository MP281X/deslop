import {assert, it} from '@effect/vitest'

import {Array, Effect, Fiber, Function, MutableRef, Option, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {downloadPage} from './screen.ts'

import {ChapterIdentity, ChapterNumber} from '#chapters/contract.ts'
import {PageDevice, PageDeviceError} from '#chapters/shared.ts'

it.effect(
	'releases failed transfers before backoff and holds a slow success until its page leaves',
	Effect.fnUntraced(function* () {
		const attempts = MutableRef.make(0)
		const removed = MutableRef.make<number[]>([])
		const received = MutableRef.make<string[]>([])
		const device: PageDevice['Service'] = {
			decoded: () => Effect.void,
			manifest: () => Effect.void,
			stage: () => {
				const attempt = MutableRef.incrementAndGet(attempts)
				return {
					open: () =>
						attempt === 1
							? Effect.fail(PageDeviceError.make({cause: 'lost', network: true}))
							: Effect.delay(Effect.succeed('file:///page'), '35 seconds'),
					remove: () => {
						MutableRef.update(removed, Array.append(attempt))
					}
				}
			}
		}
		const subscription = yield* downloadPage({
			attempt: 0,
			chapter: ChapterIdentity.make({number: ChapterNumber.make(159), series: 'webcomic'}),
			index: 2,
			page: 0,
			renderer: 1,
			src: 'https://example.com/1.png'
		}).pipe(
			Stream.runForEach(
				Effect.fnUntraced(function* (item) {
					MutableRef.update(received, Array.append(Option.getOrElse(item.uri, Function.constant(''))))
					yield* Effect.void
				})
			),
			Effect.provideService(PageDevice, device),
			Effect.forkChild
		)
		yield* TestClock.adjust('500 millis')
		assert.deepStrictEqual(MutableRef.get(removed), [1])
		assert.strictEqual(MutableRef.get(attempts), 1)
		yield* TestClock.adjust('40 seconds')
		assert.deepStrictEqual(MutableRef.get(received), ['', 'file:///page'])
		assert.deepStrictEqual(MutableRef.get(removed), [1])
		yield* Fiber.interrupt(subscription)
		assert.deepStrictEqual(MutableRef.get(removed), [1, 2])
	})
)
