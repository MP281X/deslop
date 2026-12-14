import {Function, Option} from 'effect'

import {compactCountFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {chartCell, fact, list, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {Board, BoardRow} from '#home/screen.ts'
import {countOver, indexOf, sessionBars, spanOf, totalOf} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

export function sessionDetail(h: PhoneHost, screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	const palette = iphonePalettes[theme.scheme]
	const chart = {
		...boardAxis(board, screen.home.range),
		...sessionBars(board, Option.some(session), palette.healthy, palette.error)
	}
	return BoardState(h, {
		key: `detail:${session.id}`,
		props: {first: board.first, span: screen.home.range},
		view: state => {
			const sent = countOver(
				session.counts,
				spanOf(
					board,
					Option.flatMap(state.slot, slot => indexOf(board, slot))
				)
			)
			const cell = chartCell<never>(system, theme, {
				chart,
				figures: [
					{
						color: sent.denied > 0 ? palette.error : undefined,
						label: 'Denied',
						value: compactCountFormat.format(sent.denied)
					}
				],
				pick: state.pick,
				total: Option.some({unit: 'Requests', value: compactCountFormat.format(totalOf(sent))})
			})
			return list<never>(system, {
				key: `session:${session.id}`,
				rows: [
					cell,
					section<never>(system, 'from', '', [
						fact<never>(system, theme, {id: 'browser', name: 'Browser', value: session.browser}),
						fact<never>(system, theme, {id: 'device', name: 'Device', value: session.device}),
						fact<never>(system, theme, {id: 'address', name: 'IP address', value: session.address}),
						fact<never>(system, theme, {
							id: 'activity',
							name: 'Last active',
							value: Option.getOrElse(session.seen, Function.constant('—'))
						}),
						fact<never>(system, theme, {id: 'expiry', name: 'Ends in', value: `${session.daysLeft} d`})
					])
				]
			})
		}
	})
}
