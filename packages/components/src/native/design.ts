import 'react-native/Libraries/Core/setUpTimers'

import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, Schema, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Component, UiSchema} from 'effect/ui'

import {DetailScroll} from './detail-scroll.ts'
import {DuoBoard, DuoDisplay, Hinge} from './duo.ts'
import {defaultSystem, glassUpdate, hosted, systemConfirmation} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {noteSplit, placedToolbar, systemSheet} from './navigation.ts'
import {Rail} from './rail.ts'
import type {RailOptions} from './rail.ts'
import {systemText} from './recycled.ts'
import {refreshing} from './refresh.ts'
import type {PullRefresh} from './refresh.ts'
import {NativeField} from './search-binding.ts'
import {UpdateModel} from './update.ts'

import {ListModel, detailState, paneChildren, readChildren, splitToolbar} from '#src/shared/model.ts'
import type {
	Absent,
	LayoutOptions,
	ListOptions,
	PaneLeaf,
	SheetOptions,
	Stale,
	ToolbarOptions
} from '#src/shared/model.ts'
import type {SearchableListOptions} from '#src/shared/search.ts'
import type {Scheme} from '#src/shared/styles.ts'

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

// What an open sheet or confirmation presents over a screen that has no list beside it.
export function overlay<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	sheet?: SheetOptions<Native.NoTextInput<M, R>>,
	accent?: string
) {
	return h.view.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1}).children(
		systemConfirmation(ui, sheet),
		sheet !== undefined &&
			sheet.open &&
			sheet.confirmation === undefined &&
			ui
				.Host<M>()
				.prop('seedColor', accent)
				.style({height: 1, width: 1})
				.children(
					systemSheet(
						ui,
						sheet,
						Array.map([...paneChildren(sheet.body), ...paneChildren(sheet.actions)], child => hosted(h, ui, child))
					)
				)
	)
}

export function updateBar<M>(h: Native.H<M>, ui: ExpoUi) {
	return UpdateModel(h, {
		key: 'update',
		view: update =>
			h.view
				.style({bottom: 12, left: 0, position: 'absolute', right: 0})
				.prop('pointerEvents', 'box-none')
				.children(update.ready && glassUpdate<M>(ui, update.restart))
	})
}

export function Layout<M, R>(
	h: Native.H<M>,
	options: LayoutOptions<Native.NoTextInput<M, R>> & {content: Native.NoTextInput<M, R>; portfolio?: boolean},
	scheme: Scheme,
	accent?: string
) {
	const ui = defaultSystem(expoUiPackage)
	return h.view.style({flex: 1}).children(
		ui
			.Host<M>()
			.prop('seedColor', accent)
			.style({flex: 1})
			.prop(
				'colorScheme',
				Boolean.match(options.portfolio === true, {onFalse: () => scheme, onTrue: Function.constant('dark')})
			)
			.children(
				ui
					.Navigation<M>()
					.children(
						placedToolbar(
							ui,
							ui.RNHost<M>().children(h.view.style({flex: 1}).prop('collapsable', false).children(options.content)),
							options.toolbar,
							'topBarTrailing'
						)
					)
			),
		overlay(h, ui, options.sheet, accent),
		updateBar(h, ui)
	)
}

