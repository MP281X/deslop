import {assert, it} from '@effect/vitest'

import {
	Number,
	Array,
	Cause,
	DateTime,
	Effect,
	Fiber,
	HashSet,
	MutableRef,
	Option,
	Predicate,
	Result,
	Schema,
	Struct,
	Tracer
} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {ChapterState, ChapterIdentity, ChapterNumber, CubariSeries, Post, keyOf} from './contract.ts'
import type {Series} from './contract.ts'
import {makeDiscovery} from './discovery.ts'

import {missingRanges, revisionCandidates, pagesFromReader} from '#chapters/sources.ts'

const MANGA = 'https://mangaberri.com/title/one-punch-man'
const WEBCOMIC = 'https://opmwc.anwinsharon.com/'
const PAGES = 'https://mangaberri.com/read/one-punch-man/50003'
const MANGA_INDEX = 'https://cubari.moe/read/api/gist/series/OPM/'
const WEBCOMIC_INDEX = 'https://cubari.moe/read/api/gist/series/JYHJU/'

export type IndexBody = typeof IndexBody.Type
export const IndexBody = Schema.fromJsonString(Schema.toEncoded(CubariSeries))
const ARCHIVE_BODY = Schema.encodeSync(IndexBody)({
	chapters: {'160': {groups: {English: ['https://example.com/archive.png']}, title: 'Chapter 160: Archive'}}
})

function releasePost(number: number, at: string, link: string) {
	return Post.make({
		links: [link],
		number: ChapterNumber.make(number),
		postedAt: DateTime.makeUnsafe(at),
		series: 'manga'
	})
}

function chapter(series: Series, number: number, postedAt = Option.none<DateTime.Utc>()) {
	return ChapterState.make({
		notified: true,
		number: ChapterNumber.make(number),
		postedAt,
		revisedAt: Option.none(),
		series,
		source: `https://cubari.moe/read/gist/JYHJU/${number}/1/`
	})
}

it('reports each run of missing whole numbers once, however far apart its neighbours', () => {
	assert.deepStrictEqual(
		missingRanges(
			Array.map([230, 233, 233.5, 234, 1e12], number => chapter('manga', number)),
			'manga'
		),
		[
			{from: 231, to: 232},
			{from: 235, to: Number.decrement(1e12)}
		]
	)
	assert.deepStrictEqual(missingRanges([chapter('manga', 243.5)], 'manga'), [])
})

it('tries the first post of a new chapter and the newest post of a repaired one first, and leaves other saved chapters', () => {
	assert.deepStrictEqual(
		Array.map(
			revisionCandidates(
				[
					releasePost(244, '2026-11-18T09:00:00Z', 'https://cubari.moe/read/imgchest/first/'),
					releasePost(244, '2026-11-18T10:00:00Z', 'https://cubari.moe/read/imgchest/repost/'),
					releasePost(243, '2026-11-18T09:01:00Z', 'https://cubari.moe/read/imgchest/older/'),
					releasePost(243, '2026-11-18T09:02:00Z', 'https://cubari.moe/read/imgchest/newer/'),
					releasePost(242, '2026-11-18T09:03:00Z', 'https://cubari.moe/read/imgchest/repost-242/')
				],
				[chapter('manga', 243), chapter('manga', 242)],
				[],
				HashSet.make(keyOf({number: ChapterNumber.make(243), series: 'manga'}))
			),
			group => [group[0], Array.map(group[1], candidate => candidate.links[0])]
		),
		[
			[
				keyOf({number: ChapterNumber.make(244), series: 'manga'}),
				['https://cubari.moe/read/imgchest/first/', 'https://cubari.moe/read/imgchest/repost/']
			],
			[
				keyOf({number: ChapterNumber.make(243), series: 'manga'}),
				['https://cubari.moe/read/imgchest/newer/', 'https://cubari.moe/read/imgchest/older/']
			]
		]
	)
})

function release(number: number, date = 'Nov 20, 2026', link = PAGES) {
	return `<a data-chapter-group="chapters" href="${link}"><strong>Chapter ${number}</strong><span>80 views · ${date}</span></a>`
}

function response(body: BodyInit, status = 200) {
	return HttpServerResponse.toWeb(HttpServerResponse.raw(body, {status}))
}

