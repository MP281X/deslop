import {
	Array,
	Effect,
	Filter,
	Function,
	Match,
	Option,
	Predicate,
	Random,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {NoteId, NotesError} from './contract.ts'
import type {NoteItem} from './contract.ts'

const X_HOSTS = ['twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'x.com', 'www.x.com', 'mobile.x.com']

const TRACKING_PARAMETERS = [
	'fbclid',
	'gclid',
	'igsh',
	'igshid',
	'mc_cid',
	'mc_eid',
	'utm_campaign',
	'utm_content',
	'utm_id',
	'utm_medium',
	'utm_source',
	'utm_term'
]

// A post's address, under its author's handle or without one.
const X_POST = /^\/(?:i\/web|i|\w+)\/status\/(?<id>\d+)(?:\/|$)/u

// Emphasis opens and closes against a word, as CommonMark reads it, so a bullet such as ` * item` or a name such as `snake_case` keeps its characters.
const MARKDOWN_INLINE =
	/!\[[^\]]*\]\([^)]*\)|\*\*[^*\n]+\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|(?<![\p{L}\p{N}])_(?!\s)[^_\n]+?(?<!\s)_(?![\p{L}\p{N}])|`[^`\n]+`|\[[^\]]+\]\([^)]*\)/gu
const LIST_LINE = /^(?:[-*•]|\d+[.)])\s+(?<item>.*)$/u
// A bullet inside a line, where a caption lost its line breaks.
const INLINE_ITEM = /(?:^|\s+)[*•]\s+/u
// Two or more hashtags closing a paragraph.
const CLOSING_HASHTAGS = /\s+(?<tags>#[\p{L}\p{N}_]+(?:\s+#[\p{L}\p{N}_]+)+)\s*$/u
const MARKDOWN_HEADING = /^(?<hashes>#{1,6})\s+(?<title>[^\n]*)$/u
const IMAGE_ONLY = /^!\[[^\]]*\]\([^)]*\)$/u
const LINK_LABEL = /^\[(?<label>[^\]]+)\]/u

export const ORGANIZER_DENIED = 'The organizer was denied access.'
export const ORGANIZER_FAILED = 'Stash could not organize this save.'

export const URL_PATTERN = /https?:\/\/[^\s<>"]+/iu

function withoutTrailingPunctuation(link: string): string {
	const trimmed = String.replace(link, /[.,;:!?\]]+$/u, '')
	if (String.endsWith(trimmed, ')') && String.split(trimmed, ')').length > String.split(trimmed, '(').length) {
		return withoutTrailingPunctuation(String.slice(trimmed, 0, -1))
	}
	return trimmed
}

export function sourceOf(url: string) {
	const host = new URL(url).hostname
	if (Array.contains(X_HOSTS, host) || host === 't.co') return 'X'
	if (host === 'tiktok.com' || String.endsWith(host, '.tiktok.com')) return 'TikTok'
	return 'Website'
}

function isWebLink(url: string) {
	if (Option.isNone(String.match(url, /^https?:\/\//iu))) return false
	return Option.exists(
		Option.liftThrowable((value: string) => new URL(value))(url),
		found => found.protocol === 'https:' || found.protocol === 'http:'
	)
}

export function captureTarget(text: string) {
	const trimmed = String.trim(text)
	return pipe(
		String.match(trimmed, URL_PATTERN),
		Option.flatMap(Array.head),
		Option.map(link => (link === trimmed ? link : withoutTrailingPunctuation(link))),
		Option.filter(isWebLink),
		Option.getOrUndefined
	)
}

export function captureUrl(text: string) {
	return pipe(
		Option.fromUndefinedOr(captureTarget(text)),
		Option.flatMap(
			Option.liftThrowable((link: string) => {
				const url = new URL(String.replace(link, /\.$/u, ''))
				// youtu.be, Shorts, live and embed links and the mobile site all name one video by its id.
				const video = pipe(
					Match.value(url.hostname),
					Match.when('youtu.be', () => pipe(url.pathname, String.split('/'), Array.findFirst(String.isNonEmpty))),
					Match.when(
						host => Option.isSome(String.match(host, /(?:^|\.)youtube\.com$/u)),
						() =>
							pipe(
								Option.fromNullishOr(url.searchParams.get('v')),
								Option.filter(() => url.pathname === '/watch'),
								Option.orElse(() =>
									pipe(
										url.pathname,
										String.match(/^\/(?:shorts|live|embed)\/(?<id>[\w-]+)/u),
										Option.flatMap(Array.get(1))
									)
								)
							)
					),
					Match.orElse(() => Option.none<string>()),
					Option.getOrUndefined
				)
				if (Predicate.isNotUndefined(video) && Option.isSome(String.match(video, /^[\w-]+$/u))) {
					return `https://www.youtube.com/watch?v=${video}`
				}
				if (Array.contains(X_HOSTS, url.hostname)) url.hostname = 'x.com'
				// A post's query only says how it was shared; elsewhere a query can choose what the page shows, such as a search.
				if (
					url.hostname === 't.co' ||
					(url.hostname === 'x.com' && Option.isSome(String.match(url.pathname, X_POST))) ||
					(sourceOf(url.href) === 'TikTok' && Option.isSome(String.match(url.pathname, /\/(?:video|photo)\//u)))
				) {
					url.search = ''
				} else {
					// Keep signed query strings byte-for-byte, including spaces, repeated keys and their order.
					const tracking = url.hostname === 'open.spotify.com' ? [...TRACKING_PARAMETERS, 'si'] : TRACKING_PARAMETERS
					url.search = pipe(
						String.slice(url.search, 1),
						String.split('&'),
						Array.filter(part => !Array.contains(tracking, Array.headNonEmpty(String.split(part, '=')))),
						Array.join('&')
					)
				}
				// An anchor is a place in the same page, while a route such as `#/inbox` or `#!/inbox` is another page.
				if (Option.isNone(String.match(url.hash, /^#!?\//u))) url.hash = ''
				return url.href
			})
		),
		Option.getOrUndefined
	)
}

export function linkKey(url: string) {
	const found = new URL(url)
	return pipe(
		String.match(found.pathname, X_POST),
		Option.filter(() => found.hostname === 'x.com'),
		Option.match({onNone: () => `link:${url}`, onSome: post => `post:x:${post[1]}`})
	)
}

// What makes two captures one note: a post by its id under any handle, a link by its canonical form, words as written apart from line endings and surrounding space, and a photo by its exact bytes.
export function captureKey(text: string) {
	const url = captureUrl(text)
	if (Predicate.isUndefined(url)) return `text:${String.trim(String.replaceAll(text, /\r\n?/gu, '\n'))}`
	return linkKey(url)
}

export function imageKey(sha256: string) {
	return `image:${sha256}`
}

export function canonical(url: URL) {
	return captureUrl(url.href) ?? url.href
}

export function isYouTube(url: string) {
	return Option.isSome(String.match(new URL(url).hostname, /(?:^|\.)(?:youtube\.com|youtu\.be)$/u))
}

export function openTarget(note: {openUrl: Option.Option<string>; url: Option.Option<string>}) {
	return pipe(
		note.openUrl,
		Option.orElse(() => note.url),
		Option.filter(isWebLink)
	)
}

export function coverPath(note: {readonly coverRevision: NoteItem['coverRevision']; readonly id: NoteId}) {
	return Option.getOrUndefined(Option.map(note.coverRevision, revision => `/api/images/${note.id}/${revision}`))
}

// The link a copied text holds, with the scheme it may lack, or why none can be saved.
export const copiedLink = Effect.fn('Notes.copiedLink')(function* (copy: string) {
	const text = String.trim(copy)
	if (String.isEmpty(text)) {
		return yield* NotesError.make({message: 'Copy a link or image first.', reason: Option.none()})
	}
	if (Predicate.isNotUndefined(captureUrl(text))) return text
	if (
		Option.isSome(String.match(text, /^[^\s/]+\.[^\s/]+(?:\/\S*)?$/u)) &&
		Predicate.isNotUndefined(captureUrl(`https://${text}`))
	) {
		return `https://${text}`
	}
	return yield* NotesError.make({message: 'The copied text holds no link.', reason: Option.none()})
})

export const atDevice = Effect.fn('Notes.atDevice')(function* <A>(message: string, call: () => PromiseLike<A>) {
	// Effect passes a signal to thunks that take one; Expo native functions check the exact argument count.
	return yield* Effect.tryPromise({
		catch: cause => NotesError.make({cause: Option.some(cause), message, reason: Option.none()}),
		try: () => call()
	})
})

export type Clipboard = typeof Clipboard.Type
// A dropped photo stays the one JPEG Blob the browser encoded, so no base64 copy of it is held while it uploads.
export const Clipboard = Schema.TaggedUnion({Link: {text: Schema.String}, Photo: {jpeg: Schema.instanceOf(Blob)}})

export class CaptureInput {
	readonly read: Effect.Effect<Clipboard, NotesError>
	constructor(read: Effect.Effect<Clipboard, NotesError>) {
		this.read = read
	}
}
export type CaptureOffer = typeof CaptureOffer.Type
export const CaptureOffer = Schema.instanceOf(CaptureInput)

// Capture ids only identify retries and need to work on Hermes without Web Crypto.
export function captureId() {
	const random = Random.Random.defaultValue()
	function hex(width: number) {
		return String.padStart(Math.floor(random.nextDoubleUnsafe() * 16 ** width).toString(16), width, '0')
	}
	const variant = (8 + Math.floor(random.nextDoubleUnsafe() * 4)).toString(16)
	return NoteId.make(`${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(8)}${hex(4)}`)
}

export function plainText(text: string) {
	return pipe(text, String.replaceAll(/\s+/gu, ' '), String.trim)
}

// The text search indexes and reads, so both sides spell a word alike: compatibility and decomposed forms folded, a language name such as c++ or c# one word of its own, and each character of Chinese and Japanese, written without spaces, a word, so a phrase of them matches inside a longer run.
export function searchable(text: string) {
	return pipe(
		text,
		String.normalize('NFKC'),
		String.replaceAll(/(?<letter>\p{L})\+\+(?![\p{L}\p{N}+])/gu, '$<letter>plusplus'),
		String.replaceAll(/(?<letter>\p{L})#(?![\p{L}\p{N}#])/gu, '$<letter>sharp'),
		String.replaceAll(/(?<glyph>[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])/gu, ' $<glyph> '),
		plainText
	)
}

// A query's lowercase words: a `#word` names a tag every result carries, any other word is text every result contains; a word search cannot index, such as lone punctuation, asks for nothing.
export class Query extends Schema.Class<Query, {readonly brand: unique symbol}>('stash/Query')({
	tags: Schema.Array(Schema.String),
	terms: Schema.Array(Schema.String)
}) {
	static parse(text: string) {
		const [tags, terms] = Array.partition(
			pipe(text, String.toLowerCase, String.split(/\s+/u), Array.filter(String.isNonEmpty)),
			Filter.fromPredicate(String.startsWith('#'))
		)
		return Query.make({
			tags: pipe(tags, Array.map(String.slice(1)), Array.filter(String.isNonEmpty)),
			terms: pipe(
				terms,
				Array.map(searchable),
				Array.filter(term => Option.isSome(String.match(term, /[\p{L}\p{N}]/u)))
			)
		})
	}

	// No word a search can use, such as lone punctuation, so it matches nothing.
	static isBlank(query: typeof Query.Encoded) {
		return Array.isReadonlyArrayEmpty(query.tags) && Array.isReadonlyArrayEmpty(query.terms)
	}
}

export type MarkdownKind = typeof MarkdownKind.Type
export const MarkdownKind = Schema.Literals(['code', 'heading', 'list', 'paragraph', 'quote'])

// One styled span of a note's own words.
export type MarkdownRun = {
	readonly bold: boolean
	readonly code: boolean
	readonly italic: boolean
	readonly text: string
}

export type MarkdownBlock = {
	readonly items: readonly string[]
	readonly kind: MarkdownKind
	readonly level: number
	readonly text: string
}

function tokenRun(token: string) {
	if (String.startsWith(token, '![')) return {bold: false, code: false, italic: false, text: ''}
	if (String.startsWith(token, '**')) {
		return {bold: true, code: false, italic: false, text: String.slice(token, 2, -2)}
	}
	if (String.startsWith(token, '*') || String.startsWith(token, '_')) {
		return {bold: false, code: false, italic: true, text: String.slice(token, 1, -1)}
	}
	if (String.startsWith(token, '`')) {
		return {bold: false, code: true, italic: false, text: String.slice(token, 1, -1)}
	}
	return {
		bold: false,
		code: false,
		italic: false,
		text: pipe(
			token,
			String.match(LINK_LABEL),
			Option.match({onNone: Function.constant(''), onSome: found => found.groups?.['label'] ?? ''})
		)
	}
}

// Saved text is untrusted: its Markdown is read as styled text, with images dropped and links kept only as their words.
export function inlineRuns(text: string): readonly MarkdownRun[] {
	const [end, chunks] = Array.mapAccum(
		Array.fromIterable(String.matchAll(text, MARKDOWN_INLINE)),
		{from: 0},
		(state, match) => {
			const at = match.index ?? 0
			const token = match[0]
			return Tuple.make(
				{from: at + token.length},
				Array.filter(
					[{bold: false, code: false, italic: false, text: String.slice(text, state.from, at)}, tokenRun(token)],
					run => String.isNonEmpty(run.text)
				)
			)
		}
	)
	const tail: MarkdownRun = {bold: false, code: false, italic: false, text: String.slice(text, end.from)}
	return pipe(
		chunks,
		Array.flatMap(Function.identity),
		Array.append(tail),
		Array.filter(run => String.isNonEmpty(run.text))
	)
}

export function runsText(runs: readonly MarkdownRun[]) {
	return pipe(runs, Array.map(Struct.get('text')), Array.join(''))
}

function blank(kind: MarkdownKind, fields: Partial<MarkdownBlock> = {}) {
	return {
		items: fields.items ?? Array.empty<string>(),
		kind,
		level: fields.level ?? 0,
		text: fields.text ?? ''
	} satisfies MarkdownBlock
}

// A paragraph's words, with closing hashtags as a paragraph of their own.
function paragraphs(text: string) {
	return pipe(
		String.match(text, CLOSING_HASHTAGS),
		Option.match({
			onNone: () => [blank('paragraph', {text})],
			onSome: found => [
				blank('paragraph', {text: String.trimEnd(String.slice(text, 0, found.index))}),
				blank('paragraph', {text: found.groups?.['tags'] ?? ''})
			]
		}),
		Array.filter(block => String.isNonEmpty(block.text))
	)
}

// A run of lines that are no list: a caption that flattened its `* item` lines into one run reads as its lead, its items and its hashtags.
function prose(text: string) {
	const parts = pipe(text, String.split(INLINE_ITEM), Array.map(String.trim))
	if (parts.length < 3) return paragraphs(text)
	const items = pipe(parts, Array.drop(1), Array.filter(String.isNonEmpty))
	const closing = pipe(Array.last(items), Option.map(paragraphs), Option.getOrElse(Array.empty<MarkdownBlock>))
	return [
		...paragraphs(Array.headNonEmpty(parts)),
		blank('list', {
			items: [...Array.dropRight(items, 1), ...pipe(closing, Array.take(1), Array.map(Struct.get('text')))]
		}),
		...Array.drop(closing, 1)
	]
}

// A block's lines as lists and prose in their order: an indented line under an item continues it.
function lineBlocks(block: string) {
	const lines = pipe(
		block,
		String.split('\n'),
		Array.filter(line => String.isNonEmpty(String.trim(line))),
		Array.map(line =>
			pipe(
				String.trim(line),
				String.match(LIST_LINE),
				Option.match({
					onNone: () => ({indented: Option.isSome(String.match(line, /^\s/u)), list: false, text: String.trim(line)}),
					onSome: match => ({indented: false, list: true, text: String.trim(match.groups?.['item'] ?? '')})
				})
			)
		)
	)
	if (!Array.isReadonlyArrayNonEmpty(lines)) return []
	return pipe(
		Array.groupWith(lines, (next, head) => head.list && next.indented),
		Array.map(item => ({
			list: Array.headNonEmpty(item).list,
			text: pipe(item, Array.map(Struct.get('text')), Array.join(' '))
		})),
		Array.groupWith((next, head) => next.list === head.list),
		Array.flatMap(run =>
			Array.headNonEmpty(run).list
				? [blank('list', {items: Array.map(run, Struct.get('text'))})]
				: prose(pipe(run, Array.map(Struct.get('text')), Array.join('\n')))
		)
	)
}

// A note's Markdown as headings, paragraphs, quotes, lists and code, in reading order.
export function markdownBlocks(markdown: string): readonly MarkdownBlock[] {
	return pipe(
		String.split(markdown, /\n{2,}/u),
		Array.map(String.trim),
		Array.filter(String.isNonEmpty),
		Array.flatMap(block => {
			if (String.startsWith(block, '```')) {
				return [
					blank('code', {text: pipe(block, String.replace(/^```[^\n]*\n?/u, ''), String.replace(/\n?```$/u, ''))})
				]
			}
			return pipe(
				block,
				String.match(MARKDOWN_HEADING),
				Option.match({
					onNone: () => {
						const lines = pipe(String.split(block, '\n'), Array.map(String.trim), Array.filter(String.isNonEmpty))
						if (Array.isReadonlyArrayNonEmpty(lines) && Array.every(lines, line => String.startsWith(line, '> '))) {
							return [
								blank('quote', {
									text: pipe(
										lines,
										Array.map(line => String.trim(String.slice(line, 2))),
										Array.join('\n')
									)
								})
							]
						}
						return lineBlocks(block)
					},
					onSome: found => [
						blank('heading', {
							level: found.groups?.['hashes']?.length ?? 1,
							text: String.trim(found.groups?.['title'] ?? '')
						})
					]
				})
			)
		}),
		Array.filter(block => block.kind !== 'paragraph' || Option.isNone(String.match(block.text, IMAGE_ONLY)))
	)
}
