import {assert, it} from '@effect/vitest'

import {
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

import {ChapterIdentity, ChapterNumber, ChapterRepair, CubariSeries, SourceKind, keyOf} from './contract.ts'
import type {Series} from './contract.ts'
import {makeDiscovery} from './discovery.ts'

import {pagesFromReader} from '#chapters/sources.ts'

const MANGA = 'https://mangaberri.com/title/one-punch-man'
const WEBCOMIC = 'https://opmwc.anwinsharon.com/'
const PAGES = 'https://mangaberri.com/read/one-punch-man/50003'
const MANGA_INDEX = 'https://cubari.moe/read/api/gist/series/OPM/'
const WEBCOMIC_INDEX = 'https://cubari.moe/read/api/gist/series/JYHJU/'

type IndexBody = typeof IndexBody.Type
export const IndexBody = Schema.fromJsonString(Schema.toEncoded(CubariSeries))
const ARCHIVE_BODY = Schema.encodeSync(IndexBody)({
	chapters: {'160': {groups: {English: ['https://example.com/archive.png']}, title: 'Chapter 160: Archive'}}
})

function chapter(series: Series, number: number) {
	return ChapterIdentity.make({number: ChapterNumber.make(number), series})
}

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
	const fresh = Effect.provideService(makeDiscovery, HttpClient.HttpClient, client)
	return {
		callsTo: (url: string) => Array.countBy(MutableRef.get(calls), called => called === url),
		discovery: fresh,
		round: Effect.fnUntraced(function* (
			current: readonly ChapterIdentity[] = [],
			reported: readonly (readonly [ChapterIdentity, string])[] = [],
			due: readonly SourceKind[] = SourceKind.literals,
			before: readonly string[] = []
		) {
			const discovery = yield* fresh
			for (const report of reported) yield* discovery.report(ChapterRepair.make({chapter: report[0], src: report[1]}))
			const dead = yield* discovery.dead(() => Effect.succeed(true))
			const gone = HashSet.fromIterable([...before, ...Array.map(dead, Struct.get('src'))])
			return yield* discovery.round(current, due, dead, gone)
		})
	}
}

it.effect(
	'keeps the saved pages when a reported cover still loads',
	Effect.fnUntraced(function* () {
		const cover = 'https://mangaberri.com/media/source/page/606948'
		const fixture = providers({
			[MANGA]: () => response(release(243)),
			[MANGA_INDEX]: () => response('{"chapters": {}}'),
			[WEBCOMIC_INDEX]: () => response('{"chapters": {}}'),
			[cover]: () => response('still here')
		})
		const saved = chapter('manga', 243)
		const round = yield* fixture.round([saved], [[saved, cover]])
		assert.deepStrictEqual(round.revisions, [])
		assert.strictEqual(fixture.callsTo(cover), 1)
		assert.strictEqual(fixture.callsTo(PAGES), 0)
	})
)

it.effect(
	'reads an index that is not due only for the series of a dead page',
	Effect.fnUntraced(function* () {
		const healthy = 'https://example.com/ok.png'
		const gone = 'https://example.com/gone.png'
		const fixture = providers({[gone]: () => response('', 410), [healthy]: () => response('ok')})
		const saved = chapter('manga', 243)
		const indexes = [MANGA_INDEX, WEBCOMIC_INDEX]
		yield* fixture.round([saved], [[saved, healthy]], ['readers'])
		assert.deepStrictEqual(Array.map(indexes, fixture.callsTo), [0, 0])
		yield* fixture.round([saved], [[saved, gone]], ['readers'])
		assert.deepStrictEqual(Array.map(indexes, fixture.callsTo), [1, 0])
	})
)

