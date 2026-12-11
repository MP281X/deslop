import {requireNativeModule} from 'expo'

import type {Refused, ShareId} from '#reads'

// The native module that holds the session for the app and its share extension, and hands over, resends or lets go of what the share extension queued.
export declare type StashNativeModule = {
	discardShare: (id: ShareId) => PromiseLike<void>
	readSession: () => string | null
	settleShares: () => PromiseLike<readonly Refused[]>
	writeSession: (secret?: string) => void
}

export const StashNative = requireNativeModule<StashNativeModule>('StashNative')
