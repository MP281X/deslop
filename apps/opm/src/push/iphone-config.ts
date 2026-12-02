import {Boolean, Function} from 'effect'

import notifications from 'expo-notifications/package.json' with {type: 'json'}
import type {ExpoConfig} from 'expo/config'

import {development, variant} from './shared.ts'

export function iphoneVariant(name: string) {
	return {
		ios: {bundleIdentifier: variant.bundle},
		name,
		plugins: [
			[
				notifications.name,
				{
					mode: Boolean.match(development, {
						onFalse: Function.constant('production'),
						onTrue: Function.constant('development')
					})
				}
			]
		] satisfies NonNullable<ExpoConfig['plugins']>,
		scheme: variant.scheme
	}
}
