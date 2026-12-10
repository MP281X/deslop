declare module 'react-native/Libraries/Core/setUpTimers' {}

declare module 'react-native/Libraries/Linking/Linking' {
	import type * as ReactNative from 'react-native'

	const Linking: typeof ReactNative.Linking
	export default Linking
}

declare module 'react-native/Libraries/Utilities/Appearance' {
	import type * as ReactNative from 'react-native'

	export const addChangeListener: typeof ReactNative.Appearance.addChangeListener
	export const getColorScheme: typeof ReactNative.Appearance.getColorScheme
}
