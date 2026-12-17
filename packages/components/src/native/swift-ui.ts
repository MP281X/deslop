import type {Native} from '@effect/ui-native'

import {Array, Option, Predicate, Schema, String} from 'effect'

import {View} from 'effect/ui'
import {PlatformColor} from 'react-native'
import type {ColorValue} from 'react-native'

import {expoView, registeredView} from './expo-ui.ts'
import {Color, Modifier} from './modifiers.ts'

import type {SFSymbol} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/tokens.ts'

// What a prop a view does not name carries to Swift: plain data, so an Option, a Schema or a function does not compile.
export type PropValueEncoded = Schema.Json | undefined

// A SwiftUI view's own props with their types, its modifiers, and plain data under any other name.
export type SwiftUIPropsEncoded<Known extends object> = Known & {
	readonly modifiers?: readonly Modifier[] | undefined
} & Readonly<Record<string, PropValueEncoded>>

export type FieldAxis = typeof FieldAxis.Type
export const FieldAxis = Schema.Literals(['horizontal', 'vertical'])
export type OverlayAlignment = typeof OverlayAlignment.Type
export const OverlayAlignment = Schema.Literals(['bottom', 'bottomTrailing', 'center', 'leading', 'trailing'])
export type ColumnAlignment = typeof ColumnAlignment.Type
export const ColumnAlignment = Schema.Literals(['center', 'leading', 'trailing'])
export type RowAlignment = typeof RowAlignment.Type
export const RowAlignment = Schema.Literals(['bottom', 'center', 'firstTextBaseline', 'top'])
export type ButtonRole = typeof ButtonRole.Type
export const ButtonRole = Schema.Literals(['cancel', 'destructive'])
export type Touches = typeof Touches.Type
export const Touches = Schema.Literals(['auto', 'box-none'])

// This package's own picture view: a remote URL, drawn as a template or in its own colours, optionally cropping to fill.
type RemoteImageEncoded = {
	readonly fill?: boolean
	readonly progress?: boolean
	readonly scan?: boolean
	readonly template?: boolean
	readonly url?: string
}

// The props of each SwiftUI view, by the names Swift reads, so `.prop` with another type does not compile.
export type SwiftUIViewsEncoded = {
	Alert: {readonly isPresented?: boolean; readonly title?: string}
	// SwiftUI's role is not the RN view's accessibility role, so the button takes it as `buttonRole`.
	Button: {readonly buttonRole?: ButtonRole | undefined; readonly label?: string; readonly systemImage?: SFSymbol}
	Column: {readonly alignment?: ColumnAlignment; readonly spacing?: number}
	Confirmation: {readonly isPresented?: boolean; readonly title?: string; readonly titleVisibility?: 'visible'}
	DisclosureGroup: {readonly isExpanded: boolean}
	// A field's text is the object id of the shared state that holds it.
	// Open on its first frame when `isExpanded`; a tap folds it after that.
	Field: {
		readonly autoFocus?: boolean
		readonly axis?: FieldAxis
		readonly placeholder?: string
		readonly text?: number | undefined
	}
	// The host hands Swift its content's size split by axis.
	Host: {
		readonly colorScheme?: Scheme | undefined
		readonly matchContentsHorizontal?: boolean
		readonly matchContentsVertical?: boolean
		readonly pointerEvents?: Touches
		readonly seedColor?: ColorValue
	}
	// Expo's ImageView takes no size or colour: a symbol's point size is a `font` modifier, its colour a `foregroundStyle`.
	Image: {readonly systemName?: SFSymbol; readonly uiImage?: string}
	Labeled: {readonly label?: string}
	List: {readonly selection?: readonly (number | string)[]}
	Overlay: {readonly alignment?: OverlayAlignment}
	Picker: {readonly label?: string; readonly selection?: number | string; readonly systemImage?: SFSymbol}
	Progress: {readonly value?: number | null}
	// The React Native host inside SwiftUI sizes itself from its content.
	RNHost: {
		readonly expoInternalBoundedByHost?: boolean
		readonly expoInternalSizeFromChildren?: boolean
		readonly matchContentsHorizontal?: boolean
		readonly matchContentsVertical?: boolean
	}
	Section: {readonly isExpanded?: boolean; readonly title?: string | undefined}
	SecureField: {readonly autoFocus?: boolean; readonly placeholder?: string; readonly text?: number | undefined}
	// A slot names the part of its parent it fills; its extra props are the parent's settings for that part.
	Slot: {readonly extraProps?: Readonly<Record<string, Schema.Json>>; readonly name: string}
	Spacer: {readonly minLength?: number}
	Stack: {readonly alignment?: RowAlignment; readonly spacing?: number}
	// A `date` (epoch milliseconds) drawn in `dateStyle` instead of `text`, which the system keeps current by itself, such as an uptime counting up.
	Text: {readonly date?: number; readonly dateStyle?: 'relative'; readonly text?: string}
	Toggle: {readonly isOn?: boolean; readonly label?: string; readonly systemImage?: SFSymbol | undefined}
	Unavailable: {
		readonly description?: string | undefined
		readonly systemImage?: SFSymbol | undefined
		readonly title?: string
	}
}
export type SwiftUIViewEncoded<Name extends keyof SwiftUIViewsEncoded> = SwiftUIPropsEncoded<SwiftUIViewsEncoded[Name]>

