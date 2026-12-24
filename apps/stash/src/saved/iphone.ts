import {Array, Function, Option, pipe} from 'effect'

import {DELETE} from '@deslop/components/components'
import {rowList} from '@deslop/components/native/rows'
import type {SidebarItemOptions} from '@deslop/components/native/sidebar'
import type {Theme} from '@deslop/components/native/theme'
import {APP_TINTS} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {noteRowId} from './screen.ts'

import {ALL, EVERY_NOTE, NOTES} from '#notes/screen.ts'

// The side bar only narrows the list: every note, or one tag's, each under its own symbol.
export function tagItems(screen: StashScreen) {
	return [
		{id: EVERY_NOTE, mark: {kind: 'symbol', symbol: 'line.3.horizontal'}, title: ALL} satisfies SidebarItemOptions,
		...Array.map(
			screen.home.rail.tags,
			choice =>
				({
					id: `tag:${choice.tag}`,
					mark: {kind: 'symbol', symbol: screen.symbolOf(choice.tag)},
					title: choice.tag
				}) satisfies SidebarItemOptions
		)
	]
}

export function chosenTag(screen: StashScreen) {
	return Option.match(screen.home.rail.chosen, {onNone: Function.constant(EVERY_NOTE), onSome: tag => `tag:${tag}`})
}

// The notes, newest first; beside the one being read its row is lit.
export function notesList(screen: StashScreen, options: {readonly beside: boolean; readonly theme: Theme}) {
	return rowList<never>({
		accent: APP_TINTS.stash[options.theme.scheme],
		choose: screen.rowChoice,
		key: 'notes',
		lead: {title: Option.getOrElse(screen.home.rail.chosen, Function.constant(NOTES))},
		lost: screen.lostPicture,
		open: screen.chosen,
		place: chosenTag(screen),
		plain: true,
		sections: [
			{
				id: 'shares',
				// The shares Stash has not taken, each with why, sent again by itself until it is let go; one iOS may still deliver only says so.
				rows: Array.map([...screen.home.refused, ...screen.home.sending], share => ({
					acts: pipe(
						[`discard:${share.id}`],
						Array.filter(() => !share.sending),
						Array.map(
							id =>
								({
									id,
									label: DELETE.label,
									leads: false,
									place: 'button',
									spoken: `${DELETE.label} ${share.title}`,
									symbol: 'trash'
								}) as const
						)
					),
					id: `share:${share.id}`,
					line: share.line,
					lineTone: share.sending ? undefined : 'warning',
					mark: {kind: 'picture', symbol: share.mark.symbol},
					still: true,
					title: share.title
				}))
			},
			{id: 'notes', rows: screen.phoneRows()}
		],
		selected: pipe(
			screen.article,
			Option.filter(() => options.beside),
			Option.map(shown => noteRowId(shown.note.id)),
			Option.getOrUndefined
		),
		theme: options.theme,
		wants: screen.wantPictures
	})
}
