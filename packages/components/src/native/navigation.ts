import type {Native} from '@effect/ui-native'

import {Array, Function, Option, Schema, Stream, Struct, pipe} from 'effect'

import {Atom, AtomRegistry} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {command, iconModifiers} from './commands.ts'
import {Modifier} from './modifiers.ts'
import {neutralTint} from './swift-ui.ts'
import type {SwiftUI} from './swift-ui.ts'
import {toolbarControl} from './toolbar-control.ts'

import {Control, SheetKind, accountLabel, checkedActions} from '#src/shared/model.ts'
import type {SheetOptions, ToolbarAction, ToolbarOptions} from '#src/shared/model.ts'

const SIGN_OUT = 'sign-out'

// The signed-in account as the sidebar draws it: its name, and its GitHub picture where it has one.
export class Profile extends Schema.Class<Profile, {readonly brand: unique symbol}>('components/Profile')({
	avatar: Schema.Option(Schema.String),
	name: Schema.String
}) {}

// The device's one registry for the signed-in account: the iPhone shell sets the account it has admitted, or none while there is none, and the foot of every sidebar draws it.
export const profileRegistry = AtomRegistry.make()
export const profileAtom = Atom.keepAlive(Atom.make(Option.none<Profile>()))

const profileStream = AtomRegistry.toStream(profileRegistry, profileAtom)
export type ProfileMessage = typeof ProfileMessage.Type
export const ProfileMessage = UiSchema.TaggedEnum({Changed: {profile: Schema.Option(Profile)}})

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
			Array.flatMap(action => (Control.isAnyOf(['Menu'])(action) ? action.items : [action])),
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
					if (action.id === SIGN_OUT) return Array.empty<ToolbarAction>()
					if (!Control.isAnyOf(['Menu'])(action)) return Array.of<ToolbarAction>(action)
					const items = Array.filter(action.items, item => item.id !== SIGN_OUT && item.id !== 'account')
					if (Array.isReadonlyArrayEmpty(items)) return Array.empty<ToolbarAction>()
					return Array.of<ToolbarAction>({...action, items})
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
			const name = Option.map(account.profile, profile =>
				Option.isSome(signOut) ? accountLabel(profile.name) : profile.name
			)
			const source = Option.flatMap(account.profile, Struct.get('avatar'))
			// An offline session can still end while the name and picture are unavailable.
			return view(
				(Option.isSome(account.profile) || Option.isSome(signOut)) &&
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
										.prop('systemImage', 'person.crop.circle')
										.prop('modifiers', [Modifier.cases.disabled.make({disabled: true})])
								)
							),
							Option.getOrUndefined(Option.map(signOut, action => command<M>(ui, action.item, action.choose)))
						)
			)
		}
	})
}

// A sheet always closes by ✕ or a swipe down, even while its submit is in flight.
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
			Modifier.cases.keyboardDismiss.make({}),
			// Keep stable detents for streams and for forms whose keyboard insets change during a fold.
			...SheetKind.match(sheet.kind, {
				Content: fitted => [
					fitted.large
						? Modifier.cases.presentationDetents.make({detents: ['medium', 'large']})
						: Modifier.cases.fittedSheet.make({}),
					...Option.toArray(Option.map(fitted.anchor, anchor => Modifier.cases.defaultScrollAnchor.make({anchor})))
				],
				Form: () => [Modifier.cases.presentationDetents.make({detents: ['medium', 'large']})]
			})
		])
		.children(content)
	const dismissButton = sheet.dismiss(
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
		ui.Navigation<M>().children(
			ui.Toolbar<M>().children(
				sheetList,
				ui
					.Slot<M>()
					.prop('name', 'content')
					.children(
						ui
							.Slot<M>()
							.key('close')
							.prop('name', 'item')
							.prop('extraProps', {placement: 'cancellationAction'})
							.children(dismissButton),
						...SheetKind.match(sheet.kind, {
							Content: () => [],
							Form: form =>
								Array.map(checkedActions(form.toolbar.actions), action =>
									ui
										.Slot<M>()
										.key(`action:${action.id}`)
										.prop('name', 'item')
										.prop('extraProps', {placement: 'confirmationAction'})
										.children(
											form.pending
												? ui.Progress<M>().key(`action:${action.id}`)
												: toolbarControl<M>(ui, action, form.toolbar.choose, {neutral: true})
										)
								)
						})
					)
			)
		)
	)
}
