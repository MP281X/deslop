import {Array, Boolean, Function, pipe} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import {styles, workbenchStyles} from '@deslop/components/styles'
import {webStyle} from '@deslop/components/web'

import type {TripsScreen} from '#app'

import {dayFacts} from './screen.ts'
import type {BoardingPass} from './screen.ts'

import {travelOptions} from '#flights/shared.ts'
import type {TravelQuestion} from '#itinerary/screen.ts'
import {COLUMN, END, START, present, when} from '#itinerary/shared.ts'
import {flightRow, section, travelNotice} from '#itinerary/web.ts'
import type {WebHost, WebLeaf, WebUi} from '#itinerary/web.ts'

// An airport's code large, or a station's, with its time and the names it does not already show under it, lined up to the side it is on.
function airport(host: WebHost, ui: WebUi, at: BoardingPass['from'], side: typeof END | typeof START) {
	return ui.view(host, {style: {...COLUMN, ...side, flex: 1, minWidth: 0}}, [
		ui.text(
			host,
			{
				...styles.heading,
				textAlign: Boolean.match(side === END, {onFalse: Function.constant('left'), onTrue: Function.constant('right')})
			},
			at.code
		),
		ui.text(host, styles.title, at.time),
		ui.text(
			host,
			styles.line,
			pipe(
				[at.city, at.name],
				Array.dedupe,
				Array.filter(name => name !== at.code),
				Array.join(' · ')
			)
		),
		...present(at.moved?.was, was => ui.text(host, {...styles.line, textDecorationLine: 'line-through'}, was))
	])
}

// The sheet that asks how long the way to an airport takes: the times as one choice, the saved one marked, and the airport named.
export function timeSheet(host: WebHost, ui: WebUi, screen: TripsScreen, question: TravelQuestion) {
	return {
		actions: [],
		body: [
			host.label.style({...webStyle(workbenchStyles.line), alignItems: 'center', display: 'flex', gap: '8px'}).children(
				`Time to ${question.city} airport`,
				screen
					.chooseTime(host.select, 'change')
					.class('design-field')
					.style(webStyle(workbenchStyles.field))
					.disabled(screen.pending)
					.value(`${question.minutes ?? ''}`)
					.children(
						...when(question.minutes === undefined, () =>
							host.option.key('none').attrs({disabled: '', hidden: '', value: ''}).children('Choose a time')
						),
						Array.map(travelOptions(question.minutes), option =>
							host.option.key(`${option.minutes}`).attr('value', `${option.minutes}`).children(option.label)
						)
					)
			),
			ui.caption(
				host,
				`Trips tells you when to leave for flights from ${question.airport}: an hour before departure at the airport, less this trip.`
			)
		],
		dismiss: screen.dismiss,
		label: `${question.city} airport`,
		open: true,
		toolbar: {actions: [{id: 'close', label: 'Not now', symbol: 'xmark'}], choose: screen.toolbar.choose}
	} satisfies SheetOptions<WebLeaf>
}

// The leg's pass: the airline or operator and number as its one heading, how it stands, the route, the day's facts, a train's stops, then the onward leg and who sits where.
export function boardingPassView(host: WebHost, ui: WebUi, screen: TripsScreen, pass: BoardingPass) {
	const day = dayFacts(pass, pass.countdown)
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
				...present(pass.aircraft, name => ui.caption(host, name)),
				...present(pass.note, note => ui.caption(host, note)),
				...Boolean.match(pass.toAirport, {onFalse: Array.empty, onTrue: () => travelNotice(host, ui, screen)}),
				...when(Array.isReadonlyArrayNonEmpty(pass.stops), () =>
					section(
						host,
						ui,
						'Stops',
						Array.map(pass.stops, item => flightRow(host, ui, screen, item, {wide: false}))
					)
				),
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
