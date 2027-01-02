import {requireNativeModule} from 'expo'

import type {ShareId} from '#reads.ts'

// The native module that holds the session for the app and its share extension, and hands over, resends or lets go of what the share extension queued.
export declare type StashNativeModule = {
	addListener: (event: 'shares', listener: () => void) => {remove: () => void}
	discardShare: (id: ShareId) => PromiseLike<void>
	readSession: () => string | null
	// The saves still queued, as `Refused` encodes them; each that may go again is being sent on its own by then.
	settleShares: () => PromiseLike<unknown>
	writeSession: (secret?: string) => void
}

export const StashNative = requireNativeModule<StashNativeModule>('StashNative')
