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
		frameworks: ['SwiftUI', 'UIKit', 'UniformTypeIdentifiers', 'Security', 'ImageIO'],
		// The share sheet shows the extension's own icon, which apple-targets generates only from this path.
		icon: './icon.png',
		name: 'StashShare',
		type: 'share'
	}
}

// apple-targets requires a function; Node's module.exports export exposes it directly to require().
export {targetConfig as 'module.exports'}
