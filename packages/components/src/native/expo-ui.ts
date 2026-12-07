import type {Native} from '@effect/ui-native'

import {Array, Function, Option, Predicate, Schema, String} from 'effect'

import {aspectRatio, resizable} from '@expo/ui/swift-ui/modifiers'
import {View} from 'effect/ui'
import {PlatformColor} from 'react-native'

import {native} from './host.ts'
import type {Modifier, SwiftUIPropsEncoded} from './host.ts'
import {NO_SEPARATOR, singleRow} from './row-action.ts'
import {nativeEdit} from './search-binding.ts'
import type {RemoteImageEncoded, SwiftUIViewsEncoded} from './view-props.ts'

import type {RowOptions, ToolbarActionOptions, ToolbarMenuItemOptions, ToolbarOptions} from '#src/shared/model.ts'

export const GLASS = {$type: 'glassEffect', glass: {variant: 'regular'}, shape: 'capsule'}
// Every host draws its controls in the label colour, white in the dark theme, never the app's hue: colour belongs to state and identity, whose marks set it themselves; a row seeds its hue for its swipe. A hierarchical tint falls back to the system's blue.
const CONTROL_TINT = PlatformColor('label')
export const neutralTint = {$type: 'tint', tint: {color: CONTROL_TINT, type: 'color'}}

// A modifier read back from a built view: its type, beside its own parameters.
type ModifierConfig = typeof ModifierConfig.Type
const ModifierConfig = Schema.StructWithRest(Schema.Struct({$type: Schema.String}), [
	Schema.Record(Schema.String, Schema.Unknown)
])

type SearchEdit = typeof SearchEdit.Type
const SearchEdit = Schema.Struct({searchable: Schema.Struct({text: Schema.String})})
type ScopeChoice = typeof ScopeChoice.Type
const ScopeChoice = Schema.Struct({searchScope: Schema.Struct({scope: Schema.String})})

declare const expo: {
	readonly __expo_app_identifier__?: string
	readonly getViewConfig: (module: string, view: string) => unknown
	readonly modules: {readonly DeslopComponents: unknown}
}

class ExpoViewRegistrationError extends Schema.TaggedError<ExpoViewRegistrationError>()('ExpoViewRegistrationError', {
	message: Schema.String
}) {}

