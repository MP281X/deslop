import {
	Array,
	Effect,
	Filter,
	Function,
	Match,
	Number,
	Option,
	Predicate,
	Random,
	Result,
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
	/!?\[(?<label>[^\]\n]*)\]\((?<target>(?:[^()\n]|\([^()\n]*\))*)\)|\*\*[^*\n]+\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|(?<![\p{L}\p{N}])_(?!\s)[^_\n]+?(?<!\s)_(?![\p{L}\p{N}])|`[^`\n]+`|https?:\/\/[^\s<>"]+/gu
const LIST_LINE = /^(?:(?<ordered>\d+[.)])|[-*•])\s+(?<item>.*)$/u
// A bullet inside a line, where a caption lost its line breaks.
const INLINE_ITEM = /(?:^|\s+)[*•]\s+/u
// Two or more hashtags closing a paragraph.
const CLOSING_HASHTAGS = /\s+(?<tags>#[\p{L}\p{N}_]+(?:\s+#[\p{L}\p{N}_]+)+)\s*$/u
// A paragraph of pictures alone, such as a post's photos each set apart by a blank line.
const PICTURES_ONLY = /^(?:!\[[^\]\n]*\]\([^)\s]+(?:\s+"[^"]*")?\)\s*)+$/u
// A fenced code block, its text never Markdown; splitting on it leaves the code at odd places.
export const FENCED_CODE = /(?<fenced>^```[^\n]*\n[\s\S]*?(?:^```[ \t]*$|(?![\s\S])))/mu
export const MARKDOWN_HEADING = /^(?<hashes>#{1,6})\s+(?<title>[^\n]*)$/u

export const UNCONFIRMED = 'Stash could not confirm the AI response. Reading again may incur another charge.'
export const ORGANIZER_DENIED = 'The organizer was denied access.'
export const ORGANIZER_FAILED = 'Stash could not organize this note.'

export const URL_PATTERN = /https?:\/\/[^\s<>"]+/iu
// The address of one photo or video of an X post, naming the post. X names it among the post's links, though the post shows the photo or video itself.
export const X_MEDIA_LINK =
	/^https?:\/\/(?:[\w-]+\.)?(?:x|twitter)\.com\/(?<handle>\w+)\/status\/(?<id>\d+)\/(?:photo|video)\/\d+(?:[?#][\w%&=+.~/?#-]*[\w/=])?$/u

// Whether words name a link as written, bare, with or without a sentence's closing mark after it.
export function namesLink(words: string, link: string) {
	return Array.some(Array.fromIterable(String.matchAll(words, /https?:\/\/[^\s<>"]+/giu)), found => {
		const named = found[0]
		const after = String.slice(named, link.length)
		// A closing parenthesis ends the address itself while the address leaves one open, as in `…/Test_(a)`.
		const open = String.split(link, '(').length > String.split(link, ')').length
		return (
			named === link ||
			(String.startsWith(named, link) &&
				Option.isSome(String.match(after, /^[.,;:!?)\]"'”’]+$/u)) &&
				!(open && String.includes(after, ')')))
		)
	})
}

function withoutTrailingPunctuation(link: string) {
	// Index the last complete token once, even for arbitrarily long punctuation runs.
	return String.slice(
		link,
		0,
		Array.reduce(Array.fromIterable(link), {balance: 0, end: 0, offset: 0}, (state, char) => {
			const offset = state.offset + char.length
			const closes = char === ')' && state.balance > 0

			return {
				balance: state.balance + (char === '(' ? 1 : 0) - (closes ? 1 : 0),
				end: !closes && String.includes('.,;:!?])"\'”’', char) ? state.end : offset,
				offset
			}
		}).end
	)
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
		found =>
			(found.protocol === 'https:' || found.protocol === 'http:') &&
			String.isEmpty(found.username) &&
			String.isEmpty(found.password)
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

// The link a drop holds, with the scheme it may lack, or why none can be saved.
export const droppedLink = Effect.fn('Notes.droppedLink')(function* (drop: string) {
	const text = String.trim(drop)
	if (String.isEmpty(text)) {
		return yield* NotesError.make({message: 'Drop a link or photo.', reason: Option.none()})
	}
	if (Predicate.isNotUndefined(captureUrl(text))) return text
	if (
		Option.isSome(String.match(text, /^[^\s/]+\.[^\s/]+(?:\/\S*)?$/u)) &&
		Predicate.isNotUndefined(captureUrl(`https://${text}`))
	) {
		return `https://${text}`
	}
	return yield* NotesError.make({message: 'Drop a web link or photo.', reason: Option.none()})
})

