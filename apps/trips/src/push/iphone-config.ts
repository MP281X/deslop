import {scheme, sessionKey, sessionService, tripsVariant} from './shared.ts'

export function iphoneVariant(name: string) {
	return {
		entitlements: {'aps-environment': tripsVariant('production', 'development')},
		infoPlist: {DeslopSessionAccount: sessionKey, DeslopSessionService: `${sessionService}:no-auth`},
		name: tripsVariant(name, `${name} Dev`),
		scheme
	}
}