// Expo registers these descriptors in each app context. Mount the names it registered, without a React host.
function expoUi(version: string) {
	if (!Predicate.isObject(expo.modules.DeslopComponents)) {
		throw ExpoViewRegistrationError.make({message: 'DeslopComponents did not register its SwiftUI modifiers'})
	}
	const suffix = Option.match(Option.fromUndefinedOr(expo.__expo_app_identifier__), {
		onNone: Function.constant(''),
		onSome: identifier => `_${identifier}`
	})
	function view<Known extends object = object>(
		name: string,
		kind: {events?: Native.ViewKind['events']; props?: Native.ViewKind['props']} = {}
	) {
		if (!Predicate.isObject(expo.getViewConfig('ExpoUI', name))) {
			throw ExpoViewRegistrationError.make({message: `Expo UI ${version} did not register ${name}`})
		}
		return native<SwiftUIPropsEncoded<Known>>(`swiftUI:${name}`, `ViewManagerAdapter_ExpoUI_${name}${suffix}`, kind)
	}
	const image = view<SwiftUIViewsEncoded['Image']>('ImageView')
	const hostView = view<SwiftUIViewsEncoded['Host']>('HostView')
	// A picture reports `load` with its size once it is ready to draw, or `error`.
	const remoteImage = native<SwiftUIPropsEncoded<RemoteImageEncoded>>(
		'swiftUI:RemoteImageView',
		`ViewManagerAdapter_DeslopComponents_RemoteImageView${suffix}`,
		{
			events: {
				topError: (node, payload: unknown, host) => host.fire(node, 'error', payload),
				topLoad: (node, payload: unknown, host) => host.fire(node, 'load', payload)
			}
		}
	)
	const contentEvents: Native.ViewKind['events'] = {
		topGlobalEvent: (node, payload: unknown, host) => host.fire(node, 'globalEvent', payload)
	}
	const textEvents: Native.ViewKind['events'] = {
		topGlobalEvent: (node, payload: unknown, host) => host.fire(node, 'globalEvent', payload),
		topTextChange: (node, payload: unknown, host) => {
			if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
				nativeEdit(node, payload.value)
			}
			host.fire(node, 'textChange', payload)
		}
	}
	return {
		Alert: view<SwiftUIViewsEncoded['Alert']>('AlertView'),
		Arrangement: view('ArrangementViewView'),
		Button: view<SwiftUIViewsEncoded['Button']>('Button', {
			events: {
				topButtonPress: (node, payload, host) => {
					host.fire(node, 'press', payload)
					host.fire(node, 'buttonPress', payload)
				}
			},
			props: {buttonRole: (node, value, host) => host.set(node, 'role', value)}
		}),
		Column: view<SwiftUIViewsEncoded['Column']>('VStackView', {events: contentEvents}),
		ContextMenu: view('ContextMenu'),
		Field: view<SwiftUIViewsEncoded['Field']>('TextFieldView', {events: textEvents}),
		Group: view('GroupView', {events: contentEvents}),
		Host: <M>() => hostView<M>().prop('seedColor', CONTROL_TINT),
		Image: image,
		Labeled: view<SwiftUIViewsEncoded['Labeled']>('LabeledContentView'),
		// A list with `selection` reports the rows a tap or Back leaves selected; a searchable one, each edit of its field and the scope chosen under it.
		List: view<SwiftUIViewsEncoded['List']>('ListView', {
			events: {
				topGlobalEvent: (node, payload: unknown, host) => {
					if (Schema.is(SearchEdit)(payload)) {
						nativeEdit(node, payload.searchable.text)
						host.fire(node, 'searchText', {value: payload.searchable.text})
					} else if (Schema.is(ScopeChoice)(payload)) {
						host.fire(node, 'searchScope', {value: payload.searchScope.scope})
					} else {
						host.fire(node, 'globalEvent', payload)
					}
				},
				topSelectionChange: (node, payload, host) => host.fire(node, 'selectionChange', payload)
			}
		}),
		Menu: view('MenuView'),
		// The screen binds `path` to its own state and hears each step the stack takes, such as a swipe back.
		Navigation: view('NavigationStackView', {
			events: {topPathChange: (node, payload: unknown, host) => host.fire(node, 'pathChange', payload)}
		}),
		Overlay: view<SwiftUIViewsEncoded['Overlay']>('ZStackView'),
		Picker: view<SwiftUIViewsEncoded['Picker']>('PickerView', {
			events: {topSelectionChange: (node, payload, host) => host.fire(node, 'selectionChange', payload)}
		}),
		Progress: view<SwiftUIViewsEncoded['Progress']>('ProgressView'),
		RNHost: view<SwiftUIViewsEncoded['RNHost']>('RNHostView'),
		Scroll: view('ScrollViewComponent', {events: contentEvents}),
		Section: view<SwiftUIViewsEncoded['Section']>('SectionView'),
		Sheet: view('BottomSheetView'),
		Slot: view<SwiftUIViewsEncoded['Slot']>('SlotView'),
		Spacer: view<SwiftUIViewsEncoded['Spacer']>('SpacerView'),
		Split: view<SwiftUIViewsEncoded['Split']>('NavigationSplitViewView', {
			events: {
				topPreferredCompactColumnChange: (node, payload, host) => {
					if (Predicate.hasProperty(payload, 'column') && payload.column === 'sidebar') host.fire(node, 'back', {})
				}
			}
		}),
		Stack: view<SwiftUIViewsEncoded['Stack']>('HStackView'),
		Swipe: view('SwipeActionsView'),
		Tab: view('Tab'),
		Tabs: view('TabView'),
		Text: view<SwiftUIViewsEncoded['Text']>('TextView'),
		Toggle: view<SwiftUIViewsEncoded['Toggle']>('ToggleView', {
			events: {topIsOnChange: (node, payload, host) => host.fire(node, 'isOnChange', payload)}
		}),
		Toolbar: view('ToolbarView'),
		Unavailable: view<SwiftUIViewsEncoded['Unavailable']>('ContentUnavailableView'),
		// A picture from the network or a file reports `load` and `error`; inline data is drawn at once.
		sourceImage<M>(source: string, modifiers: readonly Modifier[]) {
			if (Option.isNone(String.match(source, /^data:/iu))) {
				return remoteImage<M>().prop('url', source).prop('template', false).prop('modifiers', modifiers)
			}
			return image<M>()
				.prop('uiImage', source)
				.prop('modifiers', [
					// A picture keeps its own proportions inside whatever frame it is given.
					resizable(),
					aspectRatio({contentMode: 'fit'}),
					...modifiers
				])
		}
	}
}

