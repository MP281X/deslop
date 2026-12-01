// Pressable uses the microtask queue from React Native's bootstrap.
import 'react-native/Libraries/Core/setUpTimers'

import {Component, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {glassUpdate, hosted, systemList} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {native} from './host.ts'
import {nativeStyles} from './theme.ts'
import {PaneToolbar, header} from './toolbar.ts'
import {UpdateModel} from './update.ts'
import type {UpdateParts} from './update.ts'

import {ListModel, detailState, readChildren, paneChildren, skeletonRows, splitToolbar} from '#src/shared/model.ts'
import type {
	LayoutOptions,
	ListOptions,
	ListParts,
	PaneLeaf,
	SheetOptions,
	SkeletonBar,
	Stale
} from '#src/shared/model.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

// What content keeps clear of under the capsule: 40 pt of button in 5 pt of padding and a hairline border, and the 12 pt gap above what it floats over.
const CAPSULE_CLEARANCE = 51 + 12

const SCREEN_STYLE = {bottom: 0, left: 0, position: 'absolute', right: 0, top: 0} as const satisfies Native.ViewStyle

// Use the linked Fabric views without importing their React components.
const Stack = native('designStack', 'RNSScreenStack')
const Screen = native('designScreen', 'RNSScreen')
const SafeArea = native('designSafeArea', 'RNCSafeAreaView')

// Placeholder bars are one neutral gray, with no sweep and no hue.
function Bone<M>(h: Native.H<M>, width: Native.ViewStyle['width'], height: number, scheme: Scheme) {
	return h.view.style({...nativeStyles(scheme).bone, height, width})
}

// A rounded card holding rows; its first row's hairline falls above the card and is clipped.
export function Card<M>(h: Native.H<M>, children: readonly Native.NoTextInput<M>[], scheme: Scheme) {
	return h.view.style(nativeStyles(scheme).card).children(h.view.style({marginTop: -1}).children(...children))
}

function screen<M>(id: string, backgroundColor: string) {
	return Screen<M>()
		.key(id)
		.style({...SCREEN_STYLE, backgroundColor})
		.prop('activityState', 2)
		.prop('screenId', id)
}

function Sheet<M, R>(
	h: Native.H<M>,
	options: SheetOptions<Native.NoTextInput<M, R>>,
	scheme: Scheme,
	system?: ExpoUi,
	keyboardInsets = true
) {
	if (!options.open) return undefined
	const styles = nativeStyles(scheme)
	const height = options.height ?? 0.4
	const detents = Boolean.match(system !== undefined && height < 1, {
		onFalse: () => [height],
		onTrue: () => [height, 1]
	})
	const sheet = Screen<M>()
		.key('sheet')
		.style({...SCREEN_STYLE, backgroundColor: styles.sheet.backgroundColor})
		.prop('activityState', 2)
		.prop('screenId', 'sheet')
		.prop('stackPresentation', 'formSheet')
		.prop('sheetAllowedDetents', detents)
		.prop('sheetExpandsWhenScrolledToEdge', system !== undefined)
		.prop('sheetGrabberVisible', options.pending !== true)
		.prop('gestureEnabled', options.pending !== true)
	const actions =
		options.actions !== undefined &&
		h.view
			.style({...styles.sheetActions, ...(system !== undefined && {marginTop: 'auto'})})
			.children(paneChildren(options.actions))
	const body = h.view.style({...styles.sheet, flex: 1, paddingTop: 24}).children(
		PaneToolbar(h, scheme, options.toolbar, undefined, system),
		h.scroll
			.style(styles.pane)
			.contentContainerStyle({...(system !== undefined && {flexGrow: 1, gap: 16})})
			.prop('automaticallyAdjustKeyboardInsets', keyboardInsets)
			.prop('contentInsetAdjustmentBehavior', 'automatic')
			.prop(
				'keyboardShouldPersistTaps',
				Boolean.match(system !== undefined, {
					onFalse: Function.constUndefined,
					onTrue: Function.constant('handled' as const)
				})
			)
			.children(
				h.text.style(styles.heading).prop('accessibilityRole', 'header').children(options.label),
				paneChildren(options.body),
				system !== undefined && actions
			),
		system === undefined && actions
	)
	const element = Boolean.match(options.pending === true, {
		onFalse: () => options.dismiss(sheet, 'dismissed'),
		onTrue: Function.constant(sheet)
	})
	return element.children(
		SafeArea<M>()
			.style(styles.pane)
			.prop('edges', {bottom: 'off', left: 'additive', right: 'additive', top: 'off'})
			.children(body)
	)
}

function listArea<M>(scheme: Scheme, split = false) {
	return SafeArea<M>()
		.style(nativeStyles(scheme).frame)
		.prop('edges', {
			bottom: 'off',
			left: 'additive',
			right: 'additive',
			top: Boolean.match(split, {onFalse: Function.constant('off'), onTrue: Function.constant('additive')})
		})
}

function listStyle(parts: ListParts, scheme: Scheme) {
	if (!parts.showSidebar) return nativeStyles(scheme).pane
	return {
		borderRightColor: palettes[scheme].rule,
		borderRightWidth: 1,
		display: Boolean.match(parts.listHidden, {
			onFalse: Function.constant('flex' as const),
			onTrue: Function.constant('none' as const)
		}),
		width: parts.splitWidth
	} satisfies Native.ViewStyle
}

function RowSkeleton<M>(h: Native.H<M>, bar: SkeletonBar, index: number, scheme: Scheme) {
	const styles = nativeStyles(scheme)
	return h.view
		.key(`${index}`)
		.style({...styles.row, opacity: bar.opacity})
		.children(
			h.view.style({...styles.bone, borderRadius: 9, flexShrink: 0, height: 36, width: 36}),
			h.view
				.style({...styles.rowBody, borderTopColor: palettes[scheme].rule, borderTopWidth: 0.5})
				.children(
					h.view
						.style({...styles.lead, gap: 6})
						.children(Bone(h, `${bar.title}%`, 13, scheme), Bone(h, `${bar.line}%`, 10, scheme)),
					Bone(h, 52, 12, scheme)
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
function ListSkeleton<M>(h: Native.H<M>, scheme: Scheme) {
	return DelayModel(h, {
		key: 'list-skeleton',
		view: delay =>
			h.view.children(
				delay.elapsed &&
					h.view.style({paddingVertical: 10}).children(
						Card(
							h,
							Array.map(skeletonRows, (bar, index) => RowSkeleton(h, bar, index, scheme)),
							scheme
						)
					)
			)
	})
}

// A title bar, a line and a chart-sized block, after 300 ms of loading.
export function DetailSkeleton<M>(h: Native.H<M>, scheme: Scheme) {
	return DelayModel(h, {
		key: 'detail-skeleton',
		view: delay =>
			h.view
				.style({gap: 10})
				.children(
					delay.elapsed && [
						Bone(h, '40%', 26, scheme),
						Bone(h, '26%', 13, scheme),
						h.view.style({...nativeStyles(scheme).bone, borderRadius: 24, height: 200, marginTop: 10})
					]
				)
	})
}

export function nativeControls(options: {scheme: Scheme; disabledOpacity?: number}) {
	const styles = nativeStyles(options.scheme)
	const palette = palettes[options.scheme]
	function Button<M>(
		h: Native.H<M>,
		element: Native.ViewElement<M, never, Native.ViewEvents, 'view'>,
		label: string,
		disabled = false,
		destructive = false
	) {
		return Pressable(h, {element, props: {disabled, pressedStyle: {backgroundColor: palette.control}}})
			.style({
				...styles.control,
				opacity: Boolean.match(disabled, {onFalse: Function.constant(1), onTrue: () => options.disabledOpacity ?? 0.45})
			})
			.prop('accessibilityState', {disabled})
			.prop('accessible', true)
			.prop('accessibilityRole', 'button')
			.children(
				h.text
					.style(
						Boolean.match(destructive, {
							onFalse: Function.constant(styles.body),
							onTrue: () => ({...styles.body, color: palette.error})
						})
					)
					.children(label)
			)
	}

	function Notice<M>(h: Native.H<M>, text: string, retry?: View.Part<string, [event: string]>) {
		return h.view
			.style({alignItems: 'flex-start', paddingHorizontal: 12, paddingVertical: 8})
			.children(
				h.text.style(styles.line).children(text),
				retry !== undefined && Button(h, retry(retry(h.view, 'press'), 'accessibilityTap'), 'Retry')
			)
	}

	return {Button, Notice}
}

// The capsule itself, drawn once a newer version has downloaded.
function UpdateCapsule<M>(h: Native.H<M>, update: UpdateParts, scheme: Scheme, system?: ExpoUi) {
	if (!update.ready) return undefined
	if (system !== undefined) return glassUpdate<M>(system, update.restart)
	return h.view
		.style({
			alignItems: 'center',
			alignSelf: 'center',
			backgroundColor: palettes[scheme].surface,
			borderColor: palettes[scheme].glassEdge,
			borderRadius: 24,
			borderWidth: 0.5,
			flexDirection: 'row',
			gap: 20,
			paddingBlock: 5,
			paddingLeft: 18,
			paddingRight: 5
		})
		.children(
			h.text.style(nativeStyles(scheme).body).children('New version ready'),
			nativeControls({scheme}).Button(h, update.restart(update.restart(h.view, 'press'), 'accessibilityTap'), 'Restart')
		)
}

// A capsule 12 pt above the bottom safe area, over any screen, once a newer version has downloaded: `start` keeps it clear of a list beside the detail, `foot` lifts it over a list's floating bar.
function UpdateBar<M>(
	h: Native.H<M>,
	place: {readonly foot: number; readonly start: number},
	scheme: Scheme,
	update: UpdateParts,
	system?: ExpoUi
) {
	return SafeArea<M>()
		.style({bottom: 0, left: 0, position: 'absolute', right: 0, top: 0})
		.prop('edges', {bottom: 'additive', left: 'additive', right: 'additive', top: 'off'})
		.prop('pointerEvents', 'box-none')
		.children(
			h.view
				.style({flex: 1, justifyContent: 'flex-end', paddingBottom: 12 + place.foot, paddingLeft: place.start})
				.prop('pointerEvents', 'box-none')
				.children(UpdateCapsule(h, update, scheme, system))
		)
}

export function Layout<M, R>(
	h: Native.H<M>,
	options: LayoutOptions<Native.NoTextInput<M, R>> & {content: Native.NoTextInput<M, R>; portfolio?: boolean},
	scheme: Scheme
) {
	const styles = nativeStyles(scheme)
	const canvas = palettes[scheme].canvas
	return h.view.style(styles.frame).children(
		Stack<M>()
			.style(styles.frame)
			.prop('nativeContainerBackgroundColor', canvas)
			.children(
				screen<M>('layout', canvas).children(
					options.content,
					header<M>(options.toolbar !== undefined, options.toolbar, options.portfolio === true)
				),
				options.sheet !== undefined && Sheet(h, options.sheet, scheme)
			),
		UpdateModel(h, {key: 'update', view: update => UpdateBar(h, {foot: 0, start: 0}, scheme, update)})
	)
}

export function ListDetail<M, R>(
	h: Native.H<M>,
	options: ListOptions<Native.NoTextInput<M, R>>,
	scheme: Scheme,
	system?: ExpoUi,
	settings?: {scrollRows?: boolean; sheetKeyboardInsets?: boolean}
) {
	const styles = nativeStyles(scheme)
	const canvas = palettes[scheme].canvas
	const detailLayout = detailState(options)

	function notice(stale: Stale) {
		return nativeControls({scheme}).Notice(h, stale.text, stale.retry)
	}

	// The detail scrolls clear of the update capsule.
	function detail(panel: NonNullable<typeof options.detail>, ready: boolean) {
		return (
			h.scroll
				.key(detailLayout.props.id ?? 'board')
				.style(styles.pane)
				.contentContainerStyle({
					...styles.detail,
					paddingBottom: Boolean.match(ready, {
						onFalse: Function.constant(styles.detail.padding),
						onTrue: Function.constant(styles.detail.padding + CAPSULE_CLEARANCE)
					})
				})
				// Beside the list, `automatic` insets only the list's scroll view, so the detail would sit under the bar.
				.prop('contentInsetAdjustmentBehavior', 'always')
				.children(
					panel.heading !== undefined &&
						h.view
							.style({alignItems: 'center', flexDirection: 'row', gap: 14})
							.children(
								panel.heading.leading,
								h.view
									.style(styles.lead)
									.children(
										h.text.style(styles.headline).prop('accessibilityRole', 'header').children(panel.heading.title),
										panel.heading.subtitle !== undefined && h.text.style(styles.figure).children(panel.heading.subtitle)
									)
							),
					...readChildren(panel.state, () => panel.content, {notice, skeleton: () => DetailSkeleton(h, scheme)})
				)
		)
	}

	// The bar floats over the rows' foot above the bottom safe area; 76 clears its height and the gap under it, so the last row scrolls clear of it.
	const bar = Option.getOrUndefined(
		Option.filter(Option.fromUndefinedOr(options.list.bottom), () => options.list.rows !== undefined)
	)

	function list(parts: ListParts, ready: boolean) {
		// App-drawn cards stay in a scroll view so their own SwiftUI row menus receive the hold.
		const listSystem = Boolean.match(settings?.scrollRows === true, {
			onFalse: () => system,
			onTrue: Function.constUndefined
		})
		function host(child: PaneLeaf<Native.NoTextInput<M, R>>) {
			if (listSystem === undefined) return child
			return hosted(h, listSystem, child)
		}
		const children = readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
			options.list.state,
			() => options.list.rows?.(parts.activeId, parts.wide, parts.listRoomy),
			{notice: stale => host(notice(stale)), skeleton: () => host(ListSkeleton(h, scheme))},
			Array.map(paneChildren(options.list.empty), host)
		)
		const foot = Option.match(Option.fromUndefinedOr(bar), {
			onNone: Function.constant(styles.rows.paddingBlock),
			onSome: Function.constant(76)
		})
		const title = h.view.style({...styles.titleLine, marginBottom: 8}).children(
			options.list.leading,
			(system === undefined || parts.showSidebar) &&
				h.text
					.style({...styles.workspaceTitle, flexShrink: 1})
					.prop('accessibilityRole', 'header')
					.children(options.list.title)
		)
		function rows() {
			const clearance = Boolean.match(ready && !parts.showSidebar, {
				onFalse: Function.constant(0),
				onTrue: Function.constant(CAPSULE_CLEARANCE)
			})
			if (listSystem !== undefined) {
				const bottom = Boolean.match(bar !== undefined, {onFalse: Function.constant(0), onTrue: () => foot})
				return systemList(h, listSystem, h.view.children(title, options.list.top), children, bottom + clearance)
			}
			return (
				h.scroll
					.style(styles.pane)
					.contentContainerStyle({...styles.rows, flexGrow: 1, paddingBottom: foot + clearance})
					// `automatic` insets a list only while its rows overflow it.
					.prop('contentInsetAdjustmentBehavior', 'always')
					.children(title, options.list.top, ...children)
			)
		}
		// The rows keep clear of the bar and of the capsule while it shows over them, not when it floats over the detail beside them.
		return h.view.style(listStyle(parts, scheme)).children(
			parts.showSidebar &&
				!parts.listHidden &&
				PaneToolbar(h, scheme, options.list.toolbar, {label: parts.listAction, press: parts.toggleList}, system),
			rows(),
			bar !== undefined &&
				SafeArea<M>()
					.style({bottom: 0, left: 0, position: 'absolute', right: 0})
					.prop('edges', {bottom: 'additive', left: 'off', right: 'off', top: 'off'})
					.prop('pointerEvents', 'box-none')
					.children(
						h.view
							.style({marginBottom: 12, marginHorizontal: styles.rows.paddingInline})
							.prop('pointerEvents', 'box-none')
							.children(bar)
					)
		)
	}

	function splitDetail(parts: ListParts, ready: boolean) {
		if (!parts.showSidebar || options.detail === undefined) return undefined
		const listBar = Boolean.match(parts.listHidden, {
			onFalse: Function.constUndefined,
			onTrue: () => options.list.toolbar
		})
		const toolbar = splitToolbar(
			listBar,
			pipe(
				Option.fromUndefinedOr(options.detail.toolbar),
				Option.map(detailBar => ({
					...detailBar,
					actions: Array.filter(
						detailBar.actions,
						action => action.repeatsList !== true || !Array.some(listBar?.actions ?? [], item => item.id === action.id)
					)
				})),
				Option.getOrUndefined
			),
			parts.listHidden
		)
		return h.view
			.style(styles.pane)
			.children(
				PaneToolbar(
					h,
					scheme,
					toolbar,
					Boolean.match(parts.listHidden, {
						onFalse: Function.constUndefined,
						onTrue: () => ({label: parts.listAction, press: parts.toggleList})
					}),
					system
				),
				detail(options.detail, ready)
			)
	}

	function workspace(update: UpdateParts) {
		return ListModel(h, {
			props: detailLayout.props,
			view: parts =>
				parts.layout(h.view.style(styles.frame), 'layout').children(
					Stack<M>()
						.style(styles.frame)
						.prop('nativeContainerBackgroundColor', canvas)
						.children(
							screen<M>('list', canvas).children(
								listArea<M>(scheme, parts.showSidebar).children(
									h.view.style(styles.panes).children(list(parts, update.ready), splitDetail(parts, update.ready))
								),
								Boolean.match(parts.showSidebar, {
									onFalse: () =>
										header<M>(
											system !== undefined || Array.isReadonlyArrayNonEmpty(options.list.toolbar?.actions ?? []),
											options.list.toolbar,
											false,
											Boolean.match(system !== undefined, {
												onFalse: Function.constUndefined,
												onTrue: () => ({large: true, title: options.list.title})
											})
										),
									onTrue: () => header<M>(false)
								})
							),
							!parts.wide &&
								parts.detailVisible &&
								options.detail !== undefined &&
								options.selection
									.back(screen<M>('detail', canvas), 'dismissed')
									.children(
										listArea<M>(scheme).children(detail(options.detail, update.ready)),
										header<M>(
											true,
											options.detail.toolbar,
											false,
											Boolean.match(system !== undefined, {
												onFalse: Function.constUndefined,
												onTrue: () => ({title: ''})
											})
										)
									),
							options.sheet !== undefined && Sheet(h, options.sheet, scheme, system, settings?.sheetKeyboardInsets)
						),
					// Over the detail when the list is beside it, and above the list's bar when that list fills the screen.
					UpdateBar(
						h,
						{
							foot: Boolean.match(bar !== undefined && !parts.showSidebar && !detailLayout.opened, {
								onFalse: Function.constant(0),
								onTrue: Function.constant(76)
							}),
							start: Boolean.match(parts.showSidebar && !parts.listHidden, {
								onFalse: Function.constant(0),
								onTrue: () => parts.splitWidth
							})
						},
						scheme,
						update,
						system
					)
				)
		})
	}
	return UpdateModel(h, {key: 'update', view: workspace})
}