// A view of a SwiftUI module, ours or the app's own; `events` maps each native event to the names Effect hears.
export function packageView<Known extends object>(
	name: string,
	events: NonNullable<Native.ViewKind['events']>,
	module = 'DeslopComponents'
) {
	return registeredView<SwiftUIPropsEncoded<Known>>(module, name, {events})
}

// A picture reports `load` with its size once it is ready to draw, or `error`.
const remoteImage = packageView<RemoteImageEncoded>('RemoteImageView', {
	topError: (node, payload: unknown, host) => host.fire(node, 'error', payload),
	topLoad: (node, payload: unknown, host) => host.fire(node, 'load', payload)
})
const image = expoView<SwiftUIViewEncoded<'Image'>>('Image')
const hostView = expoView<SwiftUIViewEncoded<'Host'>>('Host')

// Every host draws its controls in the label colour, white in the dark theme,: colour belongs to state and identity, whose marks set it themselves; a row seeds its swipe tint. A hierarchical tint falls back to the system's blue.
const CONTROL_TINT = PlatformColor('label')
export const neutralTint = Modifier.cases.tint.make({tint: CONTROL_TINT})

// The SwiftUI views every Deslop iPhone screen draws with.
export const system = {
	Alert: expoView<SwiftUIViewEncoded<'Alert'>>('Alert'),
	Button: expoView<SwiftUIViewEncoded<'Button'>>('Button'),
	Column: expoView<SwiftUIViewEncoded<'Column'>>('Column'),
	// The system's confirmation dialog, which iOS grows out of its trigger, the button or row that asked.
	Confirmation: expoView<SwiftUIViewEncoded<'Confirmation'>>('Confirmation'),
	ContextMenu: expoView<SwiftUIPropsEncoded<object>>('ContextMenu'),
	DisclosureGroup: expoView<SwiftUIViewEncoded<'DisclosureGroup'>>('DisclosureGroup'),
	Field: expoView<SwiftUIViewEncoded<'Field'>>('Field'),
	Group: expoView<SwiftUIPropsEncoded<object>>('Group'),
	Host: <M>() => hostView<M>().prop('seedColor', CONTROL_TINT),
	Image: image,
	Labeled: expoView<SwiftUIViewEncoded<'Labeled'>>('Labeled'),
	// A list with `selection` reports the rows a tap or Back leaves selected; a searchable one, each edit of its field and the scope chosen under it.
	List: expoView<SwiftUIViewEncoded<'List'>>('List'),
	Menu: expoView<SwiftUIPropsEncoded<object>>('Menu'),
	// The screen binds `path` to its own state and hears each step the stack takes, such as a swipe back.
	Navigation: expoView<SwiftUIPropsEncoded<object>>('Navigation'),
	Overlay: expoView<SwiftUIViewEncoded<'Overlay'>>('Overlay'),
	Picker: expoView<SwiftUIViewEncoded<'Picker'>>('Picker'),
	Progress: expoView<SwiftUIViewEncoded<'Progress'>>('Progress'),
	RNHost: expoView<SwiftUIViewEncoded<'RNHost'>>('RNHost'),
	Scroll: expoView<SwiftUIPropsEncoded<object>>('Scroll'),
	Section: expoView<SwiftUIViewEncoded<'Section'>>('Section'),
	SecureField: expoView<SwiftUIViewEncoded<'SecureField'>>('SecureField'),
	Sheet: expoView<SwiftUIPropsEncoded<object>>('Sheet'),
	Slot: expoView<SwiftUIViewEncoded<'Slot'>>('Slot'),
	Spacer: expoView<SwiftUIViewEncoded<'Spacer'>>('Spacer'),
	Stack: expoView<SwiftUIViewEncoded<'Stack'>>('Stack'),
	Swipe: expoView<SwiftUIPropsEncoded<object>>('Swipe'),
	Tab: expoView<SwiftUIPropsEncoded<object>>('Tab'),
	Tabs: expoView<SwiftUIPropsEncoded<object>>('Tabs'),
	Text: expoView<SwiftUIViewEncoded<'Text'>>('Text'),
	Toggle: expoView<SwiftUIViewEncoded<'Toggle'>>('Toggle'),
	Toolbar: expoView<SwiftUIPropsEncoded<object>>('Toolbar'),
	Unavailable: expoView<SwiftUIViewEncoded<'Unavailable'>>('Unavailable'),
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
				.prop('template', false)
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

// The approved look has plain rows: no system divider between them.
export const NO_SEPARATOR = Modifier.cases.listRowSeparator.make({visibility: 'hidden'})

// A drawing already in SwiftUI, which needs no second hosting controller inside a pane.
export function isSwiftUI<M, R>(child: Native.NoTextInput<M, R>) {
	return View.isElementBuilder(child) && String.startsWith(child.tag, 'swiftUI:')
}

export type HostedModifiers = typeof HostedModifiers.Type
export const HostedModifiers = Schema.Array(Modifier)

// Size the hosted row from its Effect content, at the width SwiftUI gives it. An absent child (`cond && view`) hosts nothing, not an empty row.
export function hosted<M, R>(h: Native.H<M>, ui: SwiftUI, child: Native.NoTextInput<M, R>) {
	if (child === false || Predicate.isNullish(child)) return undefined
	if (View.isElementBuilder(child) && isSwiftUI(child)) {
		const element = View.build<M, R, []>(child, [])
		if (element.tag !== 'swiftUI:HostView') return ui.Group<M>().children(element)
		return ui
			.Group<M>()
			.prop('modifiers', [
				NO_SEPARATOR,
				...(Schema.is(HostedModifiers)(element.props['modifiers']) ? element.props['modifiers'] : Array.empty()),
				Modifier.cases.frame.make({
					height: Schema.decodeUnknownOption(Schema.Finite)(element.props['height']),
					width: Schema.decodeUnknownOption(Schema.Finite)(element.props['width'])
				}),
				...Option.toArray(
					Option.map(Schema.decodeUnknownOption(Color)(element.props['seedColor']), seed =>
						Modifier.cases.tint.make({tint: seed})
					)
				)
			])
			.children(Array.filter(element.children, node => !Predicate.isTagged(node, 'Text')))
	}
	return ui
		.RNHost<M>()
		.prop('matchContentsVertical', true)
		.prop('expoInternalSizeFromChildren', true)
		.prop('expoInternalBoundedByHost', true)
		.children(h.view.prop('collapsable', false).children(child))
}
