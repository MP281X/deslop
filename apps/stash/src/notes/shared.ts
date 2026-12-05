import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Effect,
	Function,
	Match,
	Option,
	Order,
	Random,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import type {RowData, ToolbarMenuItem} from '@deslop/components/model'
import {ageOf, dayOf} from '@deslop/runtime/shared/format'

import {NoteId, NotesError} from './contract.ts'
import type {FileType, Kind, NoteItem, Source, TagName} from './contract.ts'
import {logos} from './logos.gen.ts'

// The symbol that stands for a kind of note where its source has no logo.
const KIND_SYMBOLS = {
	file: 'photo',
	note: 'note.text',
	tiktok: 'link',
	web: 'globe',
	x: 'link',
	youtube: 'link'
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

export function isWebLink(url: string) {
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

export const kinds = {
	file: 'Photos, Videos and PDFs',
	note: 'Notes',
	tiktok: 'TikTok',
	web: 'Web',
	x: 'X',
	youtube: 'YouTube'
} as const satisfies Record<Kind, string>

export function kindOf(note: NoteItem): Kind {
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
		Option.getOrElse(() => kinds[kind])
	)
}

export function subjectOf(note: {readonly file: Option.Option<FileType>; readonly source: Source}) {
	if (Option.contains(note.file, 'image/jpeg')) return 'photo'
	if (Option.contains(note.file, 'application/pdf')) return 'PDF'
	if (Option.isSome(note.file)) return 'video'
	if (note.source === 'Note') return 'note'
	return 'link'
}

// What a note that could not be read says when no instruction says what to do.
export function unreadableOf(note: {readonly file: Option.Option<FileType>; readonly source: Source}) {
	return `Couldn’t read this ${subjectOf(note)}`
}

export function tagCounts(notes: readonly Pick<NoteItem, 'tags'>[]) {
	return pipe(
		Array.flatMap(notes, note => note.tags),
		Array.groupBy(Function.identity),
		Record.toEntries,
		Array.map(entry => ({count: entry[1].length, tag: Array.headNonEmpty(entry[1])})),
		Array.sort(
			pipe(
				Order.flip(Order.Number),
				Order.mapInput((entry: {count: number; tag: TagName}) => entry.count),
				Order.combine(Order.mapInput(Order.String, (entry: {count: number; tag: TagName}) => entry.tag))
			)
		)
	)
}

// A note's Markdown opens only web links, as the page reader keeps only http(s) anchors; a link to any other scheme, such as a phone number or an app, shows only its text.
export function webLinksOnly(line: string) {
	return pipe(
		line,
		String.replaceAll(/\[([^\]]*)\]\((?!https?:\/\/)[^)]*\)/giu, '$1'),
		String.replaceAll(/<(?!https?:\/\/)([a-z][\d+.a-z-]*:[^\s>]*)>/giu, '$1')
	)
}

// The live queue is newest first. A local calendar day may be 23 or 25 hours.
export function savedDays(notes: readonly NoteItem[], zone: DateTime.TimeZone) {
	return Array.match(notes, {
		onEmpty: () => [],
		onNonEmpty: entries =>
			pipe(
				entries,
				Array.map(note => {
					const date = DateTime.setZone(note.createdAt, zone)
					return {date, day: DateTime.formatIsoDate(date), note}
				}),
				Array.groupWith((left, right) => left.day === right.day),
				Array.map(group => {
					const first = Array.headNonEmpty(group)
					return {
						date: DateTime.startOf(first.date, 'day'),
						key: first.day,
						notes: Array.map(group, entry => entry.note)
					}
				})
			)
	})
}

export function issueOf(note: NoteItem) {
	return Option.getOrElse(note.issue, () => unreadableOf(note))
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

export function rowOf(note: NoteItem, now: DateTime.Utc, pending: boolean) {
	return {
		// What a row's menu and swipe offer: each item names its note, as the shared row requires.
		actions: [
			{disabled: pending, id: `share:${note.id}`, label: 'Share', symbol: 'square.and.arrow.up'},
			...Array.fromOption(
				Option.map(openTarget(note), () => ({id: `open-link:${note.id}`, label: 'Open link', symbol: 'link' as const}))
			),
			{disabled: pending, id: `regenerate:${note.id}`, label: 'Regenerate', symbol: 'arrow.clockwise'}
		] satisfies readonly ToolbarMenuItem[],
		item: {
			id: note.id,
			line: '',
			overline: {
				text: sourceLabelOf(note),
				time: Boolean.match(pipe(note.createdAt, DateTime.distance(now), Duration.isLessThan(Duration.days(1))), {
					onFalse: () => dayOf(note.createdAt, now),
					onTrue: () => ageOf(note.createdAt, now)
				})
			},
			...Boolean.match(note.status === 'failed', {
				onFalse: () => ({}),
				onTrue: () => ({problem: {reason: issueOf(note), status: 'error' as const}})
			}),
			...Boolean.match(note.status === 'organizing', {
				onFalse: () =>
					Boolean.match(String.isNonEmpty(note.summary), {
						onFalse: () => ({}),
						onTrue: () => ({summary: note.summary})
					}),
				onTrue: () => ({summary: `Reading this ${subjectOf(note)}`})
			}),
			title: note.title
		} satisfies RowData,
		kind: kindOf(note),
		logo: logos[kindOf(note)],
		picture: coverPath(note),
		symbol: KIND_SYMBOLS[kindOf(note)]
	}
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
export const Clipboard = Schema.TaggedUnion({
	Link: {text: Schema.String},
	Pdf: {bytes: Schema.Uint8Array},
	Photo: {jpeg: Schema.String}
})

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

export type CaptureAttempt = typeof CaptureAttempt.Type
export const CaptureAttempt = Schema.TaggedUnion({
	Compose: {generation: Schema.Int, id: NoteId, text: Schema.String},
	Paste: {generation: Schema.Int, id: NoteId, input: Clipboard}
})

// Capture ids only identify retries and need to work on Hermes without Web Crypto.
function captureId() {
	const random = Random.Random.defaultValue()
	function hex(width: number) {
		return String.padStart(Math.floor(random.nextDoubleUnsafe() * 16 ** width).toString(16), width, '0')
	}
	const variant = (8 + Math.floor(random.nextDoubleUnsafe() * 4)).toString(16)
	return NoteId.make(`${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(8)}${hex(4)}`)
}

export function composeAttempt(text: string, generation: number, previous?: CaptureAttempt) {
	if (
		Schema.is(CaptureAttempt.cases.Compose)(previous) &&
		previous.text === text &&
		previous.generation === generation
	) {
		return previous
	}
	return CaptureAttempt.cases.Compose.make({generation, id: captureId(), text})
}

export function pasteAttempt(input: Clipboard, generation: number) {
	return CaptureAttempt.cases.Paste.make({generation, id: captureId(), input})
}
