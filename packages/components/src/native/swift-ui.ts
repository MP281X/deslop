import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate, Schema, String} from 'effect'

import {View} from 'effect/ui'
import {PlatformColor} from 'react-native'
import type {ColorValue} from 'react-native'

import {expoView, heard, registeredView} from './expo-ui.ts'
import {Modifier} from './modifiers.ts'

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

// This package's own picture view: a remote URL, cropped to fill or whole. It tells `load` with its size once it is ready to draw, or `error`.
const remoteImage = packageView<{
	readonly fill: boolean
	readonly progress: boolean
	readonly scan: boolean
	readonly url: string
}>('RemoteImageView', ['error', 'load'])
// Expo's ImageView takes no size or colour: a symbol's point size is a `font` modifier, its colour a `foregroundStyle`.
const image = expoView<{readonly systemName: SFSymbol; readonly uiImage: string}>('ImageView')
const hostView = expoView<{
	readonly colorScheme: Scheme
	readonly matchContentsVertical: boolean
	readonly seedColor: ColorValue
}>('HostView')

export type ButtonRole = typeof ButtonRole.Type
export const ButtonRole = Schema.Literals(['cancel', 'destructive'])
// SwiftUI's role is not the RN view's accessibility role, so the button takes it as `buttonRole`.
export type ButtonEncoded = {
	readonly buttonRole?: ButtonRole | undefined
	readonly label: string
	readonly systemImage: SFSymbol
}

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
	Button: expoView<ButtonEncoded>('Button', {
		events: heard('buttonPress'),
		props: {buttonRole: (node, value, host) => host.set(node, 'role', value)}
	}),
	Column: expoView<{readonly alignment: 'center'; readonly spacing: number}>('VStackView'),
	Group: expoView('GroupView', {events: heard('globalEvent')}),
	Host: <M>() => hostView<M>().prop('seedColor', CONTROL_TINT),
	Image: image,
	// The screen binds `path` to its own state and hears each step the stack takes, such as a swipe back.
	Navigation: expoView('NavigationStackView', {events: heard('pathChange')}),
	Progress: expoView('ProgressView'),
	// The React Native host inside SwiftUI sizes itself from its content.
	RNHost: expoView<{
		readonly expoInternalBoundedByHost: boolean
		readonly expoInternalSizeFromChildren: boolean
		readonly matchContentsVertical: boolean
	}>('RNHostView'),
	// A slot names the part of its parent it fills; its extra props are the parent's settings for that part.
	Slot: expoView<{readonly extraProps: Readonly<Record<string, Schema.Json>>; readonly name: string}>('SlotView'),
	Stack: expoView('HStackView'),
	Text: expoView<{readonly text: string}>('TextView'),
	Unavailable: expoView<UnavailableEncoded>('ContentUnavailableView'),
	// A picture from the network or a file reports `load` and `error`; inline data is drawn at once.
	sourceImage<M>(
		source: string,
		modifiers: readonly Modifier[],
		options: {readonly fill?: boolean; readonly progress?: boolean; readonly scan?: boolean} = {}
	) {
		const fill = options.fill === true
		if (Option.isNone(String.match(source, /^data:/iu))) {
			return remoteImage<M>()
				.prop('url', source)
				.prop('fill', fill)
				.prop('progress', options.progress === true)
				.prop('scan', options.scan === true)
				.prop('modifiers', modifiers)
		}
		return image<M>()
			.prop('uiImage', source)
			.prop('modifiers', [
				// A picture keeps its own proportions inside whatever frame it is given, or fills and crops when asked.
				Modifier.cases.resizable.make({}),
				Modifier.cases.aspectRatio.make({contentMode: fill ? 'fill' : 'fit'}),
				...(fill ? [Modifier.cases.clipped.make({})] : Array.empty()),
				...modifiers
			])
	}
}
export type SwiftUI = typeof system

// A drawing already in SwiftUI, which needs no second hosting controller inside a pane.
export function isSwiftUI<M, R>(child: Native.NoTextInput<M, R>) {
	return View.isElementBuilder(child) && String.startsWith(child.tag, 'swiftUI:')
}

// Size the hosted row from its Effect content, at the width SwiftUI gives it. An absent child (`cond && view`) hosts nothing, not an empty row.
export function hosted<M, R>(h: Native.H<M>, ui: SwiftUI, child: Native.NoTextInput<M, R>) {
	if (child === false || Predicate.isNullish(child)) return undefined
	if (View.isElementBuilder(child) && isSwiftUI(child)) {
		const element = View.build<M, R, []>(child, [])
		if (element.tag !== 'swiftUI:HostView') return ui.Group<M>().children(element)
		// A host inside another draws its controls in the same colour.
		return ui
			.Group<M>()
			.prop('modifiers', [Modifier.cases.tint.make({tint: CONTROL_TINT})])
			.children(Array.filter(element.children, node => !Predicate.isTagged(node, 'Text')))
	}
	return ui
		.RNHost<M>()
		.prop('matchContentsVertical', true)
		.prop('expoInternalSizeFromChildren', true)
		.prop('expoInternalBoundedByHost', true)
		.children(h.view.prop('collapsable', false).children(child))
}
