import {Array, Layer, pipe} from 'effect'

import {requireNativeModule} from 'expo'

import {spotlight} from '@deslop/components/native/spotlight'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import type {StashScreen} from '#app'
import {StashRoute, StashReads, layerStash} from '#reads'

import type {NoteId} from '#notes/contract.ts'

// The native module that holds the session and the draft for the app and its share extension, and reads what the share extension queued.
// oxlint-disable typescript/no-restricted-types -- Expo turns each native AsyncFunction into a Promise.
export const StashNative = requireNativeModule<{
	clipboardMetadata: (classify: boolean, answered?: string) => Promise<unknown>
	image: (path: string) => Promise<{data: string; type: string}>
	paste: () => Promise<{image?: string; text?: string}>
	readDraft: () => string
	readSession: () => string | null
	saveImage: (id: NoteId, data: string) => Promise<boolean>
	settleShares: () => Promise<readonly string[]>
	writeDraft: (text: string) => void
	writeSession: (secret?: string) => void
}>('StashNative')
// oxlint-enable typescript/no-restricted-types

export function handoff(stash: StashScreen) {
	return pipe(
		Array.fromNullishOr(stash.detail),
		Array.filter(
			note => !note.denied && !stash.composing && stash.deletion === undefined && stash.selection.id === note.id
		),
		Array.map(note => ({
			$type: 'handoffItem',
			title: note.title,
			url: iphoneOrigins('stash').appOrigin + StashRoute.print(StashRoute.Home({search: {note: note.id}}))
		}))
	)
}

export const indexed = Layer.provideMerge(
	spotlight(
		StashRoute,
		Shell,
		isDeniedCause,
		StashReads.useSync(reads => get => get(reads.liveNotes)),
		notes =>
			Array.map(notes, note => ({id: StashRoute.print(StashRoute.Home({search: {note: note.id}})), title: note.title}))
	),
	layerStash
)
