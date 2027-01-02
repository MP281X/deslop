import {env} from 'node:process'

import {Option, Record, String} from 'effect'

import {APP_TINTS} from '@deslop/components/tokens'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'
import {IPHONE_UPDATE_PATH, iphoneOrigins} from '@deslop/runtime/shared/origins'

const TEAM = '99K7MQUK7F'
const simulator = env['DESLOP_SIMULATOR'] === '1'

export type ManifestEncoded = {
	readonly config: {readonly hostname?: string; readonly port: number; readonly title: string}
	readonly name: string
}

export function iphoneConfig(manifest: ManifestEncoded) {
	const slug = String.replace(manifest.name, '@deslop/', '')
	const origins = iphoneOrigins(slug, Option.fromUndefinedOr(manifest.config.hostname))
	const ids = bundleIds(slug)
	const bundle = simulator ? ids.dev : ids.release
	const keychain = `${TEAM}.group.${bundle}`
	const tint = Record.get<string, Readonly<Record<string, string>>>(APP_TINTS, slug)
	return {
		experiments: {inlineModules: {watchedDirectories: [`src/modules/${slug}-native/ios`]}},
		ios: {
			appleTeamId: TEAM,
			associatedDomains: [`webcredentials:${new URL(origins.gatewayOrigin).hostname}`],
			bundleIdentifier: bundle,
			deploymentTarget: '27.1',
			entitlements: {
				'aps-environment': simulator ? 'development' : 'production',
				'com.apple.developer.usernotifications.time-sensitive': true,
				'com.apple.security.application-groups': [`group.${bundle}`],
				'keychain-access-groups': [keychain]
			},
			icon: './.expo/app.icon',
			infoPlist: {
				DeslopKeychainGroup: keychain,
				DeslopServer: simulator ? `http://127.0.0.1:${20_000 + (manifest.config.port % 10_000)}` : origins.appOrigin,
				...Record.getSomes({DeslopTint: tint}),
				ITSAppUsesNonExemptEncryption: false,
				NSSupportsLiveActivities: true,
				NSSupportsLiveActivitiesFrequentUpdates: true,
				UIBackgroundModes: ['remote-notification']
			},
			usesBroadcastPushNotifications: true
		},
		name: simulator ? `${manifest.config.title} Dev` : manifest.config.title,
		orientation: 'default' as const,
		platforms: ['ios' as const],
		plugins: [['@bacons/apple-targets', {root: './.expo/targets'}] satisfies [string, {root: string}]],
		runtimeVersion: env['DESLOP_RUNTIME_VERSION'] ?? 'unprepared',
		scheme: simulator ? `${slug}-dev` : origins.scheme,
		slug,
		updates: {
			checkAutomatically: 'ON_ERROR_RECOVERY' as const,
			enabled: !simulator,
			fallbackToCacheTimeout: 0,
			url: new URL(IPHONE_UPDATE_PATH, origins.appOrigin).href
		},
		userInterfaceStyle: 'automatic' as const
	}
}