export type ExpoUi = ReturnType<typeof expoUi>
export const defaultSystem = Function.memoize((source: {readonly version: string}) => expoUi(source.version))

type ButtonPress = typeof ButtonPress.Type
const ButtonPress = Schema.Struct({target: Schema.Finite, timeStamp: Schema.Finite})

export function iconModifiers(label: string) {
	return [
		{$type: 'labelStyle', style: 'iconOnly'},
		{$type: 'accessibilityLabel', label},
		{$type: 'frame', height: 44, width: 44}
	]
}

export function command<M>(
	ui: ExpoUi,
	item: ToolbarMenuItemOptions & {
		nativeSymbol?: ToolbarActionOptions['nativeSymbol']
		selected?: ToolbarActionOptions['selected']
	},
	choose: ToolbarOptions['choose'],
	look: {icon?: boolean; neutral?: boolean; swiped?: boolean} = {}
) {
	if (item.checked !== undefined) {
		return choose(
			// A menu's choice as the system draws it: every label in one column, the system's check beside the chosen one.
			ui
				.Toggle<M>()
				.key(item.id)
				.prop('label', item.label)
				.prop('systemImage', item.nativeSymbol ?? item.symbol)
				.prop('isOn', item.checked)
				.prop('modifiers', [{$type: 'disabled', disabled: item.disabled === true}]),
			'isOnChange',
			() => (item.disabled === true ? Option.none() : Option.some(item.id))
		)
	}
	return choose(
		ui
			.Button<M>()
			.key(item.id)
			.prop('label', item.label)
			.prop('systemImage', item.nativeSymbol ?? item.symbol)
			// A destructive role in a swipe lets UIKit take the row out at once, before the confirmation, so the later removal finds one row fewer than the list holds: the swipe takes the red tint alone.
			.prop('buttonRole', item.destructive === true && look.swiped !== true ? 'destructive' : undefined)
			.prop('modifiers', [
				...(look.icon === true ? iconModifiers(item.label) : Array.empty()),
				...(look.neutral === true ? [neutralTint] : Array.empty()),
				...(look.swiped === true && item.destructive === true
					? [{$type: 'tint', tint: {color: PlatformColor('systemRed'), type: 'color'}}]
					: Array.empty()),
				...(look.icon === true && item.selected === true
					? [
							{$type: 'buttonStyle', style: 'glassProminent'},
							{$type: 'accessibilityAddTraits', traits: ['isSelected']}
						]
					: Array.empty()),
				{$type: 'disabled', disabled: item.disabled === true}
			]),
		'buttonPress',
		payload => {
			if (Schema.is(ButtonPress)(payload) && item.disabled !== true) return Option.some(item.id)
			return Option.none()
		}
	)
}

// A drawing already in SwiftUI, which needs no second hosting controller inside a pane.
export function isSwiftUI<M, R>(child: Native.NoTextInput<M, R>) {
	return View.isElementBuilder(child) && String.startsWith(child.tag, 'swiftUI:')
}

