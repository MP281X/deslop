import {
	Array,
	DateTime,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {Base64Url} from 'effect/encoding'

import {ChapterNumberFromString, Chapter, Post} from './contract.ts'
import type {ChapterIdentity, CubariSeries, Series} from './contract.ts'

const MANGA_RELEASE =
	/<a\b(?=[^>]*\sdata-chapter-group=["']chapters["'])(?=[^>]*\shref=["'](?<link>(?:https:\/\/mangaberri\.com)?\/read\/one-punch-man\/\d+)["'])[^>]*>\s*<strong>\s*Chapter\s+(?<number>\d+(?:\.\d+)?)\s*<\/strong>\s*<span>[^<]*?·\s*(?<date>[A-Z][a-z]{2} \d{1,2}, \d{4})/gu
// A card is its chapter's link and the first date after it in the same article, whatever words and tags the site puts around them.
const WEBCOMIC_RELEASE =
	/<a\b[^>]*\shref=["'](?<link>\/read\/(?<number>\d+(?:\.\d+)?))["'][^>]*>(?:(?!<\/?article\b)[\s\S])*?<time\b[^>]*\sdate[Tt]ime=["'](?<date>[^"']+)["']/gu

const MANGA_PAGE = /<img\b[^>]*\sdata-page-image(?=[\s=/>])[^>]*>/gu
const WEBCOMIC_CHUNK =
	/<script\b[^>]*>\s*self\.__next_f\.push\(\[1,\s*(?<chunk>"(?:[^"\\]|\\.)*")\]\)\s*;?\s*<\/script>/gu

// The proxy cubari's community index once used; the link it wraps still loads.
const WRAPPED = /^https:\/\/services\.f-ck\.me\/v1\/image\/(?<encoded>[\w+/=-]+)$/u

// A scanlation group named for untranslated pages.
const RAW_GROUP = /\b(?:raws?|japanese|jp)\b/iu

// A name on the public internet, as the iPhone loads every page it is given: never an address typed as numbers or a name on the local network.
const PUBLIC_NAME = /^(?:[\w-]+\.)+(?!local$)(?!localhost$)[a-z][\w-]+$/u

export const READERS = {manga: 'https://mangaberri.com/title/one-punch-man', webcomic: 'https://opmwc.anwinsharon.com/'}
export const INDEXES = {manga: 'OPM', webcomic: 'JYHJU'}

export const JsonString = Schema.fromJsonString(Schema.String)
export const JsonPages = Schema.fromJsonString(Schema.Array(Schema.String))

// A group's pages, if all of them may be loaded and the group fits in a chapter. The dead proxy's links unwrap to the file they point at, and one that holds an error text refuses the group.
function groupPages(pages: readonly string[]) {
	return pipe(
		pages,
		Array.map(page =>
			Option.match(Option.fromNullishOr(WRAPPED.exec(page)?.groups?.['encoded']), {
				onNone: () => page,
				onSome: encoded => Result.getOrElse(Base64Url.decodeString(encoded), Function.constant(''))
			})
		),
		Option.liftPredicate(
			links =>
				Array.isReadonlyArrayNonEmpty(links) &&
				// Chapters run to a few dozen pages; the iPhone lays out every page of the list it is given.
				links.length <= 500 &&
				Array.every(links, link => {
					const url = URL.parse(link)
					return url?.protocol === 'https:' && PUBLIC_NAME.test(url.hostname)
				})
		)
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
					found => Post.make({...found, link: new URL(link, READERS[kind]).href, series: kind})
				)
			}),
			Array.getSomes
		)
	}
}

export function chaptersFromIndex(
	kind: Series,
	saved: readonly ChapterIdentity[],
	now: DateTime.Utc,
	gone: HashSet.HashSet<string>
) {
	const newest = pipe(
		saved,
		Array.filterMap(chapter => (chapter.series === kind ? Result.succeed(chapter.number) : Result.failVoid)),
		Array.sort(Order.Number),
		Array.last
	)
	return (index: CubariSeries) =>
		pipe(
			Record.toEntries(index.chapters),
			Array.filterMap(entry =>
				pipe(
					Option.all({
						number: Schema.decodeOption(ChapterNumberFromString)(entry[0]),
						// An untranslated release must leave the number free for the English chapter.
						pages: pipe(
							Record.toEntries(entry[1].groups),
							Array.filter(group => !RAW_GROUP.test(group[0])),
							Array.map(group => groupPages(group[1])),
							Array.getSomes,
							Array.findFirst(group => !Array.some(group, page => HashSet.has(gone, page)))
						)
					}),
					Option.map(found =>
						Chapter.make({
							...found,
							// A gap filled is history; above every saved chapter it is a release the reader has not given yet.
							announcedAt: Option.liftPredicate(now, () => Option.exists(newest, Number.isLessThan(found.number))),
							postedAt:
								kind === 'webcomic'
									? Option.none()
									: pipe(entry[1].release_date, Option.map(Record.values), Option.flatMap(Array.head)),
							series: kind,
							source: `https://cubari.moe/read/gist/${INDEXES[kind]}/${entry[0]}/1/`,
							// The chapter's own name from "Chapter 225: New Blood 3"; a title of only the number or a scanlation note has none.
							title: pipe(
								entry[1].title,
								Option.flatten,
								Option.getOrElse(Function.constant('')),
								String.replace(/^.*?(?:Chapter|OPM(?:\s+WC)?)\s+[\d.]+\s*[:–—-]?\s*/iu, ''),
								String.trim,
								String.replace(/^(?:translated|english(?:\s+translations?)?|translations?|raw)$/iu, '')
							)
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
