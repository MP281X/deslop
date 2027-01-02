import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Effect,
	Inspectable,
	Layer,
	Logger,
	MutableRef,
	Predicate,
	Schema,
	String
} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {layerMemoryStore} from '@deslop/runtime/server/store'

import {CubariSeries} from './contract.ts'
import {Crawl} from './crawl.ts'

const MANGA = 'https://mangaberri.com/title/one-punch-man'
const MANGA_INDEX = 'https://cubari.moe/read/api/gist/series/OPM/'
const WEBCOMIC_INDEX = 'https://cubari.moe/read/api/gist/series/JYHJU/'
const PAGE_ONE = 'https://example.com/p1.png'
const PAGE_TWO = 'https://example.com/p2.png'
const REPLACEMENT = 'https://example.com/fixed.png'

const IndexBody = Schema.fromJsonString(Schema.toEncoded(CubariSeries))

function response(body: BodyInit, status = 200) {
	return HttpServerResponse.toWeb(HttpServerResponse.raw(body, {status}))
}

const harness = Effect.fnUntraced(function* (
	reply: (url: URL) => Effect.Effect<Response>,
	options: {readonly logs?: MutableRef.MutableRef<string[]>} = {}
) {
	const calls = MutableRef.make<string[]>([])
	const client = HttpClient.make((request, url) =>
		Effect.sync(() => MutableRef.update(calls, Array.append(url.href))).pipe(
			Effect.andThen(reply(url)),
			Effect.map(body => HttpClientResponse.fromWeb(request, body))
		)
	)
	const logger = Predicate.isUndefined(options.logs)
		? Layer.empty
		: Logger.layer([
				Logger.make(entry => {
					if (Predicate.isNotUndefined(options.logs)) {
						MutableRef.update(options.logs, Array.append(Inspectable.toStringUnknown(entry.message)))
					}
				})
			])
	const context = yield* Layer.build(
		Crawl.layer.pipe(
			Layer.provideMerge(layerMemoryStore),
			Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
			Layer.provide(logger)
		)
	)
	const sql = yield* Effect.provideContext(SqlClient.SqlClient, context)
	const crawl = yield* Effect.provideContext(Crawl, context)
	yield* sql`
		INSERT INTO chapters (series, number, title, pages, source, postedAt, announcedAt)
		VALUES ('manga', 240, '', ${`["${PAGE_ONE}","${PAGE_TWO}"]`}, 'mangaberri', NULL, NULL)
	`
	return {callsTo: (url: string) => Array.countBy(MutableRef.get(calls), called => called === url), crawl, sql}
})

it.effect(
	'rests through a reader outage after one early repair round, still wakes for later 404s, reports the outage and revisits persisted losses after six hours',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T00:00:00Z')))
		const indexBody = MutableRef.make('{"chapters": {}}')
		const logs = MutableRef.make<string[]>([])
		const env = yield* harness(
			url =>
				Effect.sync(() => {
					if (url.href === MANGA_INDEX) return response(MutableRef.get(indexBody))
					if (url.href === WEBCOMIC_INDEX) return response('{"chapters": {}}')
					return response('', 503)
				}),
			{logs}
		)
		// Startup round hits both readers (3 retries each) and sets the 63-minute reader rest and 6-hour index rest.
		yield* TestClock.adjust('3 minutes')
		const afterStart = env.callsTo(MANGA)
		assert.strictEqual(afterStart, 3)
		assert.isTrue(Array.some(MutableRef.get(logs), String.includes('The chapter sync failed')))

		// Confirm a 404 while resting during the outage: triggers exactly one early repair round, not minute-by-minute retries.
		yield* env.crawl.lose(PAGE_ONE)
		yield* TestClock.adjust('3 minutes')
		const afterFirstLoss = env.callsTo(MANGA)
		assert.strictEqual(afterFirstLoss, afterStart + 3)

		// Advance 20 more minutes one minute at a time: zero extra reader calls while resting.
		for (const _ of Array.range(1, 20)) yield* TestClock.adjust('1 minute')
		assert.strictEqual(env.callsTo(MANGA), afterFirstLoss)

		// A later new 404 still wakes one early repair round, then rests again.
		yield* env.crawl.lose(PAGE_TWO)
		yield* TestClock.adjust('3 minutes')
		const afterSecondLoss = env.callsTo(MANGA)
		assert.strictEqual(afterSecondLoss, afterFirstLoss + 3)
		for (const _ of Array.range(1, 10)) yield* TestClock.adjust('1 minute')
		assert.strictEqual(env.callsTo(MANGA), afterSecondLoss)

		// Once the index recovers, the very next scheduled 63-minute reader round retries the outage batch without waiting six hours.
		MutableRef.set(
			indexBody,
			yield* Schema.encodeEffect(IndexBody)({chapters: {'240': {groups: {English: [REPLACEMENT]}}}})
		)
		yield* TestClock.adjust('1 hour')
		const crawled = yield* env.crawl.crawled
		assert.deepStrictEqual(
			Array.map(crawled.chapters, row => row['pages']),
			[`["${REPLACEMENT}"]`]
		)
	})
)

