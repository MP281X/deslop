import type {DateTime} from 'effect'
import {Array, Function, Number, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import type {View} from 'effect/ui'

import {deleteQuestion} from '@deslop/components/components'
import {STATUS} from '@deslop/components/format'
import type {QuestionPresses} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import {Action, ShareId} from '#reads'
import type {SearchQuery, TagFilter} from '#reads'

import {NoteId, PHOTO_TOO_LARGE, TagName} from './contract.ts'
import type {NoteItem} from './contract.ts'
import {ORGANIZER_DENIED, ORGANIZER_FAILED, UNCONFIRMED, inlineRuns, markdownBlocks, runGroups} from './shared.ts'
import type {MarkdownRun, PictureOwner} from './shared.ts'

import {Message, localToday, noteRow, shareRow, valueOf} from '#home/screen.ts'
import type {Model} from '#home/screen.ts'

// Stash's own reasons a save failed that help its owner, word for word. A stored reason can also hold a provider's or a tool's answer, which can name people or links, so any other text shows as the general reason.
const SHOWN_REASONS = [
	UNCONFIRMED,
	'Loading the picture took too long.',
	'Stash could not hear the video.',
	'The link names no post.',
	'The note changed while it was being read.',
	'The picture is not a JPEG, PNG, WebP or GIF image.',
	'The picture is too large.',
	'The short link leads to no post.',
	'The source answered in an unknown format.',
	'This link could not be read directly. Stash did not send it to the external article reader because it may be private.',
	'Only public web links can be read.',
	'Tagging stopped before it finished.',
	'The link could not be loaded.',
	'The link host could not be found.',
	'The link points to a private network.',
	'The link redirects too often.',
	PHOTO_TOO_LARGE,
	'The site answered with a bot check.',
	'The site blocks automated reading.',
	'The source is too large to read.',
	'This note was deleted after it was saved.'
]

// What every row of a list draws with, the same object until the list itself changes, so a row drawn once is kept until something in it does: how it opens and reports a picture, the search and tag its link carries, and what a search marks in its words.
export type RowList = RowParts & {
	readonly found: Option.Option<(value: string) => readonly {readonly match: boolean; readonly text: string}[]>
	readonly search: {readonly q: SearchQuery; readonly tag: TagFilter}
}

export type RowParts = {
	readonly openArticle: View.Part<string, [event: string, id: NoteId]>
	readonly pictureFailed: View.Part<string, [event: string, key: string]>
}

// What a note's row says of its state: its word and whether it is under way or failed.
export type Indicator = {readonly label: string; readonly state: State}

export const READING: Indicator = {label: STATUS.reading, state: 'progress'}
export const FAILED: Indicator = {label: STATUS.failed, state: 'error'}
export const READ_AGAIN = 'Read again'
// Read again as VoiceOver and the web's label name it, by the note's title.
export const NOTE_WORDS = {
	// A picture tapped opens the viewer on it, named by what it shows where its alt says.
	openPicture: (alt: string) => (String.isEmpty(String.trim(alt)) ? 'Open picture' : `Open ${String.trim(alt)}`),
	// A set of pictures standing together, as `4 pictures`.
	pictures: (count: number) => `${count} pictures`,
	readAgain: (title: string) => `Read ${title} again`
} as const
// The viewer over a note's pictures.
export const PICTURES = 'Pictures'
// The one word for what Stash keeps, on every surface, and what heads its tags.
export const NOTES = 'Notes'
export const TAGS = 'Tags'
// The tag rail's choice of every note.
export const ALL = 'All'
// The id of the iPhone's item for every note.
export const EVERY_NOTE = 'all'
// The web's words, which the iPhone says the same way.
export const ALREADY_SAVED = 'Already saved'
// Why an opened note is not found.
export const NOTE_GONE = 'It may have been deleted.'
// What a tag's row does, as VoiceOver and the web's label name it.
export function filterBy(tag: string) {
	return `Show notes tagged ${tag}`
}
export function openOn(source: string) {
	return `Open on ${source}`
}

// The drop target takes saves under the same signed-in account.
export function admittedToStash(account: Model['account']) {
	return Option.isSome(AsyncResult.value(account)) && !(AsyncResult.isFailure(account) && isDeniedCause(account.cause))
}

export type RowChoice = typeof RowChoice.Type
export const RowChoice = Schema.Union([
	Schema.TemplateLiteralParser([Schema.Literals(['choose', 'delete', 'open', 'retry']), ':', NoteId]),
	Schema.TemplateLiteralParser(['discard:', ShareId])
])

export type TagChoice = typeof TagChoice.Type
// What the iPhone's side bar narrows the notes to, by its item's id: one tag, or every note.
export const TagChoice = Schema.TemplateLiteralParser(['tag:', TagName])

export function tagMessage(id: string) {
	if (id === EVERY_NOTE) return Option.some(Message.Filter({tag: Option.none()}))
	return Option.map(Schema.decodeUnknownOption(TagChoice)(id), choice => Message.Filter({tag: Option.some(choice[1])}))
}

export function rowMessage(choice: RowChoice) {
	if (choice.length === 2) return Message.Ask({action: Action.cases.Discard.make({id: choice[1]})})
	const [kind, , id] = choice
	if (kind === 'choose') return Message.Choose({id})
	if (kind === 'delete') return Message.Ask({action: Action.cases.Delete.make({id})})
	if (kind === 'open') return Message.OpenOriginal({id})
	return Message.Run({action: Action.cases.Retry.make({id})})
}

function reasonOf(note: NoteItem) {
	if (Option.contains(note.failure, 'Unavailable')) return 'Check your AI key in Gateway.'
	const issue = Option.getOrElse(note.issue, Function.constant(''))
	if (issue === 'An update interrupted this read. Retry to finish it.') return 'An update interrupted this read.'
	if (Option.isSome(String.match(issue, /InsufficientPermissions|HTTP 403/iu))) return ORGANIZER_DENIED
	if (Option.isSome(String.match(issue, /^The link answered with status \d{3}\.$/u))) return issue
	return Array.contains(SHOWN_REASONS, issue) ? issue : ORGANIZER_FAILED
}

export const WAITING_TO_READ: Indicator = {label: 'Waiting to read', state: 'progress'}

// A row's line: its state word first while it has one, then the rest, as `Reading · example.com`.
export function lineOf(state: string, detail: string) {
	return String.isEmpty(state) ? detail : `${state} · ${detail}`
}

// A note's row: its state word leads its line while it has one, as `Reading · example.com` or `Failed · The link could not be loaded.`, else the line holds where it is from and its first tag. While the scheduler owns the next attempt, a manual action would start the same read twice, so a failed read waiting for it reads `Waiting to read`.
function makeRow(note: NoteItem, now: DateTime.Utc) {
	const row = noteRow(note, now)
	if (note.status === 'failed') {
		const indicator = Option.isSome(note.retryAt) ? WAITING_TO_READ : FAILED
		const reason = reasonOf(note)
		return {
			...row,
			detail: reason,
			indicator,
			line: lineOf(indicator.label, reason),
			reason,
			state: indicator.label,
			status: note.status
		}
	}
	const indicator = note.status === 'organizing' ? READING : undefined
	const state = indicator?.label ?? ''
	return {...row, detail: row.facts, indicator, line: lineOf(state, row.facts), reason: '', state, status: note.status}
}

// A note keeps the very row it had until its words change: a row past its first day changes only with the day, and a newer one only when its age reads differently, so a clock tick redraws no other row.
const rows = new WeakMap<
	NoteItem,
	{readonly now: DateTime.Utc; readonly row: ReturnType<typeof makeRow>; readonly today: string}
>()

export function libraryRow(note: NoteItem, now: DateTime.Utc) {
	const cached = rows.get(note)
	const today = localToday(now)
	if (Predicate.isNotUndefined(cached) && (cached.now === now || (!cached.row.fresh && cached.today === today))) {
		return cached.row
	}
	const made = makeRow(note, now)
	const row =
		Predicate.isNotUndefined(cached) &&
		cached.today === today &&
		cached.row.fresh === made.fresh &&
		cached.row.figure === made.figure
			? cached.row
			: made
	rows.set(note, {now, row, today})
	return row
}

// What is asked before a note or a share is deleted, while it is still there to delete.
export function questionOf(model: Model, now: DateTime.Utc, presses: QuestionPresses) {
	return pipe(
		model.asking,
		Option.flatMap(action => {
			if (Action.isAnyOf(['Delete'])(action)) {
				return pipe(
					valueOf(model.notes),
					Array.findFirst(note => note.id === action.id),
					Option.map(note => libraryRow(note, now).title)
				)
			}
			return Action.isAnyOf(['Discard'])(action)
				? pipe(
						model.refused,
						Array.findFirst(share => share.id === action.id),
						Option.map(share => shareRow(share).title)
					)
				: Option.none()
		}),
		Option.map(title => deleteQuestion(title, presses))
	)
}

// A note that needs a look, by its ink: one Stash reads again by itself, or one that waits for the reader.
export function noteTone(note: ReturnType<typeof makeRow>) {
	return Option.liftPredicate<State>(
		note.indicator?.state === 'error' ? 'error' : 'warning',
		() => note.indicator?.state === 'error' || note.status === 'failed'
	)
}

export type Told = typeof Told.Type
export const Told = Schema.OptionFromOptionalKey(Schema.String)

export type Picture = typeof Picture.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
export const Picture = Schema.Struct({
	alt: Schema.String,
	height: Schema.OptionFromOptionalKey(Schema.Finite),
	key: Schema.String,
	width: Schema.OptionFromOptionalKey(Schema.Finite)
})

export type PageBlock = typeof PageBlock.Type
// A part of the note's text as the page sets it, by its place in the text, which a fold goes back to.
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
export const PageBlock = Schema.Struct({
	id: Schema.Int,
	kind: Schema.Literals(['code', 'heading', 'item', 'paragraph', 'pictures', 'quote']),
	level: Schema.OptionFromOptionalKey(Schema.Int),
	mark: Told,
	pictures: Schema.OptionFromOptionalKey(Schema.Array(Picture)),
	runs: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				bold: Schema.Boolean,
				code: Schema.Boolean,
				href: Told,
				italic: Schema.Boolean,
				text: Schema.String
			})
		)
	)
})

