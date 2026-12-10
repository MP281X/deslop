import {Array, Option} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {SFSymbol, ToolbarOptions} from '@deslop/components/model'
import {boardingPassHero} from '@deslop/components/native/hero'
import {Modifier} from '@deslop/components/native/modifiers'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {TripsScreen} from '#app'

import {endCity} from './screen.ts'
import type {BoardingPass, PassRow} from './screen.ts'

import {stateColor} from '#home/iphone.ts'

// A row of the pass: its name, the line under it, its one number, and colour when it is wrong.
function passRow(scheme: Scheme, item: PassRow) {
	return {
		color: stateColor(scheme, item.status),
		id: item.id,
		name: item.name,
		subtitle: item.subtitle,
		value: Option.getOrUndefined(item.value)
	}
}

// The pass's page: boarding pass hero at top, saved tickets, remaining facts, then the calls, the onward leg and who sits where.
function passList(screen: TripsScreen, scheme: Scheme, id: string, pass: BoardingPass) {
	return list<never>(system, {
		key: `flight:${id}`,
		rows: [
			boardingPassHero<never>(system, {
				carrier: pass.airline,
				facts: pass.facts,
				from: {city: endCity(pass, pass.from), code: pass.from.code, time: pass.from.time},
				hue: palettes[scheme].accent.trips,
				status: Option.getOrUndefined(
					Option.map(pass.status, state => ({
						color: stateColor(scheme, Option.fromUndefinedOr(state.problem)),
						text: state.text
					}))
				),
				symbol: pass.train ? 'train.side.front.car' : 'airplane',
				to: {city: endCity(pass, pass.to), code: pass.to.code, time: pass.to.time}
			}),
			Array.isReadonlyArrayNonEmpty(pass.documents) &&
				section<never>(
					system,
					'tickets',
					'Ticket',
					Array.map(pass.documents, doc =>
						linkRow<never>(
							system,
							{
								id: `doc:${doc.id}`,
								mark: LogoTile<never>(system, {
									scheme,
									symbol: doc.mime === 'application/pdf' ? 'doc.text' : 'photo',
									tint: palettes[scheme].secondary
								}),
								name: doc.label
							},
							el => screen.openDocument(el, 'buttonPress', doc.id)
						)
					)
				),
			Array.isReadonlyArrayNonEmpty(pass.details) &&
				section<never>(
					system,
					'facts',
					'Details',
					Array.map(pass.details, fact => row<never>(system, {id: fact.label, name: fact.label, value: fact.value}))
				),
			Array.isReadonlyArrayNonEmpty(pass.stops) &&
				section<never>(
					system,
					'stops',
					'Stops',
					Array.map(pass.stops, stop => row<never>(system, passRow(scheme, stop)))
				),
			...Option.toArray(
				Option.map(pass.connection, found =>
					section<never>(
						system,
						'then',
						'Then',
						// The onward leg opens over this one, so Back returns to it.
						linkRow<never>(system, passRow(scheme, found), el => screen.connect(el, 'buttonPress', found.target))
					)
				)
			),
			Array.isReadonlyArrayNonEmpty(pass.travellers) &&
				section<never>(
					system,
					'travellers',
					'Travellers',
					Array.map(pass.travellers, traveller => row<never>(system, passRow(scheme, traveller)))
				)
		]
	})
}

// The detail's toolbar: the way to the airport, and Delete under a menu while the board is live.
function toolbarOf(screen: TripsScreen, id: string) {
	return {
		actions: [
			...screen.detailToolbar,
			...(screen.local
				? []
				: [
						{id: 'more', label: 'More', menu: [deleteItem(id, {disabled: screen.pending})], symbol: 'ellipsis' as const}
					])
		],
		choose: (el, event, idOf) =>
			screen.requestDelete(
				screen.toolbar.choose(el, event, payload => Option.filter(idOf(payload), found => found !== id)),
				event,
				payload => Option.filter(idOf(payload), found => found === id)
			)
	} satisfies ToolbarOptions
}

function unavailable(title: string, symbol: SFSymbol) {
	return {
		// The same centred state as the list's, over the whole column, so both halves sit at one height.
		content: () =>
			system
				.Unavailable<never>()
				.prop('title', title)
				.prop('systemImage', symbol)
				.prop('modifiers', [
					Modifier.cases.frame.make({maxHeight: Option.some(Infinity), maxWidth: Option.some(Infinity)}),
					Modifier.cases.ignoreSafeArea.make({})
				]),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The leg open beside or over the list: the one chosen, else the next one.
export function detail(screen: TripsScreen, scheme: Scheme) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		onNone: () => {
			if (screen.loading) return {...unavailable('', 'airplane'), read: {...READY, loading: true}}
			if (screen.missing) return unavailable('Not Found', 'questionmark.folder')
			return unavailable('No Flights', 'airplane')
		},
		onSome: found => ({
			content: () => passList(screen, scheme, found.id, found.board),
			read: READY,
			subtitle: found.board.line,
			title: found.board.title,
			toolbar: toolbarOf(screen, found.id)
		})
	})
}
