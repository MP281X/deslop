import {Option} from 'effect'

import {iconModifiers, swipeRow} from '@deslop/components/native/commands'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {Modifier} from '@deslop/components/native/modifiers'
import {row} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'
import {ACTS, QUESTIONS, type AskedAct, type PersonAct} from '@deslop/runtime/shared/identity'

import {answerId, personCommands} from './screen.ts'
import type {AuthRow} from './screen.ts'

import {Pane, paneId} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// Confirm a removal on the row that opened it.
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

function decision(screen: ListedScreen, theme: Theme, person: AuthRow, act: PersonAct) {
	const label = `${ACTS[act].label} ${person.handle}`
	const palette = iphonePalettes[theme.scheme]
	return screen.choose(
		system
			.Button<never>()
			.key(act)
			.prop('label', label)
			.prop('systemImage', act === 'approve' ? 'checkmark' : 'xmark')
			.prop('modifiers', [
				...iconModifiers(label),
				Modifier.cases.buttonStyle.make({style: act === 'approve' ? 'glassProminent' : 'glass'}),
				Modifier.cases.buttonBorderShape.make({shape: 'circle'}),
				Modifier.cases.controlSize.make({size: 'large'}),
				act === 'approve'
					? Modifier.cases.tint.make({tint: iphonePalettes.light.new})
					: Modifier.cases.foregroundStyle.make({style: palette.error}),
				Modifier.cases.disabled.make({
					disabled: Option.isSome(screen.answering) || screen.kind !== 'directory' || Option.isNone(screen.ask)
				})
			]),
		'buttonPress',
		() => Option.some(answerId(act, person.id))
	)
}

export function personEntry(screen: ListedScreen, theme: Theme, person: AuthRow) {
	const id = paneId(Pane.cases.Person.make({id: person.id}))
	const pending = Option.contains(screen.answering, person.id)
	const frame = Modifier.cases.frame.make({height: Option.some(34), width: Option.some(34)})
	const mark = system
		.Stack<never>()
		.prop('modifiers', [
			frame,
			Modifier.cases.background.make({style: iphonePalettes[theme.scheme].tile}),
			Modifier.cases.clipShape.make({shape: 'circle'}),
			Modifier.cases.accessibilityHidden.make({hidden: true})
		])
		.children(
			system
				.Text<never>()
				.prop('text', person.mark.initial)
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('bold')})
				])
		)
	const content = row<never>(system, theme, {
		action: person.waiting
			? system
					.Stack<never>()
					.prop('spacing', 8)
					.children(decision(screen, theme, person, 'deny'), decision(screen, theme, person, 'approve'))
			: undefined,
		id,
		label: `${person.handle}, ${person.source}, ${person.role}, ${person.age}`,
		mark,
		name: person.name,
		pending,
		subtitle: person.role === 'Admin' ? `${person.source} · Admin` : person.source
	})
	if (person.role !== 'Member' || screen.kind !== 'directory' || Option.isNone(screen.ask)) return content
	return swipeRow<never>(system, {
		actions: personCommands(person, {disabled: Option.isSome(screen.answering)}),
		choose: screen.choose,
		confirmation: Option.getOrUndefined(question(screen, person, 'remove')),
		content,
		id,
		pending
	})
}
