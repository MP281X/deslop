import './system.css'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'
import {RowButton, RowFoldGap} from './table.ts'

// The row button covers the summary only. Links beside it keep their own hit targets.
export function InlineExpand<M>(
	h: Html.H<M>,
	options: {
		readonly badges: View.Input<M>
		readonly detail: View.Input<M>
		readonly expanded: boolean
		readonly key: string
		readonly label: string
		readonly mark: View.Input<M>
		readonly name: string
		readonly toggle: (button: ReturnType<typeof RowButton<M>>) => ReturnType<typeof RowButton<M>>
		readonly value: View.Input<M>
	}
) {
	return h.div
		.key(options.key)
		.class('ui-inline-expand')
		.attr('role', 'listitem')
		.children(
			h.div
				.class('ui-tr')
				.children(
					RowFoldGap(h).children(Icon(h, 'chevron.right', 14)),
					options.mark,
					options
						.toggle(RowButton(h, {label: options.label}).attr('aria-expanded', options.expanded ? 'true' : 'false'))
						.children(options.name),
					h.div.class('ui-inline-badges').children(options.badges),
					options.value
				),
			options.expanded && h.div.class('ui-inline-content').children(options.detail)
		)
}
