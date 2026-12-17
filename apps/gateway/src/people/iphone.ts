import {Function, Option, Struct} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {row, rowAction} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {ACTS, type PersonAct} from '@deslop/runtime/shared/identity'

import {answerId, personCommands, personLine} from './screen.ts'
import type {PersonRow} from './screen.ts'

import {Pane, paneId} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// Each answer's SF Symbol beside its word.
const ACT_SYMBOLS = {approve: 'checkmark', deny: 'xmark', remove: 'person.badge.minus'} as const satisfies Record<
	PersonAct,
	SFSymbol
>

// A waiting sign-in's answer, sent at once: Approve filled in the text colour, Deny beside it in red. The row waits in place, dimmed, until the answer lands.
function decision(screen: ListedScreen, person: PersonRow, act: PersonAct) {
	return rowAction<never>(
		system,
		{
			destructive: act !== 'approve',
			disabled: Option.isSome(screen.answering) || screen.kind !== 'directory' || Option.isNone(screen.ask),
			label: ACTS[act].label,
			spoken: `${ACTS[act].label} ${person.handle}`,
			symbol: ACT_SYMBOLS[act]
		},
		el => screen.choose(el.key(act), 'buttonPress', () => Option.some(answerId(act, person.id)))
	)
}

export function personEntry(screen: ListedScreen, theme: Theme, person: PersonRow) {
	const id = paneId(Pane.cases.Person.make({id: person.id}))
	const pending = Option.contains(screen.answering, person.id)
	// A request says how long it has waited; a member, where they signed in from and whether they administer.
	const content = row<never>(system, theme, {
		action: person.waiting
			? system
					.Stack<never>()
					.prop('spacing', 8)
					.children(decision(screen, person, 'deny'), decision(screen, person, 'approve'))
			: undefined,
		id,
		label: `${person.handle}, ${person.source}, ${person.role}, ${person.age}`,
		mark: LogoTile<never>(system, {letter: person.mark.initial, scheme: theme.scheme}),
		name: person.name,
		pending,
		subtitle: person.waiting ? `${person.source} · ${person.age}` : personLine(person)
	})
	if (person.role !== 'Member' || screen.kind !== 'directory') return content
	return Option.match(screen.ask, {
		onNone: () => content,
		onSome: ask => {
			// Removing a member asks first, in the shared question's words, grown out of their row; the row stays wrapped whether or not it asks.
			const asked = Option.filter(ask.prompt, prompt => prompt.id === person.id)
			const confirmation = {
				action: Option.match(asked, {onNone: Function.constant(ACTS.remove.label), onSome: Struct.get('confirm')}),
				asked: Option.isSome(asked),
				confirm: (el, event) => ask.confirm(el, event, {act: 'remove', id: person.id}),
				dismiss: ask.cancel,
				message: Option.match(asked, {onNone: Function.constant(''), onSome: Struct.get('note')}),
				symbol: ACT_SYMBOLS.remove,
				title: Option.match(asked, {onNone: Function.constant(''), onSome: Struct.get('label')})
			} satisfies AnchoredConfirmation & {readonly message: string}
			return swipeRow<never>(system, {
				actions: personCommands(person, {disabled: Option.isSome(screen.answering)}),
				choose: screen.choose,
				confirmation,
				content,
				id,
				pending
			})
		}
	})
}
