import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Match, Number, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {buttonStyle, clipShape, frame, labelsHidden, padding, pickerStyle, tag} from '@expo/ui/swift-ui/modifiers'
import {Atom, AtomRegistry} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {PlatformColor} from 'react-native'

import {DuoDisplay, Hinge} from './duo.ts'
import {command, glassToolbar, neutralTint, toolbarControl} from './expo-ui.ts'
import type {ExpoUi, RetainedMenu} from './expo-ui.ts'
import {Rail} from './rail.ts'
import type {RailOptions} from './rail.ts'

import {splitToolbar} from '#src/shared/model.ts'
import type {Absent, Press, Selection, SheetOptions, ToolbarOptions} from '#src/shared/model.ts'

const SIGN_OUT = 'sign-out'

const FILL = frame({maxHeight: Infinity, maxWidth: Infinity})

// Apple's empty-state view, centred in whatever holds it: an icon, the sentence, and the way out, such as Retry.
export function unavailable<M = never>(system: ExpoUi, text: string, label?: string, press?: Press, symbol = 'tray') {
	return system
		.Unavailable<M>()
		.prop('title', text)
		.prop('systemImage', symbol)
		.prop('modifiers', [FILL])
		.children(
			press !== undefined &&
				label !== undefined &&
				system
					.Slot<M>()
					.prop('name', 'actions')
					.children(
						press(
							system
								.Button<M>()
								.prop('label', label)
								.prop('modifiers', [buttonStyle('bordered')]),
							'buttonPress'
						)
					)
		)
}

// The one failure a pane shows, centred: what could not be read, and Retry.
export function failed<M = never>(system: ExpoUi, text: string, retry: Press) {
	return unavailable<M>(system, text, 'Retry', retry, 'exclamationmark.triangle')
}

// The one spinner a pane shows, centred, while its first read runs.
export function loading<M = never>(system: ExpoUi) {
	return system.Progress<M>().prop('modifiers', [FILL])
}

// A pane's state over its list instead of rows, such as `loading` or `unavailable`: the list keeps its title and search whatever it shows, so nothing moves when the rows arrive.
export function withState<M, R>(
	system: ExpoUi,
	pane: Native.NoTextInput<M, R>,
	state: Native.NoTextInput<M, R> | Absent
) {
	return system.Layer<M>().children(
		pane,
		state !== undefined &&
			system
				.Slot<M>()
				.prop('name', 'content')
				// A tap on the state lowers the keyboard, as one on the list's rows would.
				.children(
					system
						.Group<M>()
						.prop('modifiers', [{$type: 'lowersKeyboard'}])
						.children(state)
				)
	)
}

// The time ranges as Apple's labelled segmented control, under the screen's title.
export function rangePicker<M>(
	system: ExpoUi,
	options: {readonly choose: ToolbarOptions['choose']; readonly ranges: readonly string[]; readonly selected: string}
) {
	return options
		.choose(
			system
				.Picker<M>()
				.key('range')
				.prop('label', 'Range')
				.prop('selection', options.selected)
				.prop('modifiers', [pickerStyle('segmented'), labelsHidden()]),
			'selectionChange',
			event => {
				if (Predicate.hasProperty(event, 'selection') && Predicate.isString(event.selection)) return event.selection
				return undefined
			}
		)
		.children(
			system
				.Slot<M>()
				.prop('name', 'content')
				.children(
					Array.map(options.ranges, range =>
						system
							.Text<M>()
							.key(range)
							.prop('text', range)
							.prop('modifiers', [tag(range)])
					)
				)
		)
}

export type Profile = typeof Profile.Type
const Profile = Schema.Struct({id: Schema.String, name: Schema.String})

// The device's one registry for the signed-in account: the iPhone shell reports it, and the foot of every sidebar draws it.
const registry = AtomRegistry.make()
const profileAtom = Atom.keepAlive(Atom.make(Option.none<Profile>()))

// Sets the account the shell has admitted, or none while there is none.
export function setProfile(profile: Option.Option<Profile>) {
	registry.set(profileAtom, profile)
}

const profileStream = AtomRegistry.toStream(registry, profileAtom)
const ProfileMessage = UiSchema.TaggedEnum({Changed: {profile: Schema.Option(Profile)}})

