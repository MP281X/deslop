/** @param {import('expo/config').ExpoConfig & {ios: {bundleIdentifier: string}}} config */
function targetConfig(config) {
	return {
		bundleIdentifier: '.share',
		deploymentTarget: '26.0',
		displayName: config.name,
		entitlements: {
			'com.apple.security.application-groups': [`group.${config.ios.bundleIdentifier}`],
			'keychain-access-groups': [`99K7MQUK7F.group.${config.ios.bundleIdentifier}`]
		},
		frameworks: ['SwiftUI', 'UIKit', 'UniformTypeIdentifiers', 'ImageIO', 'Security'],
		icon: '../../../src/iphone/app.icon/Assets/icon.png',
		name: 'TripsShare',
		type: 'share'
	}
}

export {targetConfig as 'module.exports'}
