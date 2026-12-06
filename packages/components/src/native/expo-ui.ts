import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, Schema, String} from 'effect'

import {aspectRatio, resizable} from '@expo/ui/swift-ui/modifiers'
import {View} from 'effect/ui'
import {PlatformColor} from 'react-native'

import type {DuoDisplayParts} from './duo.ts'
import {native} from './host.ts'
import {NO_SEPARATOR, singleRow} from './row-action.ts'
import {nativeEdit} from './search-binding.ts'

import type {
	Press,
	RowOptions,
	SheetOptions,
	ToolbarAction,
	ToolbarMenuItem,
	ToolbarOptions
} from '#src/shared/model.ts'

const GLASS = {$type: 'glassEffect', glass: {variant: 'regular'}, shape: 'capsule'}
export const neutralTint = {$type: 'tint', tint: {hierarchical: 'primary', type: 'hierarchical'}}

type SearchEvent = typeof SearchEvent.Type
const SearchEvent = Schema.Struct({searchable: Schema.Struct({text: Schema.String})})

declare const expo: {
	readonly __expo_app_identifier__?: string
	readonly modules: {readonly DeslopComponents: unknown}
	readonly getViewConfig: (module: string, view: string) => unknown
}

class ExpoViewRegistrationError extends Schema.TaggedError<ExpoViewRegistrationError>()('ExpoViewRegistrationError', {
	message: Schema.String
}) {}

