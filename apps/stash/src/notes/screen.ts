import {Array, Function, Option, Record, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {dayOf} from '@deslop/components/format'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import {Action, ShareId} from '#reads'

import {NoteId} from './contract.ts'
import type {NoteItem} from './contract.ts'
import {ORGANIZER_DENIED, ORGANIZER_FAILED} from './shared.ts'

import {Message, noteRow, savedDay} from '#home/screen.ts'
import type {Model} from '#home/screen.ts'

// Stash's own reasons a save failed that help its owner, word for word. A stored reason can also hold a provider's or a tool's answer, which can name people or links, so any other text shows as the general reason.
const SHOWN_REASONS = [
	'An update interrupted this read. Retry to finish it.',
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
	'The photo is larger than 20 MB.',
	'The site answered with a bot check.',
	'The site blocks automated reading.',
	'The source is too large to read.',
	'This note was deleted after it was saved.'
]

export const READING = {label: 'Reading', state: 'progress'} as const
export const RETRY = 'Retry'

// The picker and the drop target take saves under the same signed-in account.
export function admittedToStash(account: Model['account']) {
	return Option.isSome(AsyncResult.value(account)) && !(AsyncResult.isFailure(account) && isDeniedCause(account.cause))
}

export type RowChoice = typeof RowChoice.Type
export const RowChoice = Schema.Union([
	Schema.TemplateLiteralParser([Schema.Literals(['retry', 'remove', 'ask']), ':', NoteId]),
	Schema.TemplateLiteralParser(['discard:', ShareId])
])

export function rowMessage(choice: RowChoice) {
	if (choice.length === 2) return Message.Run({action: Action.cases.Discard.make({id: choice[1]})})
	const [kind, , id] = choice
	if (kind === 'ask') return Message.AskDelete({id})
	return Message.Run({action: kind === 'retry' ? Action.cases.Retry.make({id}) : Action.cases.Remove.make({id})})
}

function reasonOf(note: NoteItem) {
	if (Option.contains(note.failure, 'Unavailable')) return 'AI unavailable'
	const issue = Option.getOrElse(note.issue, Function.constant(''))
	if (Option.isSome(String.match(issue, /InsufficientPermissions|HTTP 403/iu))) return ORGANIZER_DENIED
	if (Option.isSome(String.match(issue, /^(?:The link|The README) answered with status \d{3}\.$/u))) return issue
	return Array.contains(SHOWN_REASONS, issue) ? issue : ORGANIZER_FAILED
}

// Every failed save can be retried by hand. Its classification only limits automatic retries.
export function libraryRow(note: NoteItem, now: DateTime.Utc) {
	const row = noteRow(note, now)
	if (note.status === 'failed') {
		return {...row, indicator: {label: 'Failed', state: 'error'} as const, line: reasonOf(note), status: note.status}
	}
	if (note.status === 'organizing') return {...row, indicator: READING, status: note.status}
	return {...row, indicator: row.fresh ? ({label: 'New', state: 'new'} as const) : undefined, status: note.status}
}

// The stream is newest first. Group adjacent saves by the same device-local day on both hosts.
export function daysOf(notes: readonly NoteItem[], now: DateTime.Utc) {
	return pipe(
		notes,
		Array.groupBy(note => dayOf(note.createdAt, now)),
		Record.toEntries,
		Array.map(entry => ({
			key: entry[0],
			label: savedDay(Array.headNonEmpty(entry[1]).createdAt, now),
			rows: Array.map(entry[1], note => libraryRow(note, now))
		}))
	)
}
