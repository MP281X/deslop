import {Array, Boolean, DateTime, Function, Match, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'
import type {PaletteAction, PaneRead, Selection, ToolbarAction} from '@deslop/components/model'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {dayOf} from '@deslop/runtime/shared/format'

import type {StashScreen} from '#app'

import type {Kind, NoteItem} from '#notes/contract.ts'
import {rowOf, savedDays} from '#notes/shared.ts'

// The notes by the day they were saved: Today, Yesterday, then the date.
export function queueDates(notes: readonly NoteItem[], now: DateTime.Utc, pending: boolean) {
	const local = DateTime.setZone(now, DateTime.zoneMakeLocal())
	const today = DateTime.formatIsoDate(local)
	const yesterday = DateTime.formatIsoDate(DateTime.subtract(local, {days: 1}))
	return Array.map(savedDays(notes, local.zone), day => ({
		key: day.key,
		rows: Array.map(day.notes, note => rowOf(note, now, pending)),
		title: pipe(
			Match.value(day.key),
			Match.when(today, Function.constant('Today')),
			Match.when(yesterday, Function.constant('Yesterday')),
			Match.orElse(() => dayOf(day.date, local))
		)
	}))
}

// The sources the filter names, each with its logo when it has one; Notes and Photos, Videos and PDFs stay in the queue's menu.
const SOURCES = [
	{id: 'source-all', kind: undefined, label: 'All'},
	{id: 'source-tiktok', kind: 'tiktok', label: 'TikTok', logo: 'tiktok'},
	{id: 'source-x', kind: 'x', label: 'X', logo: 'x'},
	{id: 'source-youtube', kind: 'youtube', label: 'YouTube', logo: 'youtube'},
	{id: 'source-web', kind: 'web', label: 'Web'}
] as const

// The kinds only the queue's menu names, as the filter has no glyph for them.
export const MENU_KINDS = ['note', 'file'] as const

export function sourcesOf(kind?: Kind) {
	return Array.map(SOURCES, source => ({...source, checked: source.kind === kind}))
}

// What the list says of itself: loading, a read to retry, or ready; an account that cannot be reached is a read to retry too.
export function listRead(screen: StashScreen) {
	if (screen.failed) return {retry: screen.retry, state: 'failed', text: 'Couldn’t connect to Stash'} satisfies PaneRead
	if (screen.list.loading) return {state: 'loading'} satisfies PaneRead
	if (screen.queueNotice === 'failed') {
		return {
			retry: screen.retry,
			state: 'failed',
			text: Boolean.match(screen.searching, {
				onFalse: Function.constant('Couldn’t load notes'),
				onTrue: Function.constant('Couldn’t search notes')
			})
		} satisfies PaneRead
	}
	if (
		screen.stale &&
		!(screen.savedQueue && screen.selection.id !== undefined && screen.detail?.retry === SAVED_VIEW)
	) {
		return {
			retry: screen.retry,
			state: 'stale',
			text: Boolean.match(screen.savedQueue, {
				onFalse: () => {
					if (screen.searching) return 'Couldn’t refresh search'
					return 'Couldn’t refresh notes'
				},
				onTrue: Function.constant(SAVED_VIEW)
			})
		} satisfies PaneRead
	}
	return {state: 'ready'} satisfies PaneRead
}

// What the note beside the list says while it loads or cannot, else nothing.
export function noteRead(screen: StashScreen) {
	if (screen.detailLoading) return {state: 'loading'} satisfies PaneRead
	if (screen.detailFailed) {
		return {retry: screen.retry, state: 'failed', text: 'Couldn’t load the note'} satisfies PaneRead
	}
	return undefined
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
			overline: entry.item.overline,
			problem: entry.item.problem,
			title: entry.item.title
		},
		select: screen.openNativeNote
	}
}

// What the palette offers on the open note: open its link or share it.
export function noteCommands(screen: StashScreen): readonly PaletteAction[] {
	const note = screen.detail
	if (note === undefined || note.denied || screen.composing || screen.pending || screen.deletion !== undefined) {
		return []
	}
	return pipe(
		screen.detailActions,
		Array.flatMap((action: ToolbarAction) => action.menu ?? [action]),
		Array.flatMap(action => {
			if (action.disabled === true || (action.id !== 'open-link' && action.id !== 'share')) return []
			const id = `${action.id}:${note.id}`
			return [
				{
					id,
					label: action.label,
					press: (element, event) => screen.choose(element, event, () => id)
				} satisfies PaletteAction
			]
		})
	)
}
