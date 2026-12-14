import {String, Array, Predicate} from 'effect'

import type {Html} from 'effect/ui/html'

import type {Figure} from '#src/shared/format.ts'
import {row, stack, wraps} from '#src/web/styles.ts'

export type KpiItemOptions = {
	readonly color?: string | undefined
	readonly label: string
	// A figure draws its unit one step dimmer, as "492 ms".
	readonly value: string | Figure
}

// Figures straight on the canvas, each under its label, side by side.
export function kpiStrip<M>(h: Html.H<M>, key: string, items: readonly KpiItemOptions[]) {
	if (Array.isReadonlyArrayEmpty(items)) return false as const
	return h.div
		.key(key)
		.class('split-kpis')
		.style({...row, ...wraps, alignItems: 'start', gap: '8px 24px'})
		.children(
			Array.map(items, item =>
				h.div
					.key(item.label)
					.class('split-kpi')
					.style({...stack, gap: '4px'})
					.children(
						h.small.children(item.label),
						h.strong
							.style(Predicate.isUndefined(item.color) ? {} : {color: item.color})
							.children(
								Predicate.isString(item.value)
									? item.value
									: [
											item.value.prefix,
											item.value.value,
											!String.isEmpty(item.value.unit) && h.i.children(item.value.unit)
										]
							)
					)
			)
		)
}
