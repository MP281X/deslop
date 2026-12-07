import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Match, Number, Option, Predicate, pipe} from 'effect'

import {padding} from '@expo/ui/swift-ui/modifiers'
import type {View} from 'effect/ui'
import {PlatformColor} from 'react-native'

import {DuoDisplay, Hinge} from './duo.ts'
import type {ExpoUi} from './expo-ui.ts'
import {placedToolbar, signOutOf, withProfile, withoutAccount} from './navigation.ts'
import {Rail} from './rail.ts'
import type {RailOptions} from './rail.ts'
import {glassToolbar} from './toolbar-control.ts'

import {splitToolbar} from '#src/shared/model.ts'
import type {Selection, ToolbarOptions} from '#src/shared/model.ts'

// `beside` is whether the list shows next to the detail: open, or half open with the detail above it.
export type Pane<M, R> = (options: {beside: boolean; openDirectory: boolean}) => Native.NoTextInput<M, R>

export function noteSplit<M, R = never>(
	h: Native.H<M>,
	system: ExpoUi,
	selection: Selection,
	list: Pane<M, R>,
	detail: Native.NoTextInput<M, R> | Pane<M, NoInfer<R>>,
	actions: {
		accent?: string | undefined
		chooser?: string | undefined
		detail?: ToolbarOptions | undefined
		// The selected item's name, in the detail's navigation bar.
		detailTitle?: string | undefined
		duoArtwork?: string | undefined
		duoToolbar?: ToolbarOptions | undefined
		list?: ToolbarOptions | undefined
		listOnly?: boolean
		// The app's rail, on the list's screen and, when the Duo is open, on the detail's, in place of the artwork.
		rail?: RailOptions | undefined
		showDetail?: boolean
		wholeListEmpty?: Native.NoTextInput<M, NoInfer<R>> | undefined
	} = {}
): View.Child<M, R> {
	const split = selection.back(
		system
			.Split<M>()
			.prop('preferredCompactColumn', Option.isNone(selection.id) && actions.showDetail !== true ? 'sidebar' : 'detail')
			.prop('onPreferredCompactColumnChange', true),
		'back'
	)
	const signOut = Option.orElse(signOutOf(Option.fromUndefinedOr(actions.list)), () =>
		signOutOf(Option.fromUndefinedOr(actions.duoToolbar))
	)
	const toolbars = {
		detail: withoutAccount(Option.fromUndefinedOr(actions.detail)),
		duo: withoutAccount(Option.fromUndefinedOr(actions.duoToolbar)),
		list: withoutAccount(Option.fromUndefinedOr(actions.list))
	}
	const listToolbar = pipe(
		toolbars.duo,
		Option.orElse(() => toolbars.list),
		Option.filter(() => actions.showDetail !== true)
	)
	// With a rail, the list's buttons yield to the icon and the slider in a short pose and fold into "More" first; the note's stay.
	const frequent = pipe(
		actions.showDetail === true || Predicate.isNotUndefined(actions.rail) ? toolbars.detail : listToolbar,
		Option.map(toolbar => toolbar.actions),
		Option.getOrElse(Array.empty<ToolbarOptions['actions'][number]>)
	)
	return withProfile<M, R>(h, system, signOut, profile =>
		DuoDisplay(h, {
			key: 'panes',
			view: pose => {
				const artwork = Option.filter(
					Option.fromUndefinedOr(actions.duoArtwork),
					() => pose.display === 'inner' && !pose.halfOpen
				)
				const open = Option.isSome(artwork)
				const panes = {beside: open || pose.halfOpen, openDirectory: open}
				// With a rail, the open Duo's rail has room for the icon, slider and the note's actions only: the list's go in the sidebar, as when half open.
				const railed = Boolean.and(open, Predicate.isNotUndefined(actions.rail))
				const wholeEmpty = Option.all({artwork, content: Option.fromUndefinedOr(actions.wholeListEmpty)})
				const listBody = Option.match(Option.fromUndefinedOr(actions.rail), {
					onNone: () => list(panes),
					onSome: rail => (open ? list(panes) : Rail<M, R>(system, rail, list(panes)))
				})
				const chooser = Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(actions.chooser), id => ({id, state: pose}))
				)
				const openList = railed ? Option.none() : listToolbar
				const drawn = pipe(
					Match.value(detail),
					Match.when(
						(draw: typeof detail): draw is Pane<M, R> => Predicate.isFunction(draw),
						draw => draw(panes)
					),
					Match.orElse(Function.identity<Native.NoTextInput<M, R>>)
				)
				// Folded, the detail covers the list, so it carries the rail as the list does.
				const railedDetail = pipe(
					Option.fromUndefinedOr(actions.rail),
					Option.filter(() => pose.display !== 'inner'),
					Option.match({onNone: () => drawn, onSome: rail => Rail<M, R>(system, rail, drawn)})
				)
				const secondary = placedToolbar<M, R>(
					system,
					Option.match(Option.fromUndefinedOr(actions.detailTitle), {
						onNone: () => railedDetail,
						onSome: title =>
							system
								.Group<M>()
								.prop('modifiers', [
									{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
									{$type: 'navigationTitle', title}
								])
								.children(railedDetail)
					}),
					{
						directory: Option.getOrUndefined(
							Option.map(artwork, source => ({artwork: source, frequent, rail: actions.rail}))
						),
						menu: chooser,
						// Open, the account sits at the top right of the whole screen, as in the App Store.
						profile: Option.getOrUndefined(Option.liftPredicate(profile, () => open)),
						toolbar: open
							? splitToolbar(openList, toolbars.detail, {hidden: pose.visibility === 'detailOnly'})
							: toolbars.detail
					}
				)
				const sidebarList = system
					.Column<M>()
					.prop('spacing', 0)
					.prop(
						'modifiers',
						open
							? [{$type: 'background', style: {color: PlatformColor('systemBackground'), type: 'color'}}]
							: Array.empty()
					)
					.children(
						listBody,
						pipe(
							toolbars.list,
							Option.filter(() => railed),
							Option.map(toolbar =>
								system
									.Stack<M>()
									.key('sidebar-foot')
									.prop('modifiers', [padding({all: 12})])
									.children(system.Spacer<M>(), glassToolbar<M>(system, toolbar, {menu: chooser}))
							),
							Option.getOrUndefined
						)
					)
				const sidebar = open
					? sidebarList
					: placedToolbar<M, R>(system, sidebarList, {menu: chooser, profile, toolbar: toolbars.list})
				const listWhole = system.Navigation<M>().children(
					Option.match(wholeEmpty, {
						onNone: () => placedToolbar<M, R>(system, listBody, {profile, toolbar: toolbars.list}),
						onSome: empty =>
							placedToolbar<M, R>(
								system,
								system
									.Column<M>()
									.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}])
									.children(empty.content),
								{
									directory: {artwork: empty.artwork, frequent, rail: actions.rail},
									menu: chooser,
									profile,
									toolbar: listToolbar
								}
							)
					})
				)
				const arranged = system
					.Arrangement<M>()
					.prop('modifiers', [{$type: 'arrangementViewStyle', style: 'split'}])
					.children(
						system.Slot<M>().prop('name', 'primary').children(system.Navigation<M>().children(secondary)),
						system.Slot<M>().prop('name', 'secondary').children(system.Navigation<M>().children(sidebar))
					)
				// Open, room for a row's title and figures, as an iPad's sidebar has, while the item keeps a folded phone's width.
				const listWidth = open
					? Number.clamp(pose.width * 0.4, {maximum: pose.width - 320, minimum: 320})
					: Number.clamp(pose.width / 2, {maximum: Number.max(270, pose.width - 320), minimum: 270})
				const columns = pose
					.columns(split)
					// The split is drawn anew when the Duo comes back from half open, so the columns it shows are kept here.
					.prop('columnVisibility', pose.visibility)
					.prop('modifiers', [
						{$type: 'listColumn', width: listWidth},
						{$type: 'stackedColumns', stacked: pose.display === 'cover'},
						{$type: 'navigationSplitViewStyle', style: 'balanced'}
					])
					.children(
						system.Slot<M>().prop('name', 'sidebar').children(sidebar),
						system.Slot<M>().prop('name', 'detail').children(secondary)
					)
				const beside = pose.halfOpen ? arranged : columns
				return pose.size(h.view.style({flex: 1})).children(
					Hinge<M>(system, pose),
					system
						.Host<M>()
						.key('panes')
						.prop('seedColor', actions.accent)
						.style({flex: 1})
						.children((actions.listOnly === true && !open) || Option.isSome(wholeEmpty) ? listWhole : beside)
				)
			}
		})
	)
}
