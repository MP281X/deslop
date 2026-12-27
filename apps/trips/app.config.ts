import type {ExpoConfig} from 'expo/config'

import {iphoneConfig} from '@deslop/build/iphone-config'

import manifest from './package.json' with {type: 'json'}
import {iphoneVariant} from './src/push/iphone-config.ts'

export default iphoneConfig(manifest, {
	ios: {
		infoPlist: {NSSupportsLiveActivities: true, NSSupportsLiveActivitiesFrequentUpdates: true},
		usesBroadcastPushNotifications: true
	},
	plugins: ['expo-secure-store'],
	share: true,
	...iphoneVariant(manifest.config.title)
}) satisfies ExpoConfig
