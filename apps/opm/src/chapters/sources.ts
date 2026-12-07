import {
	Array,
	Boolean,
	DateTime,
	Filter,
	Function,
	HashMap,
	HashSet,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Base64Url} from 'effect/encoding'
import {NetAddress} from 'effect/net'

import {ChapterNumberFromString, Chapter, ChapterKey, ChapterNumber, Post, keyOf} from './contract.ts'
import type {ChapterIdentity, ChapterState, CubariSeries, DeadLink, Series} from './contract.ts'

const MANGA_RELEASE =
	/<a data-chapter-group="chapters"[^>]* href="(?<link>https:\/\/mangaberri\.com\/read\/one-punch-man\/\d+)">\s*<strong>Chapter (?<number>\d+(?:\.\d+)?)<\/strong>\s*<span>[^<]* · (?<date>[A-Z][a-z]{2} \d{1,2}, \d{4})/gu
const WEBCOMIC_RELEASE =
	/<a\b[^>]* href="(?<link>\/read\/(?<number>\d+(?:\.\d+)?))">Chapter [^<]+<\/a>(?:(?!<\/article>)[\s\S])*?<time\b[^>]* dateTime="(?<date>[^"]+)"/gu

const MANGA_PAGE = /<img\b[^>]*\ssrc="(?<link>[^"]+)"[^>]*\sdata-page-image\s*\/?\s*>/gu
const WEBCOMIC_CHUNK = /<script>self\.__next_f\.push\(\[1,(?<chunk>"(?:[^"\\]|\\.)*")\]\)<\/script>/gu

// The proxy cubari's community index once used; the link it wraps still loads.
const WRAPPED = /^https:\/\/services\.f-ck\.me\/v1\/image\/(?<encoded>[\w+/=-]+)$/u

// A scanlation group named for untranslated pages.
const RAW_GROUP = /\b(?:raws?|japanese|jp)\b/iu

export const CUBARI =
	/https:\/\/cubari\.moe\/read\/(?<source>imgchest|imgur|gist)\/(?<slug>[\w-]+)(?:\/(?<chapter>[\d.]+))?/u

export const READERS = {manga: 'https://mangaberri.com/title/one-punch-man', webcomic: 'https://opmwc.anwinsharon.com/'}
export const INDEXES = {manga: 'OPM', webcomic: 'JYHJU'}
// Releases whose posts link only dead readers, with a translation that still loads: webcomic 158 from https://www.reddit.com/r/OPMFolk/comments/1sbfbrf/, manga 233 from its r/OPMFolk post, and 234 to 237 from @Floppysterino's gist, which numbers them two lower.
export const ARCHIVE_POSTS = Array.map(
	[
		{number: 158, postedAt: '2026-04-03T00:00:00Z', series: 'webcomic', slug: 'qe4gz2dzk7j'},
		{number: 233, postedAt: '2026-06-17T16:11:12Z', series: 'manga', slug: 'ne7bjjlnm45'},
		{number: 234, postedAt: '2026-07-01T21:47:46Z', series: 'manga', slug: 'na7kblmpm78'},
		{number: 235, postedAt: '2026-07-15T18:08:27Z', series: 'manga', slug: 'qb4zovevv7j'},
		{number: 236, postedAt: '2026-07-29T21:13:30Z', series: 'manga', slug: 'n87wo5da3yx'},
		{number: 237, postedAt: '2026-08-12T19:06:58Z', series: 'manga', slug: '9249q2bzmyn'}
	] as const,
	release =>
		Post.make({
			links: [`https://cubari.moe/read/imgchest/${release.slug}/1/1/`],
			number: ChapterNumber.make(release.number),
			postedAt: DateTime.makeUnsafe(release.postedAt),
			revised: false,
			series: release.series
		})
)

type JsonString = typeof JsonString.Type
const JsonString = Schema.fromJsonString(Schema.String)
type JsonPages = typeof JsonPages.Type
const JsonPages = Schema.fromJsonString(Schema.Array(Schema.String))

// A new chapter tries the primary reader first, then the oldest fallback. A saved chapter takes the newest explicit revision that reads. A repair takes the newest other link, since its saved pages are gone.
export function revisionCandidates(
	posts: readonly Post[],
	current: readonly ChapterState[],
	deadLinks: readonly DeadLink[],
	repairing: HashSet.HashSet<ChapterKey> = HashSet.empty()
) {
	const known = HashMap.fromIterable(Array.map(current, chapter => [keyOf(chapter), chapter] as const))
	const dead = HashSet.fromIterable(Array.map(deadLinks, item => `${item.key}\u0000${item.link}`))
	const byPosted = Order.mapInput(
		DateTime.Order,
		(candidate: {links: Post['links']; post: Post}) => candidate.post.postedAt
	)
	const newestOther = pipe(
		Boolean.Order,
		Order.mapInput((candidate: {links: Post['links']; post: Post}) => CUBARI.test(candidate.links[0])),
		Order.combine(Order.flip(byPosted))
	)
	return pipe(
		posts,
		Array.filterMap(post => {
			const key = keyOf(post)
			const saved = Option.getOrUndefined(HashMap.get(known, key))
			const repairingKey = saved !== undefined && HashSet.has(repairing, key)
			return pipe(
				post.links,
				Array.filter(
					link =>
						!HashSet.has(dead, `${key}\u0000${link}`) &&
						Option.match(Option.fromUndefinedOr(saved), {
							onNone: Function.constTrue,
							onSome: item =>
								Boolean.match(repairingKey, {
									onFalse: () =>
										post.revised &&
										pipe(
											item.revisedAt,
											Option.orElse(() => item.postedAt),
											Option.match({
												onNone: Function.constTrue,
												onSome: at => DateTime.isGreaterThan(post.postedAt, at)
											})
										) &&
										link !== item.source,
									onTrue: () => link !== item.source
								})
						})
				),
				Array.match({onEmpty: () => Result.failVoid, onNonEmpty: links => Result.succeed({links, post})})
			)
		}),
		Array.groupBy(candidate => keyOf(candidate.post)),
		Record.toEntries,
		Array.map(
			group =>
				[
					ChapterKey.make(group[0]),
					Array.sort(
						group[1],
						pipe(
							known,
							HashMap.get(group[0]),
							Option.match({
								onNone: () =>
									pipe(
										Boolean.Order,
										Order.mapInput((candidate: {links: Post['links']; post: Post}) => CUBARI.test(candidate.links[0])),
										Order.combine(byPosted)
									),
								onSome: () => {
									if (HashSet.has(repairing, group[0])) return newestOther
									return Order.flip(byPosted)
								}
							})
						)
					)
				] as const
		)
	)
}

export function numbersOf(chapters: readonly ChapterIdentity[], kind: Series) {
	return Array.filterMap(chapters, chapter =>
		Boolean.match(chapter.series === kind, {
			onFalse: () => Result.failVoid,
			onTrue: () => Result.succeed(chapter.number)
		})
	)
}

// The runs of whole numbers no chapter fills between two neighbouring known chapters, such as 231 to 232 before a source exists; one run per gap, however far apart its ends.
export function missingRanges(chapters: readonly ChapterIdentity[], kind: Series) {
	const numbers = pipe(numbersOf(chapters, kind), Array.dedupe, Array.sort(Order.Number))
	return pipe(
		numbers,
		Array.zip(Array.drop(numbers, 1)),
		Array.filterMap(pair => {
			const from = Math.floor(pair[0]) + 1
			const to = Math.ceil(pair[1]) - 1
			if (from > to) return Result.failVoid
			return Result.succeed({from: ChapterNumber.make(from), to: ChapterNumber.make(to)})
		})
	)
}

// Weigh both sources against the catalogue at the start of the round. A release both bring keeps the reader's pages, and only an explicit revision can replace pages already saved.
export function roundChapters(
	current: readonly ChapterState[],
	fromReaders: readonly Chapter[],
	indexes: readonly {chapters: readonly Chapter[]; kind: Series}[]
) {
	const known = HashSet.fromIterable(Array.map(current, keyOf))
	const [fresh, revisions] = Array.partition(
		fromReaders,
		Filter.fromPredicate(chapter => !HashSet.has(known, keyOf(chapter)))
	)
	const found = HashSet.fromIterable(Array.map(fresh, keyOf))
	return {
		backfilled: Array.flatMap(indexes, index => {
			const unknown = Array.filter(
				index.chapters,
				chapter => !HashSet.has(known, keyOf(chapter)) && !HashSet.has(found, keyOf(chapter))
			)
			const numbers = numbersOf(current, index.kind)
			if (!Array.isReadonlyArrayNonEmpty(numbers)) return unknown
			const low = Array.min(numbers, Order.Number)
			const high = Array.max(numbers, Order.Number)
			return pipe(
				unknown,
				Array.filter(chapter => chapter.number > low),
				Array.map(chapter =>
					Chapter.make({...Struct.pick(chapter, Struct.keys(Chapter.fields)), notified: chapter.number <= high})
				)
			)
		}),

		fresh,
		revisions
	}
}

// MangaBerri gives a date without a time. Keep the next day eligible so rounding down to midnight cannot swallow an alert.

// What the reader's page loader admits: a name on the public internet over https, never plain http, an address typed as numbers or a name on the local network.

// Only a link the reader loads reaches the iPhone, which loads every page it is given; the dead proxy's links unwrap to the file they point at.
function publicLink(link: string) {
	return pipe(
		Option.fromNullishOr(WRAPPED.exec(link)?.groups?.['encoded']),
		Option.match({
			onNone: () => Option.some(link),
			onSome: encoded => Result.getSuccess(Base64Url.decodeString(encoded))
		}),
		Option.filter((candidate: string) =>
			Option.exists(
				Option.fromNullishOr(URL.parse(candidate)),
				url =>
					url.protocol === 'https:' &&
					url.hostname !== '' &&
					url.hostname !== 'localhost' &&
					!String.endsWith(url.hostname, '.local') &&
					!String.endsWith(url.hostname, '.localhost') &&
					!String.includes(url.hostname, ':') &&
					!Result.isSuccess(NetAddress.ipFromString(url.hostname)) &&
					Option.isNone(String.match(url.hostname, /^[\d.]+$/u))
			)
		)
	)
}

// A group's pages, if every URL is admitted and the group fits in a chapter; the dead proxy's error texts drop.
function groupPages(pages: CubariSeries['chapters'][string]['groups'][string]) {
	return Option.liftPredicate(
		Array.getSomes(
			Array.map(pages, (page: CubariSeries['chapters'][string]['groups'][string][number]) => {
				if (Predicate.isString(page)) return publicLink(page)
				return publicLink(page.src)
			})
		),
		// Chapters run to a few dozen pages; the iPhone lays out every page of the list it is given.
		links => Array.isReadonlyArrayNonEmpty(links) && links.length === pages.length && links.length <= 500
	)
}

export function pagesFromReader(kind: Series) {
	return (html: string) => {
		if (kind === 'webcomic') {
			// The Next.js page payload carries the ordered URLs, not the rendered HTML.
			return pipe(
				html,
				String.matchAll(WEBCOMIC_CHUNK),
				Array.findFirst(match =>
					pipe(
						Schema.decodeUnknownOption(JsonString)(match.groups?.['chunk']),
						Option.flatMap(String.match(/(?<="urls":)\[[^\]\r\n]+\]/u)),
						Option.flatMap(pages => Schema.decodeOption(JsonPages)(pages[0])),
						Option.flatMap(groupPages)
					)
				)
			)
		}
		return pipe(
			String.matchAll(html, MANGA_PAGE),
			Array.fromIterable,
			Array.map(match => match.groups?.['link'] ?? ''),
			groupPages
		)
	}
}
// The first group with admissible page URLs, raws last, so English translations come first.
export function pagesOf(series: CubariSeries, chapter: string) {
	return Option.flatMap(Option.fromNullishOr(series.chapters[chapter]), found =>
		pipe(
			Record.toEntries(found.groups),
			Array.sort(Order.mapInput(Boolean.Order, (group: readonly [string, unknown]) => RAW_GROUP.test(group[0]))),
			Array.map(group => groupPages(group[1])),
			Array.getSomes,
			Array.head
		)
	)
}

