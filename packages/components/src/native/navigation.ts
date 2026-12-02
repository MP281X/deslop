import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Number, Option} from 'effect'

import type {View} from 'effect/ui'

import {DuoDisplay, Hinge} from './duo.ts'
import {glassToolbar, systemRow, toolbarControl} from './expo-ui.ts'
import type {ExpoUi, RetainedMenu} from './expo-ui.ts'

import type {
	Absent,
	Press,
	RowActions,
	RowData,
	RowOptions,
	Selection,
	SheetOptions,
	ToolbarOptions
} from '#src/shared/model.ts'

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

export function placedToolbar<M, R = never>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	toolbar?: ToolbarOptions,
	placement = 'bottomBar',
	menu?: RetainedMenu
) {
	if (toolbar === undefined) return content
	return ui.Toolbar<M>().children(
		content,
		ui
			.Slot<M>()
			.prop('name', 'content')
			.children(
				Array.map(toolbar.actions, action =>
					ui
						.Slot<M>()
						.key(action.id)
						.prop('name', 'item')
						.prop('extraProps', {placement})
						.children(toolbarControl<M>(ui, action, toolbar.choose, menu))
				)
			)
	)
}

export function filterPills<M = never, Tag extends string = string>(
	ui: ExpoUi,
	tags: readonly {tag: Tag; count: number}[],
	selected: Tag | Absent,
	filter: View.Part<string, [event: string, tag?: Tag]>
) {
	return Array.map([undefined, ...tags], entry =>
		filter(
			ui
				.Button<M>()
				.prop(
					'label',
					Option.match(Option.fromUndefinedOr(entry), {
						onNone: Function.constant('All'),
						onSome: item => `${item.tag}  ${item.count}`
					})
				)
				.prop('modifiers', [
					{
						$type: 'buttonStyle',
						style: Boolean.match(selected === entry?.tag, {
							onFalse: Function.constant('bordered'),
							onTrue: Function.constant('borderedProminent')
						})
					}
				]),
			'buttonPress',
			entry?.tag
		)
	)
}

export function noteRow<M>(
	h: Native.H<M>,
	ui: ExpoUi,
	row: RowData,
	selection: Selection,
	logo: RowOptions<Native.NoTextInput<M>>['logo'],
	image: Native.NoTextInput<M>,
	actions?: RowActions
) {
	function label(text: string, textStyle: string) {
		return ui
			.Text<M>()
			.prop('text', text)
			.prop('modifiers', [
				{$type: 'font', textStyle},
				{$type: 'lineLimit', limit: 2}
			])
	}
	const content = ui.Stack<M>().children(
		ui
			.Column<M>()
			.prop('alignment', 'leading')
			.children(
				row.overline !== undefined &&
					ui
						.Stack<M>()
						.children(
							Option.match(Option.fromUndefinedOr(logo), {
								onNone: () => ui.Image<M>().prop('systemName', 'doc.text'),
								onSome: uri => ui.sourceImage<M>(uri, [{$type: 'frame', height: 18, width: 18}], true)
							}),
							label(row.overline.text, 'subheadline'),
							ui.Spacer<M>(),
							row.overline.time !== undefined && label(row.overline.time, 'caption')
						),
				label(row.title, 'headline'),
				(row.problem !== undefined || row.line !== '') && label(row.problem?.reason ?? row.line, 'subheadline'),
				row.summary !== undefined && label(row.summary, 'body')
			),
		image
	)
	return systemRow(
		h,
		ui,
		content,
		{actions, active: selection.id === row.id, item: row, select: selection.select},
		true,
		undefined,
		undefined,
		row.title
	)
}

export function noteSplit<M, R = never>(
	h: Native.H<M>,
	system: ExpoUi,
	selection: Selection,
	list: Native.NoTextInput<M, R>,
	detail: Native.NoTextInput<M, R>,
	actions?: {
		accent?: string | Absent
		list?: ToolbarOptions | Absent
		detail?: ToolbarOptions | Absent
		chooser?: string | Absent
	}
) {
	const split = selection.back(
		system
			.Split<M>()
			.prop(
				'preferredCompactColumn',
				Boolean.match(selection.id === undefined, {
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
			const chooser = Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(actions?.chooser), id => ({id, state: pose}))
			)
			const secondary = placedToolbar(system, detail, actions?.detail, 'bottomBar', chooser)
			const sidebar = placedToolbar(
				system,
				system
					.Column<M>()
					.prop('spacing', 0)
					.children(
						system
							.Stack<M>()
							.key('pane-actions')
							.prop('spacing', 0)
							.children(
								pose.display === 'inner' &&
									actions?.list !== undefined &&
									system
										.Stack<M>()
										.prop('modifiers', [{$type: 'padding', top: 4, trailing: 12}])
										.children(system.Spacer<M>(), glassToolbar<M>(system, actions.list, undefined, chooser))
							),
						list
					),
				Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(actions?.list), controls => ({
						...controls,
						actions: Boolean.match(pose.display === 'inner', {onFalse: () => controls.actions, onTrue: Array.empty})
					}))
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
						Boolean.match(pose.halfOpen, {
							onFalse: () =>
								pose
									.columns(split)
									.prop('columnVisibility', pose.visibility)
									.prop('modifiers', [
										{$type: 'listColumn', width: Number.max(270, Number.min(pose.width / 2, pose.width - 320))},
										{$type: 'stackedColumns', stacked: pose.display === 'cover'},
										{$type: 'navigationSplitViewStyle', style: 'balanced'}
									])
									.children(
										system.Slot<M>().prop('name', 'sidebar').children(sidebar),
										system
											.Slot<M>()
											.prop('name', 'detail')
											.children(
												Boolean.match(pose.display === 'inner', {
													onFalse: () => secondary,
													onTrue: () => system.Navigation<M>().children(secondary)
												})
											)
									),
							onTrue: () =>
								system
									.Arrangement<M>()
									.prop('modifiers', [{$type: 'arrangementViewStyle', style: 'split'}])
									.children(
										system.Slot<M>().prop('name', 'primary').children(system.Navigation<M>().children(secondary)),
										system.Slot<M>().prop('name', 'secondary').children(system.Navigation<M>().children(sidebar))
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
						.Form<M>()
						.prop('modifiers', [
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