type PagePart = Omit<PageBlock, 'id'>

const EMPTY = {level: Option.none(), mark: Option.none(), pictures: Option.none(), runs: Option.none()} as const

function worded(runs: readonly MarkdownRun[], part: Partial<PagePart> & Pick<PagePart, 'kind'>) {
	const words = Array.map(runs, Struct.pick(['bold', 'code', 'href', 'italic', 'text']))
	return Array.some(words, run => String.isNonEmpty(String.trim(run.text)))
		? [{...EMPTY, ...part, runs: Option.some(words)} satisfies PagePart]
		: []
}

// A stretch of the text in reading order: its words, and each set of pictures standing in it as a part of its own.
function partsOf(text: string, owner: PictureOwner, part: Partial<PagePart> & Pick<PagePart, 'kind'>) {
	return Array.flatMap(runGroups(inlineRuns(text, owner)), group =>
		Array.isReadonlyArrayEmpty(group.pictures)
			? worded(group.runs, part)
			: [
					{
						...EMPTY,
						kind: 'pictures',
						pictures: Option.some(
							Array.map(group.pictures, found => ({
								alt: found.alt,
								height: Option.map(found.size, Struct.get('height')),
								key: found.src,
								width: Option.map(found.size, Struct.get('width'))
							}))
						)
					} satisfies PagePart
				]
	)
}

