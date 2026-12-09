import {Array} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

export type KpiItemOptions = {readonly color?: string | undefined; readonly label: string; readonly value: string}

export type PassStatusOptions = {readonly color?: string | undefined; readonly text: string}

// Sharp Lyra metric strip directly on the canvas, each figure in Geist Mono under its uppercase label.
export function kpiStrip<M>(h: Html.H<M>, key: string, items: readonly KpiItemOptions[]) {
	if (Array.isReadonlyArrayEmpty(items)) return false
	return h.div
		.key(key)
		.class('split-kpis')
		.children(
			Array.map(items, item =>
				h.div
					.key(item.label)
					.class('split-kpi')
					.children(
						h.small.children(item.label),
						h.strong.style(item.color === undefined ? {} : {color: item.color}).children(item.value)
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
		.style({'--split-hue': options.hue})
		.children(
			h.div.class('split-pass-head').children(
				h.span.class('split-pass-carrier').children(options.carrier),
				options.status !== undefined &&
					h.span
						.class('split-badge')
						.style(options.status.color === undefined ? {} : {'--badge-tone': options.status.color})
						.children(options.status.text)
			),
			h.div.class('split-pass-route').children(
				h.div
					.class('split-pass-end')
					.children(
						h.span.class('split-pass-code').children(options.from.code),
						options.from.city !== '' && h.span.class('split-pass-city').children(options.from.city),
						options.from.time !== '' && h.span.class('split-pass-time').children(options.from.time)
					),
				h.span.class('split-pass-mid').attr('aria-hidden', 'true').children(options.mark),
				h.div
					.class('split-pass-end')
					.attr('data-align', 'end')
					.children(
						h.span.class('split-pass-code').children(options.to.code),
						options.to.city !== '' && h.span.class('split-pass-city').children(options.to.city),
						options.to.time !== '' && h.span.class('split-pass-time').children(options.to.time)
					)
			),
			Array.isReadonlyArrayNonEmpty(options.facts) &&
				h.div.class('split-pass-strip').children(
					Array.map(options.facts, fact =>
						h.div
							.key(fact.label)
							.class('split-kpi')
							.children(
								h.small.children(fact.label),
								h.strong.style(fact.color === undefined ? {} : {color: fact.color}).children(fact.value)
							)
					)
				)
		)
}

// Series hero banner: cover artwork beside the title, chapter summary and Continue CTA.
export function seriesHero<M>(
	h: Html.H<M>,
	options: {
		readonly action?: View.Input<M>
		readonly cover?: View.Input<M>
		readonly subtitle: string
		readonly title: string
	}
) {
	return h.div
		.key('series-hero')
		.class('split-hero')
		.children(
			options.cover,
			h.div.class('split-hero-body').children(h.strong.children(options.title), h.span.children(options.subtitle)),
			options.action
		)
}
