import {Array, Boolean, Function} from 'effect'

import {neutralTint} from '@deslop/components/native/expo-ui'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {system} from '#notes/iphone.ts'

const SELECTED = {$type: 'accessibilityAddTraits', traits: ['isSelected']}

// The tags to narrow the notes by, above them: the chosen one the ink on the canvas, the others the tile's colour, in both schemes.
export function tagPills(scheme: Scheme, screen: StashScreen) {
	if (Array.isReadonlyArrayEmpty(screen.tags)) return undefined
	const palette = palettes[scheme]
	return system
		.Scroll<never>()
		.prop('axes', 'horizontal')
		.prop('modifiers', [{$type: 'scrollIndicators', visibility: 'hidden'}])
		.children(
			system
				.Stack<never>()
				.prop('spacing', 6)
				.prop('modifiers', [{$type: 'padding', horizontal: 8, vertical: 4}])
				.children(
					Array.map([undefined, ...Array.map(screen.tags, entry => entry.tag)], tag => {
						const chosen = screen.tag === tag
						return screen.filter(
							system
								.Button<never>()
								.key(tag ?? 'all')
								.prop('label', tag ?? 'All')
								.prop('modifiers', [
									{$type: 'buttonStyle', style: 'plain'},
									{$type: 'font', size: 13, weight: 'medium'},
									{$type: 'fixedSize', horizontal: true},
									{$type: 'padding', horizontal: 12, vertical: 6},
									{
										$type: 'foregroundStyle',
										style: {
											color: Boolean.match(chosen, {onFalse: () => palette.ink, onTrue: () => palette.canvas}),
											type: 'color'
										}
									},
									{
										$type: 'background',
										cornerRadius: 16,
										shape: 'roundedRectangle',
										style: {
											color: Boolean.match(chosen, {onFalse: () => palette.control, onTrue: () => palette.ink}),
											type: 'color'
										}
									},
									...Boolean.match(chosen, {onFalse: Array.empty, onTrue: () => [SELECTED]})
								]),
							'buttonPress',
							tag
						)
					})
				)
		)
}

// The tags as a menu under the notes, where the open Duo's list is too narrow for pills.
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
