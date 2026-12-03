import {bundle, keychainGroup, scheme, sessionKey, sessionService, tripsVariant} from './shared.ts'

export function iphoneVariant(name: string) {
	return {
		infoPlist: {
			DeslopKeychainGroup: keychainGroup,
			DeslopSessionAccount: sessionKey,
			DeslopSessionService: `${sessionService}:no-auth`
		},
		ios: {
			bundleIdentifier: bundle,
			entitlements: {
				'aps-environment': tripsVariant('production', 'development'),
				'keychain-access-groups': [keychainGroup]
			}
		},
		name: tripsVariant(name, `${name} Dev`),
		scheme
	}
}
