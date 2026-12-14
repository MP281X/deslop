import {String, Array, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Figure} from '#src/shared/format.ts'
import {breaks, clipped, grid, muted, row, stack, wraps} from '#src/web/styles.ts'

export type KpiItemOptions = {
	readonly color?: string | undefined
	readonly label: string
	// A figure draws its unit one step dimmer, as "492 ms".
	readonly value: string | Figure
}

export type PassStatusOptions = {readonly color?: string | undefined; readonly text: string}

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

// Trips boarding-pass hero: carrier and status over the route's two airport/station codes and its key facts strip.
export function boardingPassHero<M>(
	h: Html.H<M>,
	options: {
		readonly carrier: string
		readonly facts: readonly (KpiItemOptions & {readonly value: string})[]
		readonly from: {readonly city: string; readonly code: string; readonly time: string}
		readonly mark: View.Input<M>
		readonly status?: PassStatusOptions | undefined
		readonly to: {readonly city: string; readonly code: string; readonly time: string}
	}
) {
	return h.div
		.key('pass-hero')
		.class('split-pass')
		.style({...stack, borderBlockEnd: '1px solid var(--hairline)'})
		.children(
			h.div
				.style({
					...row,
					borderBlockEnd: '1px solid var(--hairline)',
					gap: '8px',
					justifyContent: 'space-between',
					padding: '8px 12px'
				})
				.children(
					h.span.style({...muted, fontSize: '14px', fontWeight: '600'}).children(options.carrier),
					Predicate.isNotUndefined(options.status) &&
						h.span
							.style({
								...(Predicate.isUndefined(options.status.color) ? {} : {'--badge-tone': options.status.color}),
								background: 'color-mix(in oklch, var(--badge-tone, var(--ink3)) 10%, transparent)',
								border: '1px solid color-mix(in oklch, var(--badge-tone, var(--hairline)) 45%, var(--hairline))',
								color: 'var(--badge-tone, var(--ink3))',
								display: 'inline-flex',
								flex: 'none',
								fontSize: '13px',
								fontWeight: '600',
								lineHeight: '1.35',
								padding: '0 4px'
							})
							.children(options.status.text)
				),
			h.div
				.style({
					...grid,
					alignItems: 'center',
					gap: '12px',
					gridTemplateColumns: 'minmax(0, auto) minmax(44px, 1fr) minmax(0, auto)',
					padding: '12px'
				})
				.children(
					h.div
						.class('split-pass-end')
						.style({...stack, gap: '0'})
						.children(
							h.span
								.class('split-pass-code')
								.style({...breaks, maxWidth: '100%'})
								.attr('data-name', options.from.code.length > 4 ? '' : undefined)
								.children(options.from.code),
							!String.isEmpty(options.from.city) &&
								h.span.style({...breaks, ...muted, fontSize: '13px', maxWidth: '100%'}).children(options.from.city),
							!String.isEmpty(options.from.time) &&
								h.span
									.style({fontSize: '14px', fontVariantNumeric: 'tabular-nums', fontWeight: '500'})
									.children(options.from.time)
						),
					h.span
						.class('split-pass-mid')
						.style({...row, color: 'var(--ink)', gap: '8px'})
						.attr('aria-hidden', 'true')
						.children(options.mark),
					h.div
						.class('split-pass-end')
						.style({...stack, gap: '0'})
						.attr('data-align', 'end')
						.children(
							h.span
								.class('split-pass-code')
								.style({...breaks, maxWidth: '100%'})
								.attr('data-name', options.to.code.length > 4 ? '' : undefined)
								.children(options.to.code),
							!String.isEmpty(options.to.city) &&
								h.span.style({...breaks, ...muted, fontSize: '13px', maxWidth: '100%'}).children(options.to.city),
							!String.isEmpty(options.to.time) &&
								h.span
									.style({fontSize: '14px', fontVariantNumeric: 'tabular-nums', fontWeight: '500'})
									.children(options.to.time)
						)
				),
			Array.isReadonlyArrayNonEmpty(options.facts) &&
				h.div
					.style({
						...grid,
						...clipped,
						borderBlockStart: '1px solid var(--hairline)',
						gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 96px), 1fr))'
					})
					.children(
						Array.map(options.facts, fact =>
							h.div
								.key(fact.label)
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
									h.small.children(fact.label),
									h.strong.style(Predicate.isUndefined(fact.color) ? {} : {color: fact.color}).children(fact.value)
								)
						)
					)
		)
}
