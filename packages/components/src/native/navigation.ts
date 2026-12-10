import type {Native} from '@effect/ui-native'

import {Array, Function, Option, Schema, Stream, String, pipe} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {command, iconModifiers} from './commands.ts'
import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {toolbarControl} from './toolbar-control.ts'

import type {SheetOptions, ToolbarOptions} from '#src/shared/model.ts'

const SIGN_OUT = 'sign-out'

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
	ui: SwiftUI,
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
						.prop('modifiers', [Modifier.cases.accessibilityLabel.make({label: 'Account'}), neutralTint])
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
												.prop('modifiers', [Modifier.cases.font.make({size: Option.some(26)})]),
										onSome: url =>
											ui
												.sourceImage<M>(url, [
													Modifier.cases.frame.make({height: Option.some(28), width: Option.some(28)}),
													Modifier.cases.clipShape.make({shape: 'circle'})
												])
												.prop('placeholder', 'person.crop.circle')
									})
								),
							Option.getOrUndefined(
								Option.map(name, label =>
									ui
										.Button<M>()
										.key('account')
										.prop('label', label)
										.prop('modifiers', [Modifier.cases.disabled.make({disabled: true})])
								)
							),
							Option.getOrUndefined(Option.map(signOut, action => command<M>(ui, action.item, action.choose)))
						)
			)
		}
	})
}

export function placedToolbar<M, R = never>(
	ui: SwiftUI,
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
	ui: SwiftUI,
	sheet: SheetOptions<Native.NoTextInput<M, R>>,
	content: Native.NoTextInput<M, R>
) {
	if (!sheet.open) return undefined
	const sheetList = ui
		.List<M>()
		.prop('modifiers', [
			Modifier.cases.listStyle.make({style: 'insetGrouped'}),
			Modifier.cases.navigationBarTitleDisplayMode.make({displayMode: 'inline'}),
			Modifier.cases.navigationTitle.make({title: sheet.label}),
			Modifier.cases.keyboardDismiss.make({})
		])
		.children(content)
	const toolbar = Option.fromUndefinedOr(sheet.toolbar)
	const dismissButton =
		sheet.pending === true
			? undefined
			: sheet.dismiss(
					ui
						.Button<M>()
						.key('close')
						.prop('buttonRole', 'cancel')
						.prop('label', 'Close')
						.prop('systemImage', 'xmark')
						.prop('modifiers', [...iconModifiers('Close'), neutralTint]),
					'buttonPress'
				)
	return sheet.dismiss(ui.Sheet<M>().key('sheet').prop('isPresented', true), 'dismiss').children(
		ui
			.Navigation<M>()
			.prop('modifiers', [
				Modifier.cases.presentationDetents.make({detents: [{fraction: sheet.height ?? 0.45}, 'large']}),
				Modifier.cases.interactiveDismissDisabled.make({isDisabled: sheet.pending === true})
			])
			.children(
				ui.Toolbar<M>().children(
					sheetList,
					ui
						.Slot<M>()
						.prop('name', 'content')
						.children(
							dismissButton !== undefined &&
								ui
									.Slot<M>()
									.key('close')
									.prop('name', 'item')
									.prop('extraProps', {placement: 'cancellationAction'})
									.children(dismissButton),
							...Option.match(toolbar, {
								onNone: Array.empty,
								onSome: found =>
									Array.map(found.actions, action =>
										ui
											.Slot<M>()
											.key(action.id)
											.prop('name', 'item')
											.prop('extraProps', {placement: 'confirmationAction'})
											.children(toolbarControl<M>(ui, action, found.choose, {neutral: true}))
									)
							})
						)
				)
			)
	)
}
