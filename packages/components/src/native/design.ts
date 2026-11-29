// Pressable uses the microtask queue from React Native's bootstrap.
import 'react-native/Libraries/Core/setUpTimers'

import {Component, Mount, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native} from '@effect/ui-native'
import type {NativeHost} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {symbols} from './symbols.gen.ts'

import {
	ListModel,
	RowModel,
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
	RowOptions,
	SheetOptions,
	SkeletonBar,
	ToolbarAction,
	ToolbarOptions
} from '#src/shared/model.ts'
import {black, fold, hairline, ink, selected, status, styles} from '#src/shared/styles.ts'

const FIGURES = ['tabular-nums'] as const
const PRESSED_STYLE = {backgroundColor: '#2b2b2b'}
const ROW_PRESSED_STYLE = {backgroundColor: 'rgba(255,255,255,.1)'}
// The width of a swipe's revealed button.
const SWIPE_WIDTH = 80
// The Duo system column overlays Fabric.
const SYSTEM_COLUMN_WIDTH = 76
const SCREEN_STYLE = {
	backgroundColor: black,
	bottom: 0,
	left: 0,
	position: 'absolute',
	right: 0,
	top: 0
} as const satisfies Native.ViewStyle

export {black, fold, ink, selected, status, styles}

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

// Each new generation scrolls the row's scroll view back to closed, animated.
const CloseSwipe = Mount.make(
	'CloseSwipe',
	{args: {generation: Schema.Finite}},
	(node: NativeHost.NativeNode, _args, changes) =>
		pipe(
			changes,
			Stream.drop(1),
			Stream.runForEach(() => Effect.sync(() => node.host.command(node, 'scrollTo', [0, 0, true]))),
			Effect.as(Component.noop)
		)
)

// A drag let go past half the row's width commits the swipe.
function pastHalf(id: string) {
	return (payload: unknown) => {
		if (!Predicate.hasProperty(payload, 'x') || !Predicate.hasProperty(payload, 'width')) return undefined
		if (!Predicate.isNumber(payload.x) || !Predicate.isNumber(payload.width)) return undefined
		return Boolean.match(payload.x > payload.width / 2, {
			onFalse: Function.constUndefined,
			onTrue: Function.constant(id)
		})
	}
}

// The button a swipe reveals: its symbol on the hue, over the room a full swipe pulls open.
function SwipeButton<M>(
	h: Native.H<M>,
	hue: string,
	width: number,
	press: Native.ViewElement<M, never, Native.ViewEvents, 'view'>,
	swipe: {label: string; symbol: string}
) {
	return h.view.style({backgroundColor: hue, flexDirection: 'row', width}).children(
		Pressable(h, {element: press, props: {}})
			.style({alignItems: 'center', justifyContent: 'center', width: SWIPE_WIDTH})
			.prop('accessible', true)
			.prop('accessibilityRole', 'button')
			.prop('accessibilityLabel', swipe.label)
			.children(
				NativeImage<M>()
					.style({height: 22, width: 22})
					.prop('resizeMode', 'contain')
					.prop('source', [{height: 22, scale: 1, uri: swipe.symbol, width: 22}])
					.prop('tintColor', black)
			)
	)
}

