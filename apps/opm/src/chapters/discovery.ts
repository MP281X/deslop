import {
	Array,
	Boolean,
	Cache,
	Cause,
	DateTime,
	Duration,
	Effect,
	Exit,
	Filter,
	Function,
	HashMap,
	HashSet,
	Option,
	Order,
	Predicate,
	Record,
	Ref,
	Result,
	Schedule,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Base64Url} from 'effect/encoding'
import {HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {NetAddress} from 'effect/net'

import {
	Chapter,
	ChapterKey,
	ChapterNumber,
	ChapterNumberFromString,
	CubariSeries,
	DeadLink,
	Post,
	Series,
	keyOf
} from './contract.ts'
import type {ChapterIdentity, ChapterState, ChaptersError} from './contract.ts'

const READER_PROVIDER = {manga: 'mangaberri', webcomic: 'opmwc'} satisfies Record<Series, Provider>

const MANGA_RELEASE =
	/<a data-chapter-group="chapters"[^>]* href="(?<link>https:\/\/mangaberri\.com\/read\/one-punch-man\/\d+)">\s*<strong>Chapter (?<number>\d+(?:\.\d+)?)<\/strong>\s*<span>[^<]* · (?<date>[A-Z][a-z]{2} \d{1,2}, \d{4})/gu
const WEBCOMIC_RELEASE =
	/<a\b[^>]* href="(?<link>\/read\/(?<number>\d+(?:\.\d+)?))">Chapter [^<]+<\/a>(?:(?!<\/article>)[\s\S])*?<time\b[^>]* dateTime="(?<date>[^"]+)"/gu

const MANGA_PAGE = /<img\b[^>]*\ssrc="(?<link>[^"]+)"[^>]*\sdata-page-image\s*\/?\s*>/gu
const WEBCOMIC_CHUNK = /<script>self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)<\/script>/gu

const CUBARI = /https:\/\/cubari\.moe\/read\/(?<source>imgchest|imgur|gist)\/(?<slug>[\w-]+)(?:\/(?<chapter>[\d.]+))?/u

// The proxy cubari's community index once used; the link it wraps still loads.
const WRAPPED = /^https:\/\/services\.f-ck\.me\/v1\/image\/(?<encoded>[\w+/=-]+)$/u

// A scanlation group named for untranslated pages.
const RAW_GROUP = /\b(?:raws?|japanese|jp)\b/iu

const READERS = {manga: 'https://mangaberri.com/title/one-punch-man', webcomic: 'https://opmwc.anwinsharon.com/'}
const BROWSER =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const INDEXES = {manga: 'OPM', webcomic: 'JYHJU'}
type Provider = typeof Provider.Type
const Provider = Schema.Literals(['mangaberri', 'opmwc', 'cubari'])
type ProviderStage = typeof ProviderStage.Type
const ProviderStage = Schema.Literals(['releases', 'pages', 'series'])

// Releases whose posts link only dead readers, with a translation that still loads: webcomic 158 from https://www.reddit.com/r/OPMFolk/comments/1sbfbrf/, manga 233 from its r/OPMFolk post, and 234 to 237 from @Floppysterino's gist, which numbers them two lower.
const ARCHIVE_POSTS = Array.map(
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

// A new chapter tries the primary reader first, then the oldest fallback. A saved chapter takes the newest explicit revision that reads.
// fallow-ignore-next-line unused-export -- Live readers no longer supply explicit revisions; the selection test uses posts marked revised.
export function revisionCandidates(
	posts: readonly Post[],
	current: readonly ChapterState[],
	deadLinks: readonly DeadLink[]
) {
	const known = HashMap.fromIterable(Array.map(current, chapter => [keyOf(chapter), chapter] as const))
	const dead = HashSet.fromIterable(Array.map(deadLinks, item => `${item.key}\u0000${item.link}`))
	const byPosted = Order.mapInput(
		DateTime.Order,
		(candidate: {links: Post['links']; post: Post}) => candidate.post.postedAt
	)
	return pipe(
		posts,
		Array.filterMap(post =>
			pipe(
				post.links,
				Array.filter(
					link =>
						!HashSet.has(dead, `${keyOf(post)}\u0000${link}`) &&
						pipe(
							known,
							HashMap.get(keyOf(post)),
							Option.match({
								onNone: Function.constTrue,
								onSome: item =>
									post.revised &&
									pipe(
										item.revisedAt,
										Option.orElse(() => item.postedAt),
										Option.match({onNone: Function.constTrue, onSome: at => DateTime.isGreaterThan(post.postedAt, at)})
									) &&
									link !== item.source
							})
						)
				),
				Array.match({onEmpty: () => Result.failVoid, onNonEmpty: links => Result.succeed({links, post})})
			)
		),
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
							HashMap.has(group[0]),
							Boolean.match({
								onFalse: () =>
									pipe(
										Boolean.Order,
										Order.mapInput((candidate: {links: Post['links']; post: Post}) => CUBARI.test(candidate.links[0])),
										Order.combine(byPosted)
									),
								onTrue: () => Order.flip(byPosted)
							})
						)
					)
				] as const
		)
	)
}

