// The native downloader runs at launch and waits up to 3 seconds for a new version before opening the cached one.
export const IPHONE_UPDATE_PATH = '/api/iphone-update'

export function iphoneUpdates(origin: string) {
	return {
		runtimeVersion: {policy: 'fingerprint'},
		updates: {
			checkAutomatically: 'ON_LOAD',
			fallbackToCacheTimeout: 3000,
			url: new URL(IPHONE_UPDATE_PATH, origin).href
		}
	} as const
}
