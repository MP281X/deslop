import {HashSet, Option} from 'effect'

import {Control} from '@deslop/components/model'
import {command} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import type {AnchoredConfirmation} from '@deslop/components/native/confirmation'
import {Modifier} from '@deslop/components/native/modifiers'
import type {chartCell} from '@deslop/components/native/pane'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'

import {endId} from './screen.ts'
import type {Ending} from './screen.ts'
import {deviceSymbol} from './shared.ts'

import {sessionName} from '#home/screen.ts'
import type {BoardRow} from '#home/screen.ts'
import type {ListedScreen} from '#identity/screen.ts'

// A session's device as the system's glyph, in the secondary colour, in a column every row shares; its name says the same, so a screen reader skips it.
export function SessionGlyph(session: BoardRow) {
	return system
		.Image<never>()
		.prop('systemName', deviceSymbol(session.device))
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('body')}),
			Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}}),
			Modifier.cases.frame.make({width: Option.some(24)}),
			Modifier.cases.accessibilityHidden.make({hidden: true})
		])
}

// The one End of a session, asked from its row's swipe or from its page. Ending it is destructive, so it carries the system's trash.
export function endItem(session: BoardRow, from: Ending['from']) {
	return Control.cases.Command.make({
		destructive: true,
		id: endId(from, session.id),
		label: from === 'list' ? 'End' : 'End Session',
		symbol: Option.some('trash')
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

// A session's page: its requests over the range heading their chart, where it is from, and End Session unless it is this browser. When it last did anything is on its row.
export function sessionDetail(
	screen: ListedScreen,
	theme: Theme,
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
				row<never>(system, theme, {id: 'address', name: 'IP address', value: options.session.address})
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
