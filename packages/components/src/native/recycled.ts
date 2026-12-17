import {Option} from 'effect'

import {Modifier} from './modifiers.ts'
import type {TextStyle} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

export function systemText<M>(ui: SwiftUI, text: string, textStyle: TextStyle, modifiers: readonly Modifier[] = []) {
	return ui
		.Text<M>()
		.prop('text', text)
		.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some(textStyle)}), ...modifiers])
}
