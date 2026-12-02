import type {ExpoConfig} from 'expo/config'

import {iphoneUpdates} from '@deslop/runtime/config/iphone'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

const origins = iphoneOrigins('auth')

export default {
	ios: {
		associatedDomains: [`webcredentials:${new URL(origins.appOrigin).hostname}`],
		bundleIdentifier: 'xyz.mp281x.auth',
		deploymentTarget: '26.0',
		icon: './src/iphone/app.icon',
		infoPlist: {ITSAppUsesNonExemptEncryption: false},
		supportsTablet: true
	},
	name: 'Auth',
	orientation: 'default',
	platforms: ['ios'],
	plugins: ['expo-notifications'],
	scheme: origins.scheme,
	slug: 'auth',
	userInterfaceStyle: 'automatic',
	...iphoneUpdates(origins.appOrigin)
} satisfies ExpoConfig
