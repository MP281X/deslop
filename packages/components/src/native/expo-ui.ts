import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, Schema} from 'effect'

import type {DuoDisplayParts} from './duo.ts'
import {native} from './host.ts'

import type {Press, RowOptions, SheetOptions, ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'

const GLASS = {$type: 'glassEffect', glass: {variant: 'regular'}, shape: 'capsule'}
const ROW_INSETS = {$type: 'listRowInsets', bottom: 0, leading: 0, top: 0, trailing: 0}
const UNGROUPED_ROW = [ROW_INSETS, {$type: 'listRowBackground', color: 'transparent'}]

declare const expo: {
	readonly __expo_app_identifier__?: string
	readonly getViewConfig: (module: string, view: string) => unknown
}

class ExpoViewRegistrationError extends Schema.TaggedError<ExpoViewRegistrationError>()('ExpoViewRegistrationError', {
	message: Schema.String
}) {}

// Expo registers these descriptors in each app context. Mount the names it registered, without a React host.
export function expoUi(version: string) {
	const suffix = Option.match(Option.fromUndefinedOr(expo.__expo_app_identifier__), {
		onNone: Function.constant(''),
		onSome: identifier => `_${identifier}`
	})
	function view<Name extends string>(name: Name, props?: Native.ViewKind['props']) {
		if (!Predicate.isObject(expo.getViewConfig('ExpoUI', name))) {
			throw ExpoViewRegistrationError.make({message: `Expo UI ${version} did not register ${name}`})
		}
		return native(name, `ViewManagerAdapter_ExpoUI_${name}${suffix}`, props)
	}
	return {
		Alert: view('AlertView'),
		Arrangement: view('ArrangementViewView'),
		// SwiftUI's role is not the RN view's accessibility role.
		Button: view('Button', {buttonRole: (node, value, host) => host.set(node, 'role', value)}),
		Column: view('VStackView'),
		ContextMenu: view('ContextMenu'),
		Host: view('HostView'),
		List: view('ListView'),
		Menu: view('MenuView'),
		Popover: view('PopoverView'),
		RNHost: view('RNHostView'),
		Scroll: view('ScrollViewComponent'),
		Section: view('SectionView'),
		Slot: view('SlotView'),
		Stack: view('HStackView'),
		Swipe: view('SwipeActionsView'),
		Text: view('TextView')
	}
}

export type ExpoUi = ReturnType<typeof expoUi>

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

function command<M>(ui: ExpoUi, item: ToolbarMenuItem, choose: ToolbarOptions['choose'], icon = false) {
	return choose(
		ui
			.Button<M>()
			.key(item.id)
			.prop('label', item.label)
			.prop(
				'systemImage',
				Boolean.match(item.checked === true, {onFalse: () => item.symbol, onTrue: Function.constant('checkmark')})
			)
			.prop(
				'buttonRole',
				Boolean.match(item.destructive === true, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant('destructive')
				})
			)
			.prop('modifiers', [
				...Boolean.match(icon, {onFalse: Array.empty, onTrue: () => iconModifiers(item.label)}),
				{$type: 'disabled', disabled: item.disabled === true}
			]),
		'buttonPress',
		payload => {
			if (Schema.is(ButtonPress)(payload) && item.disabled !== true) return item.id
			return undefined
		}
	)
}

// Size the hosted row from its Effect content, at the width SwiftUI gives it.
export function hosted<M, R>(h: Native.H<M>, ui: ExpoUi, child: Native.NoTextInput<M, R>, width?: number) {
	return ui
		.RNHost<M>()
		.prop('matchContentsVertical', true)
		.prop('expoInternalSizeFromChildren', true)
		.prop('expoInternalBoundedByHost', width === undefined)
		.children(h.view.style({width}).prop('collapsable', false).children(child))
}

function contextMenu<M, R>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	items: readonly ToolbarMenuItem[],
	choose: ToolbarOptions['choose']
) {
	return ui.ContextMenu<M>().children(
		ui.Slot<M>().prop('name', 'trigger').children(content),
		ui
			.Slot<M>()
			.prop('name', 'items')
			.children(Array.map(items, item => command<M>(ui, item, choose)))
	)
}

export function hostedContextMenu<M, R>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	items: readonly ToolbarMenuItem[],
	choose: ToolbarOptions['choose']
) {
	return ui
		.Host<M>()
		.prop('ignoreSafeArea', 'all')
		.children(contextMenu(ui, ui.RNHost<M>().children(content), items, choose))
}

