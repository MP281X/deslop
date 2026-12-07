import type {Native} from '@effect/ui-native'

import {Array, Function, Option, Predicate, Schema, Stream, String, pipe} from 'effect'

import {buttonStyle, clipShape, frame, labelsHidden, pickerStyle, tag} from '@expo/ui/swift-ui/modifiers'
import {Atom, AtomRegistry} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {command, neutralTint} from './expo-ui.ts'
import type {ExpoUi} from './expo-ui.ts'
import {toolbarControl} from './toolbar-control.ts'

import type {Press, SFSymbol, SheetOptions, ToolbarOptions} from '#src/shared/model.ts'

const SIGN_OUT = 'sign-out'

const FILL = frame({maxHeight: Infinity, maxWidth: Infinity})

// Apple's empty-state view, centred in whatever holds it: an icon, the sentence, and the way out, such as Retry.
export function unavailable<M = never>(
	system: ExpoUi,
	text: string,
	action: Option.Option<{readonly label: string; readonly press: Press}>,
	symbol: SFSymbol = 'tray'
) {
	return system
		.Unavailable<M>()
		.prop('title', text)
		.prop('systemImage', symbol)
		.prop('modifiers', [FILL])
		.children(
			...Option.toArray(
				Option.map(action, found =>
					system
						.Slot<M>()
						.prop('name', 'actions')
						.children(
							found.press(
								system
									.Button<M>()
									.prop('label', found.label)
									.prop('modifiers', [buttonStyle('bordered')]),
								'buttonPress'
							)
						)
				)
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
				if (Predicate.hasProperty(event, 'selection') && Predicate.isString(event.selection)) {
					return Option.some(event.selection)
				}
				return Option.none()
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

// The device's one registry for the signed-in account: the iPhone shell sets the account it has admitted, or none while there is none, and the foot of every sidebar draws it.
export const profileRegistry = AtomRegistry.make()
export const profileAtom = Atom.keepAlive(Atom.make(Option.none<Profile>()))

const profileStream = AtomRegistry.toStream(profileRegistry, profileAtom)
const ProfileMessage = UiSchema.TaggedEnum({Changed: {profile: Schema.Option(Profile)}})

const ProfileModel = Component.define({
	message: ProfileMessage,
	model: Schema.Option(Profile),
	name: 'DesignProfile',
	restore: false
}).make({
	init: () => profileRegistry.get(profileAtom),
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
export function signOutOf(toolbar: Option.Option<ToolbarOptions>) {
	return Option.flatMap(toolbar, found =>
		pipe(
			found.actions,
			Array.flatMap(action => (action.id === SIGN_OUT ? [action] : (action.menu ?? []))),
			Array.findFirst(item => item.id === SIGN_OUT),
			Option.map(item => ({choose: found.choose, item}))
		)
	)
}

export function withoutAccount(toolbar: Option.Option<ToolbarOptions>) {
	return Option.map(
		toolbar,
		found =>
			({
				...found,
				actions: Array.flatMap(found.actions, action => {
					if (action.id === SIGN_OUT) return []
					if (action.menu === undefined) return [action]
					const menu = Array.filter(action.menu, item => item.id !== SIGN_OUT && item.id !== 'account')
					if (Array.isReadonlyArrayEmpty(menu)) return []
					return [{...action, menu}]
				})
			}) satisfies ToolbarOptions
	)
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
							Option.getOrUndefined(Option.map(signOut, action => command<M>(ui, action.item, action.choose)))
						)
			)
		}
	})
}

export function placedToolbar<M, R = never>(
	ui: ExpoUi,
	content: Native.NoTextInput<M, R>,
	options: {
		readonly placement?: string
		readonly profile?: Native.NoTextInput<M, R> | undefined
		readonly toolbar: Option.Option<ToolbarOptions>
	}
) {
	const placement = options.placement ?? 'bottomBar'
	const toolbar = Option.getOrUndefined(options.toolbar)
	if (toolbar === undefined && options.profile === undefined) return content
	return ui.Toolbar<M>().children(
		content,
		ui
			.Slot<M>()
			.prop('name', 'content')
			.children(
				options.profile !== undefined &&
					ui
						.Slot<M>()
						.key('profile')
						.prop('name', 'item')
						.prop('extraProps', {placement: 'topBarTrailing', visibilityPriority: 'high'})
						.children(options.profile),
				toolbar !== undefined &&
					Array.map(toolbar.actions, action =>
						ui
							.Slot<M>()
							.key(action.id)
							.prop('name', 'item')
							.prop('extraProps', {placement, visibilityPriority: 'low'})
							.children(toolbarControl<M>(ui, action, toolbar.choose, {neutral: true}))
					)
			)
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
					{placement: 'topBarTrailing', toolbar: Option.fromUndefinedOr(sheet.toolbar)}
				)
			)
	)
}
