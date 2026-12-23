import {
	Number,
	Array,
	Boolean,
	DateTime,
	Filter,
	Function,
	HashMap,
	HashSet,
	MutableHashMap,
	MutableList,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Base64Url} from 'effect/encoding'
import {NetAddress} from 'effect/net'

import {ChapterNumberFromString, Chapter, ChapterNumber, Post, keyOf} from './contract.ts'
import type {ChapterIdentity, ChapterState, CubariSeries, DeadLink, Series, ChapterKey} from './contract.ts'

const MANGA_RELEASE =
	/<a\b(?=[^>]*\sdata-chapter-group=["']chapters["'])(?=[^>]*\shref=["'](?<link>(?:https:\/\/mangaberri\.com)?\/read\/one-punch-man\/\d+)["'])[^>]*>\s*<strong>\s*Chapter\s+(?<number>\d+(?:\.\d+)?)\s*<\/strong>\s*<span>[^<]*?·\s*(?<date>[A-Z][a-z]{2} \d{1,2}, \d{4})/gu
const WEBCOMIC_RELEASE =
	/<a\b[^>]*\shref=["'](?<link>\/read\/(?<number>\d+(?:\.\d+)?))["'][^>]*>\s*Chapter [^<]+<\/a>(?:(?!<\/article>)[\s\S])*?<time\b[^>]*\sdate[Tt]ime=["'](?<date>[^"']+)["']/gu

const MANGA_PAGE = /<img\b[^>]*\sdata-page-image(?=[\s=/>])[^>]*>/gu
const WEBCOMIC_CHUNK =
	/<script\b[^>]*>\s*self\.__next_f\.push\(\[1,\s*(?<chunk>"(?:[^"\\]|\\.)*")\]\)\s*;?\s*<\/script>/gu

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
			series: release.series
		})
)

export type JsonString = typeof JsonString.Type
export const JsonString = Schema.fromJsonString(Schema.String)
export type JsonPages = typeof JsonPages.Type
export const JsonPages = Schema.fromJsonString(Schema.Array(Schema.String))

type Candidate = {links: Post['links']; post: Post}

// MutableHashMap preserves discovery order even for separate posts with equal chapter identities.
function groupCandidates(candidates: readonly Candidate[]) {
	const groups = MutableHashMap.empty<ChapterKey, MutableList.MutableList<Candidate>>()
	for (const candidate of candidates) {
		MutableHashMap.modifyAt(groups, keyOf(candidate.post), existing => {
			const group = Option.getOrElse(existing, () => MutableList.make<Candidate>())
			MutableList.append(group, candidate)
			return Option.some(group)
		})
	}
	return Array.fromIterable(groups)
}

// A new chapter tries the primary reader first, then the oldest fallback. A saved chapter is read again only for a repair, which tries newer alternatives before rechecking the original reader.
export function revisionCandidates(
	posts: readonly Post[],
	current: readonly ChapterState[],
	deadLinks: readonly DeadLink[],
	repairing: HashSet.HashSet<ChapterKey> = HashSet.empty()
) {
	const known = HashMap.fromIterable(Array.map(current, chapter => Tuple.make(keyOf(chapter), chapter)))
	const dead = HashSet.fromIterable(Array.map(deadLinks, item => Tuple.make(item.key, item.link)))
	const sameSourceLast = Order.mapInput(Boolean.Order, (candidate: Candidate) =>
		pipe(
			known,
			HashMap.get(keyOf(candidate.post)),
			Option.exists(saved => saved.source === candidate.links[0])
		)
	)
	const byPosted = Order.mapInput(DateTime.Order, (candidate: Candidate) => candidate.post.postedAt)
	const primaryFirst = Order.mapInput(Boolean.Order, (candidate: Candidate) => CUBARI.test(candidate.links[0]))
	return pipe(
		posts,
		Array.filterMap(post => {
			const key = keyOf(post)
			const saved = Option.getOrUndefined(HashMap.get(known, key))
			return pipe(
				post.links,
				Array.filter(
					link =>
						!HashSet.has(dead, [key, link] as const) && (Predicate.isUndefined(saved) || HashSet.has(repairing, key))
				),
				Array.match({onEmpty: () => Result.failVoid, onNonEmpty: links => Result.succeed({links, post})})
			)
		}),
		groupCandidates,
		Array.map(group =>
			Tuple.make(
				group[0],
				Array.sort(
					MutableList.toArray(group[1]),
					Order.combine(
						sameSourceLast,
						Order.combine(primaryFirst, HashMap.has(known, group[0]) ? Order.flip(byPosted) : byPosted)
					)
				)
			)
		)
	)
}

export function numbersOf(chapters: readonly Schema.Struct.Type<typeof ChapterIdentity.fields>[], kind: Series) {
	return Array.filterMap(chapters, chapter =>
		chapter.series === kind ? Result.succeed(chapter.number) : Result.failVoid
	)
}

// The runs of whole numbers no chapter fills between two neighbouring known chapters, such as 231 to 232 before a source exists; one run per gap, however far apart its ends.
export function missingRanges(chapters: readonly Schema.Struct.Type<typeof ChapterIdentity.fields>[], kind: Series) {
	const numbers = pipe(numbersOf(chapters, kind), Array.dedupe, Array.sort(Order.Number))
	return pipe(
		numbers,
		Array.zip(Array.drop(numbers, 1)),
		Array.filterMap(pair => {
			const from = Number.increment(Math.floor(pair[0]))
			const to = Number.decrement(Math.ceil(pair[1]))
			if (from > to) return Result.failVoid
			return Result.succeed({from: ChapterNumber.make(from), to: ChapterNumber.make(to)})
		})
	)
}

// Weigh both sources against the catalogue at the start of the round. A release both bring keeps the reader's pages, and only a repair can replace pages already saved.
export function roundChapters(
	current: readonly ChapterState[],
	fromReaders: readonly Chapter[],
	indexes: readonly {chapters: readonly Chapter[]; kind: Series}[],
	now: DateTime.Utc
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
					Chapter.make({
						...Struct.pick(chapter, Struct.keys(Chapter.fields)),
						announcedAt: chapter.number > high ? Option.some(now) : Option.none()
					})
				)
			)
		}),

		fresh,
		revisions
	}
}

