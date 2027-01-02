import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import {Modifier} from '@deslop/components/native/modifiers'
import {partView, unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {APP_TINTS} from '@deslop/components/tokens'

import type {TripsScreen} from '#app.ts'

import {Ink, TRIPS_SYMBOL, TRIPS_WORDS, Told, boarding, noLines} from './screen.ts'
import type {LineRide} from './screen.ts'

import {TRAIN_MARKS, TrainMark, TrainMarks} from '#marks/shared.ts'
import {LegActionId} from '#pass/screen.ts'
import {OPENING_TICKET, Preview} from '#previews/screen.ts'
import {DocumentId, RideId} from '#rides/contract.ts'
import {activityCodes} from '#tickets/shared.ts'

// oxlint-disable-next-line effecttsgo/schema-sync -- a constant of this module, for a view drawn at once
const MARKS = Schema.encodeSync(TrainMarks)(TRAIN_MARKS)

// Words, in the ink of what needs a look.
const Said = Schema.OptionFromOptionalKey(Schema.Struct({text: Schema.String, tone: Ink}))

// One key/value fact of a ride or its coming change.
const FactWire = Schema.Struct({
	label: Schema.String,
	quiet: Schema.Boolean,
	seenAt: Told,
	tone: Ink,
	value: Schema.String
})

// A station and its time, with the booked one it is later than.
const StopWire = Schema.Struct({name: Schema.String, time: Schema.String, was: Told})

// One platform of a change, and the time there.
const SideWire = Schema.Struct({post: Schema.OptionFromOptionalKey(FactWire), time: Schema.String, was: Told})

type LineRideWire = typeof LineRideWire.Type
// A ride on its day's line, closed or open.
const LineRideWire = Schema.Struct({
	aboard: Schema.Boolean,
	change: Said,
	elsewhere: Schema.Boolean,
	facts: Schema.Array(FactWire),
	from: StopWire,
	id: RideId,
	label: Schema.String,
	left: Said,
	mark: Schema.OptionFromOptionalKey(Schema.Struct({number: Schema.String, sign: TrainMark})),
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
	// Where to sit.
	place: Told,
	ridden: Schema.OptionFromOptionalKey(Schema.Int),
	// What comes next, which an open ride says first.
	step: Schema.OptionFromOptionalKey(
		Schema.Struct({
			from: Schema.OptionFromOptionalKey(SideWire),
			place: Schema.String,
			to: Schema.OptionFromOptionalKey(SideWire),
			wait: Said
		})
	),
	symbol: Schema.String,
	to: StopWire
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
		beside: Schema.OptionFromOptionalKey(LineRideWire),
		// Every travel day on show, a line each.
		lines: Schema.Array(Schema.Struct({date: Told, id: RideId, rides: Schema.Array(LineRideWire)})),
		loading: Schema.Boolean,
		notice: Told,
		past: Schema.Struct({any: Schema.Boolean, shown: Schema.Boolean}),
		ticket: Schema.OptionFromOptionalKey(
			Schema.Struct({code: Told, error: Told, id: DocumentId, label: Schema.String, linked: Schema.Boolean, uri: Told})
		)
	})
)

type TripsHomeEncoded = {
	readonly accent: string
	readonly marks: string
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

// The outline of the first ride, before the first answer.
function bar(width: Option.Option<number>, height: Option.Option<number>) {
	return system
		.Bone<never>()
		.prop('cornerRadius', 6)
		.prop('modifiers', [
			Modifier.cases.foregroundStyle.make({style: PlatformColor('secondarySystemGroupedBackground')}),
			Modifier.cases.frame.make({height, width})
		])
}

export function homeView(screen: TripsScreen, theme: Theme) {
	function drawn(ride: LineRide, opened: Option.Option<RideId>) {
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
			open: pipe(
				opened,
				Option.filter(id => id === ride.id),
				Option.map(() => ({
					...Struct.pick(ride, ['booking', 'place']),
					...boarding(ride, screen),
					actions: Array.map(screen.actions, Struct.pick(['destructive', 'href', 'id', 'label', 'symbol']))
				}))
			)
		} satisfies LineRideWire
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
		loading: PaneRead.is('Loading')(screen.read),
		// The page already says it in full.
		notice: Option.filter(screen.notice, () => Option.isNone(paneProblem(screen.read))),
		past: Struct.pick(screen.past, ['any', 'shown']),
		// The ticket opened over the rides: its file once it is here, or why it cannot open.
		ticket: Option.map(screen.ticket, doc => {
			const scanned = pipe(
				screen.opened,
				Option.filter(() => screen.bright && doc.id === screen.reading.ids[0]),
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
					screen.bright && Option.isNone(scanned) && screen.reading.ids.length === 1
						? {...shown, label: OPENING_TICKET}
						: {...shown, uri: Option.some(ready.uri)}
			})
		})
	})
	const base = tripsHome<never>()
		.key('trips')
		.prop('accent', APP_TINTS.trips[theme.scheme])
		.prop('marks', MARKS)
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
		screen.retry(screen.closeTicket(looking, 'closeTicket'), 'reload'),
		'signIn'
	)
	const view = screen.accountSignOut.press(signing, 'signOut')
	if (Array.isReadonlyArrayNonEmpty(screen.lines)) return view
	return view.children(
		partView<never>(system, {
			content: () => unavailable<never>(system, {...noLines(screen.past), symbol: TRIPS_SYMBOL}),
			read: screen.read,
			retry: screen.retry,
			waiting: () => {
				const stops = system.Column<never>().prop('alignment', 'leading').prop('spacing', 20)
				return system
					.Stack<never>()
					.prop('alignment', 'top')
					.prop('spacing', 26)
					.prop('modifiers', [
						Modifier.cases.padding.make({leading: Option.some(34), trailing: Option.some(16)}),
						Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(620)})
					])
					.children(
						bar(Option.some(20), Option.none()),
						stops.children(
							bar(Option.some(160), Option.some(48)),
							bar(Option.none(), Option.some(28)),
							bar(Option.some(200), Option.some(44)),
							bar(Option.none(), Option.some(52))
						)
					)
			}
		})
	)
}