// A note's text as the page's parts, without the note's own picture, which leads the page.
export function pageBlocks(gist: string, body: string, owner: PictureOwner): readonly PageBlock[] {
	const text = Array.flatMap(markdownBlocks(body, {owner}), block => {
		if (block.kind === 'rule') return []
		if (block.kind === 'code') {
			return worded(
				[{bold: false, code: true, href: Option.none(), image: Option.none(), italic: false, text: block.text}],
				{kind: 'code'}
			)
		}
		if (block.kind === 'list' || block.kind === 'ordered') {
			return Array.flatMap(block.items, (item, at) =>
				partsOf(item, owner, {
					kind: 'item',
					mark: Option.some(block.kind === 'ordered' ? `${Number.increment(at)}.` : '•')
				})
			)
		}
		return partsOf(block.text, owner, {
			kind: block.kind,
			level: Option.liftPredicate(block.level, () => block.kind === 'heading')
		})
	})
	// The gist keeps the first place whether or not it is there, so the text landing under it moves nothing.
	return [
		...Array.map(partsOf(gist, owner, {kind: 'paragraph'}), part => ({...part, id: 0})),
		...Array.map(text, (part, at) => ({...part, id: Number.increment(at)}))
	]
}

// The parts of the note on show, kept until its text changes, so a clock tick never reads a long note again.
const articles = new WeakMap<
	ReturnType<typeof makeRow>,
	{readonly blocks: readonly PageBlock[]; readonly body: string}
>()

export function blocksOf(shown: {
	readonly body: string
	readonly gist: string
	readonly note: ReturnType<typeof makeRow>
}) {
	const known = articles.get(shown.note)
	if (Predicate.isNotUndefined(known) && known.body === shown.body) return known.blocks
	const blocks = pageBlocks(shown.gist, shown.body, shown.note)
	articles.set(shown.note, {blocks, body: shown.body})
	return blocks
}
