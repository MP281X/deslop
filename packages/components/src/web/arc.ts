import './arc.css'

import {Number} from 'effect'

import type {Html} from 'effect/ui/html'

// The arc in a box five times as wide as it is tall, as a quadratic curve through these points, in percent of the box.
const FROM = {x: 3, y: 90}
const PEAK = {x: 50, y: -30}
const TO = {x: 97, y: 90}
const RATIO = 5

function along(from: number, peak: number, to: number, t: number) {
	return (1 - t) * (1 - t) * from + 2 * (1 - t) * t * peak + t * t * to
}

// A flight as a dashed arc between its airports, a plane `progress` of the way along it with `label` under the top, and each airport's code, time and city beneath its end: the city gives way before the time does.
export function FlightArc<M>(
	h: Html.H<M>,
	options: {
		readonly arrival: {readonly city: string; readonly clock: string; readonly code: string}
		readonly departure: {readonly city: string; readonly clock: string; readonly code: string}
		readonly label: string
		readonly progress: number
	}
) {
	const t = Number.clamp(options.progress, {maximum: 1, minimum: 0})
	// The tangent in the box's own proportions, the plane's nose turned to it.
	const heading =
		(Math.atan2(
			2 * (1 - t) * (PEAK.y - FROM.y) + 2 * t * (TO.y - PEAK.y),
			RATIO * (2 * (1 - t) * (PEAK.x - FROM.x) + 2 * t * (TO.x - PEAK.x))
		) *
			180) /
		Math.PI
	function end(side: typeof options.departure, line: readonly [string, string]) {
		return h.div
			.key(side.code)
			.children(h.b.children(side.code), h.span.children(h.span.children(line[0]), h.span.children(line[1])))
	}
	return h.div.class('design-arc').children(
		h.div
			.class('design-arc-sky')
			.attrs({'aria-label': options.label, role: 'img'})
			.children(
				h
					.el('svg')
					.attrs({'aria-hidden': 'true', focusable: 'false', preserveAspectRatio: 'none', viewBox: '0 0 100 100'})
					.children(h.el('path').attr('d', `M${FROM.x} ${FROM.y}Q${PEAK.x} ${PEAK.y} ${TO.x} ${TO.y}`)),
				h.span
					.class('design-arc-plane')
					.attr('aria-hidden', 'true')
					.style({
						'--heading': `${heading}deg`,
						left: `${along(FROM.x, PEAK.x, TO.x, t)}%`,
						top: `${along(FROM.y, PEAK.y, TO.y, t)}%`
					})
					.children(
						h
							.el('svg')
							.attrs({focusable: 'false', viewBox: '0 0 16 16'})
							.children(
								h
									.el('path')
									.attr(
										'd',
										'M8 1.5c.8 0 1.2.8 1.2 1.8V6l5.3 3.4v1.4L9.2 9.2v3l1.8 1.3v1.1L8 13.7 5 14.6v-1.1l1.8-1.3v-3L1.5 10.8V9.4L6.8 6V3.3C6.8 2.3 7.2 1.5 8 1.5z'
									)
							)
					),
				h.span.class('design-arc-label').children(options.label)
			),
		h.div
			.class('design-arc-ends')
			.children(
				end(options.departure, [`${options.departure.clock} · `, options.departure.city]),
				end(options.arrival, [options.arrival.city, ` · ${options.arrival.clock}`])
			)
	)
}
