import {Array, Duration, Function, Number, Option, Order, Schema, String, Tuple, pipe} from 'effect'

import type {Still} from '#media/contract.ts'
import {clock} from '#media/media-text.ts'
import type {Extraction} from '#notes/contract.ts'
import {canonical, sourceOf} from '#notes/shared.ts'

const IMAGE = /!\[(?<alt>[^\]]*)\]\((?<target>[^)\s]+)\)/gu
const LINK = /(?<!!)\[(?<text>[^\]]*)\]\((?<url>https?:\/\/[^)\s]+)\)/gu
const PLACED = /!\[(?<label>[^\]]*)\]\(picture:(?<position>\d+)\)/gu
const TIMED = /^\[(?<minutes>\d+):(?<seconds>\d{2})\]/u
const WEB = /^https?:\/\//u

// Where a picture comes from: a web address, or bytes Stash made itself, such as a video's still.
export type PictureSource = typeof PictureSource.Type
export const PictureSource = Schema.TaggedUnion({
	Made: {bytes: Schema.Uint8Array, type: Schema.Literal('image/jpeg')},
	Web: {url: Schema.String}
})

// A link the Markdown names, with the words it is named by.
export class Linked extends Schema.Class<Linked, {readonly brand: unique symbol}>('stash/Linked')({
	text: Schema.String,
	url: Schema.String
}) {}

// A document's parts in reading order: its text, and each picture where it stands.
export type DocumentPart = typeof DocumentPart.Type
export const DocumentPart = Schema.TaggedUnion({Picture: {position: Schema.Int}, Text: {text: Schema.String}})

// Every match of a global pattern swapped for what `swap` makes of its groups.
function replaceMatches(text: string, pattern: RegExp, swap: (groups: Readonly<Record<string, string>>) => string) {
	const swapped = Array.reduce(
		Array.fromIterable(String.matchAll(text, pattern)),
		{from: 0, out: ''},
		(state, match) => ({
			from: (match.index ?? 0) + match[0].length,
			out: `${state.out}${String.slice(text, state.from, match.index)}${swap(match.groups ?? {})}`
		})
	)
	return `${swapped.out}${String.slice(text, swapped.from)}`
}

// Each web picture of the Markdown becomes `picture:N`, numbered on from `first` in the order they appear, a repeat keeping its number; a picture placed already keeps its number, and one that is no web address keeps only its words.
export function placePictures(markdown: string, first: number) {
	const urls = pipe(
		Array.fromIterable(String.matchAll(markdown, IMAGE)),
		Array.map(match => match.groups?.['target'] ?? ''),
		Array.filter(target => Option.isSome(String.match(target, WEB))),
		Array.dedupe
	)
	return {
		markdown: replaceMatches(markdown, IMAGE, groups => {
			const alt = groups['alt'] ?? ''
			const target = groups['target'] ?? ''
			if (String.startsWith(target, 'picture:')) return `![${alt}](${target})`
			return pipe(
				urls,
				Array.findFirstIndex(url => url === target),
				Option.match({onNone: () => alt, onSome: index => `![${alt}](picture:${first + index})`})
			)
		}),
		urls
	}
}

// Each `picture:N` takes the number its picture kept, or leaves only its words when the picture was not kept.
export function renumberPictures(markdown: string, numbers: readonly Option.Option<number>[]) {
	return replaceMatches(markdown, PLACED, groups =>
		pipe(
			Number.parse(groups['position'] ?? ''),
			Option.flatMap(old => Option.flatten(Option.fromUndefinedOr(numbers[old]))),
			Option.match({
				onNone: () => groups['label'] ?? '',
				onSome: kept => `![${groups['label'] ?? ''}](picture:${kept})`
			})
		)
	)
}

// The web links the Markdown names, each once, in order, without its pictures.
export function linksOf(markdown: string): readonly Linked[] {
	return pipe(
		Array.fromIterable(String.matchAll(markdown, LINK)),
		Array.map(match =>
			Linked.make({text: String.trim(match.groups?.['text'] ?? ''), url: match.groups?.['url'] ?? ''})
		),
		Array.filter(link => String.isNonEmpty(link.url)),
		Array.dedupeWith((left, right) => left.url === right.url)
	)
}

type StillMark = {readonly label: string; readonly position: number; readonly seconds: Duration.Duration}

function placed(still: StillMark) {
	return `![${still.label}](picture:${still.position})`
}

