import type {Native} from '@effect/ui-native'

import {Predicate} from 'effect'

import {encodeJson} from './rows.ts'

import type {UndoOptions} from '#src/shared/undo.ts'

// The Undo a native page shows, by the delete it takes back; empty when none is on offer.
export function encodeUndo(options: {readonly undo?: UndoOptions | undefined}) {
	return Predicate.isUndefined(options.undo) ? '' : encodeJson({attempt: options.undo.attempt, text: options.undo.text})
}

// Each offer is heard under its own name, so a press on one that a later delete replaced on its way here reaches nothing.
export function undoEvent(attempt: number) {
	return `undo:${attempt}`
}

export function undoPressed(node: Parameters<Native.ViewHost['fire']>[0], payload: unknown, host: Native.ViewHost) {
	if (Predicate.hasProperty(payload, 'attempt') && Predicate.isNumber(payload.attempt)) {
		host.fire(node, undoEvent(payload.attempt), payload)
	}
}
