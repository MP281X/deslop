import {Array, Option} from 'effect'

import {Control} from '@deslop/components/model'
import type {SFSymbol} from '@deslop/components/model'

import type {TripsScreen} from '#app'

import type {Mode} from '#flights/contract.ts'
import type {TripDocument} from '#itinerary/screen.ts'

export const MODE_SYMBOLS = {bus: 'bus', flight: 'airplane', train: 'train.side.front.car'} satisfies Record<
	Mode,
	SFSymbol
>

export function ticketActions(screen: TripsScreen, documents: readonly TripDocument[]) {
	return Array.flatMap(documents, doc => {
		const busy = Option.contains(screen.openingDocument, doc.id) || Option.contains(screen.downloadingDocument, doc.id)
		const offlineLocked = screen.local && !doc.saved
		const open = offlineLocked ? `${doc.label} · Unavailable offline` : `Open ${doc.label}`
		return [
			Control.cases.Command.make({
				disabled: busy || offlineLocked,
				id: `ticket:${doc.id}`,
				label: doc.saved ? `${doc.label} · Saved offline` : open,
				symbol: Option.some(doc.symbol)
			}),
			...(!doc.saved && !screen.local
				? [
						Control.cases.Command.make({
							disabled: busy,
							id: `download:${doc.id}`,
							label: `Save ${doc.label} offline`,
							symbol: Option.some('arrow.down.circle')
						})
					]
				: [])
		]
	})
}
