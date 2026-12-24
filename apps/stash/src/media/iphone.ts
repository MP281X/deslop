import {requireNativeModule} from 'expo'

import type {ShareId} from '#reads.ts'

// The native module that holds the session for the app and its share extension, and hands over, resends or lets go of what the share extension queued.
export declare type StashNativeModule = {
	discardShare: (id: ShareId) => PromiseLike<void>
	readSession: () => string | null
	// The saves still queued, as `Refused` encodes them.
	settleShares: () => PromiseLike<unknown>
	// A Stash picture fetched with the session and kept small in the app's caches, as a `file:` URL; the same key answers from the cache.
	thumbnail: (path: string) => PromiseLike<string>
	writeSession: (secret?: string) => void
}

export const StashNative = requireNativeModule<StashNativeModule>('StashNative')
