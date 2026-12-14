import {Array, Option, pipe} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {Modifier} from '@deslop/components/native/modifiers'
import type {TextStyle} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {systemColor} from '@deslop/components/system-colors'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import {answerId} from './screen.ts'
import type {AuthRow} from './screen.ts'

import {DENIED_COLOR, Pane, paneId} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

const PORTRAITS = {dark: '#2c2c2e', light: '#e5e5ea'}
// A portrait's size and its initial's text style: small beside a row's name, large heading the person's page.
type Face = {readonly initial: TextStyle; readonly size: number}

// Their picture in a circle on the neutral tile, drawn at its size, or their initial where they have none.
function portrait(scheme: Scheme, person: AuthRow, face: Face) {
	const frame = Modifier.cases.frame.make({height: Option.some(face.size), width: Option.some(face.size)})
	return system
		.Stack<never>()
		.prop('modifiers', [
			frame,
			Modifier.cases.background.make({style: PORTRAITS[scheme]}),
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

// One answer as a round glass button on the waiting person's row: the system's mark in the answer's colour, Approve filled as the one to take.
function answerButton(
	screen: ListedScreen,
	options: {
		readonly color: string
		readonly disabled: boolean
		readonly id: ReturnType<typeof answerId>
		readonly label: string
		readonly prominent: boolean
		readonly symbol: SFSymbol
	}
) {
	return screen.toolbar.choose(
		system
			.Button<never>()
			.key(options.id)
			.prop('label', options.label)
			.prop('systemImage', options.symbol)
			.prop('modifiers', [
				Modifier.cases.labelStyle.make({style: 'iconOnly'}),
				Modifier.cases.accessibilityLabel.make({label: options.label}),
				Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
				Modifier.cases.buttonStyle.make({style: options.prominent ? 'glassProminent' : 'glass'}),
				Modifier.cases.buttonBorderShape.make({shape: 'circle'}),
				Modifier.cases.controlSize.make({size: 'large'}),
				Modifier.cases.tint.make({tint: options.color}),
				Modifier.cases.disabled.make({disabled: options.disabled})
			]),
		'buttonPress',
		() => (options.disabled ? Option.none() : Option.some(options.id))
	)
}

// A person waiting to join, first in the list: their face and name over their handle and how long ago they asked, and Deny and Approve, so answering takes one tap from the list: Deny asks first, from its own button, and while the answer is on its way the row waits in place.
export function personEntry(screen: ListedScreen, theme: Theme, person: AuthRow) {
	const disabled = Option.isSome(screen.answering)
	return row<never>(system, theme, {
		action:
			person.waiting && screen.kind === 'directory'
				? pipe(
						screen.deny,
						Option.map(deny =>
							system
								.Stack<never>()
								.key('answers')
								.prop('spacing', 10)
								.children(
									confirmFrom<never>(
										system,
										answerButton(screen, {
											color: systemColor(theme.scheme, DENIED_COLOR),
											disabled,
											id: answerId('deny', person.item.id),
											label: `Deny ${person.item.title}`,
											prominent: false,
											symbol: 'xmark'
										}),
										{
											action: 'Deny',
											asked: Option.exists(deny.prompt, asked => asked.id === person.item.id),
											confirm: (el, event) => deny.confirm(el, event, person.item.id),
											dismiss: deny.cancel,
											title: `Deny ${person.item.title}?`
										}
									),
									answerButton(screen, {
										color: iphonePalettes[theme.scheme].ink,
										disabled,
										id: answerId('approve', person.item.id),
										label: `Approve ${person.item.title}`,
										prominent: true,
										symbol: 'checkmark'
									})
								)
						),
						Option.getOrUndefined
					)
				: undefined,
		id: paneId(Pane.cases.Person.make({id: person.item.id})),
		mark: portrait(theme.scheme, person, {initial: 'subheadline', size: 40}),
		name: person.item.title,
		pending: Option.contains(screen.answering, person.item.id),
		subtitle: Option.getOrElse(person.asked, () => person.item.line)
	})
}

// A member's row in the list: their name, and the day they joined.
export function memberEntry(theme: Theme, person: AuthRow) {
	return row<never>(system, theme, {
		id: paneId(Pane.cases.Person.make({id: person.item.id})),
		name: person.item.title,
		value: Option.getOrUndefined(person.item.trailing)
	})
}

// A person's page: their face and name, then one field per fact. Someone waiting is answered from their row.
export function personPage(theme: Theme, person: AuthRow) {
	return list<never>(system, {
		key: `person:${person.item.id}`,
		rows: [
			system
				.Section<never>()
				.key('face')
				.prop('modifiers', [Modifier.cases.listRowBackground.make({color: '#00000000'})])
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
										.prop('text', person.item.title)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')}),
											Modifier.cases.lineLimit.make({limit: 2})
										])
								)
						)
				),
			section<never>(system, 'person', '', [
				row<never>(system, theme, {id: 'username', name: 'Username', value: person.facts.username}),
				row<never>(system, theme, {id: 'sign-in', name: 'Sign-in', value: person.facts.signIn}),
				...(person.waiting ? [] : [row<never>(system, theme, {id: 'role', name: 'Role', value: person.facts.role})]),
				...Array.map(Option.toArray(person.item.trailing), since =>
					row<never>(system, theme, {id: 'since', name: person.waiting ? 'Requested' : 'Joined', value: since})
				)
			])
		]
	})
}
