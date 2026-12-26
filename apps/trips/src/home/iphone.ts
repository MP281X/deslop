import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import {Modifier} from '@deslop/components/native/modifiers'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS} from '@deslop/components/tokens'

import type {TripsScreen} from '#app.ts'

import {Ink, TRIPS_SYMBOL, TRIPS_WORDS, Told, boarding, dayLines, noLines} from './screen.ts'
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
		loading: Schema.Boolean,
		notice: Told,
		past: Schema.Struct({any: Schema.Boolean, shown: Schema.Boolean}),
		rest: Schema.Array(Schema.Array(Schema.Struct({date: Told, key: Schema.String, rides: Schema.Array(RideId)}))),
		stage: Schema.OptionFromOptionalKey(Schema.Struct({date: Told, id: RideId})),
		ticket: Schema.OptionFromOptionalKey(
			Schema.Struct({
				close: Schema.String,
				code: Told,
				error: Told,
				failure: Schema.String,
				id: DocumentId,
				label: Schema.String,
				linked: Schema.Boolean,
				uri: Told
			})
		),
		today: Schema.String
	})
)

// The queue changes independently of a page read. Give its rows their presentation up front.
const tray = {
	add: 'Adding…',
	arrived: 'checkmark.circle.fill',
	discard: 'Discard',
	folded: 2,
	hint: 'Shows it on the line',
	kinds: {pdf: 'doc.text', pkpass: 'wallet.pass', txt: 'text.alignleft'},
	mail: 'Mail',
	open: 3,
	retry: 'Retry',
	rides: {bus: 'bus.fill', flight: 'airplane', train: TRIPS_SYMBOL},
	width: 420
}

type TripsHomeEncoded = {
	readonly accent: string
	readonly page: string
	readonly tray: typeof tray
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
	const failed = paneProblem(screen.listRead)
	const loading = PaneRead.is('Loading')(screen.listRead)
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
	// A half-open Duo stages the selected ride or, with none selected, the first.
	const days = dayLines(screen.lines)
	const stage = pipe(
		days,
		Array.findFirst(day =>
			Array.some(day, line => Array.some(line.rides, ride => Option.contains(screen.opened, ride.id)))
		),
		Option.flatMap(day => Option.map(screen.opened, id => ({date: Array.headNonEmpty(day).date, id}))),
		Option.orElse(() =>
			Option.map(Array.head(screen.lines), line => ({date: line.date, id: Array.headNonEmpty(line.rides).id}))
		)
	)
	const chosen = Option.map(stage, Struct.get('id'))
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
		loading,
		// The page already says it in full.
		notice: Option.filter(screen.notice, () => Option.isNone(failed)),
		past: Struct.pick(screen.past, ['any', 'shown']),
		// Never bend across the missing ride. Only ids cross twice, not the pictures of the codes.
		rest: pipe(
			days,
			Array.map(day =>
				pipe(
					day,
					Array.flatMap(line => {
						const [before, from] = Array.splitWhere(line.rides, ride => Option.contains(chosen, ride.id))
						return pipe(
							[before, Array.drop(from, 1)],
							Array.filter(Array.isArrayNonEmpty),
							Array.map((rides, part) => ({
								key: part === 0 ? line.id : `${line.id}#1`,
								rides: Array.map(rides, Struct.get('id'))
							}))
						)
					}),
					Array.map((part, at) => ({...part, date: at === 0 ? Array.headNonEmpty(day).date : Option.none<string>()}))
				)
			),
			Array.filter(Array.isArrayNonEmpty)
		),
		stage,
		// The ticket opened over the rides: its file once it is here, or why it cannot open.
		ticket: Option.map(screen.ticket, doc => {
			const scanned = pipe(
				screen.opened,
				Option.filter(() => screen.bright),
				Option.flatMap(id => screen.codes(id, screen.preview.codes, activityCodes))
			)
			const shown = {
				close: 'Close',
				code: Option.flatMap(scanned, Array.head),
				error: Option.none<string>(),
				failure: 'Couldn’t open ticket',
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
		}),
		today: 'Today'
	})
	const base = tripsHome<never>()
		.key('trips')
		.prop('accent', APP_TINTS.trips[theme.scheme])
		.prop('page', page)
		.prop('tray', tray)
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
	const view = screen.accountSignOut.press(signing, 'signOut')
	if (Array.isReadonlyArrayNonEmpty(screen.lines)) return view
	return view.children(
		loading
			? system
					.Stack<never>()
					.prop('alignment', 'top')
					.prop('spacing', 26)
					.prop('modifiers', [
						Modifier.cases.padding.make({leading: Option.some(34), trailing: Option.some(16)}),
						Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(620)})
					])
					.children(
						bar(Option.some(20), Option.none()),
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 20)
							.children(
								bar(Option.some(160), Option.some(48)),
								bar(Option.none(), Option.some(28)),
								bar(Option.some(200), Option.some(44)),
								bar(Option.none(), Option.some(52))
							)
					)
			: unavailable<never>(
					system,
					Option.match(failed, {
						onNone: () => ({...noLines(screen.past), symbol: TRIPS_SYMBOL}),
						onSome: problem => ({
							...problem,
							retry: problem.retry ? screen.reload : undefined,
							symbol: STATE_SYMBOLS.failed
						})
					})
				)
	)
}
