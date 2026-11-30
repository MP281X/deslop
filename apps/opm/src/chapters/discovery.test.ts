import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Struct} from 'effect'

import {Chapter, ChapterNumber, Post, keyOf} from './contract.ts'
import type {Series} from './contract.ts'
import {
	alreadyAnnounced,
	chaptersFromIndex,
	missingRanges,
	pagesFromReader,
	postsFromReader,
	revisionCandidates,
	roundChapters
} from './discovery.ts'

function releasePost(number: number, revised: boolean, at: string, link: string, series: Series = 'manga') {
	return Post.make({
		links: [link],
		number: ChapterNumber.make(number),
		postedAt: DateTime.makeUnsafe(at),
		revised,
		series
	})
}

function chapter(series: Series, number: number, notified: boolean, postedAt = Option.none<DateTime.Utc>()) {
	return Chapter.make({
		notified,
		number: ChapterNumber.make(number),
		pages: ['https://example.com/page.png'],
		postedAt,
		revisedAt: Option.none(),
		series,
		source: `https://cubari.moe/read/gist/JYHJU/${number}/1/`,
		title: ''
	})
}

it('announces index releases above the series high while silently filling gaps and keeping known chapters', () => {
	assert.deepStrictEqual(
		roundChapters(
			[chapter('webcomic', 156, true), chapter('webcomic', 158, true), chapter('manga', 243, true)],
			[],
			[
				{
					chapters: Array.map([155, 156, 157, 158, 159, 160], number => chapter('webcomic', number, true)),
					kind: 'webcomic'
				}
			]
		).backfilled,
		[chapter('webcomic', 157, true), chapter('webcomic', 159, false), chapter('webcomic', 160, false)]
	)
})

it('reads dated English releases from the MangaBerri listing, not raws or other titles', () => {
	assert.deepStrictEqual(
		postsFromReader(
			`
		<a data-chapter-group="chapters" data-chapter-name="244 chapter 244" href="https://mangaberri.com/read/one-punch-man/50003"><strong>Chapter 244</strong><span>80 views · Nov 20, 2026 <span class="pink">↗</span></span></a>
		<a data-chapter-group="raws" data-chapter-name="245 chapter 245" href="https://mangaberri.com/read/one-punch-man/50004"><strong>Chapter 245</strong><span>80 views · Nov 24, 2026</span></a>
		<a data-chapter-group="chapters" data-chapter-name="1 chapter 1" href="https://mangaberri.com/read/other-title/123"><strong>Chapter 1</strong><span>80 views · Nov 24, 2026</span></a>
	`,
			'manga'
		),
		[
			Post.make({
				links: ['https://mangaberri.com/read/one-punch-man/50003'],
				number: ChapterNumber.make(244),
				postedAt: DateTime.makeUnsafe('2026-11-20T00:00:00Z'),
				revised: false,
				series: 'manga'
			})
		]
	)
})

it('reads each dated webcomic card once, ignoring its second link and an undated card', () => {
	assert.deepStrictEqual(
		postsFromReader(
			`
		<article><a class="line-clamp-2 block" id="161" href="/read/161">Chapter 161</a></article>
		<article><a class="line-clamp-2 block" id="160" href="/read/160">Chapter 160</a></h2>
		<div><span>Updated:</span><time class="text-black font-bold" dateTime="2026-07-12T07:07:33.206Z">July 12, 2026</time></div>
		<a class="rough-btn" aria-label="Read Chapter 160" href="/read/160">READ NOW 👊</a></article>
	`,
			'webcomic'
		),
		[
			Post.make({
				links: ['https://opmwc.anwinsharon.com/read/160'],
				number: ChapterNumber.make(160),
				postedAt: DateTime.makeUnsafe('2026-07-12T07:07:33.206Z'),
				revised: false,
				series: 'webcomic'
			})
		]
	)
})

it('reads MangaBerri page images in order, excluding other images on the page', () => {
	assert.deepStrictEqual(
		pagesFromReader(
			`
		<img class="site-logo" src="/media/library/branding/site-logo.webp" alt="MangaBerri">
		<img decoding="async" fetchpriority="high" src="https://mangaberri.com/media/source/page/1600325" alt="One Punch Man, chapter 244, page 1" loading="eager" data-page-image >
		<img decoding="async" fetchpriority="low" src="https://mangaberri.com/media/source/page/1600326" alt="One Punch Man, chapter 244, page 2" loading="lazy" data-page-image >
	`,
			'manga'
		),
		Option.some([
			'https://mangaberri.com/media/source/page/1600325',
			'https://mangaberri.com/media/source/page/1600326'
		])
	)
})

it('reads ordered webcomic pages from the reader payload, not its social preview', () => {
	assert.deepStrictEqual(
		pagesFromReader(
			`
		<meta property="og:image" content="https://opm-images.anwinsharon.com/image?id=cover">
		<script>self.__next_f.push([1,"a:[\\"$\\",\\"$Le\\",null,{\\"urls\\":[\\"https://opm-images.anwinsharon.com/image?id=1OmZdwCqGalZg3X5i4VYsZRkDjMLHvVkk\\",\\"https://opm-images.anwinsharon.com/image?id=18hXAJg14hfJCL1eXEqMyS68QGYZJqkCh\\"]}]\\n"])</script>
	`,
			'webcomic'
		),
		Option.some([
			'https://opm-images.anwinsharon.com/image?id=1OmZdwCqGalZg3X5i4VYsZRkDjMLHvVkk',
			'https://opm-images.anwinsharon.com/image?id=18hXAJg14hfJCL1eXEqMyS68QGYZJqkCh'
		])
	)
})

