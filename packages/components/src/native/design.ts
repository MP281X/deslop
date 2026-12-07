// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its timers itself.
import 'react-native/Libraries/Core/setUpTimers'

import type {Native} from '@effect/ui-native'

import {Array, Function, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {DetailScroll} from './detail-scroll.ts'
import {DuoBoard, DuoDisplay, Hinge} from './duo.ts'
import {GLASS, defaultSystem, hosted, isSwiftUI, systemConfirmation} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {placedToolbar, signOutOf, systemSheet, unavailable, withProfile, withoutAccount} from './navigation.ts'
import {noteSplit} from './note-split.ts'
import {Rail} from './rail.ts'
import type {RailOptions} from './rail.ts'
import {systemText} from './recycled.ts'
import {refreshing} from './refresh.ts'
import type {PullRefresh} from './refresh.ts'
import {NativeField} from './search-binding.ts'
import {UpdateModel} from './update.ts'

import {detailState, paneChildren, readChildren, splitToolbar} from '#src/shared/model.ts'
import type {LayoutOptions, ListOptions, PaneLeaf, SheetOptions, Stale, ToolbarOptions} from '#src/shared/model.ts'
import {ListModel} from '#src/shared/panes.ts'
import type {SearchableListOptions} from '#src/shared/search.ts'
import type {Scheme} from '#src/shared/styles.ts'

// What an open sheet or confirmation presents over a screen that has no list beside it.
export function overlay<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	options: {readonly accent?: string | undefined; readonly sheet?: SheetOptions<Native.NoTextInput<M, R>> | undefined}
) {
	const sheet = Option.fromUndefinedOr(options.sheet)
	return h.view.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1}).children(
		systemConfirmation(ui, sheet),
		pipe(
			sheet,
			Option.filter(open => open.open && open.confirmation === undefined),
			Option.map(open =>
				ui
					.Host<M>()
					.prop('seedColor', options.accent)
					.style({height: 1, width: 1})
					.children(
						systemSheet(
							ui,
							open,
							Array.map(
								[...paneChildren(Option.some(open.body)), ...paneChildren(Option.fromUndefinedOr(open.actions))],
								child => hosted(h, ui, child)
							)
						)
					)
			),
			Option.getOrUndefined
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
				.children(
					update.ready &&
						ui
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
										update.restart(
											ui
												.Button<M>()
												.prop('label', 'Restart')
												.prop('modifiers', [{$type: 'buttonStyle', style: 'bordered'}]),
											'buttonPress'
										)
									)
							)
				)
	})
}

export function Layout<M, R>(
	h: Native.H<M>,
	options: LayoutOptions<Native.NoTextInput<M, R>> & {
		accent?: string | undefined
		content: Native.NoTextInput<M, R>
		portfolio?: boolean
	},
	scheme: Scheme
) {
	const ui = defaultSystem(expoUiPackage)
	return h.view.style({flex: 1}).children(
		ui
			.Host<M>()
			.prop('seedColor', options.accent)
			.style({flex: 1})
			.prop('colorScheme', options.portfolio === true ? 'dark' : scheme)
			.children(
				ui.Navigation<M>().children(
					placedToolbar(
						ui,
						// A SwiftUI message, such as a sign-in or a failure, fills the screen and centres itself.
						isSwiftUI(options.content)
							? hosted(h, ui, options.content)
							: ui.RNHost<M>().children(h.view.style({flex: 1}).prop('collapsable', false).children(options.content)),
						{toolbar: Option.fromUndefinedOr(options.toolbar)}
					)
				)
			),
		overlay(h, ui, {accent: options.accent, sheet: options.sheet}),
		updateBar(h, ui)
	)
}

export type DuoListContentOptions<M, R> = {
	rows?: ListOptions<Native.NoTextInput<M, R>>['list']['rows']
	top?: ListOptions<Native.NoTextInput<M, R>>['list']['top']
}

