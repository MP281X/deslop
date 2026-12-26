import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS} from '@deslop/components/tokens'

import type {TripsScreen} from '#app.ts'

import {Ink, TRIPS_SYMBOL, TRIPS_WORDS, Told, boarding, noLines} from './screen.ts'
import type {LineRide as Ride} from './screen.ts'

import {LegActionId} from '#pass/screen.ts'
import {OPENING_TICKET, Preview} from '#previews/screen.ts'
import {DocumentId, RideId} from '#rides/contract.ts'
import {activityCodes} from '#tickets/shared.ts'

// Words, in the ink of what needs a look.
const Said = Schema.OptionFromOptionalKey(Schema.Struct({text: Schema.String, tone: Ink}))

// A station and its time, with the booked one it is later than.
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
const Stop = Schema.Struct({name: Schema.String, time: Schema.String, was: Told})

type LineRide = typeof LineRide.Type
// A ride on its day's line, closed or open.
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
const LineRide = Schema.Struct({
	aboard: Schema.Boolean,
	change: Said,
	elsewhere: Schema.Boolean,
	facts: Schema.Array(
		Schema.Struct({label: Schema.String, quiet: Schema.Boolean, seenAt: Told, tone: Ink, value: Schema.String})
	),
	from: Stop,
	id: RideId,
	label: Schema.String,
	left: Said,
	note: Said,
	number: Schema.String,
	open: Schema.OptionFromOptionalKey(
		Schema.Struct({
			actions: Schema.Array(
				Schema.Struct({
					destructive: Schema.Boolean,
					href: Told,
					id: LegActionId,
					label: Schema.String,
					symbol: Schema.String
				})
			),
			booking: Told,
			codes: Schema.Array(Schema.String),
			// Opens the ticket itself, where no code of its own can be shown.
			opens: Schema.OptionFromOptionalKey(Schema.Struct({id: LegActionId, label: Schema.String})),
			// Where to sit, under its code.
			place: Told,
			// Its ticket is still being read, so its button keeps its place.
			reading: Schema.Boolean
		})
	),
	over: Schema.Boolean,
	to: Stop
})

// Everything the page shows, as one value its Swift view decodes: a change redraws only what it changed.
export const Page = Schema.fromJsonString(
	Schema.Struct({
		account: Schema.Struct({
			avatar: Told,
			initial: Told,
			name: Told,
			signingOut: Schema.Boolean,
			signsIn: Schema.Boolean,
			signsOut: Schema.Boolean
		}),
		// The ride shown beside the trips travelled while none of them is open.
		beside: Schema.OptionFromOptionalKey(LineRide),
		// Every travel day on show, a line each.
		lines: Schema.Array(Schema.Struct({date: Told, id: RideId, rides: Schema.Array(LineRide)})),
		notice: Told,
		past: Schema.Struct({any: Schema.Boolean, shown: Schema.Boolean}),
		// In the rides' place when there is none to show.
		problem: Schema.OptionFromOptionalKey(
			Schema.Struct({cause: Schema.String, retry: Schema.Boolean, symbol: Schema.String, title: Schema.String})
		),
		ticket: Schema.OptionFromOptionalKey(
			Schema.Struct({code: Told, error: Told, id: DocumentId, label: Schema.String, linked: Schema.Boolean, uri: Told})
		)
	})
)

type TripsHomeEncoded = {
	readonly accent: string
	readonly page: string
	readonly writeCount: number
	readonly writeFeedback: string
}

// The whole of Trips on the iPhone, drawn by its own Swift view from Apple's scrolling, menus, gestures and transitions: every travel day as a line that bends at each change, and the account in the Duo's sidebar.
const tripsHome = packageView<TripsHomeEncoded>(
	'TripsHomeView',
	['act', 'closeTicket', 'look', 'openRide', 'reload', 'signIn', 'signOut'],
	'TripsTicket'
)

