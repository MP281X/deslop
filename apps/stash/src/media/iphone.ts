import {requireNativeModule} from 'expo'

import type {ShareId} from '#reads.ts'

// The native module that hands over, resends or lets go of what the share extension queued.
export declare type StashNativeModule = {
	addListener: (event: 'shares', listener: () => void) => {remove: () => void}
	discardShare: (id: ShareId) => PromiseLike<void>
	// The saves still queued, as `Refused` encodes them; each that may go again is being sent on its own by then.
	settleShares: () => PromiseLike<unknown>
}

export const StashNative = requireNativeModule<StashNativeModule>('StashNative')