it.effect(
	'revisits a permanently missing page on the six-hour index sweep after a healthy round could not replace it',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T00:00:00Z')))
		const indexBody = MutableRef.make('{"chapters": {}}')
		const env = yield* harness(url =>
			Effect.sync(() => {
				if (url.href === MANGA) {
					return response(
						'<a data-chapter-group="chapters" href="https://mangaberri.com/read/one-punch-man/50003"><strong>Chapter 240</strong><span>80 views · Nov 20, 2026</span></a>'
					)
				}
				if (url.href === 'https://mangaberri.com/read/one-punch-man/50003') {
					return response(`<img data-page-image src="${PAGE_ONE}">`)
				}
				if (url.href === MANGA_INDEX) return response(MutableRef.get(indexBody))
				if (url.href === WEBCOMIC_INDEX) return response('{"chapters": {}}')
				return response('', 503)
			})
		)
		yield* TestClock.adjust('3 minutes')
		yield* env.crawl.lose(PAGE_ONE)
		yield* TestClock.adjust('3 minutes')
		// Healthy reader round could not replace PAGE_ONE, so the next 63-minute reader round does not hammer the index.
		const indexBefore = env.callsTo(MANGA_INDEX)
		yield* TestClock.adjust('70 minutes')
		assert.strictEqual(env.callsTo(MANGA_INDEX), indexBefore)
		// Six-hour sweep revisits persisted gone_pages and repairs it once the index has a replacement.
		MutableRef.set(
			indexBody,
			yield* Schema.encodeEffect(IndexBody)({chapters: {'240': {groups: {English: [REPLACEMENT]}}}})
		)
		for (const _ of Array.range(1, 5)) yield* TestClock.adjust('1 hour')
		yield* TestClock.adjust('10 minutes')
		const crawled = yield* env.crawl.crawled
		assert.deepStrictEqual(
			Array.map(crawled.chapters, row => row['pages']),
			[`["${REPLACEMENT}"]`]
		)
	})
)

it.effect(
	'keeps a 404 confirmed while an outage round is in flight for the next round',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T00:00:00Z')))
		const inRound = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const hold = MutableRef.make(false)
		const env = yield* harness(url =>
			Effect.gen(function* () {
				if (url.href === MANGA && MutableRef.get(hold)) {
					MutableRef.set(hold, false)
					yield* Deferred.succeed(inRound, undefined)
					yield* Deferred.await(release)
				}
				if (url.href === MANGA_INDEX || url.href === WEBCOMIC_INDEX) return response('{"chapters": {}}')
				return response('', 503)
			})
		)
		yield* TestClock.adjust('3 minutes')
		const afterStart = env.callsTo(MANGA)
		assert.strictEqual(afterStart, 3)

		MutableRef.set(hold, true)
		yield* env.crawl.lose(PAGE_ONE)
		yield* TestClock.adjust('3 seconds')
		yield* Deferred.await(inRound)
		// Another page is confirmed missing while the first repair round is still talking to the down readers.
		yield* env.crawl.lose(PAGE_TWO)
		yield* Deferred.succeed(release, undefined)
		// Finish the first round (retries) and allow the second round woken by PAGE_TWO to run.
		for (const _ of Array.range(1, 5)) yield* TestClock.adjust('1 minute')
		const afterBoth = env.callsTo(MANGA)
		assert.strictEqual(afterBoth, afterStart + 6)
		// After both batches are consumed, minute ticks rest.
		for (const _ of Array.range(1, 10)) yield* TestClock.adjust('1 minute')
		assert.strictEqual(env.callsTo(MANGA), afterBoth)
		assert.strictEqual(env.callsTo('https://opmwc.anwinsharon.com/'), afterBoth)
	})
)
