import {Function, Option, pipe} from 'effect'

import {frame, font} from '@expo/ui/swift-ui/modifiers'

import {system} from '@deslop/components/native/grouped'
import {list, row, section} from '@deslop/components/native/pane'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'
import {UserId} from '@deslop/runtime/shared/auth'

import {Mark} from './screen.ts'
import type {AuthRow} from './screen.ts'

import {Pane, paneId} from '#home/screen.ts'

const PORTRAITS = {dark: '#2c2c2e', light: '#e5e5ea'}
const SIZE = 30

// A person's row in the list: their name, and for someone waiting how long, in the warning colour.
export function personEntry(scheme: Scheme, person: AuthRow) {
	const avatar = Option.liftPredicate(person.mark, Mark.isAnyOf(['Avatar']))
	return row<never>(system, {
		color: person.waiting ? palettes[scheme].warning : undefined,
		id: paneId(Pane.cases.Person.make({id: UserId.make(person.item.id)})),
		// Their picture in a circle on the neutral tile, or their initial where they have none.
		mark: system
			.Stack<never>()
			.prop('modifiers', [
				frame({height: SIZE, width: SIZE}),
				{$type: 'background', style: {color: PORTRAITS[scheme], type: 'color'}},
				{$type: 'clipShape', shape: 'circle'}
			])
			.children(
				pipe(
					avatar,
					Option.flatMap(found => found.url),
					Option.match({
						onNone: () =>
							system
								.Text<never>()
								.prop('text', Option.match(avatar, {onNone: Function.constant(''), onSome: found => found.initial}))
								.prop('modifiers', [font({textStyle: 'footnote', weight: 'bold'})]),
						onSome: url => system.sourceImage<never>(url, [{$type: 'aspectRatio', contentMode: 'fill'}])
					})
				)
			),
		name: person.item.title,
		value: person.waiting ? Option.getOrUndefined(person.item.trailing) : undefined
	})
}

// A person's page: when they asked to join, or since when they have been in. Approve and Deny are its toolbar's.
export function personPage(person: AuthRow) {
	return list<never>(system, {
		key: `person:${person.item.id}`,
		rows: section<never>(
			system,
			'person',
			'',
			row<never>(system, {
				id: 'since',
				name: person.waiting ? 'Requested' : 'Joined',
				value: Option.getOrElse(person.item.trailing, Function.constant('—'))
			})
		)
	})
}