// The chapter's own name from "Chapter 225: New Blood 3"; a title of only the number or a scanlation note has none.
export function nameOf(title: string) {
	const name = String.trim(String.replace(title, /^.*?(?:Chapter|OPM(?:\s+WC)?)\s+[\d.]+\s*[:–—-]?\s*/iu, ''))
	return pipe(
		name,
		String.match(/^(?:translated|english(?:\s+translations?)?|translations?|raw)$/iu),
		Option.match({onNone: () => name, onSome: Function.constant('')})
	)
}

export function postsFromReader(kind: Series) {
	return (html: string) => {
		const manga = kind === 'manga'
		return pipe(
			String.matchAll(html, Boolean.match(manga, {onFalse: () => WEBCOMIC_RELEASE, onTrue: () => MANGA_RELEASE})),
			Array.fromIterable,
			Array.map(match => {
				const date = match.groups?.['date']
				const link = match.groups?.['link']
				if (date === undefined || link === undefined) return Option.none()
				return Option.map(
					Option.all({
						number: Schema.decodeUnknownOption(ChapterNumberFromString)(match.groups?.['number']),
						postedAt: DateTime.make(Boolean.match(manga, {onFalse: () => date, onTrue: () => `${date} UTC`}))
					}),
					found => Post.make({...found, links: [new URL(link, READERS[kind]).href], revised: false, series: kind})
				)
			}),
			Array.getSomes
		)
	}
}
export function chaptersFromIndex(index: CubariSeries, kind: Series) {
	return pipe(
		Record.toEntries(index.chapters),
		Array.filterMap(entry =>
			pipe(
				Option.all({number: Schema.decodeOption(ChapterNumberFromString)(entry[0]), pages: pagesOf(index, entry[0])}),
				Option.map(found =>
					Chapter.make({
						...found,
						notified: true,
						postedAt: Boolean.match(kind === 'webcomic', {
							onFalse: () => pipe(entry[1].release_date, Option.map(Record.values), Option.flatMap(Array.head)),
							onTrue: () => Option.none()
						}),
						revisedAt: Option.none(),
						series: kind,
						source: `https://cubari.moe/read/gist/${INDEXES[kind]}/${entry[0]}/1/`,
						title: nameOf(Option.getOrElse(Option.flatten(entry[1].title), Function.constant('')))
					})
				),
				Result.fromOption(Function.constUndefined)
			)
		),
		Array.dedupeWith((left, right) => left.number === right.number)
	)
}

export type Provider = typeof Provider.Type
const Provider = Schema.Literals(['mangaberri', 'opmwc', 'cubari'])
export type ProviderStage = typeof ProviderStage.Type
const ProviderStage = Schema.Literals(['releases', 'pages', 'series'])

export function rangeLabel(kind: Series) {
	return (range: {from: ChapterNumber; to: ChapterNumber}) => {
		if (range.from === range.to) return `${kind}:${range.from}`
		return `${kind}:${range.from}-${range.to}`
	}
}
