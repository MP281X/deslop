import {Array, Option} from 'effect'

import {Control} from '@deslop/components/model'
import {command} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {TextStyle} from '@deslop/components/native/modifiers'
import {fact, list, opensMark, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import {ACTS, QUESTIONS, answerId, personCommands} from './screen.ts'
import type {AskedAct, AuthRow} from './screen.ts'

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

// The entire request opens the system menu. Deny alone asks for confirmation.
export function requestEntry(screen: ListedScreen, theme: Theme, person: AuthRow) {
	const id = paneId(Pane.cases.Person.make({id: person.id}))
	const pending = Option.contains(screen.answering, person.id)
	const asked = question(screen, person, 'deny')
	const label = `Allow ${person.handle} to sign in?`
	const content = fact<never>(system, theme, {
		action: pending ? system.Progress<never>() : Option.isSome(asked) && opensMark<never>(system, 'inside'),
		id,
		mark: portrait(theme.scheme, person, {initial: 'subheadline', size: 40}),
		name: person.name,
		subtitle: person.line
	})
	return Option.match(asked, {
		onNone: () => content,
		onSome: confirmation => {
			const disabled = Option.isSome(screen.answering)
			const menu = system
				.Menu<never>()
				.key(id)
				.prop('label', label)
				.prop('modifiers', [Modifier.cases.disabled.make({disabled}), Modifier.cases.accessibilityLabel.make({label})])
				.children(
					system.Slot<never>().prop('name', 'label').children(content),
					system
						.Button<never>()
						.key('prompt')
						.prop('label', label)
						.prop('modifiers', [Modifier.cases.disabled.make({disabled: true})]),
					Array.map(personCommands(person, {disabled}), item => command<never>(system, item, screen.toolbar.choose))
				)
			return confirmFrom<never>(system, menu, confirmation).key(id)
		}
	})
}

// A member's role and identity stay visible. Activity belongs on their page.
export function memberEntry(screen: ListedScreen, theme: Theme, person: AuthRow) {
	return row<never>(system, theme, {
		id: paneId(Pane.cases.Person.make({id: person.id})),
		mark: portrait(theme.scheme, person, {initial: 'subheadline', size: 40}),
		name: person.name,
		pending: Option.contains(screen.answering, person.id),
		subtitle: person.line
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
