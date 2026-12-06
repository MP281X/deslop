declare module 'react-native/Libraries/Linking/Linking' {
	import type * as ReactNative from 'react-native'

	const Linking: typeof ReactNative.Linking
	export default Linking
}

declare module 'react-native/Libraries/Core/setUpXHR'

declare module 'react-native/Libraries/WebSocket/WebSocket' {
	import type {Socket} from 'effect/socket'

	const WebSocket: new (
		url: string,
		protocols?: readonly string[],
		options?: {headers: Readonly<Record<string, string>>}
	) => Socket.WebSocketLike
	export default WebSocket
}

declare module 'react-native/Libraries/Components/Clipboard/Clipboard' {
	const Clipboard: {readonly setString: (value: string) => void}
	export default Clipboard
}

declare module 'react-native/Libraries/AppState/AppState' {
	import type * as ReactNative from 'react-native'

	const AppState: typeof ReactNative.AppState
	export default AppState
}

declare module 'react-native/Libraries/Share/Share' {
	import type * as ReactNative from 'react-native'

	const Share: typeof ReactNative.Share
	export default Share
}

declare module 'react-native/Libraries/Utilities/Dimensions' {
	import type * as ReactNative from 'react-native'

	const Dimensions: typeof ReactNative.Dimensions
	export default Dimensions
}

declare module 'react-native/Libraries/NativeModules/specs/NativeSourceCode' {
	const NativeSourceCode: {readonly getConstants: () => {readonly scriptURL: string | null}}
	export default NativeSourceCode
}
