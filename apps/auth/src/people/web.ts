import {Figure} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {quantity} from '@deslop/components/web/row'
import {muted} from '@deslop/components/web/styles'

import {sessionsText} from './screen.ts'
import type {AuthRow} from './screen.ts'

// A person's active sessions as a share of all of them, `1 of 12`, or that they have none.
export function sessionsCell(h: WebHost, person: AuthRow) {
	if (person.sessions.total === 0) return h.span.style(muted).children(sessionsText(person.sessions))
	return quantity(
		h,
		person.sessions.active / person.sessions.total,
		Figure.make({prefix: '', slot: 'none', unit: '', value: sessionsText(person.sessions)}),
		{width: 40}
	)
}
