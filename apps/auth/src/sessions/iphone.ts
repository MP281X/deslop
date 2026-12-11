import {HashSet, Option, pipe} from 'effect'

import {command} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import type {chartCell} from '@deslop/components/native/pane'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {endId} from './screen.ts'
import type {Ending} from './screen.ts'
import {browserMarks, deviceSymbol} from './shared.ts'

import {sessionName} from '#home/screen.ts'
import type {BoardRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// A session's logo on the neutral tile: its browser mark with the device symbol at its corner, or the device symbol alone when the browser has no mark; this browser is in the app's colour.
export function SessionTile(scheme: Scheme, session: BoardRow) {
	const device = deviceSymbol(session.device)
	return LogoTile<never>(system, {
		scheme,
		tint: session.current ? palettes[scheme].accent.auth : palettes[scheme].secondary,
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({onNone: () => ({symbol: device}), onSome: name => ({badge: device, source: browserMarks[name]})})
		)
	})
}

// The one End of a session, asked from its row's swipe or from its page. Ending it is destructive, so it carries the system's trash.
export function endItem(session: BoardRow, from: Ending['from']) {
	return {
		destructive: true,
		id: endId(from, session.id),
		label: from === 'list' ? 'End' : 'End Session',
		symbol: 'trash'
	} as const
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

// A session's page: its requests over the range heading their chart, where it is from, and End Session unless it is this browser. When it last did anything is on its row.
export function sessionDetail(
	screen: ListedScreen,
	options: {readonly chart: ReturnType<typeof chartCell<never>>; readonly session: BoardRow}
) {
	return list<never>(system, {
		key: `session:${options.session.id}`,
		rows: [
			options.chart,
			section<never>(
				system,
				'from',
				'',
				row<never>(system, {id: 'address', name: 'IP address', value: options.session.address})
			),
			!options.session.current &&
				section<never>(
					system,
					'end',
					'',
					confirmFrom<never>(
						system,
						command<never>(
							system,
							{...endItem(options.session, 'page'), disabled: HashSet.has(screen.endPending, options.session.id)},
							screen.chooseSession
						),
						endQuestion(screen, options.session, 'page')
					)
				)
		]
	})
}
