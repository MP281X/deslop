import type {Native} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {String} from 'effect'

import {nativeStyles} from './theme.ts'

import type {SearchOptions} from '#src/shared/search.ts'
import {palettes} from '#src/shared/styles.ts'
import type {Scheme} from '#src/shared/styles.ts'

// The pane sits in a UIKit screen stack, not a SwiftUI NavigationStack for .searchable to attach to.
export function Search<M>(h: Native.H<M>, options: SearchOptions, scheme: Scheme) {
	const styles = nativeStyles(scheme)
	const palette = palettes[scheme]
	const clear = options.clear(
		options.clear(
			h.view
				.style({alignItems: 'center', justifyContent: 'center', minHeight: 44, width: 44})
				.prop('accessibilityLabel', 'Clear search')
				.prop('accessibilityRole', 'button')
				.children(h.text.style({...styles.line, fontSize: 20}).children('×')),
			'press'
		),
		'accessibilityTap'
	)
	return h.view
		.key('search')
		.style({
			alignItems: 'center',
			backgroundColor: palette.control,
			borderRadius: styles.field.borderRadius,
			flexDirection: 'row',
			marginBottom: 8,
			paddingLeft: 12
		})
		.children(
			h.view
				.style({borderColor: palette.secondary, borderRadius: 5, borderWidth: 1.5, height: 10, width: 10})
				.children(
					h.view.style({
						backgroundColor: palette.secondary,
						borderRadius: 1,
						bottom: -2,
						height: 1.5,
						position: 'absolute',
						right: -4,
						transform: [{rotate: '45deg'}],
						width: 5
					})
				),
			options
				.input(h.input, 'input')
				.style({...styles.body, flex: 1, minHeight: styles.field.minHeight, paddingHorizontal: 10})
				.prop('accessibilityLabel', options.label)
				.prop('autoCapitalize', 'none')
				.prop('autoCorrect', false)
				.prop('placeholderTextColor', palette.secondary)
				.prop('returnKeyType', 'search')
				.prop('submitBehavior', 'blurAndSubmit')
				.placeholder(options.label)
				.value(options.value),
			String.isNonEmpty(options.value) && Pressable(h, {element: clear, props: {}})
		)
}