// Expo registers these descriptors in each app context. Mount the names it registered, without a React host.
export function expoUi(version: string) {
	if (!Predicate.isObject(expo.modules.DeslopComponents)) {
		throw ExpoViewRegistrationError.make({message: 'DeslopComponents did not register its SwiftUI modifiers'})
	}
	const suffix = Option.match(Option.fromUndefinedOr(expo.__expo_app_identifier__), {
		onNone: Function.constant(''),
		onSome: identifier => `_${identifier}`
	})
	function view<Name extends string>(name: Name, props?: Native.ViewKind['props'], events?: Native.ViewKind['events']) {
		if (!Predicate.isObject(expo.getViewConfig('ExpoUI', name))) {
			throw ExpoViewRegistrationError.make({message: `Expo UI ${version} did not register ${name}`})
		}
		return native(`swiftUI:${name}`, `ViewManagerAdapter_ExpoUI_${name}${suffix}`, props, events)
	}
	const image = view('ImageView')
	const remoteImage = native('swiftUI:RemoteImageView', `ViewManagerAdapter_DeslopComponents_RemoteImageView${suffix}`)
	const contentEvents: Native.ViewKind['events'] = {
		topGlobalEvent: (node, payload: unknown, host) => {
			if (Schema.is(SearchEvent)(payload)) {
				nativeEdit(node, payload.searchable.text)
				host.fire(node, 'searchInput', {value: payload.searchable.text})
			}
			if (Predicate.hasProperty(payload, 'refreshable')) host.fire(node, 'refresh', payload)
			host.fire(node, 'globalEvent', payload)
		}
	}
	const textEvents: Native.ViewKind['events'] = {
		topFocusChange: (node, payload: unknown, host) => {
			if (!Predicate.hasProperty(payload, 'value')) return
			host.fire(
				node,
				Boolean.match(payload.value === true, {onFalse: Function.constant('blur'), onTrue: Function.constant('focus')}),
				payload
			)
		},
		topGlobalEvent: (node, payload: unknown, host) => host.fire(node, 'globalEvent', payload),
		topTextChange: (node, payload: unknown, host) => {
			if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) {
				nativeEdit(node, payload.value)
			}
			host.fire(node, 'textChange', payload)
		}
	}
	return {
		Alert: view('AlertView'),
		Arrangement: view('ArrangementViewView'),
		// SwiftUI's role is not the RN view's accessibility role.
		Button: view(
			'Button',
			{buttonRole: (node, value, host) => host.set(node, 'role', value)},
			{
				topButtonPress: (node, payload, host) => {
					host.fire(node, 'press', payload)
					host.fire(node, 'buttonPress', payload)
				}
			}
		),
		Column: view('VStackView', undefined, contentEvents),
		ContextMenu: view('ContextMenu'),
		Data: view('DataListForEachView'),
		Field: view('TextFieldView', undefined, textEvents),
		Form: view('FormView'),
		Gauge: view('GaugeView'),
		Group: view('GroupView', undefined, contentEvents),
		Host: view('HostView'),
		Image: image,
		Item: view('DataListForEachItemView'),
		Labeled: view('LabeledContentView'),
		Layer: view('OverlayView'),
		List: view('ListView', undefined, contentEvents),
		Menu: view('MenuView'),
		// The screen binds `path` to its own state and hears each step the stack takes, such as a swipe back.
		Navigation: view('NavigationStackView', undefined, {
			topPathChange: (node, payload: unknown, host) => host.fire(node, 'pathChange', payload)
		}),
		Overlay: view('ZStackView'),
		Picker: view('PickerView', undefined, {
			topSelectionChange: (node, payload, host) => host.fire(node, 'selectionChange', payload)
		}),
		Pool: view('DataListForEachPoolView'),
		Popover: view('PopoverView'),
		Progress: view('ProgressView'),
		RNHost: view('RNHostView'),
		Scroll: view('ScrollViewComponent', undefined, contentEvents),
		Section: view('SectionView'),
		Secure: view('SecureFieldView', undefined, textEvents),
		Sheet: view('BottomSheetView'),
		Slot: view('SlotView'),
		Spacer: view('SpacerView'),
		Split: view('NavigationSplitViewView', undefined, {
			topPreferredCompactColumnChange: (node, payload, host) => {
				if (Predicate.hasProperty(payload, 'column') && payload.column === 'sidebar') host.fire(node, 'back', {})
			}
		}),
		Stack: view('HStackView'),
		Swipe: view('SwipeActionsView'),
		Tab: view('Tab'),
		Tabs: view('TabView'),
		Text: view('TextView'),
		Toolbar: view('ToolbarView'),
		Unavailable: view('ContentUnavailableView'),
		Underlay: view('BackgroundView'),
		sourceImage<M>(source: string, modifiers: readonly unknown[], template = false) {
			if (Option.isNone(String.match(source, /^(?:data|file):/iu))) {
				return remoteImage<M>().prop('url', source).prop('template', template).prop('modifiers', modifiers)
			}
			return image<M>()
				.prop('uiImage', source)
				.prop('modifiers', [
					...Boolean.match(template, {
						onFalse: Array.empty,
						onTrue: () => [{$type: 'renderingMode', mode: 'template'}]
					}),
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

export function systemConfirmation<M, R>(ui: ExpoUi, sheet?: SheetOptions<Native.NoTextInput<M, R>>) {
	if (sheet?.confirmation === undefined || !sheet.open || sheet.pending === true) return undefined
	return ui
		.Host<M>()
		.key('confirmation')
		.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1})
		.children(
			ui
				.Alert<M>()
				.prop('isPresented', true)
				.prop('title', sheet.label)
				.children(
					ui.Slot<M>().prop('name', 'trigger').children(ui.Text<M>().prop('text', ' ')),
					ui
						.Slot<M>()
						.prop('name', 'actions')
						.children(
							sheet.dismiss(ui.Button<M>().prop('buttonRole', 'cancel').prop('label', 'Cancel'), 'buttonPress'),
							sheet.confirmation.confirm(
								ui.Button<M>().prop('buttonRole', 'destructive').prop('label', sheet.confirmation.action),
								'buttonPress'
							)
						),
					sheet.confirmation.message !== undefined &&
						ui.Slot<M>().prop('name', 'message').children(ui.Text<M>().prop('text', sheet.confirmation.message))
				)
		)
}

function iconModifiers(label: string) {
	return [
		{$type: 'labelStyle', style: 'iconOnly'},
		{$type: 'accessibilityLabel', label},
		{$type: 'frame', height: 44, width: 44}
	]
}

export function command<M>(
	ui: ExpoUi,
	item: ToolbarMenuItem & {nativeSymbol?: ToolbarAction['nativeSymbol']; selected?: ToolbarAction['selected']},
	choose: ToolbarOptions['choose'],
	icon = false,
	neutral = false,
	swiped = false
) {
	return choose(
		ui
			.Button<M>()
			.key(item.id)
			.prop('label', item.label)
			.prop(
				'systemImage',
				Boolean.match(item.checked === true, {
					onFalse: () => item.nativeSymbol ?? item.symbol,
					onTrue: Function.constant('checkmark')
				})
			)
			// A destructive role in a swipe lets UIKit take the row out at once, before the confirmation, so the later removal finds one row fewer than the list holds: the swipe takes the red tint alone.
			.prop(
				'buttonRole',
				Boolean.match(item.destructive === true && !swiped, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant('destructive')
				})
			)
			.prop('modifiers', [
				...Boolean.match(icon, {onFalse: Array.empty, onTrue: () => iconModifiers(item.label)}),
				...Boolean.match(neutral, {onFalse: Array.empty, onTrue: () => [neutralTint]}),
				...Boolean.match(swiped && item.destructive === true, {
					onFalse: Array.empty,
					onTrue: () => [{$type: 'tint', tint: {color: PlatformColor('systemRed'), type: 'color'}}]
				}),
				...Boolean.match(icon && item.selected === true, {
					onFalse: Array.empty,
					onTrue: () => [
						{$type: 'buttonStyle', style: 'glassProminent'},
						{$type: 'accessibilityAddTraits', traits: ['isSelected']}
					]
				}),
				{$type: 'disabled', disabled: item.disabled === true}
			]),
		'buttonPress',
		payload => {
			if (Schema.is(ButtonPress)(payload) && item.disabled !== true) return item.id
			return undefined
		}
	)
}

// A drawing already in SwiftUI, which needs no second hosting controller inside a pane.
export function isSwiftUI<M, R>(child: Native.NoTextInput<M, R>) {
	return View.isElementBuilder(child) && String.startsWith(child.tag, 'swiftUI:')
}

// Size the hosted row from its Effect content, at the width SwiftUI gives it.
export function hosted<M, R>(h: Native.H<M>, ui: ExpoUi, child: Native.NoTextInput<M, R>, width?: number) {
	if (View.isElementBuilder(child) && isSwiftUI(child)) {
		const element = View.build<M, R, []>(child, [])
		if (element.tag !== 'swiftUI:HostView') return ui.Group<M>().children(element)
		const modifiers = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown))(element.props['modifiers'])
		return ui
			.Group<M>()
			.prop('modifiers', [
				NO_SEPARATOR,
				...Option.getOrElse(modifiers, Array.empty),
				{$type: 'frame', height: element.props['height'], width: element.props['width']},
				...Boolean.match(Predicate.isString(element.props['seedColor']), {
					onFalse: Array.empty,
					onTrue: () => [{$type: 'tint', tint: {color: element.props['seedColor'], type: 'color'}}]
				})
			])
			.children(Array.filter(element.children, node => !Predicate.isTagged(node, 'Text')))
	}

	return ui
		.RNHost<M>()
		.prop('matchContentsVertical', true)
		.prop('expoInternalSizeFromChildren', true)
		.prop('expoInternalBoundedByHost', width === undefined)
		.children(h.view.style({width}).prop('collapsable', false).children(child))
}