const ProfileModel = Component.define({
	message: ProfileMessage,
	model: Schema.Option(Profile),
	name: 'DesignProfile',
	restore: false
}).make({
	init: () => registry.get(profileAtom),
	parts: (_p, profile) => ({profile}),
	subscriptions: () => [
		Subscription.make(
			'DesignProfile',
			Stream.map(profileStream, next => ProfileMessage.Changed({profile: next}))
		)
	],
	update: {Changed: ($, message) => $.set(message.profile)}
})

// Each app lists its Sign out, and the account it signed in as, among its toolbar's actions; the sidebar's profile menu takes them over.
export function signOutOf(toolbar: ToolbarOptions | Absent) {
	if (toolbar === undefined) return undefined
	return pipe(
		toolbar.actions,
		Array.flatMap(action =>
			Boolean.match(action.id === SIGN_OUT, {onFalse: () => action.menu ?? [], onTrue: () => [action]})
		),
		Array.findFirst(item => item.id === SIGN_OUT),
		Option.map(item => ({choose: toolbar.choose, item})),
		Option.getOrUndefined
	)
}

export function withoutAccount(toolbar: ToolbarOptions | Absent) {
	if (toolbar === undefined) return undefined
	return {
		...toolbar,
		actions: Array.flatMap(toolbar.actions, action => {
			if (action.id === SIGN_OUT) return []
			if (action.menu === undefined) return [action]
			const menu = Array.filter(action.menu, item => item.id !== SIGN_OUT && item.id !== 'account')
			if (Array.isReadonlyArrayEmpty(menu)) return []
			return [{...action, menu}]
		})
	} satisfies ToolbarOptions
}

// The GitHub picture of whoever is signed in, always at the foot of the sidebar, its menu the account and, where the account may end its session, Sign out.
export function withProfile<M, R = never>(
	h: Native.H<M>,
	ui: ExpoUi,
	signOut: ReturnType<typeof signOutOf>,
	view: (profile: Native.NoTextInput<M, R>) => ReturnType<Parameters<typeof ProfileModel<M, R>>[1]['view']>
) {
	return ProfileModel(h, {
		key: 'profile',
		view: account => {
			const name = Option.map(account.profile, profile => profile.name)
			const source = pipe(
				account.profile,
				Option.filter(profile => String.startsWith(profile.id, 'github:')),
				Option.map(
					profile => `https://avatars.githubusercontent.com/u/${String.slice(profile.id, 'github:'.length)}?s=96`
				)
			)
			// Only once the account is known, so the button is placed once with its final picture: a label that changes under a toolbar item sends it to the bottom bar for a moment.
			return view(
				Option.isSome(account.profile) &&
					ui
						.Menu<M>()
						.key('profile')
						.prop('label', Option.getOrElse(name, Function.constant('Account')))
						.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Account'}, neutralTint])
						.children(
							ui
								.Slot<M>()
								.prop('name', 'label')
								.children(
									Option.match(source, {
										onNone: () =>
											ui
												.Image<M>()
												.prop('systemName', 'person.crop.circle')
												.prop('modifiers', [{$type: 'font', size: 26}]),
										onSome: url =>
											ui
												.sourceImage<M>(url, [frame({height: 28, width: 28}), clipShape('circle')])
												.prop('placeholder', 'person.crop.circle')
									})
								),
							Option.getOrUndefined(
								Option.map(name, label =>
									ui
										.Button<M>()
										.key('account')
										.prop('label', label)
										.prop('modifiers', [{$type: 'disabled', disabled: true}])
								)
							),
							signOut !== undefined && command<M>(ui, signOut.item, signOut.choose)
						)
			)
		}
	})
}

type ToolbarChoiceEvent = typeof ToolbarChoiceEvent.Type
const ToolbarChoiceEvent = Schema.Struct({toolbarChoice: Schema.String})