export function ListDetail<M, R>(
	h: Native.H<M>,
	options: SearchableListOptions<Native.NoTextInput<M, R>>,
	scheme: Scheme,
	source?: ExpoUi,
	settings?: {
		accent?: string
		duo?: boolean
		duoArtwork?: string
		duoDetailContent?: NonNullable<ListOptions<Native.NoTextInput<M, R>>['detail']>['content']
		duoListContent?: {
			rows?: ListOptions<Native.NoTextInput<M, R>>['list']['rows']
			top?: ListOptions<Native.NoTextInput<M, R>>['list']['top']
		}
		duoListEmpty?: Native.NoTextInput<M, R>
		duoListFooter?: Native.NoTextInput<M, R>
		// The app's rail on the list and, when the Duo is open, beside the detail: its icon is the way back to the home.
		duoRail?: RailOptions
		duoToolbar?: ToolbarOptions
		duoWholeListEmpty?: Native.NoTextInput<M, R>
		avoidHinge?: boolean
		duoMenu?: string
		hideInitialPlaceholder?: boolean
		handoff?: {title: string; url: string}
		rememberDetailScroll?: boolean
		refresh?: {list: PullRefresh; detail: PullRefresh}
		reveal?: {key: string; y: number} | Absent
		scrollRows?: boolean
		sheetKeyboardInsets?: boolean
	}
) {
	const ui = source ?? defaultSystem(expoUiPackage)
	const selection = options.selection
	const props = detailState(options).props
	const search = options.search ?? options.list.search
	const onSearch = search?.input
	const prompt = options.search?.label ?? options.list.search?.placeholder ?? ''

	function slot(child: Native.NoTextInput<M, R>) {
		return hosted(h, ui, child)
	}
	return DetailScroll(h, {
		key: 'reading-place',
		view: memory =>
			ListModel(h, {
				props,
				view: frame =>
					frame.layout(h.view.style({flex: 1}), 'layout').children(
						NativeField(h, {
							key: 'query',
							view: field => {
								const raw = source !== undefined && settings?.scrollRows !== true
								const panel = options.detail
								const read = {
									notice: (stale: Stale) =>
										ui
											.Unavailable<M>()
											.prop('title', stale.text)
											.prop('systemImage', 'exclamationmark.circle')
											.children(
												ui
													.Slot<M>()
													.prop('name', 'actions')
													.children(stale.retry(ui.Button<M>().prop('label', 'Retry'), 'buttonPress'))
											),
									skeleton: () => settings?.hideInitialPlaceholder !== true && ui.Progress<M>()
								}
								function sidebar(openDirectory: boolean) {
									if (openDirectory && options.list.state.state === 'ready' && settings?.duoListEmpty !== undefined) {
										return settings.duoListEmpty
									}
									const drawing = Boolean.match(openDirectory, {
										onFalse: () => options.list,
										onTrue: () => settings?.duoListContent ?? options.list
									})
									const footer = Boolean.match(openDirectory, {
										onFalse: Function.constUndefined,
										onTrue: () => settings?.duoListFooter
									})
									const content = readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
										options.list.state,
										() => {
											const children = drawing.rows?.(frame.activeId, frame.wide, frame.listRoomy)
											if (children === undefined) return undefined
											return Array.map(paneChildren(children), child =>
												Boolean.match(raw, {onFalse: () => slot(child), onTrue: () => child})
											)
										},
										read,
										Array.map(paneChildren(options.list.empty), slot)
									)
									return refreshing<M, R>(h, settings?.refresh?.list, bind => {
										const modifiers = Boolean.match(search === undefined, {
											onFalse: () => field.modifiers(options.list.title, prompt, openDirectory, search?.value),
											onTrue: () => [
												...Boolean.match(openDirectory, {
													onFalse: () => [{$type: 'navigationTitle', title: options.list.title}],
													onTrue: Array.empty
												}),
												{$type: 'listStyle', style: 'plain'}
											]
										})
										const list = ui
											.List<M>()
											.prop('selection', Array.fromOption(Option.fromUndefinedOr(frame.activeId ?? selection.id)))
											.prop('modifiers', [
												...Boolean.match(footer === undefined, {onFalse: Array.empty, onTrue: () => modifiers}),
												...Boolean.match(bind !== undefined, {
													onFalse: Array.empty,
													onTrue: () => [{$type: 'refreshable'}]
												})
											])
										const base = Boolean.match(footer === undefined, {
											onFalse: () => ui.Column<M>().prop('spacing', 0).prop('modifiers', modifiers),
											onTrue: () => list
										})
										const searched = Option.match(Option.fromUndefinedOr(onSearch), {
											onNone: () => base,
											onSome: input => field.bind(input(base, 'searchInput'), search?.value ?? '')
										})
										function listRows(target: typeof base) {
											return Option.match(Option.fromUndefinedOr(bind), {
												onNone: () => target,
												onSome: part => part(target)
											}).children(
												options.list.leading !== undefined && slot(options.list.leading),
												drawing.top !== undefined && slot(drawing.top),
												content,
												options.list.bottom !== undefined && slot(options.list.bottom)
											)
										}
										if (footer === undefined) return listRows(searched)
										return searched.children(listRows(list), slot(footer))
									})
								}

								const listOnly = !props.hasDetail && props.id === undefined
								if (listOnly && settings?.duoArtwork === undefined) {
									const board = ui
										.Host<M>()
										.prop('colorScheme', scheme)
										.prop('seedColor', settings?.accent)
										.style({flex: 1})
										.children(
											ui
												.Navigation<M>()
												.children(
													placedToolbar(
														ui,
														Option.match(Option.fromUndefinedOr(settings?.duoRail), {
															onNone: () => sidebar(false),
															onSome: rail => Rail<M, R>(ui, rail, sidebar(false))
														}),
														options.list.toolbar,
														'topBarTrailing'
													)
												)
										)
									if (settings?.avoidHinge !== true) return board
									return DuoDisplay(h, {
										key: 'board',
										view: duo => h.view.style({flex: 1}).children(Hinge<M>(ui, duo), DuoBoard(h, ui, duo, board))
									})
								}
								const wholeListEmpty = pipe(
									Option.fromUndefinedOr(settings?.duoWholeListEmpty),
									Option.filter(
										() =>
											listOnly &&
											props.defaultId === undefined &&
											search === undefined &&
											options.list.state.state === 'ready' &&
											options.list.rows === undefined &&
											settings?.duoListContent?.rows === undefined
									),
									Option.map(slot),
									Option.getOrUndefined
								)
								return noteSplit<M, R>(
									h,
									ui,
									selection,
									sidebar,
									(openDirectory: boolean) =>
										refreshing<M, R>(h, settings?.refresh?.detail, bind => {
											const id = props.id ?? props.defaultId ?? 'detail'
											const scroll = ui
												.Scroll<M>()
												.key(settings?.reveal?.key ?? id)
												.prop('modifiers', [
													...Option.match(Option.fromUndefinedOr(settings?.reveal), {
														onNone: () =>
															Boolean.match(settings?.rememberDetailScroll === true, {
																onFalse: Array.empty,
																onTrue: () => memory.modifiers(id)
															}),
														onSome: target => [{$type: 'readingOffset', y: target.y}]
													}),
													...Boolean.match(bind !== undefined, {
														onFalse: Array.empty,
														onTrue: () => [{$type: 'refreshable'}]
													})
												])
											const base = Boolean.match(settings?.rememberDetailScroll === true, {
												onFalse: () => scroll,
												onTrue: () => memory.watch(scroll, id)
											})
											const column = ui
												.Column<M>()
												.prop('alignment', 'leading')
												.prop('spacing', 12)
												.prop('modifiers', [
													{$type: 'padding', all: 16},
													...Array.map(Array.fromNullishOr(settings?.handoff), item => ({
														$type: 'handoffItem',
														...item
													}))
												])
											return Option.match(Option.fromUndefinedOr(bind), {
												onNone: () => base,
												onSome: part => part(base)
											}).children(
												column.children(
													panel?.heading?.leading !== undefined && slot(panel.heading.leading),
													panel?.heading !== undefined && systemText<M>(ui, panel.heading.title, 'title'),
													panel?.heading?.subtitle !== undefined &&
														systemText<M>(ui, panel.heading.subtitle, 'subheadline'),
													panel !== undefined &&
														readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
															panel.state,
															() =>
																Boolean.match(openDirectory, {
																	onFalse: () => Array.map(paneChildren(panel.content), slot),
																	onTrue: () =>
																		Array.map(paneChildren(settings?.duoDetailContent ?? panel.content), slot)
																}),
															read
														)
												)
											)
										}),
									{
										accent: settings?.accent,
										chooser: settings?.duoMenu,
										detail: splitToolbar(undefined, panel?.toolbar, !frame.showSidebar),
										detailTitle: panel?.heading?.title,
										duoArtwork: settings?.duoArtwork,
										duoToolbar: settings?.duoToolbar,
										list: options.list.toolbar,
										listOnly,
										rail: settings?.duoRail,
										wholeListEmpty
									}
								)
							}
						}),
						overlay(h, ui, options.sheet, settings?.accent),
						updateBar(h, ui)
					)
			})
	})
}
