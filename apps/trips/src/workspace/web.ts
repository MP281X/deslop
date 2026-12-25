import {Option, pipe} from 'effect'

import {shellProblem} from '@deslop/components/shell'
import {accountNotice, arrivedToast, failureToast, webComponents} from '@deslop/components/web/components'
import {Question} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import {LineBones} from '@deslop/components/web/trip'

import type {TripsScreen} from '#app.ts'

import {linesPage, pastButton} from '#home/web.ts'
import {openedTicket} from '#tickets/web.ts'

// Trips' one screen: every travel day as a line, with the next ride open on it. Bookings arrive by sharing them, so there is no Add.
export function TripsPage(h: WebHost, screen: TripsScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: screen.accountSignOut,
				app: 'trips',
				list: {
					aside: (screen.past.any || screen.past.shown) && pastButton(h, screen),
					content: () => linesPage(h, screen),
					read: screen.listRead,
					title: screen.past.shown ? 'Past trips' : 'Trips',
					waiting: () => LineBones(h)
				},
				name: 'Trips',
				notice: Option.getOrUndefined(screen.notice),
				retry: screen.reload
			}),
			openedTicket(h, screen),
			Question(h, screen.question),
			...pipe(
				screen.failure,
				Option.map(alert => failureToast(h, alert)),
				Option.orElse(() => accountNotice(h, screen.accountSignOut)),
				Option.orElse(() => Option.map(screen.arrived, arrived => arrivedToast(h, arrived))),
				Option.toArray
			)
		)
	)
}
