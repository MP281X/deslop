import {Array} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Segmented} from './controls.ts'

import type {PaneLeaf, ToolbarMenuItemOptions, ToolbarOptions} from '#src/shared/model.ts'

export type ProcessRowOptions<M> = {
	cpu: string
	depth?: number | undefined
	id: string
	line: string
	memory: string
	title: string
	trend: PaneLeaf<View.Input<M>>
}

export function ProcessTable<M>(h: Html.H<M>, rows: readonly ProcessRowOptions<M>[]) {
	return h.table.class('design-process-table').children(
		h.thead.children(
			h.tr.children(
				Array.map(['Process', 'Memory', 'CPU', 'Trend'], label => h.th.key(label).attr('scope', 'col').children(label))
			)
		),
		h.tbody.children(
			Array.map(rows, row =>
				h.tr.key(row.id).children(
					h.th
						.attr('scope', 'row')
						.style({paddingInlineStart: `${8 + (row.depth ?? 0) * 8}px`})
						.children(row.title, h.small.children(row.line)),
					h.td.children(row.memory),
					h.td.children(row.cpu),
					h.td.children(row.trend)
				)
			)
		)
	)
}

export function FactStrip<M>(
	h: Html.H<M>,
	facts: readonly {label: string; value: string}[],
	reach: readonly ToolbarMenuItemOptions[],
	choose: ToolbarOptions['choose']
) {
	return h.dl.class('design-fact-strip').children(
		Array.map(facts, fact => h.div.key(fact.label).children(h.dt.children(fact.label), h.dd.children(fact.value))),
		Array.isReadonlyArrayNonEmpty(reach) &&
			h.div.children(h.dt.children('Reach'), h.dd.children(Segmented(h, 'Reach', reach, choose)))
	)
}

export function MachineTable<M>(
	h: Html.H<M>,
	charts: readonly PaneLeaf<View.Input<M>>[],
	figures: readonly {label: string; value: string}[],
	range: string
) {
	return h.div.class('design-machine').children(
		h.div
			.class('design-machine-charts')
			.children(
				Array.map(figures, (figure, index) =>
					h.section
						.key(figure.label)
						.children(h.header.children(h.b.children(figure.label), h.strong.children(figure.value)), charts[index])
				)
			),
		h.div
			.class('design-workload-columns')
			.attr('aria-hidden', 'true')
			.children(
				Array.map(['Workload', 'Port or site', 'Memory', 'CPU', `CPU · ${range}`], title =>
					h.span.key(title).children(title)
				)
			)
	)
}
