import {Array, Boolean, Effect, Match, Option, Random, Schema, String, pipe} from 'effect'
import type {Record} from 'effect'

import {NoteId, NotesError} from './contract.ts'
import type {Kind, NoteItem} from './contract.ts'

const KINDS = {
	file: 'Photos, Videos and PDFs',
	note: 'Notes',
	tiktok: 'TikTok',
	web: 'Web',
	x: 'X',
	youtube: 'YouTube'
} as const satisfies Record<Kind, string>

const X_HOSTS = ['twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'x.com', 'www.x.com', 'mobile.x.com']

const TRACKING_PARAMETERS = [
	'fbclid',
	'gclid',
	'igsh',
	'igshid',
	'mc_cid',
	'mc_eid',
	'si',
	'utm_campaign',
	'utm_content',
	'utm_id',
	'utm_medium',
	'utm_source',
	'utm_term'
]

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
		Option.map(link =>
			Boolean.match(link === trimmed, {onFalse: () => withoutTrailingPunctuation(link), onTrue: () => link})
		),
		Option.filter(isWebLink),
		Option.getOrUndefined
	)
}

export function captureUrl(text: string) {
	return pipe(
		String.match(text, URL_PATTERN),
		Option.flatMap(Array.head),
		Option.map(withoutTrailingPunctuation),
		Option.flatMap(
			Option.liftThrowable((link: string) => {
				const url = new URL(link)
				// youtu.be, Shorts, live and embed links and the mobile site all name one video by its id.
				const video = pipe(
					Match.value(url.hostname),
					Match.when('youtu.be', () => pipe(url.pathname, String.split('/'), Array.findFirst(String.isNonEmpty))),
					Match.when(
						host => Option.isSome(String.match(host, /(?:^|\.)youtube\.com$/u)),
						() =>
							Option.orElse(Option.fromNullishOr(url.searchParams.get('v')), () =>
								pipe(url.pathname, String.match(/^\/(?:shorts|live|embed)\/([\w-]+)/u), Option.flatMap(Array.get(1)))
							)
					),
					Match.orElse(() => Option.none<string>()),
					Option.getOrUndefined
				)
				if (video !== undefined) return `https://www.youtube.com/watch?v=${video}`
				if (Array.contains(X_HOSTS, url.hostname)) url.hostname = 'x.com'
				if (sourceOf(url.href) === 'Website') {
					for (const key of TRACKING_PARAMETERS) url.searchParams.delete(key)
				} else {
					url.search = ''
				}
				url.hash = ''
				return url.href
			})
		),
		Option.getOrUndefined
	)
}

export function canonical(url: URL) {
	return captureUrl(url.href) ?? url.href
}

export function isYouTube(url: string) {
	return Option.isSome(String.match(new URL(url).hostname, /(?:^|\.)(?:youtube\.com|youtu\.be)$/u))
}

// fallow-ignore-next-line unused-export -- Its test classifies sources without building whole notes.
export function kindOf(note: {file: NoteItem['file']; source: NoteItem['source']; url: NoteItem['url']}): Kind {
	if (Option.isSome(note.file)) return 'file'
	if (note.source === 'TikTok') return 'tiktok'
	if (note.source === 'X') return 'x'
	if (note.source === 'Note') return 'note'
	if (Option.exists(note.url, isYouTube)) return 'youtube'
	return 'web'
}

export function sourceLabelOf(note: NoteItem) {
	const kind = kindOf(note)
	return pipe(
		note.author,
		Option.orElse(() =>
			pipe(
				note.url,
				Option.filter(() => kind === 'web'),
				Option.map(url => String.replace(new URL(url).hostname, /^www\./u, ''))
			)
		),
		Option.getOrElse(() => KINDS[kind])
	)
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
export const copiedLink = Effect.fnUntraced(function* (copy: string) {
	const text = String.trim(copy)
	if (String.isEmpty(text)) return yield* NotesError.make({message: 'Copy a link or image first.'})
	if (captureUrl(text) !== undefined) return text
	if (
		Option.isSome(String.match(text, /^[^\s/]+\.[^\s/]+(?:\/\S*)?$/u)) &&
		captureUrl(`https://${text}`) !== undefined
	) {
		return `https://${text}`
	}
	return yield* NotesError.make({message: 'The copied text holds no link.'})
})

export function atDevice<A>(message: string, call: () => PromiseLike<A>) {
	// Effect passes a signal to thunks that take one; Expo native functions check the exact argument count.
	return Effect.tryPromise({catch: cause => NotesError.make({cause, message}), try: () => call()})
}

export type Clipboard = typeof Clipboard.Type
export const Clipboard = Schema.TaggedUnion({Link: {text: Schema.String}, Photo: {jpeg: Schema.String}})

class CaptureInput {
	readonly read: Effect.Effect<Clipboard, NotesError>
	constructor(read: Effect.Effect<Clipboard, NotesError>) {
		this.read = read
	}
}
export type CaptureOffer = typeof CaptureOffer.Type
export const CaptureOffer = Schema.instanceOf(CaptureInput)

export function offerCapture(read: Effect.Effect<Clipboard, NotesError>) {
	return new CaptureInput(read)
}

// Capture ids only identify retries and need to work on Hermes without Web Crypto.
export function captureId() {
	const random = Random.Random.defaultValue()
	function hex(width: number) {
		return String.padStart(Math.floor(random.nextDoubleUnsafe() * 16 ** width).toString(16), width, '0')
	}
	const variant = (8 + Math.floor(random.nextDoubleUnsafe() * 4)).toString(16)
	return NoteId.make(`${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(8)}${hex(4)}`)
}
