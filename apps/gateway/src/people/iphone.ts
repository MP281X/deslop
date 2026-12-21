import {Function, Option, Struct, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import {inZone} from '@deslop/components/format'
import {iconModifiers, swipeRow} from '@deslop/components/native/commands'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {fact, foldRow, row, rowAction} from '@deslop/components/native/pane'
import {neutralTint, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {ACTS} from '@deslop/runtime/shared/identity'
import type {PersonAct} from '@deslop/runtime/shared/identity'

import {actionLabel, answerId, personCommands} from './screen.ts'
import type {PersonRow} from './screen.ts'
import {GITHUB_MARKS} from './shared.ts'

import {Fold, foldId} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// No act can be sent: one is on its way, or the list is a saved copy that cannot answer.
function held(screen: ListedScreen) {
	return Option.isSome(screen.answering) || screen.kind !== 'directory' || Option.isNone(screen.ask)
}

function mark(theme: Theme, person: PersonRow) {
	return LogoTile<never>(system, {letter: person.mark.initial, scheme: theme.scheme})
}

// Where a request signed in from, as a mark in the line's ink: GitHub's logo, or the globe for any other sign-in.
function signInMark(theme: Theme, person: PersonRow) {
	if (person.source === 'GitHub') {
		return system.sourceImage<never>(GITHUB_MARKS[theme.scheme], [
			Modifier.cases.frame.make({height: Option.some(14), width: Option.some(14)}),
			Modifier.cases.accessibilityHidden.make({hidden: true})
		])
	}
	return system
		.Image<never>()
		.prop('systemName', 'globe')
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('footnote')}),
			SECONDARY,
			Modifier.cases.accessibilityHidden.make({hidden: true})
		])
}

// An answer to a request as its symbol alone in a circle, Deny in clear glass and Allow filled, read aloud with whom it answers, such as `Allow @nora`.
function answer(screen: ListedScreen, person: PersonRow, act: PersonAct) {
	const allow = act === 'approve'
	return screen.choose(
		system
			.Button<never>()
			.key(act)
			.prop('label', actionLabel(act))
			.prop('systemImage', allow ? 'checkmark' : 'xmark')
			.prop('modifiers', [
				Modifier.cases.disabled.make({disabled: held(screen)}),
				Modifier.cases.buttonStyle.make({style: allow ? 'glassProminent' : 'glass'}),
				Modifier.cases.buttonBorderShape.make({shape: 'circle'}),
				Modifier.cases.foregroundStyle.make({
					style: allow ? PlatformColor('systemBackground') : {hierarchical: 'primary'}
				}),
				neutralTint,
				Modifier.cases.controlSize.make({size: 'small'}),
				Modifier.cases.frame.make({height: Option.some(44), width: Option.some(44)}),
				...iconModifiers(`${actionLabel(act)} ${person.handle}`)
			]),
		'buttonPress',
		() => Option.some(answerId(act, person.id))
	)
}

// A request waiting for an answer, Deny and Allow side by side in its row, sent at once; once answered it says so in place, until the directory reflects it.
export function waitingEntry(screen: ListedScreen, theme: Theme, person: PersonRow) {
	return row<never>(system, theme, {
		action: Option.isNone(person.answered)
			? system
					.Stack<never>()
					.prop('spacing', 0)
					.children(answer(screen, person, 'deny'), answer(screen, person, 'approve'))
			: undefined,
		// The line under the name, one line in any column: the mark of where it signed in, then how long it has waited or its answer, such as `1 h`.
		figures: system
			.Stack<never>()
			.prop('spacing', 4)
			.children(
				signInMark(theme, person),
				system
					.Text<never>()
					.prop('text', person.brief)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
						SECONDARY,
						Modifier.cases.lineLimit.make({limit: 1})
					])
			),
		id: foldId(Fold.cases.Person.make({id: person.id})),
		label: `${person.name}, ${person.line}`,
		mark: mark(theme, person),
		name: person.name,
		pending: Option.contains(screen.answering, person.id),
		role: 'fact',
		// The name wraps whole, so two long handles never read alike; the line under it keeps one line.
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
						action: confirmFrom<never>(
							system,
							rowAction<never>(
								system,
								{
									destructive: true,
									disabled: held(screen),
									label: actionLabel('remove'),
									spoken: `${actionLabel('remove')} ${person.handle}`,
									symbol: ACTS.remove.symbol
								},
								el => screen.choose(el.key('remove'), 'buttonPress', () => Option.some(answerId('remove', person.id)))
							),
							{...found, asked: found.asked && open}
						),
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
