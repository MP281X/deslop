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

// Older saves can contain a provider response, including request URLs, instead of a reason.
function reasonOf(note: NoteItem) {
	if (Option.contains(note.failure, 'Unavailable')) return 'AI unavailable'
	const issue = Option.getOrElse(note.issue, Function.constant(''))
	if (Option.isSome(String.match(issue, /InsufficientPermissions|HTTP 403/iu))) {
		return ORGANIZER_DENIED
	}
	if (Option.isSome(String.match(issue, /^(?:The |This |Stash |Only |An |Tagging )[^:/{}\n]{1,160}\.$/u))) return issue
	return ORGANIZER_FAILED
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
