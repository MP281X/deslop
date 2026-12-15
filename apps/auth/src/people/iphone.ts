import {Array, Option} from 'effect'

import {Control} from '@deslop/components/model'
import {command} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {TextStyle} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import {ACTS, QUESTIONS, answerId} from './screen.ts'
import type {AskedAct, AuthRow, PersonAct} from './screen.ts'

import {Pane, paneId} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// A portrait's size and its initial's text style: small beside a row's name, large heading the person's page.
type Face = {readonly initial: TextStyle; readonly size: number}

// Their picture in a circle on the neutral tile, drawn at its size, or their initial where they have none.
function portrait(scheme: Scheme, person: AuthRow, face: Face) {
	const frame = Modifier.cases.frame.make({height: Option.some(face.size), width: Option.some(face.size)})
	return system
		.Stack<never>()
		.prop('modifiers', [
			frame,
			Modifier.cases.background.make({style: iphonePalettes[scheme].tile}),
			Modifier.cases.clipShape.make({shape: 'circle'}),
			Modifier.cases.accessibilityHidden.make({hidden: true})
		])
		.children(
			Option.match(person.mark.url, {
				onNone: () =>
					system
						.Text<never>()
						.prop('text', person.mark.initial)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some(face.initial), weight: Option.some('bold')})
						]),
				onSome: url => system.sourceImage<never>(url, [frame], {fill: true})
			})
		)
}

// Deny as a round glass button with the system's cross in red, named for VoiceOver; Approve as a filled capsule that says its word, the one to take.
function answerButton(
	screen: ListedScreen,
	theme: Theme,
	person: AuthRow,
	act: PersonAct,
	options: {readonly disabled: boolean}
) {
	const id = answerId(act, person.id)
	const look =
		act === 'approve'
			? [
					Modifier.cases.buttonStyle.make({style: 'glassProminent'}),
					Modifier.cases.buttonBorderShape.make({shape: 'capsule'})
				]
			: [
					Modifier.cases.labelStyle.make({style: 'iconOnly'}),
					Modifier.cases.buttonStyle.make({style: 'glass'}),
					Modifier.cases.buttonBorderShape.make({shape: 'circle'}),
					Modifier.cases.tint.make({tint: iphonePalettes[theme.scheme].error})
				]
	const button = system
		.Button<never>()
		.key(id)
		.prop('label', ACTS[act].label)
		.prop('modifiers', [
			...look,
			Modifier.cases.accessibilityLabel.make({label: `${ACTS[act].label} ${person.handle}`}),
			Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
			Modifier.cases.controlSize.make({size: 'large'}),
			Modifier.cases.disabled.make({disabled: options.disabled})
		])
	return screen.toolbar.choose(
		act === 'deny' ? button.prop('systemImage', ACTS.deny.symbol) : button,
		'buttonPress',
		() => (options.disabled ? Option.none() : Option.some(id))
	)
}

// The question before a person is denied or removed, grown out of what asked it.
function question(screen: ListedScreen, person: AuthRow, act: AskedAct) {
	if (screen.kind !== 'directory') return Option.none()
	return Option.map(
		screen.ask,
		ask =>
			({
				action: QUESTIONS[act].confirm,
				asked: Option.exists(ask.prompt, asked => asked.id === person.id && asked.act === act),
				confirm: (el, event) => ask.confirm(el, event, {act, id: person.id}),
				dismiss: ask.cancel,
				message: QUESTIONS[act].note,
				title: `${QUESTIONS[act].confirm} ${person.handle}?`
			}) satisfies AnchoredConfirmation & {readonly message: string}
	)
}

// A person waiting to join: their face and name over their handle and how they sign in, and Deny and Approve, so answering takes one tap from the list. Deny asks first, and while the answer is on its way the row waits in place.
export function requestEntry(screen: ListedScreen, theme: Theme, person: AuthRow) {
	const disabled = Option.isSome(screen.answering)
	return row<never>(system, theme, {
		action: Option.getOrUndefined(
			Option.map(question(screen, person, 'deny'), asked =>
				system
					.Stack<never>()
					.key('answers')
					.prop('spacing', 8)
					.children(
						confirmFrom<never>(system, answerButton(screen, theme, person, 'deny', {disabled}), asked),
						answerButton(screen, theme, person, 'approve', {disabled})
					)
			)
		),
		id: paneId(Pane.cases.Person.make({id: person.id})),
		label: `${person.name}, ${person.state.text}, ${person.line}`,
		mark: portrait(theme.scheme, person, {initial: 'subheadline', size: 40}),
		name: person.name,
		pending: Option.contains(screen.answering, person.id),
		subtitle: person.line
	})
}

// Someone in: their face and name over their state, Active in green, and the line that tells them apart.
export function memberEntry(screen: ListedScreen, theme: Theme, person: AuthRow) {
	return row<never>(system, theme, {
		id: paneId(Pane.cases.Person.make({id: person.id})),
		mark: portrait(theme.scheme, person, {initial: 'subheadline', size: 40}),
		name: person.name,
		pending: Option.contains(screen.answering, person.id),
		subtitle: person.state.text,
		subtitleColor: person.state.tone === 'healthy' ? iphonePalettes[theme.scheme].healthy : undefined,
		subtitleDetail: ` · ${person.line}`
	})
}

// Remove, on a member's page, asks first.
export function removeAccessory(screen: ListedScreen, person: AuthRow) {
	if (!Array.contains(person.acts, 'remove')) return undefined
	return Option.getOrUndefined(
		Option.map(question(screen, person, 'remove'), asked =>
			confirmFrom<never>(
				system,
				command<never>(
					system,
					Control.cases.Command.make({
						destructive: true,
						disabled: Option.isSome(screen.answering),
						id: answerId('remove', person.id),
						label: QUESTIONS.remove.confirm,
						symbol: Option.some(ACTS.remove.symbol)
					}),
					screen.toolbar.choose,
					{icon: true}
				),
				asked
			)
		)
	)
}

// A person's state in its colour, Waiting amber and Active green; Idle is quiet.
function stateInk(theme: Theme, person: AuthRow) {
	if (person.state.tone === 'warning') {
		return Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].warning})
	}
	if (person.state.tone === 'healthy') {
		return Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].healthy})
	}
	return SECONDARY
}

// A person's page: their face and name, then one field per fact, as every surface gives them.
export function personPage(theme: Theme, person: AuthRow) {
	return list<never>(system, {
		key: `person:${person.id}`,
		rows: [
			system
				.Section<never>()
				.key('face')
				.prop('modifiers', [Modifier.cases.listRowBackground.make({color: 'transparent'})])
				.children(
					system
						.Slot<never>()
						.prop('name', 'content')
						.children(
							system
								.Column<never>()
								.key('face')
								.prop('spacing', 8)
								.prop('modifiers', [Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})])
								.children(
									portrait(theme.scheme, person, {initial: 'largeTitle', size: 88}),
									system
										.Text<never>()
										.prop('text', person.name)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')}),
											Modifier.cases.lineLimit.make({limit: 2})
										]),
									system
										.Text<never>()
										.prop('text', person.state.text)
										.prop('modifiers', [stateInk(theme, person)])
								)
						)
				),
			section<never>(
				system,
				'person',
				'',
				Array.map(person.facts, found =>
					row<never>(system, theme, {id: found.id, name: found.label, value: found.value})
				)
			)
		]
	})
}
