import type {Native} from '@effect/ui-native'

import {Number, Option} from 'effect'

import type {View} from 'effect/ui'

import {DuoDisplay, Hinge} from './duo.ts'
import type {ExpoUi} from './expo-ui.ts'
import {placedToolbar, signOutOf, withProfile, withoutAccount} from './navigation.ts'

import type {Selection, ToolbarOptions} from '#src/shared/model.ts'

export function noteSplit<M, R = never>(
	h: Native.H<M>,
	system: ExpoUi,
	selection: Selection,
	list: Native.NoTextInput<M, R>,
	detail: Native.NoTextInput<M, R>,
	actions: {
		detail?: ToolbarOptions | undefined
		// The selected item's name, in the detail's navigation bar.
		detailTitle?: string | undefined
		list?: ToolbarOptions | undefined
	}
): View.Child<M, R> {
	const split = selection.back(
		system
			.Split<M>()
			.prop('preferredCompactColumn', Option.isNone(selection.id) ? 'sidebar' : 'detail')
			.prop('onPreferredCompactColumnChange', true),
		'back'
	)
	const toolbars = {
		detail: withoutAccount(Option.fromUndefinedOr(actions.detail)),
		list: withoutAccount(Option.fromUndefinedOr(actions.list))
	}
	return withProfile<M, R>(h, system, signOutOf(Option.fromUndefinedOr(actions.list)), profile =>
		DuoDisplay(h, {
			key: 'panes',
			view: pose => {
				const secondary = placedToolbar<M, R>(
					system,
					Option.match(Option.fromUndefinedOr(actions.detailTitle), {
						onNone: () => detail,
						onSome: title =>
							system
								.Group<M>()
								.prop('modifiers', [
									{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
									{$type: 'navigationTitle', title}
								])
								.children(detail)
					}),
					{toolbar: toolbars.detail}
				)
				const sidebar = placedToolbar<M, R>(system, system.Column<M>().prop('spacing', 0).children(list), {
					profile,
					toolbar: toolbars.list
				})
				const arranged = system
					.Arrangement<M>()
					.prop('modifiers', [{$type: 'arrangementViewStyle', style: 'split'}])
					.children(
						system.Slot<M>().prop('name', 'primary').children(system.Navigation<M>().children(secondary)),
						system.Slot<M>().prop('name', 'secondary').children(system.Navigation<M>().children(sidebar))
					)
				const columns = pose
					.columns(split)
					// The split is drawn anew when the Duo comes back from half open, so the columns it shows are kept here.
					.prop('columnVisibility', pose.visibility)
					.prop('modifiers', [
						{
							$type: 'listColumn',
							width: Number.clamp(pose.width / 2, {maximum: Number.max(270, pose.width - 320), minimum: 270})
						},
						{$type: 'stackedColumns', stacked: pose.display === 'cover'},
						{$type: 'navigationSplitViewStyle', style: 'balanced'}
					])
					.children(
						system.Slot<M>().prop('name', 'sidebar').children(sidebar),
						system.Slot<M>().prop('name', 'detail').children(secondary)
					)
				return pose.size(h.view.style({flex: 1})).children(
					Hinge<M>(system, pose),
					system
						.Host<M>()
						.key('panes')
						.style({flex: 1})
						.children(pose.halfOpen ? arranged : columns)
				)
			}
		})
	)
}
