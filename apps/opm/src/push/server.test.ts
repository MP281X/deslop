import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Deferred,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Redacted,
	String
} from 'effect'
import type {Context} from 'effect'

import {Apns} from '@deslop/runtime/server/apns'
import {layerDataStore} from '@deslop/runtime/server/store'
import {ApnsAnswer, ApnsToken, apnsSize} from '@deslop/runtime/shared/apns'

import {Push} from './server.ts'

import {ChapterIdentity, Chapter, ChapterNumber} from '#chapters/contract.ts'
import {Chapters} from '#chapters/server.ts'

const ANSWER = {channel: Option.none(), reason: Option.none(), status: 200}

function chapter(number: number, title = '') {
	return Chapter.make({
		notified: false,
		number: ChapterNumber.make(number),
		pages: ['https://example.com/page.png'],
		postedAt: Option.none(),
		revisedAt: Option.none(),
		series: 'manga',
		source: 'https://cubari.moe/read/imgchest/fixture/',
		title
	})
}

function device(name: string, bundle = 'xyz.mp281x.opm') {
	return {bundle, kind: 'alert' as const, token: Redacted.make(ApnsToken.make(String.repeat(name, 64)))}
}

// Apple answers each device by the first character of its token, as a test sets, after the test lets it; each send is recorded.
function apple() {
	const answers = MutableRef.make<Record<string, ApnsAnswer>>({})
	const sent = MutableRef.make<string[]>([])
	const payloads = MutableRef.make<{readonly aps: Record<string, unknown>; readonly [key: string]: unknown}[]>([])
	const held = MutableRef.make<Record<string, {answer: Deferred.Deferred<void>; asked: Deferred.Deferred<void>}>>({})

	return {
		answers,
		held,
		layer: Push.layer.pipe(
			Layer.provide(
				Layer.mock(Apns, {
					enabled: true,
					sendToDevice: Effect.fnUntraced(function* (
						...[target, type, payload]: Parameters<Context.Service.Shape<typeof Apns>['sendToDevice']>
					) {
						assert.strictEqual(type, 'alert')
						const name = String.slice(Redacted.value(target.token), 0, 1)
						MutableRef.update(sent, names => [...names, name])
						MutableRef.update(payloads, values => [...values, payload])
						const hold = MutableRef.get(held)[name]
						if (Predicate.isNotUndefined(hold)) {
							yield* Deferred.succeed(hold.asked, undefined)
							yield* Deferred.await(hold.answer)
						}
						return MutableRef.get(answers)[name] ?? ApnsAnswer.cases.Accepted.make(ANSWER)
					})
				})
			),
			Layer.provideMerge(Chapters.migrations),
			Layer.provideMerge(
				Layer.unwrap(
					FileSystem.FileSystem.pipe(
						Effect.flatMap(fs => fs.makeTempDirectoryScoped()),
						Effect.map(layerDataStore)
					)
				)
			),
			Layer.provide(NodeServices.layer)
		),
		payloads,
		sent
	}
}

const recipients = apple()

it.layer(recipients.layer)(test => {
	test.effect(
		'announces a chapter only to the devices registered when it was saved',
		Effect.fnUntraced(function* () {
			const push = yield* Push
			yield* push.takeRecipients(ChapterIdentity.make(chapter(243)))
			yield* push.register(device('a'))
			yield* push.register(device('b'))
			yield* push.takeRecipients(ChapterIdentity.make(chapter(244)))
			yield* push.register(device('c'))
			MutableRef.set(recipients.answers, {b: ApnsAnswer.cases.Retry.make({...ANSWER, status: 503})})
			assert.isFalse(yield* push.announce(chapter(244)))
			assert.deepStrictEqual(MutableRef.getAndSet(recipients.sent, []), ['a', 'b'])
			MutableRef.set(recipients.answers, {})
			assert.isTrue(yield* push.announce(chapter(244)))
			assert.deepStrictEqual(MutableRef.getAndSet(recipients.sent, []), ['b'])
			assert.isTrue(yield* push.announce(chapter(243)))
			assert.deepStrictEqual(MutableRef.getAndSet(recipients.sent, []), [])
			yield* push.takeRecipients(ChapterIdentity.make(chapter(245)))
			assert.isTrue(yield* push.announce(chapter(245)))
			assert.deepStrictEqual(MutableRef.get(recipients.sent), ['a', 'b', 'c'])
		})
	)
})

