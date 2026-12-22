import {Array, Function, Option, Predicate, Schema, String} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import type {View} from 'effect/ui'

import {confirmTitle, DELETE} from '@deslop/components/components'
import {STATUS} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import {Action, ShareId} from '#reads'
import type {SearchQuery, TagFilter} from '#reads'

import {NoteId, PHOTO_TOO_LARGE} from './contract.ts'
import type {NoteItem} from './contract.ts'
import {ORGANIZER_DENIED, ORGANIZER_FAILED, UNCONFIRMED} from './shared.ts'

import {Message, localToday, noteRow} from '#home/screen.ts'
import type {Model} from '#home/screen.ts'

// Stash's own reasons a save failed that help its owner, word for word. A stored reason can also hold a provider's or a tool's answer, which can name people or links, so any other text shows as the general reason.
const SHOWN_REASONS = [
	UNCONFIRMED,
	'Loading the picture took too long.',
	'Stash could not hear the video.',
	'The GitHub page is neither a repository nor an issue.',
	'The link names no post.',
	'The note changed while it was being read.',
	'The picture is not a JPEG, PNG, WebP or GIF image.',
	'The picture is too large.',
	'The short link leads to no post.',
	'The source answered in an unknown format.',
	'This link could not be read directly. Stash did not send it to the external article reader because it may be private.',
	'Only public web links can be read.',
	'Stash did not answer in time.',
	'Tagging stopped before it finished.',
	'The link could not be loaded.',
	'The link host could not be found.',
	'The link is not a web address.',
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
// The question before a note is deleted, and Read again as VoiceOver and the web's label name it, both by the note's title.
export const NOTE_WORDS = {
	delete: (title: string) => confirmTitle(DELETE.label, title),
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
// The open note's menu at its bar's end, where Delete waits, and the rail's choice of every note.
export const MORE = 'More'
export const ALL = 'All'
// The web's words, which the iPhone says the same way.
export const ALREADY_SAVED = 'Already saved'
// What Delete's question says it does, in one sentence, on the web and the iPhone.
export const DELETE_IMPACT = 'The note, its pictures and its text leave Stash for good.'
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
	Schema.TemplateLiteralParser([Schema.Literals(['retry', 'remove', 'ask', 'delete', 'open']), ':', NoteId]),
	Schema.TemplateLiteralParser(['discard:', ShareId])
])

export function rowMessage(choice: RowChoice) {
	if (choice.length === 2) return Message.Run({action: Action.cases.Discard.make({id: choice[1]})})
	const [kind, , id] = choice
	if (kind === 'ask') return Message.AskDelete({from: 'row', id})
	// Delete from an open note's own More asks from the note, not from its row.
	if (kind === 'delete') return Message.AskDelete({from: 'detail', id})
	if (kind === 'open') return Message.OpenOriginal({id})
	return Message.Run({action: kind === 'retry' ? Action.cases.Retry.make({id}) : Action.cases.Remove.make({id})})
}

function reasonOf(note: NoteItem) {
	if (Option.contains(note.failure, 'Unavailable')) return 'Check your AI key in Gateway.'
	const issue = Option.getOrElse(note.issue, Function.constant(''))
	if (issue === 'An update interrupted this read. Retry to finish it.') return 'An update interrupted this read.'
	if (Option.isSome(String.match(issue, /InsufficientPermissions|HTTP 403/iu))) return ORGANIZER_DENIED
	if (Option.isSome(String.match(issue, /^(?:The link|The README) answered with status \d{3}\.$/u))) return issue
	return Array.contains(SHOWN_REASONS, issue) ? issue : ORGANIZER_FAILED
}

export const WAITING_TO_READ: Indicator = {label: 'Waiting to read', state: 'progress'}
export const UPDATE_FAILED: Indicator = {label: 'Update failed', state: 'error'}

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
	const update = note.reread === 'failed' ? UPDATE_FAILED : undefined
	const indicator = note.status === 'organizing' || note.reread === 'reading' ? READING : update
	const state = indicator?.label ?? ''
	return {...row, detail: row.facts, indicator, line: lineOf(state, row.facts), reason: '', state, status: note.status}
}

// Whether a note needs a look: a read that failed, for good or until the scheduler's next attempt, or an update of a kept copy that failed; Read again answers both, as shares Stash can't take yet stay under the verdict until retried.
export function needsLook(note: ReturnType<typeof makeRow>) {
	return note.indicator?.state === 'error' || note.status === 'failed'
}

// A note keeps the very row it had until its words change: a row past its first day changes only with the day, and a newer one only when its age reads differently, so a clock tick redraws no other row.
const rows = new WeakMap<
	NoteItem,
	{readonly now: DateTime.Utc; readonly row: ReturnType<typeof makeRow>; readonly today: string}
>()

export function libraryRow(note: NoteItem, now: DateTime.Utc) {
	const cached = rows.get(note)
	const today = localToday(now)
	if (Predicate.isNotUndefined(cached)) {
		if (cached.now === now || (!cached.row.fresh && cached.today === today)) return cached.row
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
