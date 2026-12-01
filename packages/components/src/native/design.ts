// Pressable uses the microtask queue from React Native's bootstrap.
import 'react-native/Libraries/Core/setUpTimers'

import {Component, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {DetailScroll, RestoreDetailScroll} from './detail-scroll.ts'
import type {DetailScrollParts} from './detail-scroll.ts'
import {Arrangement, DuoBoard, DuoDisplay, Hinge} from './duo.ts'
import type {DuoDisplayParts} from './duo.ts'
import {glassUpdate, hosted, systemConfirmation, systemList} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {pullRefresh} from './refresh.ts'
import type {PullRefresh} from './refresh.ts'
import {SafeArea, Sheet, Stack, displayParts, listArea, listStyle, screen} from './screen.ts'
import {Search} from './search.ts'
import {nativeStyles} from './theme.ts'
import {PaneToolbar, header} from './toolbar.ts'
import {UpdateModel} from './update.ts'
import type {UpdateParts} from './update.ts'

import {ListModel, detailState, readChildren, paneChildren, skeletonRows, splitToolbar} from '#src/shared/model.ts'
import type {LayoutOptions, PaneLeaf, Stale} from '#src/shared/model.ts'
import type {SearchableListOptions} from '#src/shared/search.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

// What content keeps clear of under the capsule: 40 pt of button in 5 pt of padding and a hairline border, and the 12 pt gap above what it floats over.
const CAPSULE_CLEARANCE = 51 + 12

// Placeholder bars are one neutral gray, with no sweep and no hue.
function Bone<M>(h: Native.H<M>, width: Native.ViewStyle['width'], height: number, scheme: Scheme) {
	return h.view.style({...nativeStyles(scheme).bone, height, width})
}

// A rounded card holding rows; its first row's hairline falls above the card and is clipped.
export function Card<M>(h: Native.H<M>, children: readonly Native.NoTextInput<M>[], scheme: Scheme) {
	return h.view.style(nativeStyles(scheme).card).children(h.view.style({marginTop: -1}).children(...children))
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

	return {
		Button,
		Notice: <M>(h: Native.H<M>, text: string, retry?: View.Part<string, [event: string]>) =>
			h.view
				.style({alignItems: 'flex-start', paddingHorizontal: 12, paddingVertical: 8})
				.children(
					h.text.style(styles.line).children(text),
					retry !== undefined && Button(h, retry(retry(h.view, 'press'), 'accessibilityTap'), 'Retry')
				)
	}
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
				.children(
					update.ready &&
						Option.match(Option.fromUndefinedOr(system), {
							onNone: () =>
								h.view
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
										nativeControls({scheme}).Button(
											h,
											update.restart(update.restart(h.view, 'press'), 'accessibilityTap'),
											'Restart'
										)
									),
							onSome: host => glassUpdate<M>(host, update.restart)
						})
				)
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
	options: SearchableListOptions<Native.NoTextInput<M, R>>,
	scheme: Scheme,
	system?: ExpoUi,
	settings?: {
		duo?: boolean
		avoidHinge?: boolean
		duoMenu?: string
		rememberDetailScroll?: boolean
		refresh?: {list: PullRefresh; detail: PullRefresh}
		scrollRows?: boolean
		sheetKeyboardInsets?: boolean
	}
) {
	const styles = nativeStyles(scheme)
	const canvas = palettes[scheme].canvas
	const detailLayout = detailState(options)

	function notice(stale: Stale) {
		return nativeControls({scheme}).Notice(h, stale.text, stale.retry)
	}

	function retainedScroll(id: string, memory?: DetailScrollParts, refresh?: PullRefresh) {
		const scroll = Boolean.match(refresh === undefined, {
			onFalse: () => h.scroll.key(id).prop('alwaysBounceVertical', true),
			onTrue: () => h.scroll.key(id)
		})
		if (memory === undefined) return scroll
		return memory
			.measure(
				memory.remember(memory.remember(memory.momentum(scroll, id), 'scrollEndDrag', id), 'momentumScrollEnd', id)
			)
			.onMount(RestoreDetailScroll({frame: memory.frame, y: memory.offset(id)}))
	}

	// The detail scrolls clear of the update capsule.
	function detail(panel: NonNullable<typeof options.detail>, ready: boolean, memory?: DetailScrollParts) {
		return (
			retainedScroll(detailLayout.props.id ?? 'board', memory, settings?.refresh?.detail)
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
					pullRefresh(h, settings?.refresh?.detail),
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

	const search = options.search !== undefined && Search(h, options.search, scheme)
	const alert = options.sheet?.confirmation !== undefined && system !== undefined
	function workspace(update: UpdateParts, memory?: DetailScrollParts, duo?: DuoDisplayParts) {
		const hasDuo = system !== undefined && duo !== undefined
		const compact = duo?.display === 'cover' || (settings?.avoidHinge === true && duo?.halfOpen === true)
		const arranged = duo?.display === 'inner' && detailLayout.props.hasDetail
		function panes(rowsMemory?: DetailScrollParts) {
			return ListModel(h, {
				props: detailLayout.props,
				view: frame => {
					const parts = displayParts(frame, detailLayout.props, compact, arranged)
					const split = arranged && !frame.listHidden && system !== undefined
					const menu = Option.getOrUndefined(
						Option.flatMap(Option.fromUndefinedOr(duo), state => {
							if (state.display === 'ordinary' || settings?.duoMenu === undefined) return Option.none()
							return Option.some({id: settings.duoMenu, state})
						})
					)
					const secondary = Option.match(Option.fromUndefinedOr(options.detail), {
						onNone: Function.constUndefined,
						onSome: panel => {
							if (!parts.showSidebar) return undefined
							const listBar = Boolean.match(parts.listHidden, {
								onFalse: Function.constUndefined,
								onTrue: () => options.list.toolbar
							})
							const toolbar = splitToolbar(
								listBar,
								pipe(
									Option.fromUndefinedOr(panel.toolbar),
									Option.map(detailBar => ({
										...detailBar,
										actions: pipe(
											detailBar.actions,
											Array.filter(
												action =>
													action.repeatsList !== true ||
													!Array.some(listBar?.actions ?? [], item => item.id === action.id)
											),
											Array.map(action => {
												if (action.id === menu?.id) return {...action, repeatsList: false}
												return action
											})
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
										system,
										Option.getOrUndefined(
											Option.map(Option.fromUndefinedOr(menu), entry => ({
												...entry,
												id: Boolean.match(listBar !== undefined, {
													onFalse: () => entry.id,
													onTrue: () => `detail:${entry.id}`
												})
											}))
										)
									),
									detail(panel, update.ready, memory),
									arranged && UpdateBar(h, {foot: 0, start: 0}, scheme, update, system)
								)
						}
					})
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
						{
							notice: stale => host(notice(stale)),
							skeleton: () =>
								host(
									DelayModel(h, {
										key: 'list-skeleton',
										view: delay =>
											h.view.children(
												delay.elapsed &&
													h.view.style({paddingVertical: 10}).children(
														Card(
															h,
															// Eight neutral rows shaped like real ones, after 300 ms of loading.
															Array.map(skeletonRows, (bone, index) =>
																h.view
																	.key(`${index}`)
																	.style({...styles.row, opacity: bone.opacity})
																	.children(
																		h.view.style({
																			...styles.bone,
																			borderRadius: 9,
																			flexShrink: 0,
																			height: 36,
																			width: 36
																		}),
																		h.view
																			.style({
																				...styles.rowBody,
																				borderTopColor: palettes[scheme].rule,
																				borderTopWidth: 0.5
																			})
																			.children(
																				h.view
																					.style({...styles.lead, gap: 6})
																					.children(
																						Bone(h, `${bone.title}%`, 13, scheme),
																						Bone(h, `${bone.line}%`, 10, scheme)
																					),
																				Bone(h, 52, 12, scheme)
																			)
																	)
															),
															scheme
														)
													)
											)
									})
								)
						},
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

					// The rows keep clear of the bar and of the capsule while it shows over them, not when it floats over the detail beside them.
					const clearance = Boolean.match(update.ready && !parts.showSidebar, {
						onFalse: Function.constant(0),
						onTrue: Function.constant(CAPSULE_CLEARANCE)
					})
					const rowView = Option.match(Option.fromUndefinedOr(listSystem), {
						onNone: () =>
							retainedScroll('rows', rowsMemory, settings?.refresh?.list)
								.style(styles.pane)
								.contentContainerStyle({...styles.rows, flexGrow: 1, paddingBottom: foot + clearance})
								// `automatic` insets a list only while its rows overflow it.
								.prop('contentInsetAdjustmentBehavior', 'always')
								.children(pullRefresh(h, settings?.refresh?.list), title, search, options.list.top, ...children),
						onSome: hostSystem => {
							const bottom = Boolean.match(bar !== undefined, {onFalse: Function.constant(0), onTrue: () => foot})
							return systemList(
								h,
								hostSystem,
								h.view.children(title, search, options.list.top),
								children,
								bottom + clearance
							)
						}
					})
					const style = Boolean.match(split, {
						onFalse: () => listStyle(parts, scheme),
						onTrue: () => ({
							...styles.pane,
							display: Boolean.match(parts.listHidden, {
								onFalse: Function.constant('flex' as const),
								onTrue: Function.constant('none' as const)
							})
						})
					})
					const listToolbarVisible = parts.showSidebar && !parts.listHidden
					const rows = h.view.style(style).children(
						listToolbarVisible &&
							PaneToolbar(h, scheme, options.list.toolbar, {label: parts.listAction, press: parts.toggleList}, system),
						rowView,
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

					function body() {
						if (!split) {
							const board = listArea<M>(scheme, parts.showSidebar).children(
								h.view.style(styles.panes).children(rows, secondary)
							)
							if (settings?.avoidHinge === true && hasDuo) {
								return DuoBoard(h, system, duo, board)
							}
							return board
						}
						return Arrangement(h, system, {
							primary: listArea<M>(scheme, true).children(rows),
							secondary: listArea<M>(scheme, true).children(secondary)
						})
					}

					// Keep UIKit on the same screen when the device unfolds.
					const showsDetail = arranged && detailLayout.opened

					return frame.layout(h.view.style(styles.frame), 'layout').children(
						Stack<M>()
							.style(styles.frame)
							.prop('nativeContainerBackgroundColor', canvas)
							.children(
								screen<M>('list', canvas).children(
									!showsDetail && body(),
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
								Boolean.match(showsDetail, {
									onFalse: () => {
										if (parts.wide || !parts.detailVisible || options.detail === undefined) {
											return undefined
										}
										const chooser = Option.map(Option.fromUndefinedOr(options.detail.toolbar), detailBar => ({
											...detailBar,
											actions: Array.filter(detailBar.actions, action => action.id === menu?.id)
										}))
										const navigationBar = Option.map(Option.fromUndefinedOr(options.detail.toolbar), detailBar => ({
											...detailBar,
											actions: Array.filter(detailBar.actions, action => action.id !== menu?.id)
										}))
										return options.selection.back(screen<M>('detail', canvas), 'dismissed').children(
											listArea<M>(
												scheme,
												Option.exists(chooser, detailBar => Array.isReadonlyArrayNonEmpty(detailBar.actions))
											).children(
												PaneToolbar(h, scheme, Option.getOrUndefined(chooser), undefined, system, menu),
												detail(options.detail, update.ready, memory)
											),
											header<M>(
												true,
												Option.getOrUndefined(navigationBar),
												false,
												Boolean.match(system !== undefined, {
													onFalse: Function.constUndefined,
													onTrue: () => ({title: ''})
												})
											)
										)
									},
									onTrue: () =>
										screen<M>('detail', canvas).prop('gestureEnabled', false).children(body(), header<M>(false))
								}),
								!alert &&
									options.sheet !== undefined &&
									Sheet(h, options.sheet, scheme, system, settings?.sheetKeyboardInsets)
							),
						alert && systemConfirmation<M, R>(system, options.sheet),
						hasDuo && Hinge<M>(system, duo),
						!arranged &&
							UpdateBar(
								h,
								{
									foot: Boolean.match(bar !== undefined && !parts.showSidebar && !detailLayout.opened, {
										onFalse: Function.constant(0),
										onTrue: Function.constant(76)
									}),
									start: Boolean.match(listToolbarVisible, {
										onFalse: Function.constant(0),
										onTrue: () => parts.splitWidth
									})
								},
								scheme,
								update,
								system
							)
					)
				}
			})
		}
		if (duo === undefined || settings?.scrollRows !== true) return panes()
		return DetailScroll(h, {key: 'list-scroll', props: {id: 'rows'}, view: panes})
	}

	return UpdateModel(h, {
		key: 'update',
		view: update => {
			function layout(memory?: DetailScrollParts) {
				if (settings?.duo !== true || system === undefined) return workspace(update, memory)
				return DuoDisplay(h, {key: 'duo', view: duo => workspace(update, memory, duo)})
			}
			if (settings?.rememberDetailScroll !== true) return layout()
			return DetailScroll(h, {key: 'detail-scroll', props: {id: detailLayout.props.id}, view: layout})
		}
	})
}