function encodeIndex(index: IndexBody) {
	return Schema.encodeSync(IndexBody)(index)
}

function providers(replies: Readonly<Record<string, (signal: AbortSignal) => Response>>) {
	const calls = MutableRef.make<string[]>([])
	const client = HttpClient.make((request, url, signal) =>
		Effect.sync(() => {
			MutableRef.update(calls, urls => [...urls, url.href])
			const reply = replies[url.href]
			if (Predicate.isUndefined(reply)) return HttpClientResponse.fromWeb(request, response('', 404))
			return HttpClientResponse.fromWeb(request, reply(signal))
		})
	)
	return {
		callsTo: (url: string) => Array.countBy(MutableRef.get(calls), called => called === url),
		round: Effect.fnUntraced(function* (
			current: readonly ChapterState[] = [],
			reported: readonly (readonly [ChapterIdentity, string])[] = []
		) {
			const discovery = yield* Effect.provideService(makeDiscovery, HttpClient.HttpClient, client)
			for (const report of reported) yield* discovery.report(report[0], report[1])
			return yield* discovery.round(Effect.succeed(current))
		})
	}
}

it.effect(
	'reports a dead page so the next round reads the newest other source',
	Effect.fnUntraced(function* () {
		const older = 'https://mangaberri.com/read/one-punch-man/50001'
		const gone = 'https://files.catbox.moe/gone.png'
		const fixture = providers({
			[MANGA]: () => response(`${release(213, 'Nov 20, 2026', older)}${release(213, 'Nov 21, 2026')}`),
			[MANGA_INDEX]: () => response('{"chapters": {}}'),
			[PAGES]: () => response('<img src="https://example.com/live.png" data-page-image>'),
			[WEBCOMIC_INDEX]: () => response('{"chapters": {}}'),
			[gone]: () => response('', 404),
			[older]: () => response('<img src="https://example.com/older.png" data-page-image>')
		})
		const reported = ChapterIdentity.make({number: ChapterNumber.make(213), series: 'manga'})
		const round = yield* fixture.round([chapter('manga', 213)], [[reported, gone]])
		assert.deepStrictEqual(
			Array.map(round.revisions, found => ({key: keyOf(found), pages: found.pages, source: found.source})),
			[
				{
					key: ChapterIdentity.make({number: ChapterNumber.make(213), series: 'manga'}),
					pages: ['https://example.com/live.png'],
					source: PAGES
				}
			]
		)
		assert.strictEqual(fixture.callsTo(older), 0)
	})
)

it.effect(
	'keeps the saved pages when a reported cover still loads',
	Effect.fnUntraced(function* () {
		const older = 'https://mangaberri.com/read/one-punch-man/23290'
		const saved = 'https://mangaberri.com/read/one-punch-man/23292'
		const cover = 'https://mangaberri.com/media/source/page/606948'
		const fixture = providers({
			[MANGA]: () => response(`${release(243, 'Nov 20, 2026', older)}${release(243, 'Nov 21, 2026', saved)}`),
			[MANGA_INDEX]: () => response('{"chapters": {}}'),
			[WEBCOMIC_INDEX]: () => response('{"chapters": {}}'),
			[cover]: () => response('still here')
		})
		const current = [
			ChapterState.make(
				Struct.assign(chapter('manga', 243, Option.some(DateTime.makeUnsafe('2026-11-21T00:00:00Z'))), {source: saved})
			)
		]
		const round = yield* fixture.round(current, [
			[ChapterIdentity.make({number: ChapterNumber.make(243), series: 'manga'}), cover]
		])
		assert.deepStrictEqual(round.revisions, [])
		assert.strictEqual(fixture.callsTo(cover), 1)
		assert.strictEqual(fixture.callsTo(older), 0)
		assert.strictEqual(fixture.callsTo(saved), 0)
	})
)

