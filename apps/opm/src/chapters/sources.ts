import {Array, DateTime, Function, Option, Predicate, Record, Result, Schema, String, pipe} from 'effect'

import {Base64Url} from 'effect/encoding'
import {NetAddress} from 'effect/net'

import {ChapterNumberFromString, Chapter, Post} from './contract.ts'
import type {CubariSeries, Series} from './contract.ts'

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

export const READERS = {manga: 'https://mangaberri.com/title/one-punch-man', webcomic: 'https://opmwc.anwinsharon.com/'}
export const INDEXES = {manga: 'OPM', webcomic: 'JYHJU'}

export const JsonString = Schema.fromJsonString(Schema.String)
export const JsonPages = Schema.fromJsonString(Schema.Array(Schema.String))

// Only a link the reader loads reaches the iPhone, which loads every page it is given; the dead proxy's links unwrap to the file they point at. The loader admits a name on the public internet over https, never plain http, an address typed as numbers or a name on the local network.
function publicLink(link: string) {
	return pipe(
		Option.fromNullishOr(WRAPPED.exec(link)?.groups?.['encoded']),
		Option.match({
			onNone: () => Option.some(link),
			onSome: encoded => Result.getSuccess(Base64Url.decodeString(encoded))
		}),
		Option.filter(candidate =>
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
			Array.map(pages, page => {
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

export function chaptersFromIndex(kind: Series) {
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
							Array.head
						)
					}),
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
