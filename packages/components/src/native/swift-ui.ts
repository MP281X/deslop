import {Schema} from 'effect'

import {PlatformColor} from 'react-native'
import type {ColorValue} from 'react-native'

import {expoView, heard, registeredView} from './expo-ui.ts'

import type {SFSymbol} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/tokens.ts'

// A view of a SwiftUI module, ours or the app's own, and the events it tells.
export function packageView<Known extends object>(
	name: string,
	events: readonly string[],
	module = 'DeslopComponents'
) {
	return registeredView<Known>(module, name, {events: heard(...events)})
}

const hostView = expoView<{readonly colorScheme: Scheme; readonly seedColor: ColorValue}>('HostView')

export type ButtonRole = typeof ButtonRole.Type
export const ButtonRole = Schema.Literals(['cancel', 'destructive'])
// SwiftUI's role is not the RN view's accessibility role, so the button takes it as `buttonRole`.
export type ButtonEncoded = {
	readonly buttonRole?: ButtonRole | undefined
	readonly label: string
	readonly systemImage: SFSymbol
}

const ColumnAlignment = Schema.Literals(['center', 'leading'])
export const RowAlignment = Schema.Literals(['firstTextBaseline', 'top'])

export type UnavailableEncoded = {
	readonly description?: string | undefined
	readonly systemImage?: SFSymbol | undefined
	readonly title: string
}

// Every host draws its controls in the label colour, white in the dark theme: colour belongs to state and identity, whose marks set it themselves. A hierarchical tint falls back to the system's blue.
const CONTROL_TINT = PlatformColor('label')

// The SwiftUI views every Deslop iPhone screen draws with, each by its Expo UI name and with the props Swift reads, so `.prop` with another type does not compile.
export const system = {
	Alert: expoView<{readonly isPresented: boolean; readonly title: string}>('AlertView'),
	Bone: expoView<{readonly cornerRadius: number}>('RoundedRectangleView'),
	Button: expoView<ButtonEncoded>('Button', {
		events: heard('buttonPress'),
		props: {buttonRole: (node, value, host) => host.set(node, 'role', value)}
	}),
	// A block of a text, placed by its page; one that ends with pictures `grows` a little, and a `wide` one takes two columns where there are two.
	Cell: packageView<{readonly grows: boolean; readonly wide: boolean}>('CellView', []),
	Column: expoView<{readonly alignment: typeof ColumnAlignment.Type; readonly spacing: number}>('VStackView'),
	Divider: expoView('DividerView'),
	Group: expoView('GroupView', {events: heard('globalEvent')}),
	Host: <M>() => hostView<M>().prop('seedColor', CONTROL_TINT),
	Image: expoView<{readonly systemName: SFSymbol; readonly uiImage: string}>('ImageView'),
	// The screen binds `path` to its own state and hears each step the stack takes, such as a swipe back.
	Navigation: expoView<{readonly path: readonly string[]}>('NavigationStackView', {events: heard('pathChange')}),
	// A page of the reader from a file or the network: it tells `load` with its size once it is ready to draw, or `error`.
	Page: packageView<{readonly url: string}>('RemoteImageView', ['error', 'load']),
	Progress: expoView('ProgressView'),
	// A slot names the part of its parent it fills; its extra props are the parent's settings for that part.
	Slot: expoView<{readonly extraProps: Readonly<Record<string, Schema.Json>>; readonly name: string}>('SlotView'),
	Stack: expoView<{readonly alignment: typeof RowAlignment.Type; readonly spacing: number}>('HStackView'),
	// Its cells row by row, `columns` in each: as wide as their words ask within the page, scrolling by itself where they do not fit.
	Table: packageView<{readonly columns: number}>('TableView', []),
	Text: expoView<{readonly markdownEnabled: boolean; readonly text: string}>('TextView'),
	Unavailable: expoView<UnavailableEncoded>('ContentUnavailableView')
}
export type SwiftUI = typeof system
