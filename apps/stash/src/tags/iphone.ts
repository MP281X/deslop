import {Array, Boolean, Function} from 'effect'

import {neutralTint} from '@deslop/components/native/expo-ui'

import type {StashScreen} from '#app'

import {system} from '#notes/iphone.ts'

const SELECTED = {$type: 'accessibilityAddTraits', traits: ['isSelected']}

// The tags to narrow the notes by, as the system's menu.
export function tagMenu(screen: StashScreen) {
	return system
		.Stack<never>()
		.prop('modifiers', [
			{$type: 'padding', horizontal: 8, vertical: 4},
			{$type: 'controlSize', size: 'small'}
		])
		.children(
			system
				.Menu<never>()
				.prop('label', 'Tags')
				.prop(
					'systemImage',
					Boolean.match(screen.tag === undefined, {
						onFalse: Function.constant('checkmark'),
						onTrue: Function.constant('line.3.horizontal.decrease')
					})
				)
				.prop('modifiers', [
					{$type: 'buttonStyle', style: 'glass'},
					{$type: 'fixedSize', horizontal: true},
					neutralTint,
					...Boolean.match(screen.tag === undefined, {
						onFalse: () => [SELECTED, {$type: 'accessibilityLabel', label: `Tags: ${screen.tag}`}],
						onTrue: Array.empty
					})
				])
				.children(
					Array.map([undefined, ...screen.tags], tag =>
						screen.filter(
							system
								.Button<never>()
								.key(tag?.tag ?? 'all')
								.prop('label', tag?.tag ?? 'All tags')
								.prop(
									'systemImage',
									Boolean.match(screen.tag === tag?.tag, {
										onFalse: Function.constUndefined,
										onTrue: Function.constant('checkmark')
									})
								)
								.prop(
									'modifiers',
									Boolean.match(screen.tag === tag?.tag, {onFalse: Array.empty, onTrue: () => [SELECTED]})
								),
							'buttonPress',
							tag?.tag
						)
					)
				)
		)
}
