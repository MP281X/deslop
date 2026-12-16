import {Option} from 'effect'

import {Control} from '@deslop/components/model'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, boardAxis} from '@deslop/components/native/mirror'
import {chartCell, fact, list, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import {endId} from './screen.ts'
import type {Ending} from './screen.ts'

import type {Board, BoardRow} from '#home/screen.ts'
import {SESSION_LABELS, sessionBars, sessionName} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

export function endItem(session: BoardRow, from: Ending['from']) {
	return Control.cases.Command.make({
		destructive: true,
		id: endId(from, session.id),
		label: from === 'list' ? 'End' : 'End Session',
		symbol: Option.some('rectangle.portrait.and.arrow.right')
	})
}

// The question before a session ends, opened from where it was asked: its row in the list, or the button on its page.
export function endQuestion(screen: ListedScreen, session: BoardRow, from: Ending['from']) {
	return {
		action: 'End Session',
		asked: Option.exists(screen.ending, asked => asked.id === session.id && asked.from === from),
		confirm: (el, event) => screen.endSession(el, event, session.id),
		dismiss: screen.endingCancel,
		title: `End ${sessionName(session)} session?`
	} satisfies AnchoredConfirmation
}

export function sessionDetail(h: PhoneHost, screen: ListedScreen, theme: Theme, board: Board, session: BoardRow) {
	const palette = iphonePalettes[theme.scheme]
	const chart = {...boardAxis(board, screen.home.range), ...sessionBars(session, palette.healthy, palette.error)}
	return BoardState(h, {
		key: `detail:${session.id}`,
		props: {first: board.first, span: screen.home.range},
		view: state => {
			const cell =
				session.hasRequests && chartCell<never>(system, theme, {chart, pick: state.pick, total: Option.none()})
			return list<never>(system, {
				key: `session:${session.id}`,
				rows: [
					cell,
					section<never>(system, 'from', '', [
						!session.hasRequests && fact<never>(system, theme, {id: 'empty', name: SESSION_LABELS.empty, wrap: true}),
						fact<never>(system, theme, {
							id: 'browser',
							name: SESSION_LABELS.browser,
							value: session.current ? `${session.browser} · This browser` : session.browser
						}),
						fact<never>(system, theme, {id: 'device', name: SESSION_LABELS.device, value: session.device}),
						fact<never>(system, theme, {id: 'address', name: SESSION_LABELS.address, value: session.address}),
						fact<never>(system, theme, {id: 'activity', name: session.time.label, value: session.time.value})
					])
				]
			})
		}
	})
}
