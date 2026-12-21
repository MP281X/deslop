import {Function, Option, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {fact, foldRow, row, rowAction} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {APP_TINTS} from '@deslop/components/tokens'
import {ACTS, type PersonAct} from '@deslop/runtime/shared/identity'

import {actionLabel, answerId, personCommands} from './screen.ts'
import type {PersonRow} from './screen.ts'

import {Fold, foldId} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// An act on a person, with the one mark it has on every surface: Allow filled, Deny secondary, Remove destructive.
function decision(screen: ListedScreen, person: PersonRow, act: PersonAct) {
	return rowAction<never>(
		system,
		{
			destructive: act === 'remove',
			disabled: Option.isSome(screen.answering) || screen.kind !== 'directory' || Option.isNone(screen.ask),
			label: actionLabel(act),
			secondary: act === 'deny',
			spoken: `${actionLabel(act)} ${person.handle}`,
			symbol: ACTS[act].symbol
		},
		el => screen.choose(el.key(act), 'buttonPress', () => Option.some(answerId(act, person.id)))
	)
}

function mark(theme: Theme, person: PersonRow) {
	return LogoTile<never>(system, {letter: person.mark.initial, scheme: theme.scheme})
}

// A request waiting for an answer, Allow and Deny in its row, sent at once; once answered it says so in place, until the page is left.
export function waitingEntry(screen: ListedScreen, theme: Theme, person: PersonRow) {
	return row<never>(system, theme, {
		action: Option.isNone(person.answered)
			? system
					.Column<never>()
					.prop('spacing', 8)
					.children(decision(screen, person, 'deny'), decision(screen, person, 'approve'))
			: undefined,
		id: foldId(Fold.cases.Person.make({id: person.id})),
		label: `${person.name}, ${person.line}`,
		mark: mark(theme, person),
		name: person.name,
		pending: Option.contains(screen.answering, person.id),
		role: 'fact',
		subtitle: person.line,
		subtitleColor: Option.isNone(person.answered) ? APP_TINTS.gateway[theme.scheme] : undefined,
		wrap: true
	})
}

// A member opens in place their account, where they signed in and when they were last active, then Remove, asked first; Remove is also a swipe and a long press away.
export function memberEntry(screen: ListedScreen, theme: Theme, person: PersonRow) {
	const fold = Fold.cases.Person.make({id: person.id})
	const id = foldId(fold)
	const open = Option.exists(screen.fold, found => foldId(found) === id)
	const pending = Option.contains(screen.answering, person.id)
	const content = foldRow<never>(system, theme, {
		expanded: open,
		id,
		label: `${person.name}, ${person.line}`,
		mark: mark(theme, person),
		name: person.name,
		pending,
		subtitle: person.line,
		toggle: el => screen.toggle(el, 'buttonPress', fold)
	})
	const removable = person.role === 'Member' && screen.kind === 'directory' && Option.isNone(person.answered)
	const confirmation = pipe(
		screen.kind === 'directory' ? screen.ask : Option.none(),
		Option.filter(() => removable),
		Option.map(ask => {
			// Removing asks first, in the shared question's words, grown out of the button or the row.
			const asked = Option.filter(ask.prompt, prompt => prompt.id === person.id)
			return {
				action: Option.match(asked, {onNone: Function.constant(ACTS.remove.label), onSome: Struct.get('confirm')}),
				asked: Option.isSome(asked),
				confirm: (el, event) => ask.confirm(el, event, {act: 'remove', id: person.id}),
				dismiss: ask.cancel,
				message: Option.match(asked, {onNone: Function.constant(''), onSome: Struct.get('note')}),
				symbol: ACTS.remove.symbol,
				title: Option.match(asked, {onNone: Function.constant(''), onSome: Struct.get('label')})
			} satisfies AnchoredConfirmation & {readonly message: string}
		})
	)
	const shown = Option.match(confirmation, {
		onNone: () => content,
		onSome: found =>
			swipeRow<never>(system, {
				actions: personCommands(person, {disabled: Option.isSome(screen.answering)}),
				choose: screen.choose,
				// The open row asks from its Remove button; a shut one from the row it was swiped on.
				confirmation: {...found, asked: found.asked && !open},
				content,
				id,
				pending
			})
	})
	return {
		facts: [
			fact<never>(system, theme, {id: `${id}:account`, name: 'Account', value: person.handle}),
			fact<never>(system, theme, {id: `${id}:source`, name: 'Sign-in', value: person.source}),
			...Option.toArray(
				Option.map(person.lastActive, at =>
					fact<never>(system, theme, {
						id: `${id}:active`,
						name: 'Last active',
						value: `${inZone(at, 'day')} · ${inZone(at, 'minute')}`
					})
				)
			),
			...Option.toArray(
				Option.map(confirmation, found =>
					fact<never>(system, theme, {
						action: confirmFrom<never>(system, decision(screen, person, 'remove'), {
							...found,
							asked: found.asked && open
						}),
						id: `${id}:remove`,
						name: 'Access',
						subtitle: 'Ends their browser sessions'
					})
				)
			)
		],
		open,
		shown
	}
}
