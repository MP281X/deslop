import type {ExpoConfig} from 'expo/config'

import {iphoneConfig} from '@deslop/build/iphone-config'

import manifest from './package.json' with {type: 'json'}

export default iphoneConfig(manifest, {
	ios: {entitlements: {'com.apple.developer.usernotifications.time-sensitive': true}}
}) satisfies ExpoConfig
