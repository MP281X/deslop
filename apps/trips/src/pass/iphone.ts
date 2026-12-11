import {Array, Option} from 'effect'

import {boardingPassHero} from '@deslop/components/native/hero'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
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
								name: doc.label,
								opens: 'outside'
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
						linkRow<never>(system, {...passRow(scheme, found), opens: 'inside'}, el =>
							screen.connect(el, 'buttonPress', found.target)
						)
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

// The leg open beside or over the list: the one chosen, else the next one.
export function detail(screen: TripsScreen, scheme: Scheme) {
	return Option.match(Option.all({board: screen.board, id: screen.defaultId}), {
		// With no leg, the list says so once; the detail beside it stays blank.
		onNone: () =>
			({
				content: () =>
					screen.missing &&
					unavailable<never>(system, {
						cause: 'This leg is no longer on the board.',
						symbol: 'questionmark.folder',
						title: 'Not Found'
					}),
				read: screen.loading ? {...READY, loading: true} : READY,
				title: ''
			}) satisfies ColumnOptions<never>,
		onSome: found => ({
			content: () => passList(screen, scheme, found.id, found.board),
			read: READY,
			subtitle: found.board.line,
			title: found.board.title,
			// Delete is the list row's swipe.
			toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
		})
	})
}
