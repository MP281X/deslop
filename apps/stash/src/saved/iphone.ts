import {Array, Function, Option, pipe} from 'effect'

import {deleteItem} from '@deslop/components/components'

import type {StashScreen} from '#app'

import {noteRowId} from './screen.ts'

import {ALL, TAG} from '#notes/screen.ts'

// Every note as a stop of the Duo's sidebar, the newest first, narrowed by the tag its menu picks, with Delete for the one on show.
export function noteStops(screen: StashScreen) {
	return {
		controls: {
			actions: pipe(
				screen.article,
				Option.filter(() => screen.canCapture),
				Option.map(shown => deleteItem(`remove:${shown.note.id}`, {disabled: false})),
				Option.toArray
			),
			choose: screen.rowChoice
		},
		items: screen.stops(),
		pick: Array.isReadonlyArrayEmpty(screen.home.rail.tags)
			? undefined
			: {
					choices: [
						{id: 'all', label: ALL},
						...Array.map(screen.home.rail.tags, choice => ({id: `tag:${choice.tag}`, label: choice.tag}))
					] as const,
					choose: screen.pickTag,
					name: TAG,
					selected: Option.match(screen.home.rail.chosen, {
						onNone: Function.constant('all'),
						onSome: tag => `tag:${tag}`
					}),
					symbol: 'tag' as const
				},
		selected: Option.getOrUndefined(Option.map(screen.article, shown => noteRowId(shown.note.id)))
	}
}
