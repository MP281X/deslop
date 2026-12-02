import type {ExpoConfig} from 'expo/config'

import {iphoneUpdates} from '@deslop/runtime/config/iphone'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

const origins = iphoneOrigins('scope')

export default {
	icon: './src/iphone/app.icon',
	ios: {
		associatedDomains: [`webcredentials:${new URL(origins.authOrigin).hostname}`],
		bundleIdentifier: 'xyz.mp281x.scope',
		deploymentTarget: '26.0',
		infoPlist: {ITSAppUsesNonExemptEncryption: false},
		supportsTablet: true
	},
	name: 'Scope',
	orientation: 'default',
	platforms: ['ios'],
	scheme: origins.scheme,
	slug: 'scope',
	userInterfaceStyle: 'automatic',
	...iphoneUpdates(origins.appOrigin)
} satisfies ExpoConfig
