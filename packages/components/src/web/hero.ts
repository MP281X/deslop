import {String, Array, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {
	splitBadge,
	splitKpi,
	splitKpis,
	splitPass,
	splitPassCarrier,
	splitPassCity,
	splitPassCode,
	splitPassEnd,
	splitPassHead,
	splitPassMid,
	splitPassRoute,
	splitPassStrip,
	splitPassTime
} from '#src/web/styles/split.ts'

export type KpiItemOptions = {readonly color?: string | undefined; readonly label: string; readonly value: string}

export type PassStatusOptions = {readonly color?: string | undefined; readonly text: string}

// Sharp Lyra metric strip directly on the canvas, each figure in Geist Mono under its uppercase label.
export function kpiStrip<M>(h: Html.H<M>, key: string, items: readonly KpiItemOptions[]) {
	if (Array.isReadonlyArrayEmpty(items)) return false
	return h.div
		.key(key)
		.class('split-kpis')
		.style(splitKpis)
		.children(
			Array.map(items, item =>
				h.div
					.key(item.label)
					.class('split-kpi')
					.style(splitKpi)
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
		.style({...splitPass, '--split-hue': options.hue})
		.children(
			h.div
				.class('split-pass-head')
				.style(splitPassHead)
				.children(
					h.span.class('split-pass-carrier').style(splitPassCarrier).children(options.carrier),
					Predicate.isNotUndefined(options.status) &&
						h.span
							.class('split-badge')
							.style({
								...splitBadge,
								...(Predicate.isUndefined(options.status.color) ? {} : {'--badge-tone': options.status.color})
							})
							.children(options.status.text)
				),
			h.div
				.class('split-pass-route')
				.style(splitPassRoute)
				.children(
					h.div
						.class('split-pass-end')
						.style(splitPassEnd)
						.children(
							h.span
								.class('split-pass-code')
								.style(splitPassCode)
								.attr('data-name', options.from.code.length > 4 ? '' : undefined)
								.children(options.from.code),
							!String.isEmpty(options.from.city) &&
								h.span.class('split-pass-city').style(splitPassCity).children(options.from.city),
							!String.isEmpty(options.from.time) &&
								h.span.class('split-pass-time').style(splitPassTime).children(options.from.time)
						),
					h.span.class('split-pass-mid').style(splitPassMid).attr('aria-hidden', 'true').children(options.mark),
					h.div
						.class('split-pass-end')
						.style(splitPassEnd)
						.attr('data-align', 'end')
						.children(
							h.span
								.class('split-pass-code')
								.style(splitPassCode)
								.attr('data-name', options.to.code.length > 4 ? '' : undefined)
								.children(options.to.code),
							!String.isEmpty(options.to.city) &&
								h.span.class('split-pass-city').style(splitPassCity).children(options.to.city),
							!String.isEmpty(options.to.time) &&
								h.span.class('split-pass-time').style(splitPassTime).children(options.to.time)
						)
				),
			Array.isReadonlyArrayNonEmpty(options.facts) &&
				h.div
					.class('split-pass-strip')
					.style(splitPassStrip)
					.children(
						Array.map(options.facts, fact =>
							h.div
								.key(fact.label)
								.class('split-kpi')
								.style(splitKpi)
								.children(
									h.small.children(fact.label),
									h.strong.style(Predicate.isUndefined(fact.color) ? {} : {color: fact.color}).children(fact.value)
								)
						)
					)
		)
}
