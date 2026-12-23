import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {undoEvent, undoPressed} from '@deslop/components/native/undo'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {APP_TINTS, State, iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {Ink, TRIPS_WORDS, Told, boarding} from './screen.ts'

import {sendingLabel} from '#capture/screen.ts'
import {DocumentId, FlightId} from '#flights/contract.ts'
import {ShareId} from '#flights/screen.ts'
import {LegActionId} from '#pass/screen.ts'
import {OPENING_TICKET, Preview} from '#tickets/view.ts'

export type Clock = typeof Clock.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
export const Clock = Schema.Struct({tone: Ink, value: Schema.String})

export type Ride = typeof Ride.Type
// One train of an open trip: the stop it is boarded at, the ride and the stop it ends at.
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
export const Ride = Schema.Struct({
	actions: Schema.Array(
		Schema.Struct({destructive: Schema.Boolean, id: LegActionId, label: Schema.String, symbol: Schema.String})
	),
	arrives: Clock,
	booking: Told,
	cells: Schema.Array(Schema.Struct({label: Schema.String, value: Schema.String})),
	change: Schema.OptionFromOptionalKey(Schema.Struct({text: Schema.String, tone: Ink})),
	coach: Told,
	codes: Schema.Array(Schema.Struct({seat: Told, src: Schema.String})),
	departs: Clock,
	duration: Schema.String,
	facts: Schema.String,
	failed: Told,
	from: Schema.String,
	id: FlightId,
	label: Schema.String,
	number: Schema.String,
	// Opens the ticket itself, where no code of its own can be shown.
	opens: Schema.OptionFromOptionalKey(Schema.Struct({id: LegActionId, label: Schema.String})),
	past: Schema.Boolean,
	post: Schema.OptionFromOptionalKey(
		Schema.Struct({label: Schema.String, seenAt: Told, tone: Ink, value: Schema.String})
	),
	// Its ticket is still being read, so its codes keep their room.
	reading: Schema.Boolean,
	seat: Told,
	symbol: Schema.String,
	to: Schema.String
})

export type Stop = typeof Stop.Type
// A trip on the line and in the Duo's sidebar: one row, and its rides while it stands open.
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
export const Stop = Schema.Struct({
	alert: Schema.OptionFromOptionalKey(State),
	date: Schema.String,
	id: FlightId,
	label: Schema.String,
	past: Schema.Boolean,
	symbol: Schema.String,
	time: Schema.String,
	title: Schema.String,
	// Where today falls on the line.
	today: Schema.Boolean,
	trip: Schema.OptionFromOptionalKey(
		Schema.Struct({
			// The train it is at.
			at: FlightId,
			// The time left, over the next trip alone.
			lead: Schema.OptionFromOptionalKey(Schema.Struct({label: Schema.String, tone: Ink, value: Schema.String})),
			rides: Schema.Array(Ride)
		})
	)
})

export type Page = typeof Page.Type
// Everything the page shows, as one value its Swift view decodes: a change redraws only what it changed.
export const Page = Schema.fromJsonString(
	Schema.Struct({
		account: Schema.Struct({
			avatar: Told,
			initial: Told,
			name: Told,
			signingOut: Schema.Boolean,
			signsOut: Schema.Boolean
		}),
		line: Schema.Array(Stop),
		// Whether the Live Activity asked for the trip and its ticket.
		linked: Schema.Boolean,
		notice: Told,
		// The trip a link or a tap opened.
		opened: Schema.OptionFromOptionalKey(FlightId),
		// In the line's place when there is none to show.
		problem: Schema.OptionFromOptionalKey(
			Schema.Struct({cause: Schema.String, retry: Schema.Boolean, title: Schema.String})
		),
		reading: Told,
		selected: Schema.OptionFromOptionalKey(FlightId),
		shares: Schema.Array(
			Schema.Struct({cause: Schema.String, id: ShareId, retry: Schema.Boolean, title: Schema.String})
		),
		ticket: Schema.OptionFromOptionalKey(Schema.Struct({error: Told, id: DocumentId, label: Schema.String, uri: Told})),
		undo: Schema.OptionFromOptionalKey(Schema.Struct({attempt: Schema.Int, text: Schema.String}))
	})
)

type TripsHomeEncoded = {
	readonly accent: string
	readonly error: string
	readonly page: string
	readonly warning: string
	readonly writeCount: number
	readonly writeFeedback: string
}

// The whole of Trips on the iPhone, drawn by its own Swift view from Apple's scrolling, menus, gestures and transitions: every trip on one line, the ticket beside it on an open Duo, and the dates and the account in its sidebar.
const tripsHome = packageView<TripsHomeEncoded>(
	'TripsHomeView',
	{
		topAct: (node, payload: unknown, host) => host.fire(node, 'act', payload),
		topCloseTicket: (node, payload: unknown, host) => host.fire(node, 'closeTicket', payload),
		topFoldTrip: (node, payload: unknown, host) => host.fire(node, 'foldTrip', payload),
		topOpenTrip: (node, payload: unknown, host) => host.fire(node, 'openTrip', payload),
		topReload: (node, payload: unknown, host) => host.fire(node, 'reload', payload),
		topSettleShare: (node, payload: unknown, host) => host.fire(node, 'settleShare', payload),
		topSignOut: (node, payload: unknown, host) => host.fire(node, 'signOut', payload),
		topUndo: undoPressed
	},
	'TripsTicket'
)

export function homeView(screen: TripsScreen, theme: Theme) {
	const palette = iphonePalettes[theme.scheme]
	const profile = Option.flatMap(screen.accountSignOut.account, Struct.get('profile'))
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	const page = Schema.encodeSync(Page)({
		account: {
			avatar: Option.flatMap(profile, Struct.get('avatar')),
			initial: Option.map(profile, found => String.toUpperCase(String.slice(found.name, 0, 1))),
			name: Option.map(profile, Struct.get('name')),
			signingOut: screen.accountSignOut.pending,
			signsOut: Option.exists(screen.accountSignOut.account, Struct.get('signOut'))
		},
		line: Array.map(
			screen.line,
			stop =>
				({
					...Struct.pick(stop, ['date', 'id', 'label', 'past', 'symbol', 'time', 'title', 'today']),
					alert: Option.map(stop.alert, Struct.get('state')),
					trip: Option.map(stop.trip, trip => ({
						at: trip.at,
						lead: Option.liftPredicate(trip.lead, () => stop.leads),
						rides: Array.map(
							trip.legs,
							leg =>
								({
									...Struct.pick(leg, [
										'arrives',
										'booking',
										'cells',
										'change',
										'coach',
										'departs',
										'duration',
										'facts',
										'failed',
										'from',
										'id',
										'label',
										'number',
										'past',
										'post',
										'seat',
										'symbol',
										'to'
									]),
									...boarding(leg, screen),
									actions: Array.map(screen.actions(leg.id), Struct.pick(['destructive', 'id', 'label', 'symbol']))
								}) satisfies Ride
						)
					}))
				}) satisfies Stop
		),
		linked: screen.linked,
		notice: pipe(
			screen.notice,
			Option.filter(String.isNonEmpty),
			Option.orElse(() => Option.liftPredicate(screen.headLine, String.isNonEmpty))
		),
		opened: screen.opened,
		problem: PaneRead.match(screen.listRead, {
			Failed: () => paneProblem(screen.listRead),
			Loading: () => Option.none(),
			Outdated: () => paneProblem(screen.listRead),
			Ready: () =>
				Option.liftPredicate({...TRIPS_WORDS.noTrips, retry: false}, () => Array.isReadonlyArrayEmpty(screen.line))
		}),
		reading: Option.liftPredicate(sendingLabel(screen.shares.sending), () => screen.shares.sending > 0),
		selected: screen.selected,
		shares: Array.map(screen.shares.answered, share => ({
			...Struct.pick(share, ['cause', 'id', 'title']),
			retry: share.state === 'failed'
		})),
		// The ticket opened over the line: its file once it is here, or why it cannot open.
		ticket: Option.map(screen.ticket, doc => {
			const shown = {error: Option.none<string>(), id: doc.id, label: doc.label, uri: Option.none<string>()}
			if (screen.local && !doc.saved) return {...shown, error: Option.some<string>(TRIPS_WORDS.reconnect)}
			return Preview.match(screen.preview.result(doc.id), {
				Failed: failure => ({...shown, error: Option.some(failure.message)}),
				Loading: () => ({...shown, label: OPENING_TICKET}),
				Ready: ready => ({...shown, uri: Option.some(ready.uri)})
			})
		}),
		undo: Option.map(screen.undo, Struct.pick(['attempt', 'text']))
	})
	const base = tripsHome<never>()
		.key('trips')
		.prop('accent', APP_TINTS.trips[theme.scheme])
		.prop('warning', palette.warning)
		.prop('error', palette.error)
		.prop('page', page)
		.prop('writeCount', screen.writes.count)
		.prop('writeFeedback', screen.writes.feedback)

	const acting = screen.act(base, 'act', payload =>
		Option.map(Schema.decodeUnknownOption(Schema.Struct({id: LegActionId}))(payload), Struct.get('id'))
	)
	const opening = screen.open(
		acting,
		'openTrip',
		Schema.decodeUnknownOption(Schema.Struct({alone: Schema.Boolean, id: FlightId}))
	)
	const folding = screen.fold(opening, 'foldTrip', payload =>
		Option.map(Schema.decodeUnknownOption(Schema.Struct({id: FlightId}))(payload), Struct.get('id'))
	)
	const settling = screen.settleShare(
		screen.reload(screen.closeTicket(folding, 'closeTicket'), 'reload'),
		'settleShare'
	)
	const view = screen.accountSignOut.press(settling, 'signOut')
	return Option.match(screen.undo, {onNone: () => view, onSome: offer => offer.undo(view, undoEvent(offer.attempt))})
}
