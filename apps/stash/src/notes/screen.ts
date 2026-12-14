import {Array, Function, Option, Record, Schema, pipe} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {dayOf, inZone} from '@deslop/components/format'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'

import {Action, ShareId} from '#reads'

import {NoteId} from './contract.ts'
import type {NoteItem} from './contract.ts'

import {Message, noteRow} from '#home/screen.ts'
import type {Model} from '#home/screen.ts'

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

// A failed read follows a successful save. The server classified the failure, so Retry follows that, not the issue's words.
export function failedNote(note: NoteItem, now: DateTime.Utc) {
	const row = noteRow(note, now)
	const unavailable = Option.contains(note.failure, 'Unavailable')
	const issue = Option.getOrElse(note.issue, Function.constant('Stash couldn’t organize it.'))
	return {...row, canRetry: !Option.contains(note.failure, 'Permanent'), line: unavailable ? 'AI unavailable' : issue}
}

// A save stays on its own date as it moves from reading to ready or needs attention.
export function libraryRow(note: NoteItem, now: DateTime.Utc) {
	if (note.status === 'failed') return {...failedNote(note, now), status: note.status}
	if (note.status === 'organizing') return {...noteRow(note, now), status: note.status}
	return {...noteRow(note, now), status: note.status}
}

// A day's heading names its weekday, as "Sun 13 Dec", within this year.
function dayHeading(at: DateTime.Utc, now: DateTime.Utc) {
	const day = dayOf(at, now)
	return day === inZone(at, 'day') ? inZone(at, 'weekday') : day
}

// The stream is newest first. Group adjacent saves by the same device-local day on both hosts.
export function daysOf(notes: readonly NoteItem[], now: DateTime.Utc) {
	return pipe(
		notes,
		Array.groupBy(note => dayOf(note.createdAt, now)),
		Record.toEntries,
		Array.map(entry => ({
			key: entry[0],
			label: dayHeading(Array.headNonEmpty(entry[1]).createdAt, now),
			rows: Array.map(entry[1], note => libraryRow(note, now))
		}))
	)
}
