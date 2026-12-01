import {Component, Mount, UiSchema} from '@effect/ui'
import type {Native, NativeHost} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Option, Predicate, Schema, pipe} from 'effect'

import ActionSheetIOS from 'react-native/Libraries/ActionSheetIOS/ActionSheetIOS'

import {glassToolbar} from './expo-ui.ts'
import type {ExpoUi, RetainedMenu} from './expo-ui.ts'
import {NativeImage, native} from './host.ts'
import {symbols} from './symbols.gen.ts'
import {nativeStyles} from './theme.ts'

import type {Press, ToolbarAction, ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'
import {Scheme, palettes} from '#src/shared/styles.ts'

const Header = native('designHeader', 'RNSScreenStackHeaderConfig')

// The right bar items run from the right edge inward, so they are reversed to read left to right like the web.
function nativeAction(action: ToolbarAction, index: number) {
	const button = {
		accessibilityLabel: action.label,
		disabled: action.disabled === true,
		index,
		sfSymbolName: action.symbol
	}
	if (action.menu === undefined) return {...button, buttonId: action.id}
	return {
		...button,
		menu: {
			items: Array.map(action.menu, entry => ({
				destructive: entry.destructive,
				disabled: entry.disabled,
				menuId: entry.id,
				sfSymbolName: entry.symbol,
				state: Boolean.match(entry.checked === true, {
					onFalse: Function.constant('off'),
					onTrue: Function.constant('on')
				}),
				title: entry.label
			})),
			title: ''
		}
	}
}

type ButtonId = typeof ButtonId.Type
const ButtonId = Schema.Struct({buttonId: Schema.String})
type MenuId = typeof MenuId.Type
const MenuId = Schema.Struct({menuId: Schema.String})

export function header<M>(
	visible: boolean,
	toolbar?: ToolbarOptions,
	portfolio = false,
	heading?: {title: string; large?: boolean}
) {
	// An opaque bar would be drawn black, so a clear background leaves the system's glass and scroll-edge effect; the config is absolute so it takes no room from the screen's content.
	const bar = Header<M>()
		.style({position: 'absolute', width: '100%'})
		.prop('title', heading?.title ?? '')
		.prop('largeTitle', heading?.large)
		.prop('hideShadow', true)
		.prop('translucent', true)
		.prop('backgroundColor', 'transparent')
		.prop('color', Boolean.match(portfolio, {onFalse: Function.constUndefined, onTrue: Function.constant('#fff')}))
		.prop(
			'userInterfaceStyle',
			Boolean.match(portfolio, {onFalse: Function.constUndefined, onTrue: Function.constant('dark')})
		)
		.prop('backButtonDisplayMode', 'minimal')
		.prop('hidden', !visible)
	if (toolbar === undefined) return bar
	return toolbar.choose(
		toolbar.choose(
			bar.prop(
				'headerRightBarButtonItems',
				Array.map(Array.reverse(toolbar.actions), (action, index) => ({
					...nativeAction(action, index),
					...(heading !== undefined && {title: action.label})
				}))
			),
			'pressHeaderBarButtonItem',
			value => {
				if (!Schema.is(ButtonId)(value)) return undefined
				return pipe(
					toolbar.actions,
					Array.findFirst(item => item.id === value.buttonId && item.menu === undefined && item.disabled !== true),
					Option.map(item => item.id),
					Option.getOrUndefined
				)
			}
		),
		'pressHeaderBarButtonMenuItem',
		value => {
			if (!Schema.is(MenuId)(value)) return undefined
			return pipe(
				toolbar.actions,
				Array.flatMap(action => action.menu ?? []),
				Array.findFirst(item => item.id === value.menuId && item.disabled !== true),
				Option.map(item => item.id),
				Option.getOrUndefined
			)
		}
	)
}

export function Toolbar<M>(_h: Native.H<M>, toolbar: ToolbarOptions) {
	return header<M>(true, toolbar)
}

type MenuItem = typeof MenuItem.Type
const MenuItem = Schema.Struct({
	checked: Schema.optional(Schema.Boolean),
	destructive: Schema.optional(Schema.Boolean),
	disabled: Schema.optional(Schema.Boolean),
	id: Schema.String,
	label: Schema.String
})

const ShowMenu = Mount.make(
	'DesignActionMenu',
	{args: {items: Schema.Array(MenuItem), scheme: Scheme}},
	(node: NativeHost.NativeNode, args) =>
		Effect.as(
			Effect.callback(resume => {
				ActionSheetIOS.showActionSheetWithOptions(
					{
						cancelButtonIndex: args.items.length,
						destructiveButtonIndex: Array.flatMap(args.items, (item, index) => {
							if (item.destructive === true) return [index]
							return []
						}),
						disabledButtonIndices: Array.flatMap(args.items, (item, index) => {
							if (item.disabled === true) return [index]
							return []
						}),
						options: [
							...Array.map(args.items, item => {
								if (item.checked === true) return `✓  ${item.label}`
								return item.label
							}),
							'Cancel'
						],
						tintColor: palettes[args.scheme].ink
					},
					index =>
						resume(Effect.sync(() => node.host.fire(node, 'menuResult', {id: args.items[index]?.id, open: false})))
				)
			}),
			Component.noop
		)
)

// UIKit owns dismissal and the disabled state; the current action binding still checks the chosen item.
export function ActionMenu<M>(
	h: Native.H<M>,
	items: readonly ToolbarMenuItem[],
	choose: ToolbarOptions['choose'],
	close: Press,
	scheme: Scheme
) {
	return close(
		choose(h.view, 'menuResult', payload => {
			if (!Predicate.hasProperty(payload, 'id') || !Predicate.isString(payload.id)) return undefined
			if (Array.some(items, item => item.id === payload.id && item.disabled !== true)) return payload.id
			return undefined
		}),
		'menuResult'
	)
		.style({height: 0, position: 'absolute', width: 0})
		.prop('pointerEvents', 'none')
		.onMount(ShowMenu({items, scheme}))
}

const MenuMessage = UiSchema.TaggedEnum({Closed: {}, Opened: {}})
const Menu = Component.define({message: MenuMessage, model: Schema.Boolean, name: 'DesignToolbarMenu'}).make({
	init: Function.constFalse,
	parts: (p, opened) => ({
		close: p.part((el, event: string) => el.on(event, MenuMessage.Closed())),
		open: p.part((el, event: string) => el.on(event, MenuMessage.Opened())),
		opened
	}),
	update: {Closed: $ => $.set(false), Opened: $ => $.set(true)}
})

function IconButton<M>(h: Native.H<M>, action: ToolbarAction, press: Press, scheme: Scheme) {
	const palette = palettes[scheme]
	return Pressable(h, {
		element: press(press(h.view, 'press'), 'accessibilityTap'),
		props: {disabled: action.disabled, pressedStyle: {backgroundColor: palette.control}}
	})
		.style({alignItems: 'center', borderRadius: 22, height: 44, justifyContent: 'center', width: 44})
		.prop('accessible', true)
		.prop('accessibilityLabel', action.label)
		.prop('accessibilityRole', 'button')
		.prop('accessibilityState', {disabled: action.disabled === true})
		.children(
			NativeImage<M>()
				.style({
					height: 20,
					opacity: Boolean.match(action.disabled === true, {
						onFalse: Function.constant(1),
						onTrue: Function.constant(0.45)
					}),
					width: 20
				})
				.prop('source', [{height: 20, scale: 1, uri: symbols[action.symbol], width: 20}])
				.prop('resizeMode', 'contain')
				.prop('tintColor', palette.ink)
		)
}

function Action<M>(h: Native.H<M>, action: ToolbarAction, choose: ToolbarOptions['choose'], scheme: Scheme) {
	const items = action.menu
	if (items === undefined) {
		return IconButton(h, action, (el, event) => choose(el, event, () => action.id), scheme).key(action.id)
	}
	return Menu(h, {
		key: action.id,
		view: menu =>
			h.view.children(
				IconButton(h, action, menu.open, scheme),
				menu.opened && ActionMenu(h, items, choose, menu.close, scheme)
			)
	})
}

// The Duo relocates navigation bar items to one system rail in landscape. A split's controls stay in their panes.
export function PaneToolbar<M>(
	h: Native.H<M>,
	scheme: Scheme,
	toolbar?: ToolbarOptions,
	toggle?: {label: string; press: Press},
	system?: ExpoUi,
	menu?: RetainedMenu
) {
	const styles = nativeStyles(scheme)
	if (toggle === undefined && !Array.isReadonlyArrayNonEmpty(toolbar?.actions ?? [])) return undefined
	if (system !== undefined) return glassToolbar<M>(system, toolbar, toggle, menu)
	return h.view
		.style({
			...styles.glass,
			alignSelf: 'flex-end',
			flexDirection: 'row',
			flexWrap: 'wrap',
			justifyContent: 'flex-end',
			marginHorizontal: styles.rows.paddingInline,
			marginTop: styles.rows.paddingBlock
		})
		.children(
			toggle !== undefined &&
				IconButton(h, {id: 'sidebar', label: toggle.label, symbol: 'sidebar.left'}, toggle.press, scheme),
			toolbar !== undefined && Array.map(toolbar.actions, action => Action(h, action, toolbar.choose, scheme))
		)
}
