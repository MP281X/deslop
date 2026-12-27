import {env} from 'node:process'

import {Record, String} from 'effect'

import {APP_TINTS} from '@deslop/components/tokens'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'
import {IPHONE_UPDATE_PATH, iphoneOrigins} from '@deslop/runtime/shared/origins'

const TEAM = '99K7MQUK7F'
const simulator = env['DESLOP_SIMULATOR'] === '1'

function identifier(slug: string) {
	const ids = bundleIds(slug)
	return simulator ? ids.dev : ids.release
}

export function keychainGroup(slug: string, options: {share: boolean}) {
	return `${TEAM}.${options.share ? 'group.' : ''}${identifier(slug)}`
}

export type OverrideOptions = {
	readonly entitlements?: Record<string, unknown>
	readonly infoPlist?: Record<string, unknown>
}

export type IOSOptions = OverrideOptions & {usesBroadcastPushNotifications?: boolean}

export function iphoneConfig(
	manifest: {config: {port: number; title: string}; name: string},
	options: OverrideOptions & {
		readonly inline?: true
		readonly ios?: IOSOptions
		readonly name?: string
		readonly plugins?: string[]
		readonly scheme?: string
		readonly share?: true
	}
) {
	const slug = String.replace(manifest.name, '@deslop/', '')
	const origins = iphoneOrigins(slug)
	const bundle = identifier(slug)
	const keychain = keychainGroup(slug, {share: options.share === true})
	const tint = Record.get<string, Readonly<Record<string, string>>>(APP_TINTS, slug)
	return {
		...(options.inline && {experiments: {inlineModules: {watchedDirectories: [`src/modules/${slug}-native/ios`]}}}),
		ios: {
			appleTeamId: TEAM,
			associatedDomains: [`webcredentials:${new URL(origins.gatewayOrigin).hostname}`],
			bundleIdentifier: bundle,
			deploymentTarget: '27.1',
			icon: './.expo/app.icon',
			...options.ios,
			entitlements: {
				'aps-environment': 'production',
				...(options.share && {'com.apple.security.application-groups': [`group.${bundle}`]}),
				'keychain-access-groups': [keychain],
				...options.ios?.entitlements,
				...options.entitlements
			},
			infoPlist: {
				DeslopKeychainGroup: keychain,
				DeslopServer: simulator ? `http://127.0.0.1:${20_000 + (manifest.config.port % 10_000)}` : origins.appOrigin,
				DeslopSessionAccount: 'auth.session',
				DeslopSessionService: 'app:no-auth',
				...Record.getSomes({DeslopTint: tint}),
				ITSAppUsesNonExemptEncryption: false,
				UIBackgroundModes: ['remote-notification'],
				...options.ios?.infoPlist,
				...options.infoPlist
			}
		},
		name: options.name ?? manifest.config.title,
		orientation: 'default' as const,
		platforms: ['ios' as const],
		plugins: [
			...(options.plugins ?? []),
			['@bacons/apple-targets', {root: './.expo/targets'}] satisfies [string, {root: string}]
		],
		runtimeVersion: env['DESLOP_RUNTIME_VERSION'] ?? 'unprepared',
		scheme: options.scheme ?? origins.scheme,
		slug,
		updates: {
			checkAutomatically: 'ON_LOAD' as const,
			enabled: !simulator,
			fallbackToCacheTimeout: 0,
			url: new URL(IPHONE_UPDATE_PATH, origins.appOrigin).href
		},
		userInterfaceStyle: 'automatic' as const
	}
}