export function Row<M, R>(h: Native.H<M>, options: RowOptions<Native.NoTextInput<M, R>>, hue: string = ink) {
	const title = {
		...styles.title,
		color: Boolean.match(options.muted === true, {
			onFalse: Function.constant(styles.title.color),
			onTrue: Function.constant(styles.line.color)
		})
	}
	return RowModel(h, {
		key: options.item.id,
		props: options.item,
		view: row => {
			const trailing = Boolean.match(row.trailing === undefined, {
				onFalse: () => `, ${row.trailing}`,
				onTrue: Function.constant('')
			})
			const element = Option.match(Option.fromUndefinedOr(options.select), {
				onNone: () => h.view,
				onSome: pick =>
					Pressable(h, {
						element: pick(pick(h.view, 'accessibilityTap', options.item.id), 'press', options.item.id),
						props: {pressedStyle: ROW_PRESSED_STYLE}
					})
						.prop('accessible', true)
						.prop('accessibilityRole', 'button')
						.prop('accessibilityState', {selected: options.active})
						.prop('accessibilityLabel', `${row.title}, ${row.line}${trailing}`)
			})
			const drawn = element
				.style({
					...styles.row,
					backgroundColor: Boolean.match(options.active, {
						onFalse: Function.constant('transparent'),
						onTrue: Function.constant(selected)
					}),
					width: Boolean.match(row.width === 0, {onFalse: () => row.width, onTrue: Function.constUndefined})
				})
				.children(
					options.cover,
					h.view
						.style({...styles.rowBody, borderTopColor: hairline, borderTopWidth: 0.5})
						.children(
							h.view
								.style(styles.lead)
								.children(
									h.view
										.style(styles.titleLine)
										.children(
											row.status !== undefined && h.view.style({...styles.dot, backgroundColor: status[row.status]}),
											h.text.style(title).prop('numberOfLines', 1).children(row.title)
										),
									row.line !== '' && h.text.style(styles.line).prop('numberOfLines', 1).children(row.line)
								),
							options.trailing ??
								(row.trailing !== undefined &&
									h.text.style({...styles.figure, fontVariant: FIGURES}).children(row.trailing))
						)
				)
			// The row is measured once, then laid in a scroll view of its own width: a drag left reveals the button, a full drag commits.
			return Option.match(
				pipe(
					options.actions,
					Option.fromUndefinedOr,
					Option.flatMap(found =>
						Array.findFirst(found.items, item => {
							if (item.id !== found.swipe || item.disabled === true || item.symbol === undefined) return Option.none()
							return Option.some({actions: found, id: item.id, label: item.label, symbol: item.symbol})
						})
					)
				),
				{
					onNone: () => drawn,
					onSome: swipe =>
						row.measure(h.view, 'layout').children(
							Boolean.match(row.width === 0, {
								onFalse: () =>
									row.release(
										swipe.actions.choose(
											h.scroll
												.horizontal()
												.onMount(CloseSwipe({generation: row.generation}))
												.style({width: row.width})
												.prop('bounces', false)
												.prop('decelerationRate', 'fast')
												.prop('directionalLockEnabled', true)
												.prop('showsHorizontalScrollIndicator', false)
												.prop('snapToOffsets', [0, SWIPE_WIDTH])
												.children(
													drawn,
													SwipeButton(
														h,
														hue,
														row.width,
														// A press commits, and once it ends the row scrolls closed.
														row.closeSwipe(
															swipe.actions.choose(
																swipe.actions.choose(h.view, 'press', () => swipe.id),
																'accessibilityTap',
																() => swipe.id
															),
															'pressOut'
														),
														{label: swipe.label, symbol: symbols[swipe.symbol]}
													)
												),
											'scrollEndDrag',
											pastHalf(swipe.id)
										),
										'momentumScrollBegin'
									),
								onTrue: () => drawn
							})
						)
				}
			)
		}
	})
}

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
	const bar = Header<M>()
		.prop('title', '')
		.prop('hideShadow', true)
		.prop('translucent', false)
		.prop('backgroundColor', black)
		.prop('color', '#fff')
		.prop('userInterfaceStyle', 'dark')
		.prop('backButtonDisplayMode', 'minimal')
		.prop('hidden', !visible)
	if (toolbar === undefined) return bar
	return toolbar.choose(
		toolbar.choose(
			bar.prop('headerRightBarButtonItems', Array.map(toolbar.actions, nativeAction)),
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
				onFalse: Function.constant(80),
				onTrue: Function.constant(24)
			})
		})
		.prop('accessibilityLabel', options.label)
		.children(
			h.scroll.style(styles.pane).prop('automaticallyAdjustKeyboardInsets', true).children(paneChildren(options.body)),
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
		.prop('edges', {bottom: 'additive', left: 'additive', right: 'additive', top: 'additive'})
}

function detailTop(wide: boolean) {
	if (wide) return 44
	return 20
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

	function detail(wide: boolean) {
		return h.scroll
			.key(detailLayout.props.id ?? 'board')
			.style(styles.pane)
			.contentContainerStyle({...styles.detail, paddingRight: SYSTEM_COLUMN_WIDTH, paddingTop: detailTop(wide)})
			.prop('contentInsetAdjustmentBehavior', 'never')
			.children(
				Boolean.match(detailLayout.pending, {
					onFalse: () => paneChildren(options.detail),
					onTrue: () => [DetailSkeleton(h)]
				})
			)
	}

	function list(parts: ListParts) {
		const children = listChildren<PaneLeaf<Native.NoTextInput<M, R>>, Native.NoTextInput<M, R>>(options, parts, () =>
			ListSkeleton(h)
		)
		return h.scroll
			.style(listStyle(parts))
			.contentContainerStyle({
				...styles.rows,
				flexGrow: 1,
				paddingRight: Boolean.match(parts.wide, {
					onFalse: Function.constant(SYSTEM_COLUMN_WIDTH),
					onTrue: Function.constant(styles.rows.paddingInline)
				}),
				paddingTop: Boolean.match(parts.wide, {
					onFalse: Function.constant(styles.rows.paddingBlock),
					onTrue: Function.constant(32)
				})
			})
			.prop('contentInsetAdjustmentBehavior', 'never')
			.children(...children)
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
							listArea<M>().children(
								h.view.style(styles.panes).children(list(parts), parts.showSidebar && detail(true))
							),
							chrome<M>(parts, false, listToolbar(options.toolbar, options.detailToolbar, parts.showSidebar, false))
						),
						!parts.wide &&
							detailLayout.opened &&
							options.selection
								.back(screen<M>('detail'), 'dismissed')
								.children(
									listArea<M>().children(detail(false)),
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
