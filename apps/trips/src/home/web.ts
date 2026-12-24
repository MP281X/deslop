import {Array, Function, Number, Option, String, Struct, pipe} from 'effect'

import {Control} from '@deslop/components/model'
import {AnswerLead, AnswerLines} from '@deslop/components/web/answer'
import {Button, Toolbar} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {CodeTile, OpenRide, RideCodes, RideTile, Rides} from '@deslop/components/web/trip'

import type {TripsScreen} from '#app.ts'

import {TRIPS_SYMBOL, TRIPS_WORDS, boarding} from './screen.ts'
import type {RideCard, Trip} from './screen.ts'

import {TripsRoute, dayRoute} from '#itinerary/contract.ts'

// The open ride's codes, or the button that opens a ticket with none.
function codesOf(h: WebHost, ride: RideCard, screen: TripsScreen) {
	const ticket = boarding(ride, screen)
	if (ticket.reading) {
		return RideCodes(h, {count: 1}).children(CodeTile(h, {label: 'Reading ticket', src: Option.none()}))
	}
	const count = ticket.codes.length
	return RideCodes(h, {count}).children(
		...Array.map(ticket.codes, (src, index) =>
			screen.preview
				.zoom(
					CodeTile(h, {
						label: count === 1 ? 'Code' : `Code ${Number.increment(index)} of ${count}`,
						src: Option.some(src)
					}),
					'click',
					{src, text: Option.getOrElse(ride.seat, Function.constant(''))}
				)
				.key(src)
		),
		...Option.toArray(
			Option.map(ticket.opens, opens =>
				screen.act(Button(h), 'click', () => Option.some(opens.id)).children(opens.label)
			)
		)
	)
}

// Every ride as a tile in the order it is travelled, the next one large until another is pressed.
export function ridesPage(h: WebHost, screen: TripsScreen) {
	if (Array.isReadonlyArrayEmpty(screen.rides)) return Empty(h, {...TRIPS_WORDS.noTrips, symbol: TRIPS_SYMBOL})
	// What the open ride offers beyond what it shows, under its booking code: its ticket first, its delete last.
	const menu = Toolbar(h, {
		actions: [
			Control.cases.Menu.make({
				disabled: false,
				id: 'more',
				items: Array.map(screen.actions, action =>
					Option.match(action.href, {
						onNone: () =>
							Control.cases.Command.make({
								destructive: action.destructive,
								disabled: false,
								id: action.id,
								label: action.label,
								symbol: Option.some(action.symbol)
							}),
						onSome: href =>
							Control.cases.Link.make({
								disabled: false,
								href,
								id: action.id,
								label: action.label,
								symbol: Option.some(action.symbol)
							})
					})
				),
				label: 'More',
				note: pipe(
					screen.rides,
					Array.findFirst(ride => Option.contains(screen.opened, ride.id)),
					Option.flatMap(Struct.get('booking'))
				),
				symbol: Option.some('ellipsis')
			})
		],
		choose: screen.act
	})
	return Rides(h).children(
		...Array.map(screen.rides, ride =>
			Option.contains(screen.opened, ride.id)
				? OpenRide(h, {...ride, ...ride.open, codes: codesOf(h, ride, screen), menu})
				: screen.open(RideTile(h, {...ride, ...ride.closed, href: TripsRoute.print(dayRoute(ride.id))}), ROW_OPEN, () =>
						Option.some(ride.id)
					)
		)
	)
}

// The answer to "when is my train" in a chat: the time left, what needs a look, and a line per leg.
export function tripAnswer(h: WebHost, trip: Option.Option<Trip>) {
	return Option.match(trip, {
		onNone: () => [Empty(h, {symbol: TRIPS_SYMBOL, title: TRIPS_WORDS.noTrips.title})],
		onSome: found => [
			AnswerLead(h, {
				note: {text: found.lead.note, tone: found.lead.noteTone},
				// A broken connection already speaks in the note.
				trouble: Option.filter(found.trouble, trouble => trouble.text !== found.lead.note),
				value: {text: found.lead.value, tone: found.lead.tone}
			}),
			AnswerLines(
				h,
				Array.map(found.legs, leg => ({
					cells: [
						Array.map([leg.departs, leg.arrives], time => ({text: time.value, tone: time.tone})),
						Option.toArray(
							Option.match(leg.failed, {
								onNone: () =>
									Option.map(leg.post, post => ({
										text: Option.match(post.seenAt, {
											onNone: () => `${post.label} ${post.value}`,
											onSome: at => `${post.label} ${post.value} at ${at}`
										}),
										tone: post.tone
									})),
								onSome: failed => Option.some({text: failed, tone: Option.some('error' as const)})
							})
						),
						[
							{
								text: pipe(
									[leg.places, Option.getOrElse(leg.seat, Function.constant(''))],
									Array.filter(String.isNonEmpty),
									Array.join(', ')
								),
								tone: Option.none()
							}
						]
					],
					key: leg.id,
					label: leg.label,
					title: leg.number
				}))
			)
		]
	})
}
