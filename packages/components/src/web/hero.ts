import {Array, Predicate} from 'effect'

import type {Html} from 'effect/ui/html'

import {clipped, grid, stack} from '#src/web/styles.ts'

export type KpiItemOptions = {readonly color?: string | undefined; readonly label: string; readonly value: string}

// A metric strip on the canvas, each figure under its label.
export function kpiStrip<M>(h: Html.H<M>, key: string, items: readonly KpiItemOptions[]) {
	if (Array.isReadonlyArrayEmpty(items)) return false
	return h.div
		.key(key)
		.class('split-kpis')
		.style({
			...grid,
			...clipped,
			borderBlockEnd: '1px solid var(--hairline)',
			gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 116px), 1fr))'
		})
		.children(
			Array.map(items, item =>
				h.div
					.key(item.label)
					.class('split-kpi')
					.style({
						...stack,
						borderBlockEnd: '1px solid var(--hairline)',
						borderInlineEnd: '1px solid var(--hairline)',
						gap: '4px',
						marginBlockEnd: '0',
						marginInlineEnd: '0',
						padding: '8px 12px'
					})
					.children(
						h.small.children(item.label),
						h.strong.style(Predicate.isUndefined(item.color) ? {} : {color: item.color}).children(item.value)
					)
			)
		)
}
