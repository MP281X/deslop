import {Array, DateTime, Order, String, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {Selection, ToolbarMenuItem} from '@deslop/components/model'
import {dayOf} from '@deslop/runtime/shared/format'

import type {StashScreen} from '#app'

import type {NoteItem} from '#notes/contract.ts'
import {rowOf, savedDays} from '#notes/shared.ts'

export function queueDates(notes: readonly NoteItem[], now: DateTime.Utc, pending: boolean) {
	const local = DateTime.setZone(now, DateTime.zoneMakeLocal())
	return Array.map(savedDays(notes, local.zone), day => {
		const date = dayOf(day.date, local)
		return {key: day.key, rows: Array.map(day.notes, note => ({...rowOf(note, now, pending), date})), title: date}
	})
}

export function sourceItem(item: ToolbarMenuItem) {
	return String.startsWith(item.id, 'source-')
}

export function sourcePicks(stash: StashScreen) {
	return pipe(
		stash.queueActions,
		Array.flatMap(action => action.menu ?? []),
		Array.filter(sourceItem),
		Array.sort(
			Order.mapInput(Order.Number, (item: ToolbarMenuItem) => {
				if (item.id === 'source-all') return 0
				if (item.id === 'source-x') return 1
				if (item.id === 'source-web') return 2
				return 3
			})
		)
	)
}

export function directoryItem(
	screen: StashScreen,
	entry: ReturnType<typeof queueDates>[number]['rows'][number],
	activeId: Selection['id']
) {
	const remove = deleteItem(`delete:${entry.item.id}`, screen.pending)
	return {
		...(!screen.savedQueue && {actions: {choose: screen.choose, items: [...entry.actions, remove], swipe: remove.id}}),
		active: activeId === entry.item.id,
		item: {
			id: entry.item.id,
			line: '',
			overline: {...entry.item.overline, time: entry.date},
			problem: entry.item.problem,
			title: entry.item.title
		},
		select: screen.openNativeNote
	}
}
