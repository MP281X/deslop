// oxlint-disable-next-line import/no-unassigned-import -- Effect UI native skips React Native's renderer, so iPhone code starts its timers itself.
import 'react-native/Libraries/Core/setUpTimers'

import type {Native} from '@effect/ui-native'

import {Array, Function, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {systemConfirmation} from './confirmation.ts'
import {GLASS, defaultSystem, hosted, isSwiftUI} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {placedToolbar, signOutOf, systemSheet, unavailable, withProfile, withoutAccount} from './navigation.ts'
import {noteSplit} from './note-split.ts'
import {systemText} from './recycled.ts'
import {UpdateModel} from './update.ts'

import {detailState, paneChildren, readChildren, splitToolbar} from '#src/shared/model.ts'
import type {LayoutOptions, ListOptions, PaneLeaf, SheetOptions, Stale} from '#src/shared/model.ts'
import {ListModel} from '#src/shared/panes.ts'
import type {Scheme} from '#src/shared/styles.ts'

// What an open sheet or confirmation presents over a screen that has no list beside it.
export function overlay<M, R>(
	h: Native.H<M>,
	ui: ExpoUi,
	options: {readonly sheet?: SheetOptions<Native.NoTextInput<M, R>> | undefined}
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
	options: LayoutOptions<Native.NoTextInput<M, R>> & {content: Native.NoTextInput<M, R>; portfolio?: boolean},
	scheme: Scheme
) {
	const ui = defaultSystem(expoUiPackage)
	return h.view.style({flex: 1}).children(
		ui
			.Host<M>()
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
		overlay(h, ui, {sheet: options.sheet}),
		updateBar(h, ui)
	)
}

export function ListDetail<M, R>(h: Native.H<M>, options: ListOptions<Native.NoTextInput<M, R>>, scheme: Scheme) {
	const ui = defaultSystem(expoUiPackage)
	const selection = options.selection
	const props = detailState(options).props
	return ListModel(h, {
		props,
		view: frame => {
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
				skeleton: () => ui.Progress<M>()
			}
			const sidebar = ui
				.List<M>()
				.prop('selection', Array.fromOption(Option.orElse(frame.activeId, () => selection.id)))
				.prop('modifiers', [
					{$type: 'navigationTitle', title: options.list.title},
					{$type: 'listStyle', style: 'plain'}
				])
				.children(
					options.list.leading !== undefined && hosted(h, ui, options.list.leading),
					options.list.top !== undefined && hosted(h, ui, options.list.top),
					readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
						options.list.state,
						() =>
							Option.map(Option.fromUndefinedOr(options.list.rows), rows =>
								Array.map(paneChildren(Option.some(rows(frame.activeId, frame.wide, frame.listRoomy))), child =>
									hosted(h, ui, child)
								)
							),
						read,
						Option.some(
							Array.map(paneChildren(Option.fromUndefinedOr(options.list.empty)), child => hosted(h, ui, child))
						)
					),
					options.list.bottom !== undefined && hosted(h, ui, options.list.bottom)
				)
			const listOnly = !props.hasDetail && Option.isNone(props.id)
			const toolbar = Option.fromUndefinedOr(options.list.toolbar)
			const drawn = listOnly
				? withProfile<M, R>(h, ui, signOutOf(toolbar), profile =>
						ui
							.Host<M>()
							.prop('colorScheme', scheme)
							.style({flex: 1})
							.children(
								ui.Navigation<M>().children(placedToolbar(ui, sidebar, {profile, toolbar: withoutAccount(toolbar)}))
							)
					)
				: noteSplit<M, R>(
						h,
						ui,
						selection,
						sidebar,
						ui
							.Scroll<M>()
							.key(
								pipe(
									props.id,
									Option.orElse(() => props.defaultId),
									Option.getOrElse(Function.constant('detail'))
								)
							)
							.children(
								ui
									.Column<M>()
									.prop('alignment', 'leading')
									.prop('spacing', 12)
									.prop('modifiers', [{$type: 'padding', all: 16}])
									.children(
										panel?.heading?.leading !== undefined && hosted(h, ui, panel.heading.leading),
										panel?.heading !== undefined && systemText<M>(ui, panel.heading.title, 'title'),
										panel?.heading?.subtitle !== undefined && systemText<M>(ui, panel.heading.subtitle, 'subheadline'),
										panel !== undefined &&
											readChildren<PaneLeaf<Native.NoTextInput<M, R>>>(
												panel.state,
												() =>
													Option.some(
														Array.map(paneChildren(Option.fromUndefinedOr(panel.content)), child =>
															hosted(h, ui, child)
														)
													),
												read,
												Option.none()
											)
									)
							),
						{
							detail: Option.getOrUndefined(
								splitToolbar(Option.none(), Option.fromUndefinedOr(panel?.toolbar), {hidden: !frame.showSidebar})
							),
							detailTitle: panel?.heading?.title,
							list: options.list.toolbar
						}
					)
			return frame
				.layout(h.view.style({flex: 1}), 'layout')
				.children(drawn, overlay(h, ui, {sheet: options.sheet}), updateBar(h, ui))
		}
	})
}
