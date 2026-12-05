import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Match, Number, Option, Predicate, Schema, pipe} from 'effect'

import type {View} from 'effect/ui'
import {PlatformColor} from 'react-native'

import {DuoDisplay, Hinge} from './duo.ts'
import type {DuoDisplayParts} from './duo.ts'
import {glassToolbar, neutralTint, toolbarControl} from './expo-ui.ts'
import type {ExpoUi, RetainedMenu} from './expo-ui.ts'
import {Rail} from './rail.ts'
import type {RailOptions} from './rail.ts'

import {splitToolbar} from '#src/shared/model.ts'
import type {Absent, Press, Selection, SheetOptions, ToolbarOptions} from '#src/shared/model.ts'

export function unavailable<M = never>(system: ExpoUi, text: string, label?: string, press?: Press) {
	return system
		.Unavailable<M>()
		.prop('title', text)
		.prop('systemImage', 'tray')
		.children(
			press !== undefined &&
				label !== undefined &&
				system
					.Slot<M>()
					.prop('name', 'actions')
					.children(press(system.Button<M>().prop('label', label), 'buttonPress'))
		)
}

type ToolbarChoiceEvent = typeof ToolbarChoiceEvent.Type
const ToolbarChoiceEvent = Schema.Struct({toolbarChoice: Schema.String})

export function placedToolbar<M, R = never>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	toolbar?: ToolbarOptions,
	placement = 'bottomBar',
	menu?: RetainedMenu,
	directory?: {
		artwork: string
		frequent: ToolbarOptions['actions']
		rail?: RailOptions | Absent
		sidebar?: DuoDisplayParts
	}
) {
	const detail = Option.match(Option.fromUndefinedOr(directory), {
		onNone: () => content,
		onSome: options =>
			Option.match(Option.fromUndefinedOr(options.rail), {
				onNone: () =>
					ui
						.Group<M>()
						.prop('modifiers', [{$type: 'duoArtwork', source: options.artwork}])
						.children(content),
				onSome: rail => Rail<M, R>(ui, rail, content)
			})
	})
	const items = Array.flatMap(toolbar?.actions ?? [], action => {
		if (action.nativeImage === undefined && action.nativeText === undefined) return []
		return [
			{
				disabled: action.disabled ?? false,
				id: action.id,
				image: action.nativeImage,
				label: action.label,
				selected: action.selected ?? false,
				text: action.nativeText
			}
		]
	})
	const base = pipe(
		Option.fromUndefinedOr(toolbar),
		Option.filter(() => !Array.isReadonlyArrayEmpty(items)),
		Option.match({
			onNone: () => detail,
			onSome: controls =>
				controls
					.choose(ui.Group<M>().prop('modifiers', [{$type: 'toolbarChoices', items}]), 'globalEvent', payload => {
						if (Schema.is(ToolbarChoiceEvent)(payload)) return payload.toolbarChoice
						return undefined
					})
					.children(detail)
		})
	)
	if (toolbar === undefined && directory === undefined) return base
	const sidebar = directory?.sidebar
	const sidebarLabel = Boolean.match(sidebar?.visibility === 'detailOnly', {
		onFalse: Function.constant('Hide Sidebar'),
		onTrue: Function.constant('Show Sidebar')
	})
	return ui.Toolbar<M>().children(
		base,
		ui
			.Slot<M>()
			.prop('name', 'content')
			.children(
				toolbar !== undefined &&
					pipe(
						toolbar.actions,
						Array.filter(action => action.nativeImage === undefined && action.nativeText === undefined),
						Array.map(action =>
							ui
								.Slot<M>()
								.key(action.id)
								.prop('name', 'item')
								.prop('extraProps', {
									placement,
									visibilityPriority: pipe(
										directory?.frequent ?? [],
										Array.some(item => item.id === action.id),
										Boolean.match({onFalse: Function.constUndefined, onTrue: Function.constant('high')})
									)
								})
								.children(toolbarControl<M>(ui, action, toolbar.choose, menu, directory !== undefined))
						)
					),
				sidebar !== undefined &&
					ui
						.Slot<M>()
						.key('directory-sidebar')
						.prop('name', 'item')
						.prop('extraProps', {placement, visibilityPriority: 'high'})
						.children(
							sidebar.toggleSidebar(
								ui
									.Button<M>()
									.prop('label', sidebarLabel)
									.prop('systemImage', 'sidebar.left')
									.prop('modifiers', [
										{$type: 'labelStyle', style: 'iconOnly'},
										{$type: 'accessibilityLabel', label: sidebarLabel},
										neutralTint
									])
							)
						)
			)
	)
}

