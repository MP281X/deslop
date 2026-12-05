import {Array, Boolean, Option} from 'effect'

import {styles, workbenchStyles} from '@deslop/components/styles'
import {webStyle} from '@deslop/components/web'

import type {TripsScreen} from '#app'

import {dayFacts} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {COLUMN, END, START, present, when} from '#itinerary/shared.ts'
import {flightRow, section, travelNotice} from '#itinerary/web.ts'
import type {WebHost, WebUi} from '#itinerary/web.ts'

// An airport's code large with its time, city and name under it, lined up to the side the airport is on.
function airport(host: WebHost, ui: WebUi, at: BoardingPass['from'], side: typeof END | typeof START) {
	return ui.view(host, {style: {...COLUMN, ...side, flex: 1, minWidth: 0}}, [
		ui.text(host, styles.heading, at.code),
		ui.text(host, styles.title, at.time),
		ui.text(
			host,
			styles.line,
			Boolean.match(at.city === at.name, {onFalse: () => `${at.city} · ${at.name}`, onTrue: () => at.name})
		),
		...present(at.moved?.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
	])
}

// The flight's pass: the airline and flight number as its one heading, how it stands, the route, the day's facts, then the onward leg and who sits where.
export function boardingPassView(host: WebHost, ui: WebUi, screen: TripsScreen, pass: BoardingPass) {
	const day = dayFacts(pass)
	return [
		host.article
			.attr('aria-label', `${pass.airline} ${pass.flightNumber}`)
			.style({...COLUMN, gap: '16px', maxWidth: '960px', width: '100%'})
			.children(
				ui.headline(host, {line: pass.line, title: `${pass.airline} · ${pass.flightNumber}`}),
				...present(pass.status, state =>
					ui.status(host, {label: state.text, presentation: 'led', tone: state.problem ?? 'identity'})
				),
				ui.view(host, {style: {alignItems: 'flex-start', display: 'flex', gap: 12, justifyContent: 'space-between'}}, [
					airport(host, ui, pass.from, START),
					airport(host, ui, pass.to, END)
				]),
				...ui.facts(host, {values: day.facts}),
				...Array.map(day.late, reason => ui.status(host, {label: reason, presentation: 'led', tone: 'warning'})),
				...present(pass.aircraft, name => ui.caption(host, name)),
				...present(pass.note, note => ui.caption(host, note)),
				...Array.flatMap(Option.toArray(Option.fromUndefinedOr(screen.airportTime)), time => [
					host.div
						.key('airport-time')
						.style({alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '8px 16px'})
						.children(
							host.label
								.style({...webStyle(workbenchStyles.line), alignItems: 'center', display: 'flex', gap: '8px'})
								.children(
									`Time to ${time.city} airport`,
									screen
										.chooseTime(host.select, 'change')
										.class('design-field')
										.style(webStyle(workbenchStyles.field))
										.disabled(screen.pending)
										.value(`${time.minutes ?? ''}`)
										.children(
											...when(time.minutes === undefined, () =>
												host.option.key('none').attrs({disabled: '', hidden: '', value: ''}).children('Choose a time')
											),
											Array.map(time.options, option =>
												host.option.key(`${option.minutes}`).attr('value', `${option.minutes}`).children(option.label)
											)
										)
								),
							...Array.flatMap(
								[
									{label: 'Directions', url: time.directions},
									{label: 'Ride', url: time.ride}
								],
								link =>
									Option.toArray(
										Option.map(Option.fromUndefinedOr(link.url), url =>
											host.a
												.key(link.label)
												.class('design-control design-button')
												.style({...webStyle(workbenchStyles.control), textDecoration: 'none'})
												.attrs({href: url, rel: 'noopener', target: '_blank'})
												.children(link.label)
										)
									)
							)
						)
				]),
				...Boolean.match(pass.toAirport, {onFalse: Array.empty, onTrue: () => travelNotice(host, ui, screen)}),
				...present(pass.incoming, found => flightRow(host, ui, screen, found, {wide: false})),
				...present(pass.connection, found =>
					section(host, ui, 'Then', [flightRow(host, ui, screen, found, {connection: true, wide: false})])
				),
				...when(Array.isReadonlyArrayNonEmpty(pass.travellers), () =>
					section(
						host,
						ui,
						'Travellers',
						Array.map(pass.travellers, item => flightRow(host, ui, screen, item, {wide: false}))
					)
				)
			)
	]
}