// Size the hosted row from its Effect content, at the width SwiftUI gives it.
export function hosted<M, R>(h: Native.H<M>, ui: ExpoUi, child: Native.NoTextInput<M, R>) {
	if (View.isElementBuilder(child) && isSwiftUI(child)) {
		const element = View.build<M, R, []>(child, [])
		if (element.tag !== 'swiftUI:HostView') return ui.Group<M>().children(element)
		const modifiers = Schema.decodeUnknownOption(Schema.Array(ModifierConfig))(element.props['modifiers'])
		return ui
			.Group<M>()
			.prop('modifiers', [
				NO_SEPARATOR,
				...Option.getOrElse(modifiers, Array.empty),
				{$type: 'frame', height: element.props['height'], width: element.props['width']},
				...(element.props['seedColor'] === undefined
					? Array.empty()
					: [{$type: 'tint', tint: {color: element.props['seedColor'], type: 'color'}}])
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

export function contextMenu<M, R>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	items: readonly ToolbarMenuItemOptions[],
	choose: ToolbarOptions['choose'],
	preview: Option.Option<string>
) {
	if (Array.isReadonlyArrayEmpty(items)) return content
	return ui.ContextMenu<M>().children(
		ui.Slot<M>().prop('name', 'trigger').children(content),
		...Option.toArray(
			Option.map(preview, title =>
				ui
					.Slot<M>()
					.prop('name', 'preview')
					.children(
						ui
							.Text<M>()
							.prop('text', title)
							.prop('modifiers', [
								{$type: 'font', textStyle: 'headline'},
								{$type: 'padding', all: 16}
							])
					)
			)
		),
		ui
			.Slot<M>()
			.prop('name', 'items')
			.children(Array.map(items, item => command<M>(ui, item, choose)))
	)
}

export function systemRow<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	label: Native.NoTextInput<M, R>,
	options: RowOptions<Native.NoTextInput<M, R>>,
	place: {accent?: string | undefined; edge?: string; inList: boolean; preview?: string | undefined}
) {
	const row = ui
		.Stack<M>()
		.prop('modifiers', [
			{$type: 'contentShape', shape: 'rectangle'},
			{$type: 'tag', tag: options.item.id},
			...(options.select === undefined ? Array.empty() : [{$type: 'onTapGesture'}])
		])
	const content = Option.match(Option.fromUndefinedOr(options.select), {
		onNone: () => row,
		onSome: select => select(row, 'globalEvent', options.item.id)
	}).children(label)
	const actions = options.actions
	const swipe = Option.filter(Option.fromUndefinedOr(actions?.swipe), item => item.disabled !== true)
	const decorated = ui
		.Swipe<M>()
		// In a list, rows keep the system's separators, as in Settings.
		.prop('modifiers', [{$type: 'tag', tag: options.item.id}, ...(place.inList ? Array.empty() : [NO_SEPARATOR])])
		.children(
			Option.match(Option.fromUndefinedOr(actions), {
				onNone: () => content,
				onSome: group => contextMenu(ui, content, group.items, group.choose, Option.fromUndefinedOr(place.preview))
			}),
			actions !== undefined &&
				Option.match(swipe, {
					onNone: Function.constUndefined,
					onSome: item =>
						ui
							.Slot<M>()
							.prop('name', 'actions')
							.prop('extraProps', {allowsFullSwipe: item.destructive !== true, edge: place.edge ?? 'trailing'})
							.children(command<M>(ui, item, actions.choose, {swiped: true}))
				})
		)
	if (place.inList) return decorated
	return ui
		.Host<M>()
		.key(options.item.id)
		.prop('seedColor', place.accent)
		.prop('matchContentsVertical', true)
		.prop('modifiers', [NO_SEPARATOR])
		.children(Option.isSome(swipe) ? singleRow(h, ui, decorated) : decorated)
}