export const atDevice = Effect.fn('Notes.atDevice')(function* <A>(message: string, call: () => PromiseLike<A>) {
	// Effect passes a signal to thunks that take one; Expo native functions check the exact argument count.
	return yield* Effect.tryPromise({
		catch: cause => NotesError.make({cause: Option.some(cause), message, reason: Option.none()}),
		try: () => call()
	})
})

export type DroppedItem = typeof DroppedItem.Type
// A dropped photo stays the one JPEG Blob the browser encoded, so no base64 copy of it is held while it uploads.
export const DroppedItem = Schema.TaggedUnion({Link: {text: Schema.String}, Photo: {jpeg: Schema.instanceOf(Blob)}})

export class CaptureInput {
	readonly read: Effect.Effect<DroppedItem, NotesError>
	constructor(read: Effect.Effect<DroppedItem, NotesError>) {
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

// The prefix of a word that names where a note comes from, such as `from:tiktok`.
export const FROM = 'from:'

// A query's lowercase words: a `#word` names a tag every result carries, a `from:word` where every result comes from, any other word is text every result contains; a word search cannot index, such as lone punctuation, asks for nothing.
export class Query extends Schema.Class<Query, {readonly brand: unique symbol}>('stash/Query')({
	sources: Schema.Array(Schema.String),
	tags: Schema.Array(Schema.String),
	terms: Schema.Array(Schema.String)
}) {
	static parse(text: string) {
		const [tags, rest] = Array.partition(
			pipe(text, String.toLowerCase, String.split(/\s+/u), Array.filter(String.isNonEmpty)),
			Filter.fromPredicate(String.startsWith('#'))
		)
		const [sources, terms] = Array.partition(rest, Filter.fromPredicate(String.startsWith(FROM)))
		return Query.make({
			sources: pipe(sources, Array.map(String.slice(FROM.length)), Array.filter(String.isNonEmpty)),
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
		return (
			Array.isReadonlyArrayEmpty(query.sources) &&
			Array.isReadonlyArrayEmpty(query.tags) &&
			Array.isReadonlyArrayEmpty(query.terms)
		)
	}
}

// Whether a link comes from where a `from:` word names: its kind, such as `x` or `tiktok`, or whole parts of its site's name, such as `youtube` or `youtube.com` for www.youtube.com. The listing's search reads a link the same way; offline, a note without a link, such as a photo, matches no `from:`.
export function fromSource(word: string, url: string) {
	return Option.exists(
		Option.liftThrowable((value: string) => new URL(value))(url),
		found =>
			String.toLowerCase(sourceOf(url)) === word ||
			String.includes(`.${String.toLowerCase(found.hostname)}.`, `.${word}.`)
	)
}

// A picture's shape as a browser draws it, turned as its EXIF orientation says.
export type PictureSize = {readonly height: number; readonly width: number}

// A picture's shape as the title of its Markdown image, `![alt](picture:3 "1200x800")`, which the reader reserves before the picture loads.
export function sizeTitle(found: PictureSize) {
	return `${found.width}x${found.height}`
}

export function sizeOfTitle(title: string) {
	return pipe(
		title,
		String.match(/^(?<width>\d{1,5})x(?<height>\d{1,5})$/u),
		Option.flatMap(match =>
			Option.flatMap(Option.all([Number.parse(match[1] ?? ''), Number.parse(match[2] ?? '')]), sides =>
				Option.liftPredicate(
					{height: sides[1], width: sides[0]} satisfies PictureSize,
					found => found.width > 0 && found.height > 0
				)
			)
		)
	)
}

// The shape an article names for one of its saved pictures by the picture's address, as the cover's; none when it names none outside code.
export function namedSize(markdown: string, src: string) {
	return pipe(
		String.match(src, /\/pictures\/(?<position>\d{1,4})(?:\?|$)/u),
		Option.flatMap(found =>
			pipe(
				String.split(markdown, FENCED_CODE),
				// Code shows a picture's Markdown as text, never as a picture.
				Array.filter((_, index) => index % 2 === 0),
				Array.flatMap(part =>
					Array.fromIterable(String.matchAll(part, /\]\(picture:(?<position>\d{1,4}) "(?<title>[^"]*)"\)/gu))
				),
				Array.findFirst(link => link[1] === found[1])
			)
		),
		Option.flatMap(link => sizeOfTitle(link[2] ?? ''))
	)
}

export type MarkdownKind = typeof MarkdownKind.Type
export const MarkdownKind = Schema.Literals(['code', 'heading', 'list', 'ordered', 'paragraph', 'quote', 'rule'])

export type PictureOwner = {readonly id: NoteId; readonly picture: Option.Option<string>}

// One styled span of a note's own words, optional safe link target, or inline safe image.
export type MarkdownRun = {
	readonly bold: boolean
	readonly code: boolean
	readonly href: Option.Option<string>
	readonly image: Option.Option<{readonly alt: string; readonly size: Option.Option<PictureSize>; readonly src: string}>
	readonly italic: boolean
	readonly text: string
}

export type MarkdownBlock = {
	readonly items: readonly string[]
	readonly kind: MarkdownKind
	readonly level: number
	readonly text: string
}

function plainRun(text: string) {
	return {
		bold: false,
		code: false,
		href: Option.none<string>(),
		image: Option.none<{readonly alt: string; readonly size: Option.Option<PictureSize>; readonly src: string}>(),
		italic: false,
		text
	}
}

function tokenRuns(match: RegExpMatchArray, owner: PictureOwner, options: {readonly keepCover: boolean}) {
	const token = match[0]
	const raw = match[2]
	if (Predicate.isNotUndefined(raw)) {
		const label = match[1] ?? ''
		const target = pipe(raw, String.trim, String.replace(/\s+["'][^"']*["']$/u, ''))
		// The article stream names each saved picture's shape as its title, so the reader reserves its place before it loads.
		const size = pipe(
			String.trim(raw),
			String.match(/\s+["'](?<title>[^"']*)["']$/u),
			Option.flatMap(found => sizeOfTitle(found[1] ?? ''))
		)
		if (!String.startsWith(token, '!')) return [{...plainRun(label), href: Option.liftPredicate(target, isWebLink)}]
		// Network pictures are imported by the reader. A post cannot make the visitor fetch an arbitrary URL.
		return pipe(
			target,
			String.match(/^picture:(?<position>\d{1,4})$/u),
			Option.match({
				onNone: () => [plainRun(label)],
				onSome: picture => {
					const revision = pipe(
						owner.picture,
						Option.flatMap(path => String.match(path, /\?v=\.read-[a-zA-Z0-9]+$/u)),
						Option.flatMap(Array.head),
						Option.getOrElse(Function.constant(''))
					)
					const src = `/api/notes/${owner.id}/pictures/${picture[1]}${revision}`
					return !options.keepCover && Option.contains(owner.picture, src)
						? []
						: [{...plainRun(''), image: Option.some({alt: label, size, src})}]
				}
			})
		)
	}
	if (String.startsWith(token, '**')) return [{...plainRun(String.slice(token, 2, -2)), bold: true}]
	if (String.startsWith(token, '*') || String.startsWith(token, '_')) {
		return [{...plainRun(String.slice(token, 1, -1)), italic: true}]
	}
	if (String.startsWith(token, '`')) return [{...plainRun(String.slice(token, 1, -1)), code: true}]
	const cleaned = withoutTrailingPunctuation(token)
	const trailing = String.slice(token, cleaned.length)
	const head = {...plainRun(cleaned), href: Option.liftPredicate(cleaned, isWebLink)}
	return String.isNonEmpty(trailing) ? [head, plainRun(trailing)] : [head]
}

// Saved text is untrusted: Markdown is read as styled text, safe http(s) links and safe images, with unsafe targets degraded or dropped. The note's own picture shows over its words, so it leaves them unless asked to stay.
function runsOf(text: string, owner: PictureOwner, options: {readonly keepCover: boolean}) {
	const [end, chunks] = Array.mapAccum(
		Array.fromIterable(String.matchAll(text, MARKDOWN_INLINE)),
		{from: 0},
		(state, match) => {
			const at = match.index ?? 0
			const token = match[0]
			return Tuple.make({from: at + token.length}, [
				plainRun(String.slice(text, state.from, at)),
				...tokenRuns(match, owner, options)
			])
		}
	)
	return pipe(
		chunks,
		Array.flatMap(Function.identity),
		Array.append(plainRun(String.slice(text, end.from))),
		Array.filter(run => String.isNonEmpty(run.text) || Option.isSome(run.image))
	)
}

// A note's words as styled runs, without the note's own picture, which shows over them.
export function inlineRuns(text: string, owner: PictureOwner) {
	return runsOf(text, owner, {keepCover: false})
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

// Keep blank lines and apparent headings inside code intact, including when filtering the agent transcript.
export function markdownSections(markdown: string) {
	return pipe(
		String.replaceAll(markdown, /\r\n?/gu, '\n'),
		String.split(FENCED_CODE),
		Array.flatMap((part, index) =>
			index % 2 === 1 ? [part] : String.split(part, /^(?<heading>#{1,6}[ \t][^\n]*)$/mu)
		),
		Array.flatMap(part => (String.startsWith(part, '```') ? [part] : String.split(part, /\n[ \t]*\n+/u))),
		Array.map(String.trim),
		Array.filter(String.isNonEmpty)
	)
}

export function markdownBlocks(
	markdown: string,
	options: {readonly owner?: PictureOwner} = {}
): readonly MarkdownBlock[] {
	// A paragraph of pictures alone and the paragraphs after it that open with pictures read as one, so a post's photos set apart by blank lines still show as one grid, a caption under the last included.
	return pipe(
		markdownSections(markdown),
		Array.match({
			onEmpty: Array.empty<string>,
			onNonEmpty: found =>
				pipe(
					found,
					Array.groupWith(
						(next, head) =>
							Option.isSome(String.match(next, /^!\[[^\]\n]*\]\([^)\s]+(?:\s+"[^"]*")?\)/u)) &&
							Option.isSome(String.match(head, PICTURES_ONLY))
					),
					Array.map(Array.join('\n'))
				)
		}),
		Array.flatMap(block => {
			// A picture used as the cover leaves no empty paragraph in the article.
			if (
				Predicate.isNotUndefined(options.owner) &&
				String.startsWith(block, '![') &&
				Array.isReadonlyArrayEmpty(inlineRuns(block, options.owner))
			) {
				return []
			}
			if (String.startsWith(block, '```')) {
				return [
					blank('code', {text: pipe(block, String.replace(/^```[^\n]*\n?/u, ''), String.replace(/\n?```$/u, ''))})
				]
			}
			if (Option.isSome(String.match(block, /^(?:---+|\*\*\*+|___+)$/u))) return [blank('rule')]
			const heading = Option.getOrUndefined(String.match(block, MARKDOWN_HEADING))
			if (Predicate.isNotUndefined(heading)) {
				return [
					blank('heading', {
						level: heading.groups?.['hashes']?.length ?? 1,
						text: String.trim(heading.groups?.['title'] ?? '')
					})
				]
			}
			// Continuation lines stay with their item. A change of marker starts a different list.
			return pipe(
				String.split(block, '\n'),
				Array.map(line => {
					const text = String.trim(line)
					return pipe(
						text,
						String.match(LIST_LINE),
						Option.match({
							onNone: () => ({
								indented: Option.isSome(String.match(line, /^\s/u)),
								kind: String.startsWith(text, '> ') || text === '>' ? 'quote' : 'prose',
								text
							}),
							onSome: match => ({
								indented: false,
								kind: Predicate.isNotUndefined(match.groups?.['ordered']) ? 'ordered' : 'unordered',
								text: String.trim(match.groups?.['item'] ?? '')
							})
						})
					)
				}),
				Array.groupWith((next, head) => (head.kind === 'ordered' || head.kind === 'unordered') && next.indented),
				Array.map(item => ({
					kind: Array.headNonEmpty(item).kind,
					text: pipe(item, Array.map(Struct.get('text')), Array.join(' '))
				})),
				Array.groupWith((next, head) => next.kind === head.kind),
				Array.flatMap(run => {
					const kind = Array.headNonEmpty(run).kind
					const items = Array.map(run, Struct.get('text'))
					if (kind === 'prose') return prose(Array.join(items, '\n'))
					if (kind === 'quote') {
						return [blank('quote', {text: pipe(items, Array.map(String.replace(/^> ?/u, '')), Array.join('\n'))})]
					}
					return [blank(kind === 'ordered' ? 'ordered' : 'list', {items})]
				})
			)
		})
	)
}

// A picture in a note's words, at its place among them.
export type InlinePicture = Option.Option.Value<MarkdownRun['image']>

// A part of a paragraph as the reader sets it: its words, or the pictures standing together in it, which show as one grid.
export type RunGroup = {readonly pictures: readonly InlinePicture[]; readonly runs: readonly MarkdownRun[]}

// A paragraph's runs in reading order, each set of pictures with nothing but blank space between them gathered as one part, so a post's four photos read as one grid and the words around them keep their lines.
export function runGroups(runs: readonly MarkdownRun[]) {
	// Blank space after a picture stands with it, so the next picture joins the same set.
	const [, placed] = Array.mapAccum(runs, false, (afterPicture, run) => {
		const space = String.isEmpty(String.trim(run.text)) && Option.isNone(run.href) && Option.isNone(run.image)
		const pictured = Option.isSome(run.image) || (space && afterPicture)
		return Tuple.make(pictured, {pictured, run})
	})
	return Array.match(placed, {
		onEmpty: Array.empty<RunGroup>,
		onNonEmpty: found =>
			pipe(
				found,
				Array.groupWith((next, head) => next.pictured === head.pictured),
				Array.map(group =>
					Array.headNonEmpty(group).pictured
						? ({
								pictures: Array.filterMap(group, part => Result.fromOption(part.run.image, Function.constUndefined)),
								runs: []
							} satisfies RunGroup)
						: ({pictures: [], runs: Array.map(group, Struct.get('run'))} satisfies RunGroup)
				)
			)
	})
}

// A paragraph's parts as the reader sets them: the note's own picture stays in a set of pictures it stands in, so a post's two photos still read as one grid, and leaves where it stands alone, as it shows over the words.
export function pictureGroups(text: string, owner: PictureOwner) {
	return Array.filter(
		runGroups(runsOf(text, owner, {keepCover: true})),
		group =>
			!(group.pictures.length === 1 && Array.some(group.pictures, found => Option.contains(owner.picture, found.src)))
	)
}

// Every picture a note's words show, in reading order, as the viewer turns through them; an example in code shows none.
export function picturesOf(markdown: string, owner: PictureOwner) {
	return pipe(
		markdownBlocks(markdown, {owner}),
		Array.filter(block => block.kind !== 'code'),
		Array.flatMap(block => (block.kind === 'list' || block.kind === 'ordered' ? block.items : [block.text])),
		Array.flatMap(text => runsOf(text, owner, {keepCover: true})),
		Array.filterMap(run => Result.fromOption(run.image, Function.constUndefined)),
		Array.dedupeWith((left, right) => left.src === right.src)
	)
}