// A transcript with each still before the first line said at or after its time; stills after the last line close it.
export function withStills(
	transcript: string,
	stills: readonly {readonly label: string; readonly position: number; readonly seconds: Duration.Duration}[]
) {
	const [left, lines] = Array.mapAccum(
		pipe(transcript, String.split('\n'), Array.filter(String.isNonEmpty)),
		Array.sortWith(stills, still => Duration.toSeconds(still.seconds), Order.Number),
		(remaining, line) => {
			const said = pipe(
				String.match(line, TIMED),
				Option.flatMap(match =>
					Option.all([Number.parse(match.groups?.['minutes'] ?? ''), Number.parse(match.groups?.['seconds'] ?? '')])
				),
				Option.map(parts => parts[0] * 60 + parts[1])
			)
			const [due, later] = Array.span(remaining, still =>
				Option.exists(said, seconds => Duration.toSeconds(still.seconds) <= seconds)
			)
			return Tuple.make(later, [...Array.map(due, placed), line])
		}
	)
	return Array.join([...Array.flatten(lines), ...Array.map(left, placed)], '\n')
}

function textPart(text: string) {
	return pipe(
		Option.liftPredicate(text, found => String.isNonEmpty(String.trim(found))),
		Option.map(found => DocumentPart.cases.Text.make({text: found})),
		Option.toArray
	)
}

// A document as the parts an agent reads in order: its text, and each picture where it stands.
export function documentParts(document: string) {
	const [end, parts] = Array.mapAccum(Array.fromIterable(String.matchAll(document, PLACED)), 0, (from, match) =>
		Tuple.make((match.index ?? 0) + match[0].length, [
			...textPart(String.slice(document, from, match.index)),
			DocumentPart.cases.Picture.make({position: Option.getOrElse(Number.parse(match[2] ?? ''), Function.constant(0))})
		])
	)
	return [...Array.flatten(parts), ...textPart(String.slice(document, end))]
}

// A piece of a document from an offset. A picture cut in half is left to the next piece, unless the piece starts with it: every piece moves on, so nothing after it is lost.
export function pieceOf(document: string, at: {readonly limit: number; readonly offset: number}) {
	const cut = String.slice(document, at.offset, at.offset + at.limit)
	return pipe(
		String.lastIndexOf(cut, '!['),
		Option.filter(index => index > 0 && !String.includes(String.slice(cut, index), ')')),
		Option.match({onNone: () => cut, onSome: index => String.slice(cut, 0, index)})
	)
}

// A document in the making: Markdown with `picture:N` for each of its pictures' sources.
export type Draft = {readonly markdown: string; readonly sources: readonly PictureSource[]}

export function appended(draft: Draft, markdown: string, made: readonly PictureSource[] = []) {
	const numbered = placePictures(markdown, draft.sources.length + made.length)
	return {
		markdown: pipe([draft.markdown, numbered.markdown], Array.filter(String.isNonEmpty), Array.join('\n\n')),
		sources: [...draft.sources, ...made, ...Array.map(numbered.urls, url => PictureSource.cases.Web.make({url}))]
	} satisfies Draft
}

export function canonicalOf(link: string) {
	return pipe(
		Option.liftThrowable(() => new URL(link))(),
		Option.map(canonical),
		Option.getOrElse(Function.constant(link))
	)
}

// What reading a link found: its page, and what its video says and shows when it has one.
export type Found = {
	readonly extraction: Extraction
	readonly video: Option.Option<{info: string; stills: readonly Still[]; transcript: string}>
}

// A video's still in the document, or a page as a section of it: a heading, its cover when its words show no picture, its words, then its video's transcript.
export function section(draft: Draft, found: Found, options: {top: boolean}) {
	const read = appended(
		draft,
		pipe(
			[
				`${options.top ? '#' : '##'} ${found.extraction.title}`,
				Array.join(Array.getSomes([found.extraction.author, Option.some(found.extraction.url)]), ' · '),
				pipe(
					found.extraction.image,
					Option.filter(() => Option.isNone(String.match(found.extraction.text, /!\[[^\]]*\]\(https?:\/\//u))),
					Option.match({onNone: Function.constant(''), onSome: image => `![Cover](${image})`})
				),
				found.extraction.text
			],
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		)
	)
	return Option.match(found.video, {
		onNone: () => read,
		onSome: video => {
			const stills = Array.map(video.stills, (still, index) => ({
				label: `Still at ${clock(still.seconds)}`,
				position: read.sources.length + index,
				seconds: still.seconds
			}))
			// A post that was read says what its video's page would; a video alone is its page.
			return appended(
				read,
				pipe(
					[
						String.isEmpty(found.extraction.text) || sourceOf(found.extraction.url) !== 'X' ? video.info : '',
						`### Transcript\n\n${withStills(video.transcript, stills)}`
					],
					Array.filter(String.isNonEmpty),
					Array.join('\n\n')
				),
				Array.map(video.stills, still => PictureSource.cases.Made.make({bytes: still.bytes, type: 'image/jpeg'}))
			)
		}
	})
}
