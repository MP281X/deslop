import {Function, Option, Schema, String} from 'effect'

import {ApnsToken} from '@deslop/runtime/shared/apns'

import {visibleStatus} from '#notes/contract.ts'
import type {Note, NoteItem} from '#notes/contract.ts'

export type ActivityTarget = typeof ActivityTarget.Type
export const ActivityTarget = Schema.Struct({
	bundle: Schema.Literals(['xyz.mp281x.stash', 'xyz.mp281x.stash.dev']),
	token: Schema.RedactedFromValue(ApnsToken)
})

export type ActivityEvent = typeof ActivityEvent.Type
export const ActivityEvent = Schema.Literals(['start', 'update', 'end'])

export function saveState(note: Note | NoteItem) {
	return {
		noteId: note.id,
		source: Option.match(note.url, {onNone: Function.constant(''), onSome: url => new URL(url).hostname}),
		status: visibleStatus(note.status),
		summary: String.slice(note.summary, 0, 400),
		title: String.slice(note.title, 0, 120)
	}
}

export type SaveState = ReturnType<typeof saveState> & {readonly elapsed?: number; readonly total?: number}
