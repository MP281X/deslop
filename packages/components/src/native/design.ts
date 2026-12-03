import 'react-native/Libraries/Core/setUpTimers'

import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, Schema} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Component, UiSchema} from 'effect/ui'

import {DetailScroll} from './detail-scroll.ts'
import {DuoBoard, DuoDisplay, Hinge} from './duo.ts'
import {defaultSystem, glassUpdate, hosted, systemConfirmation} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {noteSplit, placedToolbar, systemSheet} from './navigation.ts'
import {systemText} from './recycled.ts'
import {refreshing} from './refresh.ts'
import type {PullRefresh} from './refresh.ts'
import {NativeField} from './search-binding.ts'
import {UpdateModel} from './update.ts'

import {ListModel, detailState, paneChildren, readChildren, splitToolbar} from '#src/shared/model.ts'
import type {Absent, LayoutOptions, PaneLeaf, SheetOptions, Stale} from '#src/shared/model.ts'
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

function overlay<M, R>(h: Native.H<M>, ui: ExpoUi, sheet?: SheetOptions<Native.NoTextInput<M, R>>, accent?: string) {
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
								const rows = readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
									options.list.state,
									() => {
										const content = options.list.rows?.(frame.activeId, frame.wide, frame.listRoomy)
										if (content === undefined) return undefined
										return Array.map(paneChildren(content), child =>
											Boolean.match(raw, {onFalse: () => slot(child), onTrue: () => child})
										)
									},
									read,
									Array.map(paneChildren(options.list.empty), slot)
								)

								const sidebar = refreshing<M, R>(h, settings?.refresh?.list, bind => {
									const modifiers = Boolean.match(search === undefined, {
										onFalse: () => field.modifiers(options.list.title, prompt),
										onTrue: () => [
											{$type: 'navigationTitle', title: options.list.title},
											{$type: 'listStyle', style: 'plain'}
										]
									})
									const base = ui
										.List<M>()
										.prop('selection', Array.fromOption(Option.fromUndefinedOr(frame.activeId ?? selection.id)))
										.prop('modifiers', [
											...modifiers,
											...Boolean.match(bind !== undefined, {
												onFalse: Array.empty,
												onTrue: () => [{$type: 'refreshable'}]
											})
										])
									const searched = Option.match(Option.fromUndefinedOr(onSearch), {
										onNone: () => base,
										onSome: input => field.bind(input(base, 'searchInput'), search?.value ?? '')
									})
									return Option.match(Option.fromUndefinedOr(bind), {
										onNone: () => searched,
										onSome: part => part(searched)
									}).children(
										options.list.leading !== undefined && slot(options.list.leading),
										options.list.top !== undefined && slot(options.list.top),
										rows,
										options.list.bottom !== undefined && slot(options.list.bottom)
									)
								})

								const secondary = refreshing<M, R>(h, settings?.refresh?.detail, bind => {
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
											...Array.map(Array.fromNullishOr(settings?.handoff), item => ({$type: 'handoffItem', ...item}))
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
													() => Array.map(paneChildren(panel.content), slot),
													read
												)
										)
									)
								})
								if (!props.hasDetail && props.id === undefined) {
									const board = ui
										.Host<M>()
										.prop('colorScheme', scheme)
										.prop('seedColor', settings?.accent)
										.style({flex: 1})
										.children(
											ui.Navigation<M>().children(placedToolbar(ui, sidebar, options.list.toolbar, 'topBarTrailing'))
										)
									if (settings?.avoidHinge !== true) return board
									return DuoDisplay(h, {
										key: 'board',
										view: duo => h.view.style({flex: 1}).children(Hinge<M>(ui, duo), DuoBoard(h, ui, duo, board))
									})
								}
								return noteSplit(h, ui, selection, sidebar, secondary, {
									accent: settings?.accent,
									chooser: settings?.duoMenu,
									detail: splitToolbar(undefined, panel?.toolbar, !frame.showSidebar),
									list: options.list.toolbar
								})
							}
						}),
						overlay(h, ui, options.sheet, settings?.accent),
						updateBar(h, ui)
					)
			})
	})
}