it.effect(
	'keeps dated English manga and ordered reader pages over the index, including a release found after midnight',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-21T00:01:00Z')))
		const indexed = {groups: {English: ['https://example.com/index.png']}}
		const fixture = providers({
			[MANGA]: () =>
				response(`${release(242, 'Nov 19, 2026')}${release(244)}
				<a data-chapter-group="raws" href="https://mangaberri.com/read/one-punch-man/50004"><strong>Chapter 245</strong><span>80 views · Nov 24, 2026</span></a>
				<a data-chapter-group="chapters" href="https://mangaberri.com/read/other-title/123"><strong>Chapter 1</strong><span>80 views · Nov 24, 2026</span></a>
			`),
			[MANGA_INDEX]: () => response(encodeIndex({chapters: {'243': indexed, '244': indexed}})),
			[PAGES]: () =>
				response(`
				<img class="site-logo" src="/media/library/branding/site-logo.webp" alt="MangaBerri">
				<img decoding="async" fetchpriority="high" src="https://mangaberri.com/media/source/page/1600325" data-page-image >
				<img decoding="async" fetchpriority="low" src="https://mangaberri.com/media/source/page/1600326" data-page-image >
			`)
		})
		const observations = MutableRef.make(Array.empty<Tracer.Span>())
		const tracer = Tracer.make({
			span: options => {
				const span = new Tracer.NativeSpan(options)
				if (span.name === 'Chapters.providerAttempt') MutableRef.update(observations, Array.append(span))
				return span
			}
		})
		const round = yield* Effect.provideService(fixture.round(), Tracer.Tracer, tracer)
		const seen = Array.map(MutableRef.get(observations), span => [
			span.attributes.get('provider'),
			span.attributes.get('stage'),
			span.attributes.get('outcome')
		])
		assert.deepInclude(seen, ['mangaberri', 'releases', 'ok'])
		assert.deepInclude(seen, ['mangaberri', 'pages', 'ok'])
		assert.deepInclude(seen, ['opmwc', 'releases', 'ProviderReadError'])
		assert.deepStrictEqual(
			Array.map(round.fresh, found => ({
				notified: found.notified,
				number: found.number,
				pages: found.pages,
				postedAt: found.postedAt
			})),
			[
				{
					notified: true,
					number: ChapterNumber.make(242),
					pages: [
						'https://mangaberri.com/media/source/page/1600325',
						'https://mangaberri.com/media/source/page/1600326'
					],
					postedAt: Option.some(DateTime.makeUnsafe('2026-11-19T00:00:00Z'))
				},
				{
					notified: false,
					number: ChapterNumber.make(244),
					pages: [
						'https://mangaberri.com/media/source/page/1600325',
						'https://mangaberri.com/media/source/page/1600326'
					],
					postedAt: Option.some(DateTime.makeUnsafe('2026-11-20T00:00:00Z'))
				}
			]
		)
		assert.deepStrictEqual(Array.map(round.backfilled, keyOf), [
			ChapterIdentity.make({number: ChapterNumber.make(243), series: 'manga'})
		])
		assert.strictEqual(fixture.callsTo('https://mangaberri.com/read/one-punch-man/50004'), 0)
		assert.strictEqual(fixture.callsTo('https://mangaberri.com/read/other-title/123'), 0)
	})
)

it.effect(
	'reads a dated webcomic card once and prefers its ordered pages to the archive',
	Effect.fnUntraced(function* () {
		const fixture = providers({
			[WEBCOMIC]: () =>
				response(`
				<article><a class="line-clamp-2 block" id="161" href="/read/161">Chapter 161</a></article>
				<article><a class="line-clamp-2 block" id="158" href="/read/158">Chapter 158</a></h2>
				<div><span>Updated:</span><time dateTime="2026-04-14T08:00:00Z">April 14, 2026</time></div>
				<a aria-label="Read Chapter 158" href="/read/158">READ NOW 👊</a></article>
			`),
			'https://opmwc.anwinsharon.com/read/158': () =>
				response(`
				<meta property="og:image" content="https://opm-images.anwinsharon.com/image?id=cover">
				<script>self.__next_f.push([1,"a:[\\"$\\",\\"$Le\\",null,{\\"urls\\":[\\"https://opm-images.anwinsharon.com/image?id=1OmZdwCqGalZg3X5i4VYsZRkDjMLHvVkk\\",\\"https://opm-images.anwinsharon.com/image?id=18hXAJg14hfJCL1eXEqMyS68QGYZJqkCh\\"]}]\\n"])</script>
			`)
		})
		assert.deepStrictEqual(
			Array.map((yield* fixture.round()).fresh, found => ({
				key: keyOf(found),
				pages: found.pages,
				postedAt: found.postedAt
			})),
			[
				{
					key: ChapterIdentity.make({number: ChapterNumber.make(158), series: 'webcomic'}),
					pages: [
						'https://opm-images.anwinsharon.com/image?id=1OmZdwCqGalZg3X5i4VYsZRkDjMLHvVkk',
						'https://opm-images.anwinsharon.com/image?id=18hXAJg14hfJCL1eXEqMyS68QGYZJqkCh'
					],
					postedAt: Option.some(DateTime.makeUnsafe('2026-04-14T08:00:00Z'))
				}
			]
		)
		assert.strictEqual(fixture.callsTo('https://opmwc.anwinsharon.com/read/158'), 1)
		assert.strictEqual(fixture.callsTo('https://opmwc.anwinsharon.com/read/161'), 0)
		assert.strictEqual(fixture.callsTo('https://cubari.moe/read/api/imgchest/series/qe4gz2dzk7j/'), 0)
	})
)

