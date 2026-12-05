import './board.css'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Sheet} from './design.ts'
import {RestoreSheetFocus} from './layout.ts'

import type {SheetOptions} from '#src/shared/model.ts'

// An app's overview page: its hard header over a body that scrolls, and the sheet its header's actions open.
export function BoardPage<M>(
	h: Html.H<M>,
	header: View.Input<M>,
	body: View.Input<M>,
	sheet?: SheetOptions<View.Input<M>>
) {
	return h.main
		.class('design-board')
		.onMount(RestoreSheetFocus({}))
		.children(header, h.div.class('design-board-body').children(body), sheet !== undefined && Sheet<M, never>(h, sheet))
}

// A full-width band of the body, such as the machine's chart.
export function BoardPanel<M>(h: Html.H<M>, key: string, content: View.Input<M>) {
	return h.section.key(key).class('design-board-panel').children(content)
}

export function BoardNote<M>(h: Html.H<M>, key: string, text: string) {
	return h.p.key(key).attr('role', 'status').class('design-board-note').children(text)
}

// The ruled grid its cells sit in, as many columns as the width holds.
export function BoardCells<M>(h: Html.H<M>, cells: View.Input<M>) {
	return h.ul.key('cells').class('design-board-cells').children(cells)
}

// One cell: a logo tile, a name, the figures at its right and, when it has one, a chart under both.
export function BoardCell<M>(
	h: Html.H<M>,
	options: {
		readonly chart?: View.Input<M>
		readonly figures: View.Input<M>
		readonly key: string
		readonly name: View.Input<M>
		readonly tile: View.Input<M>
	}
) {
	return h.li
		.key(options.key)
		.class('design-board-cell')
		.children(
			options.tile,
			h.div.class('design-board-name').children(options.name),
			h.div.class('design-board-figures').children(options.figures),
			options.chart !== undefined && h.div.class('design-board-chart').children(options.chart)
		)
}
