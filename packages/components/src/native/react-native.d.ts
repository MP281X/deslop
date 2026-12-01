declare module 'react-native/Libraries/Core/setUpTimers' {}

declare module 'react-native/Libraries/ActionSheetIOS/ActionSheetIOS' {
	import type * as ReactNative from 'react-native'

	const ActionSheetIOS: typeof ReactNative.ActionSheetIOS
	export default ActionSheetIOS
}

declare module 'react-native/Libraries/Linking/Linking' {
	import type * as ReactNative from 'react-native'

	const Linking: typeof ReactNative.Linking
	export default Linking
}

declare module 'react-native/Libraries/Utilities/Dimensions' {
	import type * as ReactNative from 'react-native'

	const Dimensions: typeof ReactNative.Dimensions
	export default Dimensions
}

declare module 'react-native/Libraries/Utilities/Appearance' {
	import type * as ReactNative from 'react-native'

	export const addChangeListener: typeof ReactNative.Appearance.addChangeListener
	export const getColorScheme: typeof ReactNative.Appearance.getColorScheme
}
