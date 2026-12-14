import {String, Array, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {breaks, clipped, grid, muted, row, stack} from '#src/web/styles.ts'

export type KpiItemOptions = {readonly color?: string | undefined; readonly label: string; readonly value: string}

export type PassStatusOptions = {readonly color?: string | undefined; readonly text: string}

// Sharp Lyra metric strip directly on the canvas, each figure in Geist Mono under its uppercase label.
export function kpiStrip<M>(h: Html.H<M>, key: string, items: readonly KpiItemOptions[]) {
	if (Array.isReadonlyArrayEmpty(items)) return false
	return h.div
		.key(key)
		.class('split-kpis')
		.style({
			...grid,
			...clipped,
			borderBlockEnd: '1px solid var(--lyra-border)',
			gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 116px), 1fr))'
		})
		.children(
			Array.map(items, item =>
				h.div
					.key(item.label)
					.class('split-kpi')
					.style({
						...stack,
						borderBlockEnd: '1px solid var(--lyra-border-subtle)',
						borderInlineEnd: '1px solid var(--lyra-border-subtle)',
						gap: '3px',
						marginBlockEnd: '-1px',
						marginInlineEnd: '-1px',
						padding: '10px 14px'
					})
					.children(
						h.small.children(item.label),
						h.strong.style(Predicate.isUndefined(item.color) ? {} : {color: item.color}).children(item.value)
					)
			)
		)
}

// Trips boarding-pass hero: carrier and status over the route's two airport/station codes and its key facts strip.
export function boardingPassHero<M>(
	h: Html.H<M>,
	options: {
		readonly carrier: string
		readonly facts: readonly KpiItemOptions[]
		readonly from: {readonly city: string; readonly code: string; readonly time: string}
		readonly hue: string
		readonly mark: View.Input<M>
		readonly status?: PassStatusOptions | undefined
		readonly to: {readonly city: string; readonly code: string; readonly time: string}
	}
) {
	return h.div
		.key('pass-hero')
		.class('split-pass')
		.style({...stack, '--split-hue': options.hue, borderBlockEnd: '1px solid var(--lyra-border)'})
		.children(
			h.div
				.style({
					...row,
					borderBlockEnd: '1px solid var(--lyra-border-subtle)',
					gap: '8px',
					justifyContent: 'space-between',
					padding: '10px 14px'
				})
				.children(
					h.span.style({...muted, fontSize: '15px', fontWeight: '600'}).children(options.carrier),
					Predicate.isNotUndefined(options.status) &&
						h.span
							.style({
								...(Predicate.isUndefined(options.status.color) ? {} : {'--badge-tone': options.status.color}),
								background: 'color-mix(in oklch, var(--badge-tone, var(--lyra-muted)) 10%, transparent)',
								border: '1px solid color-mix(in oklch, var(--badge-tone, var(--lyra-border)) 45%, var(--lyra-border))',
								color: 'var(--badge-tone, var(--lyra-muted))',
								display: 'inline-flex',
								flex: 'none',
								fontSize: '13px',
								fontWeight: '600',
								lineHeight: '1.35',
								padding: '2px 6px'
							})
							.children(options.status.text)
				),
			h.div
				.style({
					...grid,
					alignItems: 'center',
					gap: '12px',
					gridTemplateColumns: 'minmax(0, auto) minmax(44px, 1fr) minmax(0, auto)',
					padding: '14px'
				})
				.children(
					h.div
						.class('split-pass-end')
						.style({...stack, gap: '2px'})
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
									.style({fontSize: '15px', fontVariantNumeric: 'tabular-nums', fontWeight: '500'})
									.children(options.from.time)
						),
					h.span
						.class('split-pass-mid')
						.style({...row, color: 'var(--split-hue, var(--lyra-muted))', gap: '10px'})
						.attr('aria-hidden', 'true')
						.children(options.mark),
					h.div
						.class('split-pass-end')
						.style({...stack, gap: '2px'})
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
									.style({fontSize: '15px', fontVariantNumeric: 'tabular-nums', fontWeight: '500'})
									.children(options.to.time)
						)
				),
			Array.isReadonlyArrayNonEmpty(options.facts) &&
				h.div
					.style({
						...grid,
						...clipped,
						borderBlockStart: '1px solid var(--lyra-border-subtle)',
						gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 96px), 1fr))'
					})
					.children(
						Array.map(options.facts, fact =>
							h.div
								.key(fact.label)
								.class('split-kpi')
								.style({
									...stack,
									borderBlockEnd: '1px solid var(--lyra-border-subtle)',
									borderInlineEnd: '1px solid var(--lyra-border-subtle)',
									gap: '3px',
									marginBlockEnd: '-1px',
									marginInlineEnd: '-1px',
									padding: '10px 14px'
								})
								.children(
									h.small.children(fact.label),
									h.strong.style(Predicate.isUndefined(fact.color) ? {} : {color: fact.color}).children(fact.value)
								)
						)
					)
		)
}