export function ListDetail<M, R>(
	h: Native.H<M>,
	options: SearchableListOptions<Native.NoTextInput<M, R>>,
	scheme: Scheme,
	settings: {
		accent?: string
		avoidHinge?: boolean
		duo?: boolean
		duoArtwork?: string
		duoDetailContent?: NonNullable<ListOptions<Native.NoTextInput<M, R>>['detail']>['content']
		duoListContent?: DuoListContentOptions<M, R>
		duoListEmpty?: Native.NoTextInput<M, R>
		duoListFooter?: Native.NoTextInput<M, R>
		duoMenu?: string
		// The app's rail on the list and, when the Duo is open, beside the detail: its icon is the way back to the home.
		duoRail?: RailOptions
		duoToolbar?: ToolbarOptions
		duoWholeListEmpty?: Native.NoTextInput<M, R>
		hideInitialPlaceholder?: boolean
		refresh?: {detail: PullRefresh; list: PullRefresh}
		rememberDetailScroll?: boolean
		reveal?: {key: string; y: number} | undefined
		scrollRows?: boolean
		sheetKeyboardInsets?: boolean
		// The app's own system, whose rows arrive already hosted.
		source?: ExpoUi | undefined
	}
) {
	const ui = settings.source ?? defaultSystem(expoUiPackage)
	const selection = options.selection
	const props = detailState(options).props
	const search = options.search ?? options.list.search
	const onSearch = search?.input
	const prompt = options.search?.label ?? options.list.search?.placeholder ?? ''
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
								const raw = settings.source !== undefined && settings.scrollRows !== true
								const panel = options.detail
								const read = {
									// A read with nothing to show is Apple's empty-state view with Retry, as every failed pane is.
									failed: (failed: Stale) =>
										unavailable<M>(
											ui,
											failed.text,
											Option.some({label: 'Retry', press: failed.retry}),
											'exclamationmark.triangle'
										),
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
									skeleton: () => settings.hideInitialPlaceholder !== true && ui.Progress<M>()
								}
								function sidebar(pane: {openDirectory: boolean}) {
									if (
										pane.openDirectory &&
										options.list.state.state === 'ready' &&
										settings.duoListEmpty !== undefined
									) {
										return settings.duoListEmpty
									}
									const drawing = pane.openDirectory ? (settings.duoListContent ?? options.list) : options.list
									const footer = pane.openDirectory ? settings.duoListFooter : undefined
									const content = readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
										options.list.state,
										() =>
											Option.map(Option.fromUndefinedOr(drawing.rows), rows =>
												Array.map(paneChildren(Option.some(rows(frame.activeId, frame.wide, frame.listRoomy))), child =>
													raw ? child : hosted(h, ui, child)
												)
											),
										read,
										Option.some(
											Array.map(paneChildren(Option.fromUndefinedOr(options.list.empty)), child => hosted(h, ui, child))
										)
									)
									return refreshing(h, Option.fromUndefinedOr(settings.refresh?.list), bind => {
										const title = pane.openDirectory
											? Array.empty()
											: [{$type: 'navigationTitle', title: options.list.title}]
										const modifiers =
											search === undefined
												? [...title, {$type: 'listStyle', style: 'plain'}]
												: field.modifiers(options.list.title, prompt, pane.openDirectory, search.value)
										const list = ui
											.List<M>()
											.prop('selection', Array.fromOption(Option.orElse(frame.activeId, () => selection.id)))
											.prop('modifiers', [
												...(footer === undefined ? modifiers : Array.empty()),
												...(Option.isNone(bind) ? Array.empty() : [{$type: 'refreshable'}])
											])
										const base =
											footer === undefined ? list : ui.Column<M>().prop('spacing', 0).prop('modifiers', modifiers)
										const searched = Option.match(Option.fromUndefinedOr(onSearch), {
											onNone: () => base,
											onSome: input => field.bind(input(base, 'searchInput'), search?.value ?? '')
										})
										function listRows(target: typeof base) {
											return Option.match(bind, {onNone: () => target, onSome: part => part(target)}).children(
												options.list.leading !== undefined && hosted(h, ui, options.list.leading),
												drawing.top !== undefined && hosted(h, ui, drawing.top),
												content,
												options.list.bottom !== undefined && hosted(h, ui, options.list.bottom)
											)
										}
										if (footer === undefined) return listRows(searched)
										return searched.children(listRows(list), hosted(h, ui, footer))
									})
								}

								const listOnly = !props.hasDetail && Option.isNone(props.id)
								if (listOnly && settings.duoArtwork === undefined) {
									function board(profile: Native.NoTextInput<M, R>) {
										return ui
											.Host<M>()
											.prop('colorScheme', scheme)
											.prop('seedColor', settings.accent)
											.style({flex: 1})
											.children(
												ui
													.Navigation<M>()
													.children(
														placedToolbar(
															ui,
															Option.match(Option.fromUndefinedOr(settings.duoRail), {
																onNone: () => sidebar({openDirectory: false}),
																onSome: rail => Rail<M, R>(ui, rail, sidebar({openDirectory: false}))
															}),
															{profile, toolbar: withoutAccount(Option.fromUndefinedOr(options.list.toolbar))}
														)
													)
											)
									}
									return withProfile<M, R>(h, ui, signOutOf(Option.fromUndefinedOr(options.list.toolbar)), profile => {
										if (settings.avoidHinge !== true) return board(profile)
										return DuoDisplay(h, {
											key: 'board',
											view: duo =>
												h.view.style({flex: 1}).children(Hinge<M>(ui, duo), DuoBoard(h, ui, duo, board(profile)))
										})
									})
								}
								const wholeListEmpty = pipe(
									Option.fromUndefinedOr(settings.duoWholeListEmpty),
									Option.filter(
										() =>
											listOnly &&
											Option.isNone(props.defaultId) &&
											search === undefined &&
											options.list.state.state === 'ready' &&
											options.list.rows === undefined &&
											settings.duoListContent?.rows === undefined
									),
									Option.map(child => hosted(h, ui, child)),
									Option.getOrUndefined
								)
								return noteSplit<M, R>(
									h,
									ui,
									selection,
									sidebar,
									pane => {
										const content = pane.openDirectory ? (settings.duoDetailContent ?? panel?.content) : panel?.content
										const children = Array.map(paneChildren(Option.fromUndefinedOr(content)), child =>
											hosted(h, ui, child)
										)
										return refreshing(h, Option.fromUndefinedOr(settings.refresh?.detail), bind => {
											const id = pipe(
												props.id,
												Option.orElse(() => props.defaultId),
												Option.getOrElse(Function.constant('detail'))
											)
											const scroll = ui
												.Scroll<M>()
												.key(settings.reveal?.key ?? id)
												.prop('modifiers', [
													...Option.match(Option.fromUndefinedOr(settings.reveal), {
														onNone: () =>
															settings.rememberDetailScroll === true ? memory.modifiers(id) : Array.empty(),
														onSome: target => [{$type: 'readingOffset', y: target.y}]
													}),
													...(Option.isNone(bind) ? Array.empty() : [{$type: 'refreshable'}])
												])
											const base = settings.rememberDetailScroll === true ? memory.watch(scroll, id, false) : scroll
											const column = ui
												.Column<M>()
												.prop('alignment', 'leading')
												.prop('spacing', 12)
												.prop('modifiers', [{$type: 'padding', all: 16}])
											return Option.match(bind, {onNone: () => base, onSome: part => part(base)}).children(
												column.children(
													panel?.heading?.leading !== undefined && hosted(h, ui, panel.heading.leading),
													panel?.heading !== undefined && systemText<M>(ui, panel.heading.title, 'title'),
													panel?.heading?.subtitle !== undefined &&
														systemText<M>(ui, panel.heading.subtitle, 'subheadline'),
													panel !== undefined &&
														readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
															panel.state,
															() => Option.some(children),
															read,
															Option.none()
														)
												)
											)
										})
									},
									{
										accent: settings.accent,
										chooser: settings.duoMenu,
										detail: Option.getOrUndefined(
											splitToolbar(Option.none(), Option.fromUndefinedOr(panel?.toolbar), {hidden: !frame.showSidebar})
										),
										detailTitle: panel?.heading?.title,
										duoArtwork: settings.duoArtwork,
										duoToolbar: settings.duoToolbar,
										list: options.list.toolbar,
										listOnly,
										rail: settings.duoRail,
										wholeListEmpty
									}
								)
							}
						}),
						overlay(h, ui, {accent: settings.accent, sheet: options.sheet}),
						updateBar(h, ui)
					)
			})
	})
}