export function homeView(screen: TripsScreen, theme: Theme) {
	const failed = Option.map(paneProblem(screen.listRead), problem => ({...problem, symbol: STATE_SYMBOLS.failed}))
	function drawn(ride: Ride, opened: Option.Option<RideId>) {
		return {
			...ride,
			label: Array.join(
				[
					...Option.toArray(
						pipe(
							ride.left,
							Option.filter(() => Option.contains(opened, ride.id)),
							Option.map(Struct.get('spoken')),
							// That it did not run, or needs a check, the ride says itself.
							Option.filter(spoken => !String.includes(ride.label, spoken))
						)
					),
					ride.label
				],
				', '
			),
			open: Option.liftPredicate(
				{
					...Struct.pick(ride, ['booking', 'place']),
					...boarding(ride, screen),
					actions: Array.map(screen.actions, Struct.pick(['destructive', 'href', 'id', 'label', 'symbol']))
				},
				() => Option.contains(opened, ride.id)
			)
		} satisfies LineRide
	}
	const profile = Option.map(screen.accountSignOut.account, Struct.get('profile'))
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	const page = Schema.encodeSync(Page)({
		account: {
			avatar: Option.flatMap(profile, Struct.get('avatar')),
			initial: Option.map(profile, found => String.toUpperCase(String.slice(found.name, 0, 1))),
			name: Option.map(profile, Struct.get('name')),
			signingOut: screen.accountSignOut.pending,
			signsIn: screen.accountSignOut.signsIn,
			signsOut: Option.exists(screen.accountSignOut.account, Struct.get('signOut'))
		},
		beside: Option.map(screen.beside, ride => drawn(ride, Option.some(ride.id))),
		lines: Array.map(screen.lines, line => ({
			...line,
			rides: Array.map(line.rides, ride => drawn(ride, screen.opened))
		})),
		// The page already says it in full.
		notice: Option.filter(screen.notice, () => Option.isNone(failed)),
		past: Struct.pick(screen.past, ['any', 'shown']),
		problem: PaneRead.match(screen.listRead, {
			Failed: () => failed,
			Loading: () => Option.none(),
			Outdated: () => failed,
			Ready: () =>
				Option.liftPredicate({...noLines(screen.past), retry: false, symbol: TRIPS_SYMBOL}, () =>
					Array.isReadonlyArrayEmpty(screen.lines)
				)
		}),
		// The ticket opened over the rides: its file once it is here, or why it cannot open.
		ticket: Option.map(screen.ticket, doc => {
			const scanned = pipe(
				screen.opened,
				Option.filter(() => screen.bright),
				Option.flatMap(id => screen.codes(id, screen.preview.codes, activityCodes))
			)
			const shown = {
				code: Option.flatMap(scanned, Array.head),
				error: Option.none<string>(),
				id: doc.id,
				label: 'Ticket',
				linked: screen.bright,
				uri: Option.none<string>()
			}
			if (screen.local && !doc.saved) return {...shown, error: Option.some<string>(TRIPS_WORDS.reconnect)}
			return Preview.match(screen.preview.result(doc.id), {
				Failed: failure => ({...shown, error: Option.some(failure.message)}),
				Loading: () => ({...shown, label: OPENING_TICKET}),
				Ready: ready =>
					screen.bright && Option.isNone(scanned)
						? {...shown, label: OPENING_TICKET}
						: {...shown, uri: Option.some(ready.uri)}
			})
		})
	})
	const base = tripsHome<never>()
		.key('trips')
		.prop('accent', APP_TINTS.trips[theme.scheme])
		.prop('page', page)
		.prop('writeCount', screen.writes.count)
		.prop('writeFeedback', screen.writes.feedback)

	const acting = screen.act(base, 'act', payload =>
		Option.map(Schema.decodeUnknownOption(Schema.Struct({id: LegActionId}))(payload), Struct.get('id'))
	)
	const opening = screen.open(acting, 'openRide', payload =>
		Option.map(Schema.decodeUnknownOption(Schema.Struct({id: RideId}))(payload), Struct.get('id'))
	)
	const looking = screen.past.look(opening, 'look')
	const signing = screen.accountSignOut.signIn(
		screen.reload(screen.closeTicket(looking, 'closeTicket'), 'reload'),
		'signIn'
	)
	return screen.accountSignOut.press(signing, 'signOut')
}