it.effect(
	'uses index entries above the known minimum, notifying only above the known maximum',
	Effect.fnUntraced(function* () {
		const indexed = {groups: {English: ['https://example.com/index.png']}}
		const fixture = providers({
			[WEBCOMIC_INDEX]: () =>
				response(
					encodeIndex({
						chapters: {'155': indexed, '156': indexed, '157': indexed, '158': indexed, '159': indexed, '160': indexed}
					})
				)
		})
		assert.deepStrictEqual(
			Array.map(
				(yield* fixture.round([chapter('webcomic', 156), chapter('webcomic', 158), chapter('manga', 243)])).backfilled,
				found => [keyOf(found), found.notified]
			),
			[
				[ChapterIdentity.make({number: ChapterNumber.make(157), series: 'webcomic'}), true],
				[ChapterIdentity.make({number: ChapterNumber.make(159), series: 'webcomic'}), false],
				[ChapterIdentity.make({number: ChapterNumber.make(160), series: 'webcomic'}), false]
			]
		)
	})
)

it.effect(
	'keeps one index entry per chapter with the first admissible English pages',
	Effect.fnUntraced(function* () {
		const english = {English: ['https://example.com/en.png']}
		const fixture = providers({
			[MANGA_INDEX]: () =>
				response(
					encodeIndex({
						chapters: {
							'1e12': {groups: english},
							'123suffix': {groups: english},
							'243.5': {groups: english},
							'243.50': {groups: {English: ['https://example.com/duplicate.png']}},
							'244': {groups: {Japanese: ['https://example.com/jp.png'], ...english}},
							'245': {groups: {English: ['http://example.com/en.png']}},
							'246': {groups: {English: ['https://localhost/private.png']}},
							'247': {groups: {English: ['https://127.0.0.1/private.png']}},
							'248': {groups: {English: ['https://93.184.216.34/page.png']}},
							'249': {groups: {English: ['https://[::1]/private.png']}},
							'250': {groups: {English: ['https://printer.local/page.png']}},
							'251': {groups: {English: ['https://cdn.localhost/page.png']}},
							'252': {groups: {Raw: ['https://example.com/raw.png']}},
							Infinity: {groups: english},
							NaN: {groups: english}
						}
					})
				)
		})
		assert.deepStrictEqual(
			Array.map((yield* fixture.round()).backfilled, found => [keyOf(found), found.pages]),
			[
				[ChapterIdentity.make({number: ChapterNumber.make(244), series: 'manga'}), ['https://example.com/en.png']],
				[ChapterIdentity.make({number: ChapterNumber.make(243.5), series: 'manga'}), ['https://example.com/en.png']]
			]
		)
	})
)

it.effect(
	'keeps healthy releases through an outage and reads shared pages only once',
	Effect.fnUntraced(function* () {
		const fixture = providers({
			[MANGA]: () => response(release(244) + release(245)),
			[MANGA_INDEX]: () => response('{"chapters": []}'),
			[PAGES]: () => response('<img src="https://example.com/reader.png" data-page-image>'),
			[WEBCOMIC_INDEX]: () => response(ARCHIVE_BODY)
		})
		const round = yield* fixture.round()

		assert.isFalse(round.readerOutage)
		assert.deepStrictEqual(
			Array.map(round.fresh, found => ({number: found.number, pages: found.pages})),
			[
				{number: ChapterNumber.make(244), pages: ['https://example.com/reader.png']},
				{number: ChapterNumber.make(245), pages: ['https://example.com/reader.png']}
			]
		)
		assert.deepStrictEqual(Array.map(round.backfilled, Struct.get('title')), ['Archive'])
		assert.strictEqual(fixture.callsTo(WEBCOMIC), 1)
		assert.strictEqual(fixture.callsTo(MANGA_INDEX), 1)
		assert.strictEqual(fixture.callsTo(PAGES), 1)
	})
)

