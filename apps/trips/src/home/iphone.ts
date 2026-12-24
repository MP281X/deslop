import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem} from '@deslop/components/panes'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {Ink, TRIPS_WORDS, Told, boarding} from './screen.ts'

import {sendingLabel} from '#capture/screen.ts'
import {DocumentId, FlightId} from '#flights/contract.ts'
import {ShareId} from '#flights/screen.ts'
import {LegActionId} from '#pass/screen.ts'
import {OPENING_TICKET, Preview} from '#tickets/view.ts'

// A tile's figure and the words under it.
const said = {figure: Schema.String, tone: Ink, words: Schema.String}

export type Tile = typeof Tile.Type
// A ride as its tile, closed or open.
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
export const Tile = Schema.Struct({
	closed: Schema.Struct(said),
	id: FlightId,
	label: Schema.String,
	open: Schema.OptionFromOptionalKey(
		Schema.Struct({
			...said,
			actions: Schema.Array(
				Schema.Struct({destructive: Schema.Boolean, id: LegActionId, label: Schema.String, symbol: Schema.String})
			),
			booking: Told,
			coach: Told,
			codes: Schema.Array(Schema.String),
			// Where it goes, when and from where, under the time left.
			line: Told,
			// Opens the ticket itself, where no code of its own can be shown.
			opens: Schema.OptionFromOptionalKey(Schema.Struct({id: LegActionId, label: Schema.String})),
			post: Schema.OptionFromOptionalKey(
				Schema.Struct({label: Schema.String, seen: Schema.Boolean, tone: Ink, value: Schema.String})
			),
			// Its ticket is still being read, so its code keeps its room.
			reading: Schema.Boolean,
			seat: Told
		})
	),
	past: Schema.Boolean,
	symbol: Schema.String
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
		notice: Told,
		// In the rides' place when there is none to show.
		problem: Schema.OptionFromOptionalKey(
			Schema.Struct({cause: Schema.String, retry: Schema.Boolean, title: Schema.String})
		),
		reading: Told,
		// Every ride in the order it is travelled.
		rides: Schema.Array(Tile),
		shares: Schema.Array(
			Schema.Struct({cause: Schema.String, id: ShareId, retry: Schema.Boolean, title: Schema.String})
		),
		ticket: Schema.OptionFromOptionalKey(Schema.Struct({error: Told, id: DocumentId, label: Schema.String, uri: Told}))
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

// The whole of Trips on the iPhone, drawn by its own Swift view from Apple's scrolling, menus, gestures and transitions: every ride as a tile, the open one large, and the account in the Duo's sidebar.
const tripsHome = packageView<TripsHomeEncoded>(
	'TripsHomeView',
	{
		topAct: (node, payload: unknown, host) => host.fire(node, 'act', payload),
		topCloseTicket: (node, payload: unknown, host) => host.fire(node, 'closeTicket', payload),
		topOpenRide: (node, payload: unknown, host) => host.fire(node, 'openRide', payload),
		topReload: (node, payload: unknown, host) => host.fire(node, 'reload', payload),
		topSettleShare: (node, payload: unknown, host) => host.fire(node, 'settleShare', payload),
		topSignOut: (node, payload: unknown, host) => host.fire(node, 'signOut', payload)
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
		notice: pipe(
			screen.notice,
			Option.filter(String.isNonEmpty),
			Option.orElse(() => Option.liftPredicate(screen.headLine, String.isNonEmpty))
		),
		problem: PaneRead.match(screen.listRead, {
			Failed: () => paneProblem(screen.listRead),
			Loading: () => Option.none(),
			Outdated: () => paneProblem(screen.listRead),
			Ready: () =>
				Option.liftPredicate({...TRIPS_WORDS.noTrips, retry: false}, () => Array.isReadonlyArrayEmpty(screen.rides))
		}),
		reading: Option.liftPredicate(sendingLabel(screen.shares.sending), () => screen.shares.sending > 0),
		rides: Array.map(
			screen.rides,
			ride =>
				({
					...Struct.pick(ride, ['closed', 'id', 'label', 'past', 'symbol']),
					open: Option.liftPredicate(
						{
							...ride.open,
							...Struct.pick(ride, ['booking', 'coach', 'post', 'seat']),
							...boarding(ride, screen),
							actions: Array.map(screen.actions, Struct.pick(['destructive', 'id', 'label', 'symbol']))
						},
						() => Option.contains(screen.opened, ride.id)
					)
				}) satisfies Tile
		),
		shares: Array.map(screen.shares.answered, share => ({
			...Struct.pick(share, ['cause', 'id', 'title']),
			retry: share.state === 'failed'
		})),
		// The ticket opened over the rides: its file once it is here, or why it cannot open.
		ticket: Option.map(screen.ticket, doc => {
			const shown = {error: Option.none<string>(), id: doc.id, label: doc.label, uri: Option.none<string>()}
			if (screen.local && !doc.saved) return {...shown, error: Option.some<string>(TRIPS_WORDS.reconnect)}
			return Preview.match(screen.preview.result(doc.id), {
				Failed: failure => ({...shown, error: Option.some(failure.message)}),
				Loading: () => ({...shown, label: OPENING_TICKET}),
				Ready: ready => ({...shown, uri: Option.some(ready.uri)})
			})
		})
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
	const opening = screen.open(acting, 'openRide', payload =>
		Option.map(Schema.decodeUnknownOption(Schema.Struct({id: FlightId}))(payload), Struct.get('id'))
	)
	const settling = screen.settleShare(
		screen.reload(screen.closeTicket(opening, 'closeTicket'), 'reload'),
		'settleShare'
	)
	return screen.accountSignOut.press(settling, 'signOut')
}
