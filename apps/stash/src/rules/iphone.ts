import {Array, Option} from 'effect'

import {font, frame} from '@expo/ui/swift-ui/modifiers'

import type {SFSymbol} from '@deslop/components/model'
import {SECONDARY, system, text} from '@deslop/components/native/grouped'
import {READY, list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/pane'
import {countFormat} from '@deslop/runtime/shared/format'

import type {StashScreen} from '#app'

import type {ruleSections} from '#rules/screen.ts'

// A rule: the short heading it sits under, then what it says.
function rules(key: string, title: string, lines: ReturnType<typeof ruleSections>['added']) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		section<never>(
			system,
			key,
			title,
			Array.map(lines, line =>
				system
					.Column<never>()
					.key(`${key}:${line.key}`)
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
					.children(
						text(line.title, [font({textStyle: 'headline'})]),
						text(line.rule, [font({textStyle: 'subheadline'}), SECONDARY])
					)
			)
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
export function detail(screen: StashScreen): ColumnOptions<never> {
	return Option.match(screen.detail, {
		onNone: () => unavailable('No Rules Yet', 'text.book.closed'),
		onSome: found => {
			const tag = found.tag
			const notes = Array.length(Array.filter(screen.home.notes, note => Array.contains(note.tags, tag)))
			// A tag in the route that no note carries.
			if (!screen.home.loading && notes === 0 && Option.isSome(screen.selection.id)) {
				return unavailable('Not Found', 'questionmark.folder')
			}
			return {
				content: () =>
					Array.isReadonlyArrayEmpty(found.added) &&
					Array.isReadonlyArrayEmpty(found.changed) &&
					Array.isReadonlyArrayEmpty(found.rest)
						? system.Unavailable<never>().prop('title', 'No Rules Yet').prop('systemImage', 'text.book.closed')
						: list<never>(system, {
								key: `rules:${tag}`,
								rows: [
									rules('added', 'Added', found.added),
									rules('changed', 'Changed', found.changed),
									rules('rest', 'Rules', found.rest)
								]
							}),
				read: screen.pageRead,
				subtitle: `${countFormat.format(notes)} notes`,
				title: tag
			}
		}
	})
}