function numbersOf(chapters: readonly ChapterIdentity[], kind: Series) {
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

// Keep unknown index chapters on the first read; later keep only unknown chapters above the known minimum, marking those at or below the known maximum as notified.
function indexChapters(current: readonly ChapterIdentity[], chapters: readonly Chapter[], kind: Series) {
	const known = HashSet.fromIterable(Array.map(current, keyOf))
	const numbers = numbersOf(current, kind)
	if (!Array.isReadonlyArrayNonEmpty(numbers)) {
		return Array.filter(chapters, chapter => !HashSet.has(known, keyOf(chapter)))
	}
	const low = Array.min(numbers, Order.Number)
	const high = Array.max(numbers, Order.Number)
	return pipe(
		chapters,
		Array.filter(chapter => !HashSet.has(known, keyOf(chapter)) && chapter.number > low),
		Array.map(chapter =>
			Chapter.make({...Struct.pick(chapter, Struct.keys(Chapter.fields)), notified: chapter.number <= high})
		)
	)
}

// Weigh both sources against the catalogue at the start of the round. A release both bring keeps the reader's pages, and only an explicit revision can replace pages already saved.
function roundChapters(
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
		backfilled: Array.flatMap(indexes, index =>
			Array.filter(indexChapters(current, index.chapters, index.kind), chapter => !HashSet.has(found, keyOf(chapter)))
		),
		fresh,
		revisions
	}
}