it.effect(
	'asks a host about one page once in ten minutes, however many readers report it',
	Effect.fnUntraced(function* () {
		const page = 'https://example.com/ok.png'
		const fixture = providers({[page]: () => response('ok')})
		const repair = ChapterRepair.make({chapter: chapter('manga', 243), src: page})
		const discovery = yield* fixture.discovery
		assert.isTrue(yield* discovery.report(repair))
		assert.isEmpty(yield* discovery.dead(() => Effect.succeed(true)))
		assert.isFalse(yield* discovery.report(repair))
		yield* TestClock.adjust('10 minutes')
		assert.isTrue(yield* discovery.report(repair))
		assert.isEmpty(yield* discovery.dead(() => Effect.succeed(true)))
		assert.strictEqual(fixture.callsTo(page), 2)
	})
)

it.effect(
	'keeps a report through storage that fails, and takes another at once for a page that is gone',
	Effect.fnUntraced(function* () {
		const gone = 'https://example.com/gone.png'
		const fixture = providers({[gone]: () => response('', 410)})
		const repair = ChapterRepair.make({chapter: chapter('manga', 243), src: gone})
		const discovery = yield* fixture.discovery
		yield* discovery.report(repair)
		yield* Effect.flip(discovery.dead(() => Effect.fail('full')))
		assert.deepStrictEqual(yield* discovery.dead(() => Effect.succeed(true)), [repair])
		assert.isEmpty(yield* discovery.dead(() => Effect.succeed(true)))
		assert.isTrue(yield* discovery.report(repair))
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
				announced: Option.isSome(found.announcedAt),
				number: found.number,
				pages: found.pages,
				postedAt: found.postedAt
			})),
			[
				{
					announced: false,
					number: ChapterNumber.make(242),
					pages: [
						'https://mangaberri.com/media/source/page/1600325',
						'https://mangaberri.com/media/source/page/1600326'
					],
					postedAt: Option.some(DateTime.makeUnsafe('2026-11-19T00:00:00Z'))
				},
				{
					announced: true,
					number: ChapterNumber.make(244),
					pages: [
						'https://mangaberri.com/media/source/page/1600325',
						'https://mangaberri.com/media/source/page/1600326'
					],
					postedAt: Option.some(DateTime.makeUnsafe('2026-11-20T00:00:00Z'))
				},
				{
					announced: false,
					number: ChapterNumber.make(243),
					pages: ['https://example.com/index.png'],
					postedAt: Option.none()
				}
			]
		)
		assert.strictEqual(fixture.callsTo('https://mangaberri.com/read/one-punch-man/50004'), 0)
		assert.strictEqual(fixture.callsTo('https://mangaberri.com/read/other-title/123'), 0)
	})
)

