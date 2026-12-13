import {Array, Function, Option, Schema} from 'effect'
import type {DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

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

type RowChoice = typeof RowChoice.Type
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

// A failed read follows a successful save. Older notes can still carry the server's setup instruction.
export function failedNote(note: NoteItem, now: DateTime.Utc) {
	const row = noteRow(note, now)
	const text = Option.isSome(row.link) ? 'Link saved.' : 'Note saved.'
	const saved = Option.isSome(note.file) ? 'Photo saved.' : text
	const issue = Option.getOrElse(note.issue, Function.constant('Stash couldn’t organize it.'))
	const unavailable = issue === 'Start the app with --domain' || issue === 'AI processing is unavailable.'
	const permanent = Array.contains(
		[
			'The link is not a web address.',
			'The link points to a private network.',
			'Only public web links can be read.',
			'The source is too large to read.'
		],
		issue
	)
	const reason = unavailable ? 'AI processing is unavailable.' : issue
	return {...row, canRetry: !permanent, line: `${saved} ${reason}`}
}