export function contextMenu<M, R>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	items: readonly ToolbarMenuItem[],
	choose: ToolbarOptions['choose'],
	title?: string
) {
	return ui.ContextMenu<M>().children(
		ui.Slot<M>().prop('name', 'trigger').children(content),
		title !== undefined &&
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
				),
		ui
			.Slot<M>()
			.prop('name', 'items')
			.children(Array.map(items, item => command<M>(ui, item, choose)))
	)
}

// A row of a list that keeps its place: the list reads and puts back its place through its rows' cells.
export const KEPT_ROW = {$type: 'keptRow'}

export function systemRow<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	label: Native.NoTextInput<M, R>,
	options: RowOptions<Native.NoTextInput<M, R>>,
	inList: boolean,
	edge = 'trailing',
	accent?: string,
	preview?: string
) {
	const row = ui
		.Stack<M>()
		.prop('modifiers', [
			{$type: 'contentShape', shape: 'rectangle'},
			{$type: 'tag', tag: options.item.id},
			...Boolean.match(options.select !== undefined, {onFalse: Array.empty, onTrue: () => [{$type: 'onTapGesture'}]})
		])
	const content = Option.match(Option.fromUndefinedOr(options.select), {
		onNone: () => row,
		onSome: select => select(row, 'globalEvent', options.item.id)
	}).children(label)
	const actions = options.actions
	const swipe = Array.findFirst(actions?.items ?? [], item => item.id === actions?.swipe && item.disabled !== true)
	const decorated = ui
		.Swipe<M>()
		// In a list, rows keep the system's separators, as in Settings; the id is the list's place when the row is at its top.
		.prop('modifiers', [
			{$type: 'tag', tag: options.item.id},
			KEPT_ROW,
			...Boolean.match(inList, {onFalse: () => [NO_SEPARATOR], onTrue: Array.empty})
		])
		.children(
			Option.match(Option.fromUndefinedOr(actions), {
				onNone: () => content,
				onSome: group => contextMenu(ui, content, group.items, group.choose, preview)
			}),
			actions !== undefined &&
				Option.match(swipe, {
					onNone: Function.constUndefined,
					onSome: item =>
						ui
							.Slot<M>()
							.prop('name', 'actions')
							.prop('extraProps', {allowsFullSwipe: item.destructive !== true, edge})
							.children(command<M>(ui, item, actions.choose, false, false, true))
				})
		)
	if (inList) return decorated
	return ui
		.Host<M>()
		.key(options.item.id)
		.prop('seedColor', accent)
		.prop('matchContentsVertical', true)
		.prop('modifiers', [NO_SEPARATOR])
		.children(
			Boolean.match(Option.isSome(swipe), {onFalse: () => decorated, onTrue: () => singleRow(h, ui, decorated)})
		)
}

