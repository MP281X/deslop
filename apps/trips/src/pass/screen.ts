import {Array, DateTime, Duration, Function, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {Control} from '@deslop/components/model'
import type {ToolbarAction} from '@deslop/components/model'

import type {Flight} from '#flights/contract.ts'
import {arrivalOf, cancelledOf, departureOf, labelled, line, placeLabel, travellersLine} from '#flights/shared.ts'
import type {Leg, TripDay} from '#itinerary/screen.ts'
import type {ProblemStatus} from '#itinerary/shared.ts'
import {divertedOf} from '#journey/shared.ts'

export type TripDetail = ReturnType<typeof tripDetail>

export type PassRow = {
	readonly id: string
	readonly name: string
	readonly status: Option.Option<ProblemStatus>
	readonly subtitle: string
	readonly value: Option.Option<string>
}

export type TransferPoint = {readonly latitude: number; readonly longitude: number; readonly name: string}

// Only airports come from a directory with verified coordinates. A station name alone is ambiguous, so a change between trains offers none.
function transferPoint(inbound: Flight, next: Flight, now: DateTime.Utc) {
	if (inbound.mode !== 'flight' && next.mode !== 'flight') return Option.none()
	const airport = next.mode === 'flight' ? next.from : inbound.to
	const latitude = Option.getOrUndefined(airport.latitude)
	const longitude = Option.getOrUndefined(airport.longitude)
	if (
		Predicate.isUndefined(latitude) ||
		Predicate.isUndefined(longitude) ||
		(latitude === 0 && longitude === 0) ||
		Math.abs(latitude) > 90 ||
		Math.abs(longitude) > 180 ||
		divertedOf(inbound) ||
		divertedOf(next) ||
		cancelledOf(inbound) ||
		cancelledOf(next) ||
		!DateTime.isLessThan(now, departureOf(next)) ||
		!DateTime.between(now, {
			maximum: DateTime.addDuration(arrivalOf(inbound), Duration.hours(1)),
			minimum: DateTime.subtractDuration(arrivalOf(inbound), Duration.hours(1))
		})
	) {
		return Option.none()
	}
	return Option.some({latitude, longitude, name: airport.name})
}

function legFacts(flight: Flight, prefix: string) {
	const ground = flight.mode !== 'flight'

	const tag = String.isEmpty(prefix) ? '' : `${prefix} · `
	return Array.getSomes([
		pipe(
			flight.live,
			Option.flatMap(Struct.get('departureTerminal')),
			Option.filter(() => !ground),
			Option.map(value => ({id: `${flight.id}:terminal`, label: `${tag}Terminal`, symbol: 'location' as const, value}))
		),
		pipe(
			travellersLine(flight, traveller => traveller.boardingGroup),
			Option.filter(() => !ground),
			Option.map(value => ({id: `${flight.id}:group`, label: `${tag}Group`, symbol: 'list.bullet' as const, value}))
		),
		pipe(
			flight.live,
			Option.flatMap(Struct.get('aircraft')),
			Option.map(value => ({id: `${flight.id}:aircraft`, label: `${tag}Aircraft`, symbol: 'airplane' as const, value}))
		)
	])
}

export type TimelineEntry = {readonly leg: Leg; readonly transfer: Option.Option<TransferPoint>}

export function tripDetail(trip: TripDay, now: DateTime.Utc) {
	const first = Array.headNonEmpty(trip.journey)
	const multiLeg = trip.journey.length > 1
	const entries: readonly TimelineEntry[] = Array.map(trip.legs, (leg, index) => ({
		leg,
		transfer: pipe(
			trip.journey,
			Array.get(Number.increment(index)),
			Option.flatMap(next => transferPoint(trip.journey[index] ?? first, next, now))
		)
	}))
	const details = Array.flatMap(entries, (entry, index) =>
		legFacts(trip.journey[index] ?? first, multiLeg ? entry.leg.number : '')
	)
	const travellers = Array.flatMap(entries, (entry, position) => {
		const flight = trip.journey[position] ?? first
		const prefix = multiLeg ? entry.leg.number : ''
		const several = flight.travellers.length > 1
		return Array.flatMap(flight.travellers, (traveller, index) => {
			const cancelled = several && traveller.status === 'cancelled'
			const subtitle = line([
				Option.liftPredicate(prefix, () => String.isNonEmpty(prefix)),
				labelled(
					'Group',
					Option.filter(traveller.boardingGroup, () => several)
				),
				labelled('Booking', traveller.confirmation)
			])
			// Keep a single traveller with no booking ref/extra detail off the card so the clean timeline stands alone.
			if (!several && Option.isNone(traveller.confirmation) && Option.isNone(traveller.name)) return []
			if (!several && String.isEmpty(subtitle)) return []
			return [
				{
					id: `${flight.id}:traveller-${index}`,
					name: Option.getOrElse(traveller.name, Function.constant('Traveller')),
					status: Option.liftPredicate('error' as const, () => cancelled),
					subtitle,
					value: Option.filter(placeLabel(traveller, flight.mode), () => several)
				} satisfies PassRow
			]
		})
	})
	const trackLinks = Array.flatMap(entries, entry =>
		Option.toArray(
			Option.map(entry.leg.trackUrl, url => ({
				id: `${entry.leg.id}:track`,
				name: multiLeg ? `${entry.leg.number} · Track on FlixBus` : 'Track on FlixBus',
				subtitle: 'Check the operator’s live tracker',
				url
			}))
		)
	)
	return {details, entries, id: trip.id, past: trip.past, title: trip.title, trackLinks, travellers}
}

// The open day's overflow, in its toolbar on the web and the iPhone: a Delete for each train. A saved board takes no writes.
export function deleteActions(entries: readonly TimelineEntry[], options: {readonly live: boolean}) {
	if (!options.live) return Array.empty<ToolbarAction>()
	const commands = Array.map(entries, entry =>
		Control.cases.Command.make({
			destructive: true,
			disabled: false,
			id: entry.leg.id,
			label: `Delete ${entry.leg.number}`,
			symbol: Option.some('trash')
		})
	)
	// A single train's Delete stands alone in the header; several go under one overflow. The row's swipe offers the same.
	if (commands.length === 1) return commands satisfies readonly ToolbarAction[]
	return [
		Control.cases.Menu.make({
			disabled: false,
			id: 'more',
			items: commands,
			label: 'More',
			symbol: Option.some('ellipsis')
		})
	] satisfies readonly ToolbarAction[]
}

// What deleting a train does, in the question that asks for it.
export function deleteImpact(name: string) {
	return `${name} and its tickets leave Trips on every device.`
}
