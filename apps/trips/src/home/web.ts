import {Array, Function, Option, String, Struct, pipe} from 'effect'

import {Control} from '@deslop/components/model'
import {AnswerLead, AnswerLines} from '@deslop/components/web/answer'
import {Button, Toolbar} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {
	CodeRow,
	CodeTile,
	Line,
	LineChange,
	LineLead,
	LineRide,
	LineRow,
	LineStop,
	LineTrip,
	Ticket
} from '@deslop/components/web/trip'

import type {TripsScreen} from '#app'

import {TRIPS_SYMBOL, TRIPS_WORDS, boarding, lateness} from './screen.ts'
import type {LegCard, Trip} from './screen.ts'

import {TripsRoute, dayRoute, home} from '#itinerary/contract.ts'

// A ride's codes side by side, or the button that opens a ticket with none.
function codesOf(h: WebHost, leg: LegCard, screen: TripsScreen) {
	const ticket = boarding(leg, screen)
	if (ticket.reading) return CodeRow(h, {count: 1}).children(CodeTile(h, {label: 'Reading ticket', src: Option.none()}))
	if (Array.isReadonlyArrayEmpty(ticket.codes)) {
		return Option.getOrUndefined(
			Option.map(ticket.opens, opens =>
				screen.act(Button(h), 'click', () => Option.some(opens.id)).children(opens.label)
			)
		)
	}
	return CodeRow(h, {count: ticket.codes.length}).children(
		Array.map(ticket.codes, (code, index) => {
			const seat = Option.getOrElse(code.seat, Function.constant(''))
			const view = CodeTile(h, {
				label: Array.join(['Code', ...Option.toArray(code.seat)], ', '),
				mark: ticket.codes.length > 1 ? seat : undefined,
				src: Option.some(code.src)
			}).key(`${index}`)
			return screen.preview.zoom(view, 'click', {src: code.src, text: seat})
		})
	)
}

// An open trip: each ride between its two stops, and the time to change before the next.
function ridesOf(h: WebHost, trip: Trip, screen: TripsScreen, options: {readonly shown: boolean}) {
	return Array.flatMap(trip.legs, leg => {
		const rail = leg.id === trip.at && options.shown && Option.isNone(leg.failed) ? ('now' as const) : ('ride' as const)
		return [
			Option.getOrUndefined(Option.map(leg.change, change => LineChange(h, change).key(`${leg.id}:change`))),
			LineStop(h, {name: leg.from, past: leg.past, post: leg.post, rail, starts: true, time: leg.departs}).key(
				`${leg.id}:from`
			),
			LineRide(h, {
				codes: codesOf(h, leg, screen),
				// What a ride offers beyond what it shows, behind one button: its ticket first, its delete last.
				controls: Toolbar(h, {
					actions: [
						Control.cases.Menu.make({
							disabled: false,
							id: `more:${leg.id}`,
							items: Array.map(screen.actions(leg.id), action =>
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
							label: `More for ${leg.number}`,
							symbol: Option.some('ellipsis')
						})
					],
					choose: screen.act
				}),
				past: leg.past,
				rail,
				ride: leg
			}).key(`${leg.id}:ride`),
			LineStop(h, {name: leg.to, past: leg.past, post: Option.none(), rail, starts: false, time: leg.arrives}).key(
				`${leg.id}:to`
			)
		]
	})
}

// Every trip on one line, and beside it the tickets of the one on show, side by side. Too narrow for both, each code stands beside its train instead.
export function linePage(h: WebHost, screen: TripsScreen) {
	if (Array.isReadonlyArrayEmpty(screen.line)) return Empty(h, {...TRIPS_WORDS.noTrips, symbol: TRIPS_SYMBOL})
	const shown = pipe(
		screen.line,
		Array.findFirst(stop => Option.contains(screen.selected, stop.id)),
		Option.flatMap(Struct.get('trip'))
	)
	return Line(h, {
		tickets: Option.match(shown, {
			onNone: Array.empty<ReturnType<typeof Ticket<never>>>,
			onSome: trip => Array.map(trip.legs, leg => Ticket(h, {codes: codesOf(h, leg, screen), ride: leg}).key(leg.id))
		}),
		trips: Array.map(screen.line, stop => {
			const showing = Option.contains(screen.selected, stop.id)
			// A press opens a trip where it stands or brings back its tickets; one on the trip on show folds it.
			const shows = {href: TripsRoute.print(dayRoute(stop.id)), open: Option.isSome(stop.trip), shown: showing}
			return LineTrip(h, {key: stop.id, leads: stop.leads, past: stop.past, shown: showing}).children(
				pipe(
					stop.trip,
					Option.filter(() => stop.leads),
					Option.match({
						onNone: () =>
							showing
								? screen.fold(LineRow(h, {...stop, ...shows, href: TripsRoute.print(home)}), ROW_OPEN, () =>
										Option.some(stop.id)
									)
								: screen.open(LineRow(h, {...stop, ...shows}), ROW_OPEN, () =>
										Option.some({alone: false, id: stop.id})
									),
						onSome: trip => {
							const lead = LineLead(h, {...trip.lead, href: Option.liftPredicate(shows.href, () => !showing)}).key(
								'lead'
							)
							return showing ? lead : screen.open(lead, ROW_OPEN, () => Option.some({alone: false, id: stop.id}))
						}
					})
				),
				...Option.match(stop.trip, {
					onNone: Array.empty<ReturnType<typeof ridesOf>[number]>,
					onSome: trip => ridesOf(h, trip, screen, {shown: showing})
				})
			)
		})
	})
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
						[lateness(leg.departs), lateness(leg.arrives)],
						Option.toArray(
							Option.match(leg.failed, {
								onNone: () =>
									Option.map(leg.post, post => ({
										tone: post.tone,
										value: Option.match(post.seenAt, {
											onNone: () => `${post.label} ${post.value}`,
											onSome: at => `${post.label} ${post.value} at ${at}`
										}),
										was: Option.none<string>()
									})),
								onSome: failed =>
									Option.some({tone: Option.some('error' as const), value: failed, was: Option.none<string>()})
							})
						),
						[
							{
								tone: Option.none(),
								value: pipe(
									[leg.places, Option.getOrElse(leg.seat, Function.constant(''))],
									Array.filter(String.isNonEmpty),
									Array.join(', ')
								),
								was: Option.none()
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
