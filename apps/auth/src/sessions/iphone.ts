import {HashSet, Option, Function} from 'effect'

import {countFormat, rangeLabel} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {command} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'

import {endId} from './screen.ts'
import type {Ending} from './screen.ts'

import {sessionName} from '#home/screen.ts'
import type {SessionRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// The one End of a session, asked from its row's swipe or from its page. Ending it is destructive, so it carries the system's trash.
export function endItem(session: SessionRow, from: Ending['from']) {
	return Control.cases.Command.make({
		destructive: true,
		id: endId(from, session.id),
		label: from === 'list' ? 'End' : 'End Session',
		symbol: Option.some('trash')
	})
}

// The question before a session ends, opened from where it was asked: its row in the list, or the button on its page.
export function endQuestion(screen: ListedScreen, session: SessionRow, from: Ending['from']) {
	return {
		action: 'End Session',
		asked: Option.exists(screen.ending, asked => asked.id === session.id && asked.from === from),
		confirm: (el, event) => screen.endSession(el, event, session.id),
		dismiss: screen.endingCancel,
		title: `End ${sessionName(session)} session?`
	} satisfies AnchoredConfirmation
}

export function sessionDetail(screen: ListedScreen, theme: Theme, session: SessionRow) {
	return list<never>(system, {
		key: `session:${session.id}`,
		rows: [
			section<never>(system, 'activity', '', [
				row<never>(system, theme, {
					id: 'requests',
					name: `Requests · ${rangeLabel(screen.home.range)}`,
					value: countFormat.format(session.requests)
				}),
				session.denied > 0 &&
					row<never>(system, theme, {id: 'denied', name: 'Denied', value: countFormat.format(session.denied)}),
				row<never>(system, theme, {
					id: 'seen',
					name: 'Last active',
					value: Option.getOrElse(session.seen, Function.constant('—'))
				})
			]),
			section<never>(system, 'from', '', [
				row<never>(system, theme, {id: 'browser', name: 'Browser', value: session.browser}),
				row<never>(system, theme, {id: 'device', name: 'Device', value: session.device}),
				row<never>(system, theme, {id: 'address', name: 'Address', value: session.address})
			]),
			!session.current &&
				section<never>(
					system,
					'end',
					'',
					confirmFrom<never>(
						system,
						command<never>(
							system,
							{...endItem(session, 'page'), disabled: HashSet.has(screen.endPending, session.id)},
							screen.chooseSession
						),
						endQuestion(screen, session, 'page')
					)
				)
		]
	})
}
