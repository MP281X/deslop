import {Option} from 'effect'

declare const process: {
	readonly env: {readonly EXPO_PUBLIC_APP_URL?: string; readonly EXPO_PUBLIC_GATEWAY_URL?: string}
}

// Where an app's server keeps the newest JavaScript for its iPhone part.
export const IPHONE_UPDATE_PATH = '/api/iphone-update'

// Where it says how a phone that cannot read it stands to its release.
export const IPHONE_STANDING_PATH = '/api/iphone-standing'

// The app's own origin, Gateway's and the URL scheme, from the app's name. Expo inlines a direct EXPO_PUBLIC_* reference at bundle time.
export function iphoneOrigins(name: string, hostname: Option.Option<string> = Option.none()) {
	return {
		appOrigin: process.env.EXPO_PUBLIC_APP_URL ?? `https://${Option.getOrElse(hostname, () => `${name}.mp281x.xyz`)}`,
		gatewayOrigin: process.env.EXPO_PUBLIC_GATEWAY_URL ?? 'https://gateway.mp281x.xyz',
		scheme: name
	}
}