function postsFromReader(html: string, kind: Series) {
	const manga = kind === 'manga'
	return pipe(
		String.matchAll(Boolean.match(manga, {onFalse: () => WEBCOMIC_RELEASE, onTrue: () => MANGA_RELEASE}))(html),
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

// MangaBerri gives a date without a time. Keep the next day eligible so rounding down to midnight cannot swallow an alert.
function alreadyAnnounced(post: Post, link: string, now: DateTime.Utc) {
	return pipe(
		post.postedAt,
		DateTime.distance(now),
		Duration.isGreaterThan(
			Boolean.match(post.series === 'manga' && !CUBARI.test(link), {
				onFalse: () => Duration.days(1),
				onTrue: () => Duration.days(2)
			})
		)
	)
}

// What the reader's page loader admits: a name on the public internet over https, never plain http, an address typed as numbers or a name on the local network.
function loadable(link: string) {
	return Option.exists(
		Option.fromNullishOr(URL.parse(link)),
		url =>
			url.protocol === 'https:' &&
			url.hostname !== '' &&
			url.hostname !== 'localhost' &&
			!String.endsWith('.local')(url.hostname) &&
			!String.endsWith('.localhost')(url.hostname) &&
			!String.includes(':')(url.hostname) &&
			!Result.isSuccess(NetAddress.ipFromString(url.hostname)) &&
			Option.isNone(String.match(/^[\d.]+$/u)(url.hostname))
	)
}

// Only a link the reader loads reaches the iPhone, which loads every page it is given; the dead proxy's links unwrap to the file they point at.
function publicLink(link: string) {
	return pipe(
		Option.fromNullishOr(WRAPPED.exec(link)?.groups?.['encoded']),
		Option.match({
			onNone: () => Option.some(link),
			onSome: encoded => Result.getSuccess(Base64Url.decodeString(encoded))
		}),
		Option.filter(loadable)
	)
}

function pageLink(page: CubariSeries['chapters'][string]['groups'][string][number]) {
	if (Predicate.isString(page)) return publicLink(page)
	return publicLink(page.src)
}

// A group's pages, if every URL is admitted and the group fits in a chapter; the dead proxy's error texts drop.
function groupPages(pages: CubariSeries['chapters'][string]['groups'][string]) {
	return Option.liftPredicate(
		Array.getSomes(Array.map(pages, pageLink)),
		// Chapters run to a few dozen pages; the iPhone lays out every page of the list it is given.
		links => Array.isReadonlyArrayNonEmpty(links) && links.length === pages.length && links.length <= 500
	)
}

function pagesFromReader(html: string, kind: Series) {
	if (kind === 'webcomic') {
		// The Next.js page payload carries the ordered URLs, not the rendered HTML.
		return Array.findFirst(String.matchAll(WEBCOMIC_CHUNK)(html), match =>
			pipe(
				Schema.decodeUnknownOption(JsonString)(match[1]),
				Option.flatMap(String.match(/(?<="urls":)\[[^\]\r\n]+\]/u)),
				Option.flatMap(pages => Schema.decodeOption(JsonPages)(pages[0])),
				Option.flatMap(groupPages)
			)
		)
	}
	return pipe(
		String.matchAll(MANGA_PAGE)(html),
		Array.fromIterable,
		Array.map(match => match.groups?.['link'] ?? ''),
		groupPages
	)
}

// The first group with admissible page URLs, raws last, so English translations come first.
function pagesOf(series: CubariSeries, chapter: string) {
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
function nameOf(title: string) {
	const name = String.trim(String.replace(/^.*?(?:Chapter|OPM(?:\s+WC)?)\s+[\d.]+\s*[:–—-]?\s*/iu, '')(title))
	return Option.match(String.match(/^(?:translated|english(?:\s+translations?)?|translations?|raw)$/iu)(name), {
		onNone: () => name,
		onSome: Function.constant('')
	})
}

// One chapter per number: a key the index spells twice, such as 243.5 and 243.50, keeps its first spelling.
function chaptersFromIndex(index: CubariSeries, kind: Series) {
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

class ProviderReadError extends Schema.TaggedError<ProviderReadError>()('ProviderReadError', {
	cause: Schema.Union([
		Schema.declare(HttpClientError.isHttpClientError),
		Schema.declare(Cause.isTimeoutError),
		Schema.declare(Schema.isSchemaError)
	]),
	url: Schema.String
}) {}

class EmptyListingError extends Schema.TaggedError<EmptyListingError>()('EmptyListingError', {url: Schema.String}) {}

class MissingPagesError extends Schema.TaggedError<MissingPagesError>()('MissingPagesError', {url: Schema.String}) {}

export const makeDiscovery = Effect.gen(function* () {
	const client = pipe(
		yield* HttpClient.HttpClient,
		HttpClient.mapRequest(HttpClientRequest.setHeader('user-agent', BROWSER)),
		HttpClient.filterStatusOk,
		HttpClient.withScope
	)
	// Closing each try releases its response body; rate limits and body timeouts use the same retry budget.
	function read<A>(
		url: string,
		provider: Provider,
		stage: ProviderStage,
		decode: (
			response: HttpClientResponse.HttpClientResponse
		) => Effect.Effect<A, HttpClientError.HttpClientError | Schema.SchemaError>,
		empty: (answer: A) => boolean
	) {
		return pipe(
			client.get(url),
			Effect.flatMap(decode),
			Effect.scoped,
			Effect.timeout('20 seconds'),
			Effect.exit,
			Effect.tap(exit => {
				if (Exit.isFailure(exit)) return Effect.annotateCurrentSpan('outcome', 'failed')
				if (empty(exit.value)) return Effect.annotateCurrentSpan('outcome', 'empty')
				return Effect.annotateCurrentSpan('outcome', 'decoded')
			}),
			Effect.withSpan('Chapters.providerAttempt', {attributes: {provider, stage}}),
			Effect.flatten,
			Effect.retry({schedule: Schedule.exponential('1 second'), times: 2, while: HttpClient.isTransientError}),
			Effect.mapError(cause => ProviderReadError.make({cause, url}))
		)
	}

	function releases(kind: Series) {
		const url = READERS[kind]
		return pipe(
			read(
				url,
				READER_PROVIDER[kind],
				'releases',
				response => Effect.map(response.text, body => postsFromReader(body, kind)),
				Array.isReadonlyArrayEmpty
			),
			Effect.filterOrFail(Array.isReadonlyArrayNonEmpty, () => EmptyListingError.make({url})),
			Effect.tapError(error => Effect.logWarning(`The ${kind} reader was not read`, error)),
			Effect.option
		)
	}

	const decodeCubari = HttpClientResponse.schemaBodyJson(CubariSeries)
	const deadLinks = yield* Ref.make(Array.empty<DeadLink>())

	return Effect.fnUntraced(function* (states: Effect.Effect<readonly ChapterState[], ChaptersError>) {
		// Share each decoded response within the round, including concurrent reads of the same URL.
		const readerPages = yield* Cache.make({
			capacity: 512,
			lookup: (source: {readonly kind: Series; readonly url: string}) =>
				read(
					source.url,
					READER_PROVIDER[source.kind],
					'pages',
					response => Effect.map(response.text, body => pagesFromReader(body, source.kind)),
					Option.isNone
				)
		})
		const cubari = yield* Cache.make({
			capacity: 512,
			lookup: (url: string) =>
				read(url, 'cubari', 'series', decodeCubari, answer => Record.isEmptyRecord(answer.chapters))
		})

		function index(kind: Series) {
			return pipe(
				Cache.get(cubari, `https://cubari.moe/read/api/gist/series/${INDEXES[kind]}/`),
				Effect.map(answer => ({chapters: chaptersFromIndex(answer, kind), kind})),
				Effect.tapError(error => Effect.logWarning(`The ${kind} community index was not read`, error)),
				Effect.option
			)
		}

		const fetched = yield* Effect.all(
			{
				indexes: Effect.forEach(Series.literals, index, {concurrency: 'unbounded'}),
				readers: Effect.forEach(Series.literals, releases, {concurrency: 'unbounded'})
			},
			{concurrency: 'unbounded'}
		)
		const now = yield* DateTime.now
		const current = yield* states
		const posts = [...ARCHIVE_POSTS, ...Array.flatten(Array.getSomes(fetched.readers))]
		// A 404 is skipped until the post leaves the list or a day passes.
		yield* Ref.update(deadLinks, links =>
			Array.filter(
				links,
				dead =>
					pipe(dead.at, DateTime.distance(now), Duration.isLessThan(Duration.days(1))) &&
					Array.some(posts, post => keyOf(post) === dead.key && Array.contains(post.links, dead.link))
			)
		)

		function readCandidate(post: Post, link: string) {
			return Effect.gen(function* () {
				const details = yield* Option.match(Option.fromNullishOr(CUBARI.exec(link)?.groups), {
					onNone: () =>
						pipe(
							readerPages,
							Cache.get({kind: post.series, url: link}),
							Effect.map(found => Option.map(found, pages => ({pages, title: ''})))
						),
					onSome: source => {
						const api = `https://cubari.moe/read/api/${source['source']}/series/${source['slug']}/`
						const number = source['chapter'] ?? '1'
						return pipe(
							cubari,
							Cache.get(api),
							Effect.map(answer =>
								Option.map(pagesOf(answer, number), pages => ({
									pages,
									title: pipe(
										Record.get(answer.chapters, number),
										Option.flatMap(chapter => chapter.title),
										Option.flatten,
										Option.getOrElse(Function.constant('')),
										nameOf
									)
								}))
							)
						)
					}
				})
				return Chapter.make({
					...(yield* Effect.fromOption(details, () => MissingPagesError.make({url: link}))),
					notified: alreadyAnnounced(post, link, now),
					number: post.number,
					postedAt: Option.some(post.postedAt),
					revisedAt: Option.none(),
					series: post.series,
					source: link
				})
			})
		}

		function resolveChapter(group: ReturnType<typeof revisionCandidates>[number]) {
			const [key, candidates] = group
			// The first candidate with admissible pages wins.
			return Effect.firstSuccessOf(
				Array.flatMap(candidates, candidate =>
					Array.map(candidate.links, link =>
						Effect.tapError(readCandidate(candidate.post, link), error => {
							if (
								!Schema.is(ProviderReadError)(error) ||
								!HttpClientError.isHttpClientError(error.cause) ||
								error.cause.response?.status !== 404
							) {
								return Effect.void
							}
							return Ref.update(deadLinks, links => {
								if (Array.some(links, item => item.key === key && item.link === link)) return links
								return [...links, DeadLink.make({at: now, key, link})]
							})
						})
					)
				)
			)
		}

		const groups = revisionCandidates(posts, current, yield* Ref.get(deadLinks))
		const found = yield* Effect.forEach(groups, group => Effect.result(resolveChapter(group)), {concurrency: 4})
		return {
			...roundChapters(current, Array.getSuccesses(found), Array.getSomes(fetched.indexes)),
			current,
			readerOutage: Array.every(fetched.readers, Option.isNone),
			unreadable: pipe(
				groups,
				Array.zip(found),
				Array.filterMap(pair =>
					Result.match(pair[1], {
						onFailure: error => Result.succeed({error, key: pair[0][0]}),
						onSuccess: () => Result.failVoid
					})
				)
			)
		}
	})
})
