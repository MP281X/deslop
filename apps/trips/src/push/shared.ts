import {bundleIds} from '@deslop/runtime/shared/bundle-id'

declare const process: {readonly env: {readonly EXPO_PUBLIC_TRIPS_DEV?: string}}

// Expo inlines a direct EXPO_PUBLIC_* reference at bundle time.
const development = process.env.EXPO_PUBLIC_TRIPS_DEV === '1'

// The release app, or the Simulator build.
export function tripsVariant<A>(release: A, sandbox: A) {
	if (development) return sandbox
	return release
}

export const scheme = tripsVariant('trips', 'trips-dev')

// The link scheme a bundle's Live Activity opens: the Simulator build's is its own.
export function schemeOf(bundle: string) {
	if (bundle === bundleIds('trips').dev) return 'trips-dev'
	return 'trips'
}

// One bundle id on the Simulator and the iPhone; the Simulator tells its sandbox tokens apart itself.
export const bundle = bundleIds('trips').release
export const sessionService = 'trips-auth'
export const sessionKey = 'auth.session'
export const keychainGroup = `99K7MQUK7F.group.${bundle}`