it('reads an index chapter once per number, from its first translated group of https pages', () => {
	const group = {English: ['https://example.com/en.png']}
	assert.deepStrictEqual(
		Array.map(
			chaptersFromIndex(
				{
					chapters: {
						'1e12': {groups: group, release_date: Option.none(), title: Option.none()},
						'123suffix': {groups: group, release_date: Option.none(), title: Option.none()},
						'243.5': {groups: group, release_date: Option.none(), title: Option.none()},
						'243.50': {groups: group, release_date: Option.none(), title: Option.none()},
						'244': {
							groups: {Japanese: ['https://example.com/jp.png'], ...group},
							release_date: Option.none(),
							title: Option.none()
						},
						'245': {
							groups: {English: ['http://example.com/en.png']},
							release_date: Option.none(),
							title: Option.none()
						},
						Infinity: {groups: group, release_date: Option.none(), title: Option.none()},
						NaN: {groups: group, release_date: Option.none(), title: Option.none()}
					}
				},
				'manga'
			),
			found => `${found.number} ${Array.join(found.pages, ' ')}`
		),
		['244 https://example.com/en.png', '243.5 https://example.com/en.png']
	)
})

function only(page: string) {
	return {groups: {English: [page]}, release_date: Option.none(), title: Option.none()}
}

it('drops a chapter none of whose pages the reader would load', () => {
	assert.deepStrictEqual(
		Array.map(
			chaptersFromIndex(
				{
					chapters: {
						'1': only('https://example.com/ok.png'),
						'2': only('https://localhost/private.png'),
						'3': only('https://127.0.0.1/private.png'),
						'4': only('https://93.184.216.34/page.png'),
						'5': only('https://[::1]/private.png'),
						'6': only('https://printer.local/page.png'),
						'7': only('https://cdn.localhost/page.png')
					}
				},
				'manga'
			),
			found => found.number
		),
		[1]
	)
})

it('reports each run of missing whole numbers once, however far apart its neighbours', () => {
	assert.deepStrictEqual(
		missingRanges(
			Array.map([230, 233, 233.5, 234, 1e12], number => chapter('manga', number, true)),
			'manga'
		),
		[
			{from: 231, to: 232},
			{from: 235, to: 1e12 - 1}
		]
	)
	assert.deepStrictEqual(missingRanges([chapter('manga', 243.5, true)], 'manga'), [])
})

it('tries the first post of a new chapter and the newest revision of a known one first', () => {
	assert.deepStrictEqual(
		Array.map(
			revisionCandidates(
				[
					releasePost(244, false, '2026-11-18T09:00:00Z', 'https://cubari.moe/read/imgchest/first/'),
					releasePost(244, false, '2026-11-18T10:00:00Z', 'https://cubari.moe/read/imgchest/repost/'),
					releasePost(243, true, '2026-11-18T09:01:00Z', 'https://cubari.moe/read/imgchest/older/'),
					releasePost(243, true, '2026-11-18T09:02:00Z', 'https://cubari.moe/read/imgchest/newer/')
				],
				[chapter('manga', 243, true, Option.some(DateTime.makeUnsafe('2026-11-01T00:00:00Z')))],
				[]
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

it('tries the primary reader before an older Cubari post for a missing chapter', () => {
	const archive = 'https://cubari.moe/read/imgchest/qe4gz2dzk7j/1/1/'
	const reader = 'https://opmwc.anwinsharon.com/read/158'
	assert.deepStrictEqual(
		Array.map(
			revisionCandidates(
				[
					releasePost(158, false, '2026-04-03T00:00:00Z', archive, 'webcomic'),
					releasePost(158, false, '2026-04-14T08:00:00Z', reader, 'webcomic')
				],
				[],
				[]
			),
			group => [group[0], Array.flatMap(group[1], candidate => candidate.links)]
		),
		[[keyOf({number: ChapterNumber.make(158), series: 'webcomic'}), [reader, archive]]]
	)
})

it('still announces a MangaBerri release first found after midnight without announcing old chapters', () => {
	const link = 'https://mangaberri.com/read/one-punch-man/50003'
	const post = releasePost(244, false, '2026-11-20T00:00:00Z', link)
	assert.isFalse(alreadyAnnounced(post, link, DateTime.makeUnsafe('2026-11-21T00:01:00Z')))
	assert.isTrue(alreadyAnnounced(post, link, DateTime.makeUnsafe('2026-11-22T00:01:00Z')))
})

it('keeps the pages the reader brings in the round the index brings the same chapter', () => {
	const fromReader = Chapter.make({
		...Struct.pick(chapter('manga', 244, false), Struct.keys(Chapter.fields)),
		pages: ['https://example.com/reader.png']
	})
	assert.deepStrictEqual(
		roundChapters(
			[],
			[fromReader],
			[{chapters: [chapter('manga', 243, true), chapter('manga', 244, true)], kind: 'manga'}]
		),
		{backfilled: [chapter('manga', 243, true)], fresh: [fromReader], revisions: []}
	)
})