export function noteSplit<M, R = never>(
	h: Native.H<M>,
	system: ExpoUi,
	selection: Selection,
	list: (openDirectory: boolean) => Native.NoTextInput<M, R>,
	detail: Native.NoTextInput<M, R> | ((openDirectory: boolean) => Native.NoTextInput<M, NoInfer<R>>),
	actions?: {
		accent?: string | Absent
		list?: ToolbarOptions | Absent
		detail?: ToolbarOptions | Absent
		chooser?: string | Absent
		duoArtwork?: string | Absent
		duoToolbar?: ToolbarOptions | Absent
		// The app's rail, on the list's screen and, when the Duo is open, on the detail's, in place of the artwork.
		rail?: RailOptions | Absent
		// The selected item's name, in the detail's navigation bar.
		detailTitle?: string | Absent
		listOnly?: boolean
		showDetail?: boolean
		wholeListEmpty?: Native.NoTextInput<M, NoInfer<R>> | Absent
	}
): View.Child<M, R> {
	const split = selection.back(
		system
			.Split<M>()
			.prop(
				'preferredCompactColumn',
				Boolean.match(selection.id === undefined && actions?.showDetail !== true, {
					onFalse: Function.constant('detail'),
					onTrue: Function.constant('sidebar')
				})
			)
			.prop('onPreferredCompactColumnChange', true),
		'back'
	)
	return DuoDisplay(h, {
		key: 'panes',
		view: pose => {
			const artwork = Option.filter(
				Option.fromUndefinedOr(actions?.duoArtwork),
				() => pose.display === 'inner' && !pose.halfOpen
			)
			const open = Option.isSome(artwork)
			// With a rail, the open Duo's rail has room for the icon, slider and the note's actions only: the list's go in the sidebar, as when half open.
			const railed = Boolean.and(open, Predicate.isNotUndefined(actions?.rail))
			const upright = Boolean.and(railed, pose.width < 800)
			const wholeEmpty = Option.all({artwork, content: Option.fromUndefinedOr(actions?.wholeListEmpty)})
			const listBody = Option.match(Option.fromUndefinedOr(actions?.rail), {
				onNone: () => list(open),
				onSome: rail =>
					Boolean.match(open, {onFalse: () => Rail<M, R>(system, rail, list(open)), onTrue: () => list(open)})
			})
			const chooser = Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(actions?.chooser), id => ({id, state: pose}))
			)
			const listToolbar = Boolean.match(actions?.showDetail === true, {
				onFalse: () => actions?.duoToolbar ?? actions?.list,
				onTrue: Function.constUndefined
			})
			const openList = Boolean.match(railed, {onFalse: Function.constant(listToolbar), onTrue: Function.constUndefined})
			// With a rail, the list's buttons yield to the icon and the slider in a short pose and fold into "More" first; the note's stay.
			const frequent = Boolean.match(actions?.showDetail === true, {
				onFalse: () =>
					Boolean.match(Predicate.isNotUndefined(actions?.rail), {
						onFalse: () => listToolbar?.actions ?? [],
						onTrue: () => []
					}),
				onTrue: () => actions?.detail?.actions ?? []
			})
			const drawn = pipe(
				Match.value(detail),
				Match.when(
					(draw: typeof detail): draw is (openDirectory: boolean) => Native.NoTextInput<M, R> =>
						Predicate.isFunction(draw),
					draw => draw(open)
				),
				Match.orElse(Function.identity<Native.NoTextInput<M, R>>)
			)
			const secondary = placedToolbar<M, R>(
				system,
				Option.match(Option.fromUndefinedOr(actions?.detailTitle), {
					onNone: () => drawn,
					onSome: title =>
						system
							.Group<M>()
							.prop('modifiers', [
								{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
								{$type: 'navigationTitle', title}
							])
							.children(drawn)
				}),
				Boolean.match(open, {
					onFalse: () => actions?.detail,
					onTrue: () => splitToolbar(openList, actions?.detail, pose.visibility === 'detailOnly')
				}),
				// Upright, the detail column is too narrow for the slider beside the note's buttons, so those go to its top bar.
				Boolean.match(upright, {onFalse: Function.constant('bottomBar'), onTrue: Function.constant('topBarTrailing')}),
				chooser,
				Option.getOrUndefined(
					Option.map(artwork, source => ({artwork: source, frequent, rail: actions?.rail, sidebar: pose}))
				)
			)
			const sidebar = placedToolbar<M, R>(
				system,
				system
					.Column<M>()
					.prop('spacing', 0)
					.prop('modifiers', [
						{$type: 'sidebarToggleHidden', hidden: open},
						...Boolean.match(open, {
							onFalse: Array.empty,
							onTrue: () => [{$type: 'background', style: {color: PlatformColor('systemBackground'), type: 'color'}}]
						})
					])
					.children(
						system
							.Stack<M>()
							.key('pane-actions')
							.prop('spacing', 0)
							.children(
								pose.display === 'inner' &&
									Boolean.or(!open, railed) &&
									actions?.list !== undefined &&
									system
										.Stack<M>()
										.prop('modifiers', [{$type: 'padding', top: 4, trailing: 12}])
										.children(system.Spacer<M>(), glassToolbar<M>(system, actions.list, undefined, chooser))
							),
						listBody
					),
				pipe(
					Option.fromUndefinedOr(actions?.list),
					Option.filter(() => !open),
					Option.map(controls => ({
						...controls,
						actions: Boolean.match(pose.display === 'inner', {onFalse: () => controls.actions, onTrue: Array.empty})
					})),
					Option.getOrUndefined
				),
				'topBarTrailing',
				chooser
			)
			return pose.size(h.view.style({flex: 1})).children(
				Hinge<M>(system, pose),
				system
					.Host<M>()
					.key('panes')
					.prop('seedColor', actions?.accent)
					.style({flex: 1})
					.children(
						Boolean.match((actions?.listOnly === true && !open) || Option.isSome(wholeEmpty), {
							onFalse: () =>
								Boolean.match(pose.halfOpen, {
									onFalse: () =>
										pose
											.columns(split)
											.prop('columnVisibility', pose.visibility)
											.prop('modifiers', [
												{
													$type: 'listColumn',
													width: Boolean.match(open, {
														onFalse: () => Number.max(270, Number.min(pose.width / 2, pose.width - 320)),
														onTrue: Function.constant(252)
													})
												},
												{$type: 'stackedColumns', stacked: pose.display === 'cover'},
												{$type: 'navigationSplitViewStyle', style: 'balanced'}
											])
											.children(
												system.Slot<M>().prop('name', 'sidebar').children(sidebar),
												system.Slot<M>().prop('name', 'detail').children(secondary)
											),
									onTrue: () =>
										system
											.Arrangement<M>()
											.prop('modifiers', [{$type: 'arrangementViewStyle', style: 'split'}])
											.children(
												system.Slot<M>().prop('name', 'primary').children(system.Navigation<M>().children(secondary)),
												system.Slot<M>().prop('name', 'secondary').children(system.Navigation<M>().children(sidebar))
											)
								}),
							onTrue: () =>
								system.Navigation<M>().children(
									Option.match(wholeEmpty, {
										onNone: () => placedToolbar<M, R>(system, listBody, actions?.list, 'topBarTrailing'),
										onSome: empty =>
											placedToolbar<M, R>(
												system,
												system
													.Column<M>()
													.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}])
													.children(empty.content),
												listToolbar,
												'bottomBar',
												chooser,
												{artwork: empty.artwork, frequent, rail: actions?.rail}
											)
									})
								)
						})
					)
			)
		}
	})
}

export function systemSheet<M, R = never>(
	ui: ExpoUi,
	sheet: SheetOptions<Native.NoTextInput<M, R>>,
	content: Native.NoTextInput<M, R>
) {
	if (!sheet.open) return undefined
	return sheet.dismiss(ui.Sheet<M>().key('sheet').prop('isPresented', true), 'dismiss').children(
		ui
			.Navigation<M>()
			.prop('modifiers', [
				{$type: 'presentationDetents', detents: [{fraction: sheet.height ?? 0.4}, 'large']},
				{$type: 'interactiveDismissDisabled', isDisabled: sheet.pending === true}
			])
			.children(
				placedToolbar(
					ui,
					ui
						.List<M>()
						.prop('modifiers', [
							{$type: 'listStyle', style: 'plain'},
							{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
							{$type: 'navigationTitle', title: sheet.label}
						])
						.children(content),
					sheet.toolbar,
					'topBarTrailing'
				)
			)
	)
}
