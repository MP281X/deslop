import {Array, Boolean, String} from 'effect'

import {colors, styles} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {dayFacts} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {flightRow, section, travelNotice} from '#itinerary/iphone.ts'
import type {PhoneHost, PhoneUi} from '#itinerary/iphone.ts'
import {ACROSS, COLUMN, END, START, present, when} from '#itinerary/shared.ts'

// An airport's code large with its city and time under it, lined up to the side the airport is on.
function place(host: PhoneHost, ui: PhoneUi, at: BoardingPass['from'], side: typeof END | typeof START) {
	const [time, day] = String.split(at.time, ' ')
	return ui.view(host, {style: {...COLUMN, flex: 1, minWidth: 0, ...side}}, [
		ui.text(host, {color: colors.ink, fontSize: 40, fontWeight: '700', lineHeight: 46}, at.code),
		...when(at.city !== at.code, () => ui.text(host, styles.line, at.city)),
		ui.view(host, {style: {...ACROSS, alignItems: 'baseline', gap: 4}}, [
			ui.text(host, styles.headline, time),
			...present(day, text => ui.text(host, styles.title, text))
		]),
		...present(at.moved?.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
	])
}

// The flight's pass, the same in every pose the Duo gives it: the airline and flight number as its one heading, how it stands, the route, the day's facts as plain rows, then the onward leg and who sits where.
export function boardingPassView(host: PhoneHost, ui: PhoneUi, screen: TripsScreen, pass: BoardingPass) {
	const day = dayFacts(pass, pass.airportBy)
	return [
		ui.headline(host, {line: pass.line, title: `${pass.airline} · ${pass.flightNumber}`}),
		...present(pass.status, state =>
			ui.status(host, {label: state.text, presentation: 'led', tone: state.problem ?? 'identity'})
		),
		ui.view(host, {style: {...ACROSS, alignItems: 'flex-start', gap: 12, justifyContent: 'space-between'}}, [
			place(host, ui, pass.from, START),
			ui.view(host, {style: {paddingTop: 8}}, [ui.chip(host, {size: 28, symbol: 'airplane'})]),
			place(host, ui, pass.to, END)
		]),
		...ui.facts(host, {values: day.facts}),
		...Array.map(day.late, reason => ui.status(host, {label: reason, presentation: 'led', tone: 'warning'})),
		...present(pass.aircraft, name => ui.caption(host, name)),
		...present(pass.note, note => ui.caption(host, note)),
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
	]
}