// Only a link the reader loads reaches the iPhone, which loads every page it is given; the dead proxy's links unwrap to the file they point at. The loader admits a name on the public internet over https, never plain http, an address typed as numbers or a name on the local network.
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
					!String.isEmpty(url.hostname) &&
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
				Array.fromIterable,
				Array.map(match => Schema.decodeUnknownOption(JsonString)(match.groups?.['chunk'])),
				Option.all,
				Option.map(Array.join('')),
				Option.flatMap(String.match(/"urls"\s*:\s*(?<pages>\[[^\]\r\n]+\])/u)),
				Option.flatMap(match => Schema.decodeUnknownOption(JsonPages)(match.groups?.['pages'])),
				Option.flatMap(groupPages)
			)
		}
		return pipe(
			String.matchAll(html, MANGA_PAGE),
			Array.fromIterable,
			Array.map(match => {
				const url = pipe(
					match[0],
					String.match(/\ssrc=["'](?<url>[^"']+)["']/u),
					Option.map(found => found.groups?.['url'] ?? ''),
					Option.getOrElse(Function.constant('')),
					String.replaceAll('&amp;', '&')
				)
				return String.startsWith(url, '/') ? (URL.parse(url, READERS.manga)?.href ?? '') : url
			}),
			groupPages
		)
	}
}
// An untranslated release must leave the number free for the English chapter.
export function pagesOf(series: CubariSeries, chapter: string) {
	return Option.flatMap(Option.fromNullishOr(series.chapters[chapter]), found =>
		pipe(
			Record.toEntries(found.groups),
			Array.filter(group => !RAW_GROUP.test(group[0])),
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
			String.matchAll(html, manga ? MANGA_RELEASE : WEBCOMIC_RELEASE),
			Array.fromIterable,
			Array.map(match => {
				const date = match.groups?.['date']
				const link = match.groups?.['link']
				if (Predicate.isUndefined(date) || Predicate.isUndefined(link)) return Option.none()
				return Option.map(
					Option.all({
						number: Schema.decodeUnknownOption(ChapterNumberFromString)(match.groups?.['number']),
						postedAt: DateTime.make(manga ? `${date} UTC` : date)
					}),
					found => Post.make({...found, links: [new URL(link, READERS[kind]).href], series: kind})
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
						announcedAt: Option.none(),
						postedAt:
							kind === 'webcomic'
								? Option.none()
								: pipe(entry[1].release_date, Option.map(Record.values), Option.flatMap(Array.head)),
						revisedAt: Option.none(),
						series: kind,
						source: `https://cubari.moe/read/gist/${INDEXES[kind]}/${entry[0]}/1/`,
						title: entry[1].title.pipe(Option.flatten, Option.getOrElse(Function.constant('')), nameOf)
					})
				),
				Result.fromOption(Function.constUndefined)
			)
		),
		Array.dedupeWith((left, right) => left.number === right.number)
	)
}

export type Provider = typeof Provider.Type
export const Provider = Schema.Literals(['mangaberri', 'opmwc', 'cubari'])
export type ProviderStage = typeof ProviderStage.Type
export const ProviderStage = Schema.Literals(['releases', 'pages', 'series'])

export function rangeLabel(kind: Series) {
	return (range: {from: ChapterNumber; to: ChapterNumber}) => {
		if (range.from === range.to) return `${kind}:${range.from}`
		return `${kind}:${range.from}-${range.to}`
	}
}