// The screen's controls, white glyphs in its bottom bar beside the search field, the profile first.
export function placedToolbar<M, R = never>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	toolbar?: ToolbarOptions,
	placement = 'bottomBar',
	menu?: RetainedMenu,
	directory?: {artwork: string; frequent: ToolbarOptions['actions']; rail?: RailOptions | Absent},
	profile?: Native.NoTextInput<M, R>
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
	if (toolbar === undefined && profile === undefined) return base
	return ui.Toolbar<M>().children(
		base,
		ui
			.Slot<M>()
			.prop('name', 'content')
			.children(
				profile !== undefined &&
					ui
						.Slot<M>()
						.key('profile')
						.prop('name', 'item')
						.prop('extraProps', {placement: 'topBarTrailing', visibilityPriority: 'high'})
						.children(profile),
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
										Boolean.match({onFalse: Function.constant('low'), onTrue: Function.constant('high')})
									)
								})
								.children(toolbarControl<M>(ui, action, toolbar.choose, menu, true, placement === 'keyboard'))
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
	const signOut = signOutOf(actions?.list) ?? signOutOf(actions?.duoToolbar)
	const toolbars = {
		detail: withoutAccount(actions?.detail),
		duo: withoutAccount(actions?.duoToolbar),
		list: withoutAccount(actions?.list)
	}
	return withProfile<M, R>(h, system, signOut, profile =>
		DuoDisplay(h, {
			key: 'panes',
			view: pose => {
				const artwork = Option.filter(
					Option.fromUndefinedOr(actions?.duoArtwork),
					() => pose.display === 'inner' && !pose.halfOpen
				)
				const open = Option.isSome(artwork)
				// With a rail, the open Duo's rail has room for the icon, slider and the note's actions only: the list's go in the sidebar, as when half open.
				const railed = Boolean.and(open, Predicate.isNotUndefined(actions?.rail))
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
					onFalse: () => toolbars.duo ?? toolbars.list,
					onTrue: Function.constUndefined
				})
				const openList = Boolean.match(railed, {
					onFalse: Function.constant(listToolbar),
					onTrue: Function.constUndefined
				})
				// With a rail, the list's buttons yield to the icon and the slider in a short pose and fold into "More" first; the note's stay.
				const frequent = Boolean.match(actions?.showDetail === true || Predicate.isNotUndefined(actions?.rail), {
					onFalse: () => listToolbar?.actions ?? [],
					onTrue: () => toolbars.detail?.actions ?? []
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
				// Folded, the detail covers the list, so it carries the rail as the list does.
				const railedDetail = pipe(
					Option.fromUndefinedOr(actions?.rail),
					Option.filter(() => pose.display !== 'inner'),
					Option.match({onNone: () => drawn, onSome: rail => Rail<M, R>(system, rail, drawn)})
				)
				const secondary = placedToolbar<M, R>(
					system,
					Option.match(Option.fromUndefinedOr(actions?.detailTitle), {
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
					Boolean.match(open, {
						onFalse: () => toolbars.detail,
						onTrue: () => splitToolbar(openList, toolbars.detail, pose.visibility === 'detailOnly')
					}),
					'bottomBar',
					chooser,
					Option.getOrUndefined(Option.map(artwork, source => ({artwork: source, frequent, rail: actions?.rail}))),
					// Open, the account sits at the top right of the whole screen, as in the App Store.
					Option.getOrUndefined(Option.liftPredicate(profile, () => open))
				)
				const sidebarList = system
					.Column<M>()
					.prop('spacing', 0)
					.prop(
						'modifiers',
						Boolean.match(open, {
							onFalse: Array.empty,
							onTrue: () => [{$type: 'background', style: {color: PlatformColor('systemBackground'), type: 'color'}}]
						})
					)
					.children(
						listBody,
						railed &&
							toolbars.list !== undefined &&
							system
								.Stack<M>()
								.key('sidebar-foot')
								.prop('modifiers', [padding({all: 12})])
								.children(system.Spacer<M>(), glassToolbar<M>(system, toolbars.list, chooser))
					)
				const sidebar = Boolean.match(open, {
					onFalse: () =>
						placedToolbar<M, R>(system, sidebarList, toolbars.list, 'bottomBar', chooser, undefined, profile),
					onTrue: () => sidebarList
				})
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
												// The split is drawn anew when the Duo comes back from half open, so the columns it shows are kept here.
												.prop('columnVisibility', pose.visibility)
												.prop('modifiers', [
													{
														$type: 'listColumn',
														width: Boolean.match(open, {
															onFalse: () => Number.max(270, Number.min(pose.width / 2, pose.width - 320)),
															// Room for a row's title and figures, as an iPad's sidebar has, while the item keeps a folded phone's width.
															onTrue: () => Number.min(pose.width - 320, Number.max(320, pose.width * 0.4))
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
											onNone: () =>
												placedToolbar<M, R>(
													system,
													listBody,
													toolbars.list,
													'bottomBar',
													undefined,
													undefined,
													profile
												),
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
													{artwork: empty.artwork, frequent, rail: actions?.rail},
													profile
												)
										})
									)
							})
						)
				)
			}
		})
	)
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
							{$type: 'navigationTitle', title: sheet.label},
							{$type: 'keyboardDismiss'}
						])
						.children(content),
					sheet.toolbar,
					'topBarTrailing'
				)
			)
	)
}
