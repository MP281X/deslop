import type {Native} from '@effect/ui-native'

import {Option, String} from 'effect'

import {Modifier, SECONDARY} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

export type Content<M> = Native.NoTextInput<M>
export type Leaf<M> = Exclude<Content<M>, readonly unknown[]>

// A section's name: footnote semibold, as the web's 13 px group heading, in sentence case.
const HEADER = Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')})

// A list's section, its name over its rows in the secondary ink, as the web heads a group; an empty name draws none.
export function section<M>(ui: SwiftUI, key: string, title: string, rows: Content<M>) {
	return ui
		.Section<M>()
		.key(key)
		.children(
			!String.isEmpty(title) &&
				ui
					.Slot<M>()
					.prop('name', 'header')
					.children(ui.Text<M>().prop('text', title).prop('modifiers', [HEADER, SECONDARY])),
			ui.Slot<M>().prop('name', 'content').children(rows)
		)
}
