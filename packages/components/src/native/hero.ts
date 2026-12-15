import {Modifier} from './modifiers.ts'
import type {ButtonElement, Leaf} from './pane.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {SFSymbol} from '#src/shared/model.ts'

// A secondary Liquid Glass capsule action button with an optional SF Symbol, such as quick profile links.
export function glassAction<M>(
	ui: SwiftUI,
	options: {readonly key: string; readonly label: string; readonly symbol: SFSymbol; readonly tint: string},
	press: (el: ButtonElement<M>) => Leaf<M>
) {
	return press(
		ui
			.Button<M>()
			.key(options.key)
			.prop('label', options.label)
			.prop('systemImage', options.symbol)
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'glass'}),
				Modifier.cases.buttonBorderShape.make({shape: 'capsule'}),
				Modifier.cases.controlSize.make({size: 'small'}),
				Modifier.cases.tint.make({tint: options.tint})
			])
	)
}