export function systemRow<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	child: Native.NoTextInput<M, R>,
	options: RowOptions<Native.NoTextInput<M, R>>,
	inList: boolean,
	width?: number
) {
	// SwiftUI arbitrates the tap with scrolling, swiping and the context menu. The hosted row keeps its accessibility actions.
	const label = hosted(h, ui, child, width)
	const content = Option.match(Option.fromUndefinedOr(options.select), {
		onNone: () => label,
		onSome: select =>
			select(
				ui.Stack<M>().prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
				'globalEvent',
				options.item.id
			).children(label)
	})
	const actions = options.actions
	if (actions === undefined) return ui.Swipe<M>().prop('modifiers', [ROW_INSETS]).children(content)
	const row = contextMenu(ui, content, actions.items, actions.choose)
	if (!inList) {
		return ui.Host<M>().prop('matchContentsVertical', true).children(row)
	}
	const swipe = Array.findFirst(actions.items, item => item.id === actions.swipe && item.disabled !== true)
	return ui
		.Swipe<M>()
		.prop('modifiers', [ROW_INSETS])
		.children(
			row,
			Option.match(swipe, {
				onNone: Function.constUndefined,
				onSome: item =>
					ui
						.Slot<M>()
						.prop('name', 'actions')
						.prop('extraProps', {allowsFullSwipe: item.destructive !== true, edge: 'trailing'})
						.children(command<M>(ui, item, actions.choose))
			})
		)
}

export function systemList<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	top: Native.NoTextInput<M, R>,
	rows: readonly Native.NoTextInput<M, R>[],
	foot: number
) {
	return ui
		.Host<M>()
		.key('list')
		.style({flex: 1})
		.children(
			ui
				.List<M>()
				.prop('modifiers', [
					{$type: 'listStyle', style: 'insetGrouped'},
					{$type: 'scrollContentBackground', visible: 'hidden'}
				])
				.children(
					ui
						.Stack<M>()
						.key('top')
						.prop('modifiers', UNGROUPED_ROW)
						.children(hosted(h, ui, top)),
					...rows,
					foot > 0 &&
						ui
							.Stack<M>()
							.key('foot')
							.prop('modifiers', UNGROUPED_ROW)
							.children(hosted(h, ui, h.view.style({height: foot})))
				)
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

export function glassToolbar<M>(
	ui: ExpoUi,
	toolbar?: ToolbarOptions,
	toggle?: {label: string; press: Press},
	menu?: RetainedMenu
) {
	return ui
		.Host<M>()
		.key('pane-toolbar')
		.style({alignSelf: 'flex-end', marginHorizontal: 16, marginTop: 8})
		.prop('matchContentsHorizontal', true)
		.prop('matchContentsVertical', true)
		.children(
			ui
				.Stack<M>()
				.prop('spacing', 0)
				.prop('modifiers', [GLASS])
				.children(
					toggle?.press(
						ui
							.Button<M>()
							.prop('label', toggle.label)
							.prop('systemImage', 'sidebar.left')
							.prop('modifiers', iconModifiers(toggle.label)),
						'buttonPress'
					),
					toolbar !== undefined &&
						Array.map(toolbar.actions, action => {
							if (action.menu === undefined) {
								return command<M>(ui, action, toolbar.choose, true)
							}
							if (menu?.id === action.id) {
								const modifiers = [
									...iconModifiers(action.label),
									{$type: 'disabled', disabled: action.disabled === true}
								]
								return menu.state
									.dismiss(
										ui.Popover<M>().key(action.id).prop('isPresented', menu.state.chooserOpen),
										'isPresentedChange'
									)
									.children(
										ui
											.Slot<M>()
											.prop('name', 'trigger')
											.children(
												menu.state.present(
													ui
														.Button<M>()
														.prop('label', action.label)
														.prop('systemImage', action.symbol)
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
																	menu.state.present(command<M>(ui, item, toolbar.choose), 'buttonPress', false)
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
								.prop('systemImage', action.symbol)
								.prop('modifiers', [
									...iconModifiers(action.label),
									{$type: 'disabled', disabled: action.disabled === true}
								])
								.children(Array.map(action.menu, item => command<M>(ui, item, toolbar.choose)))
						})
				)
		)
}
