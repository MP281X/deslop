import {Array, Effect, Filter, Match, Option, Predicate, Random, Schema, String, pipe} from 'effect'

import {NoteId, NotesError} from './contract.ts'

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
		// Without a sentence's closing marks, found in one pass, even for arbitrarily long runs of them.
		Option.map(link =>
			link === trimmed
				? link
				: String.slice(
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
		),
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

// The site a link is from, by the name its icon goes under: a platform's many hosts are one site.
export function siteOf(url: string) {
	const source = sourceOf(url)
	if (source === 'X') return 'x.com'
	if (source === 'TikTok') return 'tiktok.com'
	if (isYouTube(url)) return 'youtube.com'
	return String.replace(new URL(url).hostname, /^www\./u, '')
}

export function openTarget(note: {openUrl: Option.Option<string>; url: Option.Option<string>}) {
	return pipe(
		note.openUrl,
		Option.orElse(() => note.url),
		Option.filter(isWebLink)
	)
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
