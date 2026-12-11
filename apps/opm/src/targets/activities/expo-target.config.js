/** @param {import('expo/config').ExpoConfig & {ios: {bundleIdentifier: string}}} config */
function targetConfig(config) {
	return {
		bundleIdentifier: '.activities',
		deploymentTarget: '26.0',
		displayName: 'OPM',
		// The app saves each chapter's cover here, as the activity cannot reach the network.
		entitlements: {'com.apple.security.application-groups': [`group.${config.ios.bundleIdentifier}`]},
		frameworks: ['ActivityKit', 'SwiftUI', 'WidgetKit'],
		type: 'widget'
	}
}

// apple-targets requires a function; Node's module.exports export exposes it directly to require().
export {targetConfig as 'module.exports'}