it.effect(
	'reads a dated webcomic card once and keeps the order of its pages',
	Effect.fnUntraced(function* () {
		const fixture = providers({
			[WEBCOMIC]: () =>
				response(`
				<article class="opm-card"><a id="161" href="/read/161"><h2><span class="sr-only">Chapter </span>161</h2></a></article>
				<article class="opm-card"><a id="158" href="/read/158"><h2 class="opm-card__num number" style="--n:3"><span class="sr-only">Chapter </span>158</h2>
				<div class="opm-card__foot caption"><time dateTime="2026-04-14T08:00:00Z">Apr 14, 2026</time></div></a></article>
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
	})
)

it.effect(
	'fills gaps from the index silently and announces what only it has above the saved chapters',
	Effect.fnUntraced(function* () {
		const indexed = {groups: {English: ['https://example.com/index.png']}}
		const fixture = providers({
			[MANGA]: () => response(release(247)),
			[MANGA_INDEX]: () => response(encodeIndex({chapters: {'245': indexed, '247': indexed}})),
			[WEBCOMIC_INDEX]: () => response(ARCHIVE_BODY)
		})
		assert.deepStrictEqual(
			Array.map((yield* fixture.round([chapter('manga', 244), chapter('manga', 246)])).fresh, found => [
				keyOf(found),
				Option.isSome(found.announcedAt)
			]),
			[
				[chapter('manga', 245), false],
				[chapter('manga', 247), true],
				[chapter('webcomic', 160), false]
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
			Array.map((yield* fixture.round()).fresh, found => [keyOf(found), found.pages]),
			[
				[ChapterIdentity.make({number: ChapterNumber.make(244), series: 'manga'}), ['https://example.com/en.png']],
				[ChapterIdentity.make({number: ChapterNumber.make(243.5), series: 'manga'}), ['https://example.com/en.png']]
			]
		)
	})
)

it.effect(
	'keeps healthy releases through an outage',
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
				{number: ChapterNumber.make(245), pages: ['https://example.com/reader.png']},
				{number: ChapterNumber.make(160), pages: ['https://example.com/archive.png']}
			]
		)
		assert.deepStrictEqual(Array.map(round.fresh, Struct.get('title')), ['', '', 'Archive'])
		assert.strictEqual(fixture.callsTo(WEBCOMIC), 1)
		assert.strictEqual(fixture.callsTo(MANGA_INDEX), 1)
		assert.strictEqual(fixture.callsTo(PAGES), 2)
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
		assert.deepStrictEqual(Array.map(round.fresh, Struct.get('title')), ['Archive'])
		assert.strictEqual(fixture.callsTo(PAGES), 6)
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
	'leaves the index alone while it is not due and the reader has the new pages',
	Effect.fnUntraced(function* () {
		const gone = 'https://example.com/gone.png'
		const saved = chapter('manga', 213)
		const fixture = providers({
			[MANGA]: () => response(release(213)),
			[PAGES]: () => response('<img data-page-image src="https://example.com/new.png">'),
			[gone]: () => response('', 410)
		})
		const found = yield* fixture.round([saved], [[saved, gone]], ['readers'])
		assert.deepStrictEqual(Array.map(found.revisions, keyOf), [saved])
		assert.strictEqual(fixture.callsTo(MANGA_INDEX), 0)
	})
)

it.effect(
	'repairs from the reader, or from the index if the reader still lists the missing page',
	Effect.fnUntraced(function* () {
		const gone = 'https://example.com/gone.png'
		const healthy = 'https://example.com/ok.png'
		const replacement = 'https://example.com/new.png'
		const live = 'https://mangaberri.com/read/one-punch-man/50001'
		const saved = [chapter('manga', 213), chapter('manga', 214), chapter('manga', 215)] as const
		const fixture = providers({
			[MANGA]: () => response(release(213) + release(214, 'Nov 21, 2026', live) + release(215)),
			[MANGA_INDEX]: () =>
				response(encodeIndex({chapters: {'213': {groups: {A: [healthy, gone], English: [healthy, replacement]}}}})),
			[live]: () => response(`<img data-page-image src="${replacement}">`),
			[PAGES]: () => response(`<img data-page-image src="${healthy}"><img data-page-image src="${gone}">`),
			[gone]: () => response('', 410),
			[healthy]: () => response('ok')
		})
		const found = yield* fixture.round(saved, [
			[saved[0], gone],
			[saved[0], healthy],
			[saved[1], gone]
		])
		assert.strictEqual(fixture.callsTo(PAGES), 1)
		assert.deepStrictEqual(
			Array.map(found.revisions, revision => [keyOf(revision), revision.pages]),
			[
				[saved[1], [replacement]],
				[saved[0], [healthy, replacement]]
			]
		)
		assert.isEmpty(found.fresh)
	})
)

it.effect(
	'takes no page known to be gone from before, so two dead sources never take turns',
	Effect.fnUntraced(function* () {
		const [before, gone] = ['https://example.com/before.png', 'https://example.com/gone.png']
		const saved = chapter('manga', 213)
		const fixture = providers({
			[MANGA]: () => response(release(213)),
			[MANGA_INDEX]: () => response(encodeIndex({chapters: {'213': {groups: {English: [before]}}}})),
			[PAGES]: () => response(`<img data-page-image src="${before}">`),
			[gone]: () => response('', 410)
		})
		const found = yield* fixture.round([saved], [[saved, gone]], SourceKind.literals, [before])
		assert.isEmpty(found.revisions)
		assert.strictEqual(fixture.callsTo(before), 0)
	})
)
