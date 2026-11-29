// Pressable uses the microtask queue from React Native's bootstrap.
import 'react-native/Libraries/Core/setUpTimers'

import {Component, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {
	ListModel,
	detailState,
	listChildren,
	listToolbar,
	paneChildren,
	sidebarId,
	skeletonRows
} from '#src/shared/model.ts'
import type {
	LayoutOptions,
	ListOptions,
	ListParts,
	PaneLeaf,
	SheetOptions,
	SkeletonBar,
	ToolbarAction,
	ToolbarOptions
} from '#src/shared/model.ts'
import {black, fold, hairline, ink, status, styles} from '#src/shared/styles.ts'

const PRESSED_STYLE = {backgroundColor: '#2b2b2b'}
const SCREEN_STYLE = {
	backgroundColor: black,
	bottom: 0,
	left: 0,
	position: 'absolute',
	right: 0,
	top: 0
} as const satisfies Native.ViewStyle

export {black, fold, ink, status, styles}

type NativeView<Tag extends string> = <M>() => Native.ViewElement<M, never, Record<string, unknown>, Tag>

export function native<Tag extends string>(tag: Tag, viewName: string) {
	// The registered builder has no handlers until a component adds its own.
	const view: NativeView<Tag> = Function.constant(
		Native.defineView(() => new Native.ViewElement<never, never, Record<string, unknown>, Tag>(tag), {viewName})
	)
	return view
}

// Use the linked Fabric views without importing their React components.
const Stack = native('designStack', 'RNSScreenStack')
const Screen = native('designScreen', 'RNSScreen')
const Header = native('designHeader', 'RNSScreenStackHeaderConfig')
const SafeArea = native('designSafeArea', 'RNCSafeAreaView')
export const NativeImage = native('designImage', 'RCTImageView')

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

function header<M>(visible: boolean, toolbar?: ToolbarOptions) {
	// An opaque bar would be drawn black, so a clear background leaves the system's glass and scroll-edge effect; the config is absolute so it takes no room from the screen's content.
	const bar = Header<M>()
		.style({position: 'absolute', width: '100%'})
		.prop('title', '')
		.prop('hideShadow', true)
		.prop('translucent', true)
		.prop('backgroundColor', 'transparent')
		.prop('color', '#fff')
		.prop('userInterfaceStyle', 'dark')
		.prop('backButtonDisplayMode', 'minimal')
		.prop('hidden', !visible)
	if (toolbar === undefined) return bar
	return toolbar.choose(
		toolbar.choose(
			bar.prop('headerRightBarButtonItems', Array.map(Array.reverse(toolbar.actions), nativeAction)),
			'pressHeaderBarButtonItem',
			value => {
				if (!Predicate.hasProperty(value, 'buttonId')) return undefined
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
			if (!Predicate.hasProperty(value, 'menuId')) return undefined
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

function chrome<M>(parts: ListParts, detail: boolean, toolbar?: ToolbarOptions) {
	return parts.toolbar(
		header<M>(detail || parts.wide || Array.isReadonlyArrayNonEmpty(toolbar?.actions ?? []), toolbar).prop(
			'headerLeftBarButtonItems',
			Boolean.match(parts.showSidebar, {
				onFalse: Array.empty,
				onTrue: () => [
					{accessibilityLabel: parts.listAction, buttonId: sidebarId, index: 0, sfSymbolName: 'sidebar.left'}
				]
			})
		),
		'pressHeaderBarButtonItem'
	)
}

// Placeholder bars are one neutral gray, with no sweep and no hue.
function Bone<M>(h: Native.H<M>, width: Native.ViewStyle['width'], height: number) {
	return h.view.style({...styles.bone, height, width})
}

// A rounded card holding rows; its first row's hairline falls above the card and is clipped.
export function Card<M>(h: Native.H<M>, children: readonly Native.NoTextInput<M>[]) {
	return h.view.style(styles.card).children(h.view.style({marginTop: -1}).children(...children))
}

function screen<M>(id: string) {
	return Screen<M>().key(id).style(SCREEN_STYLE).prop('activityState', 2).prop('screenId', id)
}

function Sheet<M, R>(h: Native.H<M>, options: SheetOptions<Native.NoTextInput<M, R>>) {
	if (!options.open) return undefined
	const sheet = Screen<M>()
		.key('sheet')
		.style({...SCREEN_STYLE, backgroundColor: styles.sheet.backgroundColor})
		.prop('activityState', 2)
		.prop('screenId', 'sheet')
		.prop('stackPresentation', 'formSheet')
		.prop('sheetAllowedDetents', [options.height ?? 0.4])
		.prop('sheetGrabberVisible', options.pending !== true)
		.prop('gestureEnabled', options.pending !== true)
	const body = h.view
		.style({
			...styles.sheet,
			flex: 1,
			paddingTop: Boolean.match(options.toolbar === undefined, {
				onFalse: Function.constant(0),
				onTrue: Function.constant(24)
			})
		})
		.prop('accessibilityLabel', options.label)
		.children(
			h.scroll
				.style(styles.pane)
				.prop('automaticallyAdjustKeyboardInsets', true)
				.prop('contentInsetAdjustmentBehavior', 'automatic')
				.children(paneChildren(options.body)),
			options.actions !== undefined && h.view.style(styles.sheetActions).children(paneChildren(options.actions))
		)
	const element = Boolean.match(options.pending === true, {
		onFalse: () => options.dismiss(sheet, 'dismissed'),
		onTrue: () => sheet
	})
	if (options.toolbar === undefined) return element.children(body)
	return element.children(
		Stack<M>()
			.style(styles.frame)
			.prop('nativeContainerBackgroundColor', styles.sheet.backgroundColor)
			.children(screen<M>('sheet-content').children(body, header<M>(true, options.toolbar)))
	)
}

function listArea<M>() {
	return SafeArea<M>()
		.style(styles.frame)
		.prop('edges', {bottom: 'off', left: 'additive', right: 'additive', top: 'off'})
}

function listStyle(parts: ListParts) {
	if (!parts.showSidebar) return styles.pane
	return {
		borderRightColor: fold,
		borderRightWidth: 1,
		display: Boolean.match(parts.listHidden, {
			onFalse: Function.constant('flex' as const),
			onTrue: Function.constant('none' as const)
		}),
		width: parts.splitWidth
	} satisfies Native.ViewStyle
}

function RowSkeleton<M>(h: Native.H<M>, bar: SkeletonBar, index: number) {
	return h.view
		.key(`${index}`)
		.style({...styles.row, opacity: bar.opacity})
		.children(
			h.view.style({...styles.bone, borderRadius: 9, flexShrink: 0, height: 36, width: 36}),
			h.view
				.style({...styles.rowBody, borderTopColor: hairline, borderTopWidth: 0.5})
				.children(
					h.view.style({...styles.lead, gap: 6}).children(Bone(h, `${bar.title}%`, 13), Bone(h, `${bar.line}%`, 10)),
					Bone(h, 52, 12)
				)
		)
}

const WidthMessage = UiSchema.TaggedEnum({Measured: {width: Schema.Finite}})

// Knows its element's width from the layout event, so what it draws can fit the room it gets as the screen folds or turns.
export const Measured = Component.define({message: WidthMessage, model: Schema.Finite, name: 'DesignMeasured'}).make({
	init: Function.constant(0),
	parts: (p, width) => ({
		measure: p.part((el, event: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'layout') || !Predicate.hasProperty(value.layout, 'width')) return undefined
				if (!Predicate.isNumber(value.layout.width)) return undefined
				return WidthMessage.Measured({width: value.layout.width})
			})
		),
		width
	}),
	update: {Measured: ($, message) => $.set(message.width)}
})

const DelayMessage = UiSchema.TaggedEnum({Elapsed: {}})

// Draws nothing for the first 300 ms it is on screen, so a quick load never flashes its placeholder.
const DelayModel = Component.define({message: DelayMessage, model: Schema.Boolean, name: 'DesignDelay'}).make({
	init: Function.constFalse,
	parts: (_p, elapsed) => ({elapsed}),
	subscriptions: $ => [
		!$.model &&
			Subscription.make('DesignDelay', Stream.fromEffect(Effect.as(Effect.sleep('300 millis'), DelayMessage.Elapsed())))
	],
	update: {Elapsed: $ => $.set(true)}
})

// Eight neutral rows shaped like real ones, after 300 ms of loading.
function ListSkeleton<M>(h: Native.H<M>) {
	return DelayModel(h, {
		key: 'list-skeleton',
		view: delay =>
			h.view.children(
				delay.elapsed &&
					h.view.style({paddingVertical: 10}).children(
						Card(
							h,
							Array.map(skeletonRows, (bar, index) => RowSkeleton(h, bar, index))
						)
					)
			)
	})
}

// A title bar, a line and a chart-sized block, after 300 ms of loading.
export function DetailSkeleton<M>(h: Native.H<M>) {
	return DelayModel(h, {
		key: 'detail-skeleton',
		view: delay =>
			h.view
				.style({gap: 10})
				.children(
					delay.elapsed && [
						Bone(h, '40%', 26),
						Bone(h, '26%', 13),
						h.view.style({...styles.bone, borderRadius: 24, height: 200, marginTop: 10})
					]
				)
	})
}

export function Layout<M, R>(
	h: Native.H<M>,
	options: LayoutOptions<Native.NoTextInput<M, R>> & {content: Native.NoTextInput<M, R>}
) {
	return Stack<M>()
		.style(styles.frame)
		.prop('nativeContainerBackgroundColor', black)
		.children(
			screen<M>('layout').children(options.content, header<M>(options.toolbar !== undefined, options.toolbar)),
			options.sheet !== undefined && Sheet(h, options.sheet)
		)
}

export function ListDetail<M, R>(h: Native.H<M>, options: ListOptions<Native.NoTextInput<M, R>>) {
	const detailLayout = detailState(options)

	function detail() {
		return (
			h.scroll
				.key(detailLayout.props.id ?? 'board')
				.style(styles.pane)
				.contentContainerStyle(styles.detail)
				// Beside the list, `automatic` insets only the list's scroll view, so the detail would sit under the bar.
				.prop('contentInsetAdjustmentBehavior', 'always')
				.children(
					Boolean.match(detailLayout.pending, {
						onFalse: () => paneChildren(options.detail),
						onTrue: () => [DetailSkeleton(h)]
					})
				)
		)
	}

	function list(parts: ListParts) {
		const children = listChildren<PaneLeaf<Native.NoTextInput<M, R>>, Native.NoTextInput<M, R>>(options, parts, () =>
			ListSkeleton(h)
		)
		// The bar floats over the rows' foot above the bottom safe area; 76 clears its height and the gap under it, so the last row scrolls clear of it.
		const bar = Option.getOrUndefined(
			Option.filter(Option.fromUndefinedOr(options.listBar), () => options.list !== undefined)
		)
		return h.view.style(listStyle(parts)).children(
			h.scroll
				.style(styles.pane)
				.contentContainerStyle({
					...styles.rows,
					flexGrow: 1,
					paddingBottom: Boolean.match(bar === undefined, {
						onFalse: Function.constant(76),
						onTrue: Function.constant(styles.rows.paddingBlock)
					})
				})
				// `automatic` insets a list only while its rows overflow it, so a short list would start under the bar.
				.prop('contentInsetAdjustmentBehavior', 'always')
				.children(...children),
			bar !== undefined &&
				SafeArea<M>()
					.style({bottom: 0, left: 0, position: 'absolute', right: 0})
					.prop('edges', {bottom: 'additive', left: 'off', right: 'off', top: 'off'})
					.children(h.view.style({marginBottom: 12, marginHorizontal: styles.rows.paddingInline}).children(bar))
		)
	}

	return ListModel(h, {
		props: detailLayout.props,
		view: parts =>
			parts.layout(h.view.style(styles.frame), 'layout').children(
				Stack<M>()
					.style(styles.frame)
					.prop('nativeContainerBackgroundColor', black)
					.children(
						screen<M>('list').children(
							listArea<M>().children(h.view.style(styles.panes).children(list(parts), parts.showSidebar && detail())),
							chrome<M>(parts, false, listToolbar(options.toolbar, options.detailToolbar, parts.showSidebar, false))
						),
						!parts.wide &&
							detailLayout.opened &&
							options.selection
								.back(screen<M>('detail'), 'dismissed')
								.children(
									listArea<M>().children(detail()),
									chrome<M>(parts, true, listToolbar(options.toolbar, options.detailToolbar, false, true))
								),
						options.sheet !== undefined && Sheet(h, options.sheet)
					)
			)
	})
}

export function nativeControls(
	options: {useRole?: boolean; disabledOpacity?: number; noticeStyle?: Pick<Native.ViewStyle, 'gap'>} = {}
) {
	function Button<M>(
		h: Native.H<M>,
		element: Native.ViewElement<M, never, Native.ViewEvents, 'view'>,
		label: string,
		disabled = false
	) {
		const button = Pressable(h, {element, props: {disabled, pressedStyle: PRESSED_STYLE}})
			.style({
				...styles.control,
				opacity: Boolean.match(disabled, {onFalse: Function.constant(1), onTrue: () => options.disabledOpacity ?? 0.45})
			})
			.prop('accessibilityState', {disabled})
			.prop('accessible', true)
			.children(h.text.style(styles.body).children(label))
		if (options.useRole === true) return button.prop('role', 'button')
		return button.prop('accessibilityRole', 'button')
	}

	function Notice<M>(h: Native.H<M>, text: string, retry?: View.Part<string, [event: string]>) {
		return h.view
			.style({alignItems: 'flex-start', ...options.noticeStyle, paddingHorizontal: 12, paddingVertical: 8})
			.children(
				h.text.style(styles.line).children(text),
				retry !== undefined && Button(h, retry(retry(h.view, 'press'), 'accessibilityTap'), 'Retry')
			)
	}

	return {Button, Notice}
}
