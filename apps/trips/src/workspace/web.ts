import {Option, String, pipe} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {UndoToast} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'

import type {TripsScreen} from '#app'

import {linePage} from '#home/web.ts'
import {openedTicket} from '#tickets/web.ts'

// Trips' one screen: every trip on one line, and beside it the tickets of the one on show. Bookings arrive by sharing them, so there is no Add.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () => {
		const failed = Option.match(screen.failure, {
			onNone: () =>
				Option.map(screen.error, cause => failureAlert({cause, dismiss: screen.reload, title: ACTION_FAILED})),
			onSome: failure => Option.some(failureAlert({cause: failure.text, dismiss: screen.dismiss, title: failure.title}))
		})
		return Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'trips',
				back: Option.none(),
				list: {bones: {}, content: () => linePage(h, screen), read: screen.listRead, title: 'Trips'},
				name: 'Trips',
				notice: Option.getOrUndefined(
					Option.orElse(screen.notice, () => Option.liftPredicate(screen.headLine, String.isNonEmpty))
				),
				retry: screen.reload
			}),
			openedTicket(h, screen),
			...Option.toArray(
				pipe(
					// Undo first, since only it runs out; a failure waits its few seconds.
					Option.map(screen.undo, offer => UndoToast(h, offer)),
					Option.orElse(() => Option.map(failed, alert => failureToast(h, alert))),
					Option.orElse(() => accountNotice(h, screen.accountSignOut))
				)
			)
		)
	})
}
