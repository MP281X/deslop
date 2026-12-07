import {Array, Option} from 'effect'

import {font, frame} from '@expo/ui/swift-ui/modifiers'

import type {SFSymbol} from '@deslop/components/model'
import {SECONDARY, system, text} from '@deslop/components/native/grouped'
import {linkRow, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/pane'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {countFormat} from '@deslop/runtime/shared/format'

import type {StashScreen} from '#app'

import type {noteRow} from '#home/screen.ts'
import type {ruleSections} from '#rules/screen.ts'

// A note as a row that opens its original post.
export function noteLink(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>, key: string) {
	return linkRow<never>(
		system,
		{
			id: key,
			mark: LogoTile<never>(system, {scheme, symbol: 'link', tint: palettes[scheme].secondary}),
			name: note.title
		},
		el => screen.openNote(el, 'buttonPress', note.id)
	)
}

// A rule: the short heading it sits under, what it says, then the notes it cites, each opening its post.
function rules(
	screen: StashScreen,
	scheme: Scheme,
	place: {readonly key: string; readonly title: string},
	lines: ReturnType<typeof ruleSections>['added']
) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		section<never>(
			system,
			place.key,
			place.title,
			Array.flatMap(lines, line => [
				system
					.Column<never>()
					.key(`${place.key}:${line.key}`)
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
					.children(
						text(line.title, [font({textStyle: 'headline'})]),
						text(line.rule, [font({textStyle: 'subheadline'}), SECONDARY])
					),
				...Array.map(line.cited, note => noteLink(screen, scheme, note, `${place.key}:${line.key}:${note.id}`))
			])
		)
	)
}

function unavailable(title: string, symbol: SFSymbol) {
	return {
		content: () => system.Unavailable<never>().prop('title', title).prop('systemImage', symbol),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the tag chosen, else the one the rules changed in last, its rules added and rewritten over the range, then the rest of its page.
export function detail(screen: StashScreen, scheme: Scheme): ColumnOptions<never> {
	return Option.match(screen.detail, {
		onNone: () => unavailable('No Rules Yet', 'text.book.closed'),
		onSome: found => {
			const tag = found.tag
			// A tag in the route that no note carries.
			if (!screen.home.loading && Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailable('Not Found', 'questionmark.folder')
			}
			return {
				content: () =>
					list<never>(system, {
						key: `rules:${tag}`,
						rows: [
							rules(screen, scheme, {key: 'added', title: 'Added'}, found.added),
							rules(screen, scheme, {key: 'changed', title: 'Changed'}, found.changed),
							rules(screen, scheme, {key: 'rest', title: 'Rules'}, found.rest),
							Array.isReadonlyArrayNonEmpty(found.notes) &&
								section<never>(
									system,
									'notes',
									'Notes',
									Array.map(found.notes, note => noteLink(screen, scheme, note, `note:${note.id}`))
								)
						]
					}),
				read: screen.pageRead,
				subtitle: `${countFormat.format(found.notes.length)} notes`,
				title: tag
			}
		}
	})
}
