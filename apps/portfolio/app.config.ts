import type {ExpoConfig} from 'expo/config'

import {iphoneUpdates} from '@deslop/runtime/config/iphone'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

const origins = iphoneOrigins('portfolio')

export default {
	ios: {
		bundleIdentifier: 'xyz.mp281x.portfolio',
		deploymentTarget: '26.0',
		icon: './public/apple-touch-icon.png',
		infoPlist: {ITSAppUsesNonExemptEncryption: false},
		supportsTablet: true
	},
	name: 'Portfolio',
	orientation: 'default',
	platforms: ['ios'],
	scheme: origins.scheme,
	slug: 'portfolio',
	userInterfaceStyle: 'dark',
	...iphoneUpdates(origins.appOrigin)
} satisfies ExpoConfig
