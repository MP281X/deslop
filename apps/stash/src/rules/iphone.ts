import {Array, Boolean, Function} from 'effect'

import {unavailable} from '@deslop/components/native/navigation'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import type {TagPage} from './screen.ts'

import {noteRows, section, system} from '#home/iphone.ts'
import type {PhoneHost} from '#home/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

// A tag's living page: its rules under their headings, each with how many notes it cites, then the notes it was distilled from.
export function TagDetail(h: PhoneHost, screen: StashScreen, scheme: Scheme, page: TagPage) {
	if (screen.failed) return unavailable(system, 'Couldn’t load rules', 'Retry', screen.retry)
	return system
		.List<never>()
		.key(`tag:${page.tag}`)
		.prop('modifiers', [{$type: 'listStyle', style: 'plain'}])
		.children(
			system
				.Text<never>()
				.key('title')
				.prop('text', page.title)
				.prop('modifiers', [
					{$type: 'font', textStyle: 'headline'},
					{$type: 'accessibilityAddTraits', traits: ['isHeader']},
					{$type: 'listRowSeparator', visibility: 'hidden'}
				]),
			Boolean.match(page.written, {
				onFalse: () =>
					system
						.Text<never>()
						.key('unwritten')
						.prop('text', 'No rules yet')
						.prop('modifiers', [{$type: 'font', size: 13}, SECONDARY]),
				onTrue: Function.constUndefined
			}),
			Array.map(page.headings, heading =>
				section(
					`heading:${heading.heading}`,
					heading.heading,
					Array.map(heading.rules, (rule, index) =>
						system
							.Stack<never>()
							.key(`${index}`)
							.prop('alignment', 'firstTextBaseline')
							.prop('spacing', 8)
							.children(
								system
									.Text<never>()
									.prop('text', rule.rule)
									.prop('modifiers', [
										{$type: 'font', size: 15},
										{$type: 'frame', alignment: 'leading', maxWidth: 10_000}
									]),
								system
									.Text<never>()
									.prop('text', `[${rule.cited}]`)
									.prop('modifiers', [{$type: 'font', size: 12}, {$type: 'monospacedDigit'}, SECONDARY])
							)
					)
				)
			),
			section('notes', 'Notes', noteRows(h, screen, scheme, page.notes))
		)
}
