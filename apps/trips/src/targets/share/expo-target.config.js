/** @param {import('expo/config').ExpoConfig & {ios: {bundleIdentifier: string, entitlements: {'keychain-access-groups': string[]}}}} config */
function targetConfig(config) {
	return {
		bundleIdentifier: '.share',
		deploymentTarget: '27.1',
		displayName: config.name,
		entitlements: {
			'com.apple.security.application-groups': [`group.${config.ios.bundleIdentifier}`],
			'keychain-access-groups': config.ios.entitlements['keychain-access-groups']
		},
		frameworks: ['SwiftUI', 'UIKit', 'UniformTypeIdentifiers', 'ImageIO', 'Security'],
		// The share menu draws an action in one colour, so this is the app's icon in shades of opacity.
		icon: './icon.png',
		name: 'TripsShare',
		type: 'action'
	}
}

export {targetConfig as 'module.exports'}