const kept = apple()

it.layer(kept.layer)(test => {
	test.effect(
		'keeps a device whose alert was too large, and one registered again while Apple called its token dead',
		Effect.fnUntraced(function* () {
			const push = yield* Push
			const answer = yield* Deferred.make<void>()
			const asked = yield* Deferred.make<void>()
			const hold = {answer, asked}
			MutableRef.set(kept.answers, {
				a: ApnsAnswer.cases.TooLarge.make({...ANSWER, status: 413}),
				d: ApnsAnswer.cases.DeadToken.make({...ANSWER, status: 410})
			})
			MutableRef.set(kept.held, {d: hold})
			yield* push.register(device('a'))
			yield* push.register(device('d'))
			yield* push.takeRecipients(ChapterIdentity.make(chapter(244)))
			const announcing = yield* Effect.forkChild(push.announce(chapter(244)))
			yield* Deferred.await(hold.asked)
			// The phone registers the same token for its development build while Apple's answer is on its way.
			yield* push.register(device('d', 'xyz.mp281x.opm.dev'))
			yield* Deferred.succeed(hold.answer, undefined)
			assert.isTrue(yield* Fiber.join(announcing))
			MutableRef.set(kept.answers, {})
			MutableRef.set(kept.held, {})
			yield* push.takeRecipients(ChapterIdentity.make(chapter(245)))
			assert.isTrue(yield* push.announce(chapter(245)))
			assert.deepStrictEqual(MutableRef.get(kept.sent), ['a', 'd', 'a', 'd'])
		})
	)
})

const oversized = apple()

it.layer(oversized.layer)(test => {
	test.effect(
		'sends one page-count announcement when the title does not fit in the encoded body',
		Effect.fnUntraced(function* () {
			const push = yield* Push
			const long = chapter(261, String.repeat('💥', 1200))
			// The development build on the Simulator, which marks its sandbox tokens with `.dev`.
			yield* push.register(device('a', 'xyz.mp281x.opm.dev.dev'))
			yield* push.takeRecipients(ChapterIdentity.make(long))
			yield* push.register(device('b'))
			assert.isTrue(yield* push.announce(long))
			assert.isTrue(yield* push.announce(long))
			assert.deepStrictEqual(MutableRef.get(oversized.sent), ['a'])
			const sent = oversized.payloads.pipe(MutableRef.get, Array.head, Option.getOrThrow)
			assert.isAtMost(apnsSize(sent), 4096)
			assert.deepStrictEqual(sent.aps, {
				alert: {body: 'New English chapter · 1 page', title: 'Manga · Chapter 261'},
				'interruption-level': 'active',
				sound: 'default',
				'thread-id': 'manga'
			})
			assert.deepStrictEqual(sent['body'], {number: 261, series: 'manga'})
		})
	)
})

const named = apple()

it.layer(named.layer)(test => {
	test.effect(
		'names the release as the app does: its series and chapter, then its own name and pages',
		Effect.fnUntraced(function* () {
			const push = yield* Push
			yield* push.register(device('a'))
			yield* push.takeRecipients(ChapterIdentity.make(chapter(245, 'The Lantern Bridge')))
			assert.isTrue(yield* push.announce(chapter(245, 'The Lantern Bridge')))
			const sent = named.payloads.pipe(MutableRef.get, Array.head, Option.getOrThrow)
			assert.deepStrictEqual(sent.aps['alert'], {body: 'The Lantern Bridge · 1 page', title: 'Manga · Chapter 245'})
		})
	)
})