export function glassUpdate<M>(ui: ExpoUi, restart: Press) {
	return ui
		.Host<M>()
		.style({alignSelf: 'center'})
		.prop('matchContentsHorizontal', true)
		.prop('matchContentsVertical', true)
		.children(
			ui
				.Stack<M>()
				.prop('spacing', 16)
				.prop('modifiers', [{$type: 'padding', bottom: 5, leading: 16, top: 5, trailing: 5}, GLASS])
				.children(
					ui.Text<M>().prop('text', 'New version ready'),
					restart(
						ui
							.Button<M>()
							.prop('label', 'Restart')
							.prop('modifiers', [{$type: 'buttonStyle', style: 'bordered'}]),
						'buttonPress'
					)
				)
		)
}

export type RetainedMenu = {id: string; state: DuoDisplayParts}

export function toolbarControl<M>(
	ui: ExpoUi,
	action: ToolbarAction,
	choose: ToolbarOptions['choose'],
	menu?: RetainedMenu,
	neutral = false,
	// Above the keyboard an action keeps its label beside its symbol, as a text button does.
	labelled = false
) {
	if (action.menu === undefined) {
		return command<M>(ui, action, choose, !labelled, neutral)
	}
	const modifiers = [
		...iconModifiers(action.label),
		...Boolean.match(neutral, {onFalse: Array.empty, onTrue: () => [neutralTint]}),
		{$type: 'disabled', disabled: action.disabled === true}
	]
	if (menu?.id === action.id) {
		return menu.state
			.dismiss(ui.Popover<M>().key(action.id).prop('isPresented', menu.state.chooserOpen), 'isPresentedChange')
			.children(
				ui
					.Slot<M>()
					.prop('name', 'trigger')
					.children(
						menu.state.present(
							ui
								.Button<M>()
								.prop('label', action.label)
								.prop('systemImage', action.nativeSymbol ?? action.symbol)
								.prop('modifiers', modifiers),
							'buttonPress',
							!menu.state.chooserOpen
						)
					),
				ui
					.Slot<M>()
					.prop('name', 'popover')
					.children(
						ui
							.Scroll<M>()
							.prop('modifiers', [{$type: 'frame', maxHeight: 360}])
							.children(
								ui
									.Column<M>()
									.prop('spacing', 8)
									.prop('modifiers', [{$type: 'padding', all: 12}])
									.children(
										Array.map(action.menu ?? [], item =>
											menu.state.present(command<M>(ui, item, choose), 'buttonPress', false)
										)
									)
							)
					)
			)
	}
	return ui
		.Menu<M>()
		.key(action.id)
		.prop('label', action.label)
		.prop('systemImage', action.nativeSymbol ?? action.symbol)
		.prop('modifiers', modifiers)
		.children(Array.map(action.menu, item => command<M>(ui, item, choose)))
}

// A split view's sidebar on the open Duo has no bottom bar of iOS's to hold the list's buttons, so they stand in a glass capsule at its foot.
export function glassToolbar<M>(ui: ExpoUi, toolbar: ToolbarOptions, menu?: RetainedMenu) {
	return ui
		.Stack<M>()
		.prop('spacing', 0)
		.prop('modifiers', [GLASS])
		.children(Array.map(toolbar.actions, action => toolbarControl<M>(ui, action, toolbar.choose, menu, true)))
}
