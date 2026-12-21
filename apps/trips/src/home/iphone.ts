import {Array, Option, Schema, String, Struct, pipe} from 'effect'

import {confirmTitle, DELETE} from '@deslop/components/components'
import {couldNotLoad} from '@deslop/components/format'
import {packageView} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead} from '@deslop/components/panes'
import {APP_TINTS, State, iphonePalettes} from '@deslop/components/tokens'

import type {TripsScreen} from '#app'

import {TripCard, tripCard} from './card.ts'
import {TRIPS_WORDS, dayRow} from './screen.ts'

import {sendingLabel} from '#capture/screen.ts'
import {DocumentId, FlightId} from '#flights/contract.ts'
import {ShareId} from '#flights/screen.ts'
import type {TripDay} from '#itinerary/screen.ts'
import {LegActionId, deleteImpact} from '#pass/screen.ts'
import {OPENING_TICKET, Preview} from '#tickets/view.ts'
import {Dialog} from '#workspace/screen.ts'

const WALLET = 'application/vnd.apple.pkpass'

export type Told = typeof Told.Type
export const Told = Schema.OptionFromOptionalKey(Schema.String)

export type Day = typeof Day.Type
// A trip as one row of the list and one stop of the Duo's sidebar.
// oxlint-disable-next-line @deslop/lint/schema-class -- encoded inside the JSON its Swift view decodes
export const Day = Schema.Struct({
	alert: Schema.OptionFromOptionalKey(State),
	date: Schema.String,
	id: FlightId,
	label: Schema.String,
	past: Schema.Boolean,
	symbol: Schema.String,
	time: Schema.String,
	title: Schema.String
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
		asked: Schema.OptionFromOptionalKey(Schema.Struct({message: Schema.String, title: Schema.String})),
		coming: Schema.Array(Day),
		loading: Schema.Boolean,
		notice: Told,
		// In the trip's place when there is none to show.
		problem: Schema.OptionFromOptionalKey(
			Schema.Struct({cause: Schema.String, retry: Schema.Boolean, title: Schema.String})
		),
		reading: Told,
		shares: Schema.Array(
			Schema.Struct({cause: Schema.String, id: ShareId, retry: Schema.Boolean, title: Schema.String})
		),
		sidebar: Schema.Array(Day),
		ticket: Schema.OptionFromOptionalKey(Schema.Struct({error: Told, id: DocumentId, label: Schema.String, uri: Told})),
		travelled: Schema.Array(Day),
		trip: Schema.OptionFromOptionalKey(TripCard),
		words: Schema.Struct({coming: Schema.String, travelled: Schema.String})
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

// The whole of Trips on the iPhone, drawn by its own Swift view from Apple's lists, menus, gestures and transitions: the trip on show, the trips and the account in the Duo's sidebar, and every other trip under it.
const tripsHome = packageView<TripsHomeEncoded>(
	'TripsHomeView',
	{
		topAct: (node, payload: unknown, host) => host.fire(node, 'act', payload),
		topCloseTicket: (node, payload: unknown, host) => host.fire(node, 'closeTicket', payload),
		topConfirm: (node, payload: unknown, host) => host.fire(node, 'confirm', payload),
		topDismiss: (node, payload: unknown, host) => host.fire(node, 'dismiss', payload),
		topOpenDay: (node, payload: unknown, host) => host.fire(node, 'openDay', payload),
		topReload: (node, payload: unknown, host) => host.fire(node, 'reload', payload),
		topSettleShare: (node, payload: unknown, host) => host.fire(node, 'settleShare', payload),
		topSignOut: (node, payload: unknown, host) => host.fire(node, 'signOut', payload)
	},
	'TripsTicket'
)

function dayOf(day: TripDay) {
	const row = dayRow(day)
	return {
		...Struct.pick(row, ['date', 'id', 'label', 'past', 'symbol', 'time']),
		alert: Option.map(row.alert, Struct.get('state')),
		title: `${row.from} to ${row.to}`
	}
}

export function homeView(screen: TripsScreen, theme: Theme) {
	const palette = iphonePalettes[theme.scheme]
	const opened = Option.flatMap(screen.itinerary, Struct.get('selected'))
	function others(days: readonly TripDay[]) {
		return pipe(
			days,
			Array.filter(day => !Option.exists(opened, one => one.id === day.id)),
			Array.map(dayOf)
		)
	}
	const profile = Option.flatMap(screen.accountSignOut.account, Struct.get('profile'))
	const asked = Option.filter(screen.dialog, Dialog.isAnyOf(['Delete']))
	// oxlint-disable-next-line effecttsgo/schema-sync -- made here from values already decoded, for a view drawn at once
	const page = Schema.encodeSync(Page)({
		account: {
			avatar: Option.flatMap(profile, Struct.get('avatar')),
			initial: Option.map(profile, found => String.toUpperCase(String.slice(found.name, 0, 1))),
			name: Option.map(profile, Struct.get('name')),
			signingOut: screen.accountSignOut.pending,
			signsOut: Option.exists(screen.accountSignOut.account, Struct.get('signOut'))
		},
		asked: Option.map(asked, dialog => ({
			message: deleteImpact(dialog.name),
			title: confirmTitle(DELETE.label, dialog.name)
		})),
		coming: Option.match(screen.itinerary, {onNone: () => [], onSome: found => others(found.upcoming)}),
		loading: PaneRead.is('Loading')(screen.listRead),
		notice: pipe(
			Option.fromUndefinedOr(screen.notice),
			Option.filter(String.isNonEmpty),
			Option.orElse(() => Option.liftPredicate(screen.headLine, String.isNonEmpty))
		),
		problem: PaneRead.match(screen.listRead, {
			Failed: failed => Option.some({cause: failed.cause, retry: true, title: couldNotLoad(failed.noun)}),
			Loading: () => Option.none(),
			Ready: () => {
				if (Option.exists(screen.itinerary, found => found.count === 0)) {
					return Option.some({...TRIPS_WORDS.noTrips, retry: false})
				}
				return Option.liftPredicate(
					{cause: 'It was deleted on another device.', retry: false, title: 'This trip is no longer in Trips'},
					() => screen.missing
				)
			}
		}),
		reading: Option.liftPredicate(sendingLabel(screen.shares.sending), () => screen.shares.sending > 0),
		shares: Array.map(screen.shares.answered, share => ({
			...Struct.pick(share, ['cause', 'id', 'title']),
			retry: share.state === 'failed'
		})),
		sidebar: Option.match(screen.itinerary, {
			onNone: () => [],
			onSome: found => Array.map([...Array.reverse(found.past), ...found.upcoming], dayOf)
		}),
		// The ticket opened over the trip: its file once it is here, or why it cannot open.
		ticket: pipe(
			screen.ticket,
			Option.filter(doc => screen.ticketChosen && doc.mime !== WALLET),
			Option.map(doc => {
				const shown = {error: Option.none<string>(), id: doc.id, label: doc.label, uri: Option.none<string>()}
				if (screen.local && !doc.saved) return {...shown, error: Option.some<string>(TRIPS_WORDS.reconnect)}
				return Preview.match(screen.preview.result(doc.id), {
					Failed: failure => ({...shown, error: Option.some(failure.message)}),
					Loading: () => ({...shown, label: OPENING_TICKET}),
					Ready: ready => ({...shown, uri: Option.some(ready.uri)})
				})
			})
		),
		travelled: Option.match(screen.itinerary, {onNone: () => [], onSome: found => others(found.past)}),
		trip: Option.map(screen.trip, trip =>
			tripCard(trip, leg => {
				const codes = screen.codes(leg.id, screen.preview.codes)
				return {
					actions: Array.map(screen.actions(leg.id), Struct.pick(['destructive', 'id', 'label', 'symbol'])),
					codes,
					wallet: pipe(
						screen.tickets,
						Array.findFirst(doc => doc.flightId === leg.id && doc.mime === WALLET),
						Option.filter(() => Option.exists(codes, Array.isReadonlyArrayEmpty)),
						Option.map(doc => LegActionId.make(`${leg.id}:ticket:${doc.id}`))
					)
				}
			})
		),
		words: Struct.pick(TRIPS_WORDS, ['coming', 'travelled'])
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
	const ticket = screen.closeTicket(screen.openDay(acting, 'openDay'), 'closeTicket')
	const settling = screen.settleShare(screen.reload(screen.dismiss(ticket, 'dismiss'), 'reload'), 'settleShare')
	const view = screen.accountSignOut.press(settling, 'signOut')
	return Option.match(asked, {onNone: () => view, onSome: dialog => screen.confirm(view, 'confirm', dialog.id)})
}
