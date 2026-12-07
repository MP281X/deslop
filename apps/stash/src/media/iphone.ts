import {requireNativeModule} from 'expo'

import type {Refused} from '#reads'

import type {NoteId} from '#notes/contract.ts'

// The native module that holds the session for the app and its share extension, reads the clipboard, saves a pasted photo, and hands over what the share extension queued.
export declare type StashNativeModule = {
	clipboardMetadata: (classify: boolean, answered?: string) => PromiseLike<unknown>
	paste: () => PromiseLike<{image?: string; text?: string}>
	readSession: () => string | null
	saveImage: (id: NoteId, data: string) => PromiseLike<boolean>
	settleShares: () => PromiseLike<readonly Refused[]>
	writeSession: (secret?: string) => void
}

export const StashNative = requireNativeModule<StashNativeModule>('StashNative')
