import type {ExpoConfig} from 'expo/config'

import {iphoneConfig} from '@deslop/build/iphone-config'

import manifest from './package.json' with {type: 'json'}

export default iphoneConfig(manifest, {
	ios: {infoPlist: {DeslopSessionAccount: 'session', DeslopSessionService: 'Deslop'}},
	share: true
}) satisfies ExpoConfig