it.effect(
	'closes each timed-out body, exhausts the shared retry budget and still keeps the index',
	Effect.fnUntraced(function* () {
		const bodies = MutableRef.make<AbortSignal[]>([])
		const fixture = providers({
			[MANGA]: () => response(release(244) + release(245)),
			[PAGES]: signal => {
				MutableRef.update(bodies, signals => [...signals, signal])
				return response(
					new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(new TextEncoder().encode('<img'))
							signal.addEventListener(
								'abort',
								() => {
									controller.error(signal.reason)
								},
								{once: true}
							)
						}
					})
				)
			},
			[WEBCOMIC_INDEX]: () => response(ARCHIVE_BODY)
		})
		const running = yield* Effect.forkChild(fixture.round())
		yield* TestClock.adjust('64 seconds')
		const round = yield* Fiber.join(running)

		assert.isFalse(round.readerOutage)
		assert.deepStrictEqual(round.fresh, [])
		assert.strictEqual(round.backfilled.length, 1)
		assert.strictEqual(fixture.callsTo(PAGES), 3)
		assert.isTrue(Array.every(MutableRef.get(bodies), Struct.get('aborted')))
		assert.deepStrictEqual(
			Array.filterMap(round.unreadable, item => {
				if (Predicate.isTagged(item.error, 'ProviderReadError') && Cause.isTimeoutError(item.error.cause)) {
					return Result.succeed(item.key)
				}
				return Result.failVoid
			}),
			[
				ChapterIdentity.make({number: ChapterNumber.make(244), series: 'manga'}),
				ChapterIdentity.make({number: ChapterNumber.make(245), series: 'manga'})
			]
		)
	})
)

it('keeps scan order across markup changes and split reader payloads and rejects incomplete chapters', () => {
	const manga = pagesFromReader('manga')
	const first = '<img data-page-image src="/a.png?x=1&amp;y=2" loading="eager">'
	assert.deepStrictEqual(
		manga(`${first}<img data-page-image="" src="https://example.com/b.png">`),
		Option.some(['https://mangaberri.com/a.png?x=1&y=2', 'https://example.com/b.png'])
	)
	assert.deepStrictEqual(manga(`${first}<img data-page-image>`), Option.none())
	const webcomic = pagesFromReader('webcomic')
	assert.deepStrictEqual(
		webcomic(`<script>self.__next_f.push([1,"{\\"urls\\":[\\"https://example.com/a.png\\","])</script>
        <script nonce="xyz">self.__next_f.push([1,"\\"https://example.com/b.png\\"]}"])</script>`),
		Option.some(['https://example.com/a.png', 'https://example.com/b.png'])
	)
})

it.effect(
	'repairs from the index if the original reader still lists a missing interior page',
	Effect.fnUntraced(function* () {
		const gone = 'https://example.com/gone.png'
		const healthy = 'https://example.com/ok.png'
		const replacement = 'https://example.com/new.png'
		const current = ChapterState.make(Struct.assign(chapter('manga', 213), {source: PAGES}))
		const fixture = providers({
			[MANGA]: () => response(release(213)),
			[MANGA_INDEX]: () => response(encodeIndex({chapters: {'213': {groups: {English: [healthy, replacement]}}}})),
			[PAGES]: () => response(`<img data-page-image src="${healthy}"><img data-page-image src="${gone}">`),
			[gone]: () => response('', 410),
			[healthy]: () => response('ok')
		})
		const found = yield* fixture.round(
			[current],
			[
				[keyOf(current), gone],
				[keyOf(current), healthy]
			]
		)
		assert.strictEqual(fixture.callsTo(PAGES), 1)
		assert.deepStrictEqual(Array.map(found.revisions, Struct.get('pages')), [[healthy, replacement]])
		assert.isEmpty(found.backfilled)
	})
)
