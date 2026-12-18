import {Array, Function, Option, Predicate, String} from 'effect'

import {NOT_FOUND} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {SECONDARY, Modifier} from '@deslop/components/native/modifiers'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {loadingView, unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, READY} from '@deslop/components/panes'

import type {StashScreen} from '#app'

import {article, noteLink, sourceIcon} from '#notes/iphone.ts'
import {absenceConfirmed} from '#rules/screen.ts'
import type {ruleSections} from '#rules/screen.ts'
import {NO_RULES, RULE_GROUPS} from '#rules/shared.ts'

const sourceView = packageView<{reading: boolean}>(
	'StashSourceView',
	{topBack: (node, payload: unknown, host) => host.fire(node, 'back', payload)},
	'StashNative'
)

// A note a rule cites: a row that shows or hides the passage it was drawn from, then the passage and a row that opens the note.
function citation(
	screen: StashScreen,
	theme: Theme,
	source: ReturnType<typeof ruleSections>['added'][number]['cited'][number]
) {
	const byline = String.isNonEmpty(source.note.byline) ? source.note.byline : source.note.mark.label
	const toggle = screen.toggleSource(
		system
			.Button<never>()
			.key(source.key)
			.prop('modifiers', [
				Modifier.cases.rowAnchor.make({key: source.key}),
				Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
				Modifier.cases.accessibilityLabel.make({
					label: `${source.expanded ? 'Collapse' : 'Expand'} ${source.note.title}, ${byline}`
				})
			])
			.children(
				row<never>(system, theme, {
					action: system
						.Image<never>()
						.prop('systemName', 'chevron.right')
						.prop('modifiers', [
							Modifier.cases.rotationEffect.make({angle: source.expanded ? 90 : 0}),
							Modifier.cases.animation.make({animatedValue: source.expanded, animation: {type: 'snappy'}}),
							Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
							Modifier.cases.foregroundStyle.make({style: {hierarchical: 'tertiary'}})
						]),
					id: `${source.key}:row`,
					mark: sourceIcon(theme.scheme, source.note),
					name: source.note.title,
					subtitle: byline
				})
			),
		'buttonPress',
		source.key,
		source.note.id
	)
	if (!source.expanded) return [toggle]
	return [
		toggle,
		text(source.text, [
			Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
			SECONDARY,
			Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
			Modifier.cases.rowAnchor.make({key: `${source.key}:text`})
		]).key(`${source.key}:text`),
		linkRow<never>(system, theme, {id: `${source.key}:open`, name: 'Open note', opens: 'inside'}, el =>
			screen.openSource(el, 'buttonPress', source.note.id, source.tag)
		)
	]
}

function rules(screen: StashScreen, theme: Theme, title: string, lines: ReturnType<typeof ruleSections>['added']) {
	return Array.map(lines, (line, index) =>
		section<never>(system, line.key, index === 0 ? title : '', [
			system
				.Column<never>()
				.key('rule')
				.prop('alignment', 'leading')
				.prop('spacing', 8)
				.prop('modifiers', [Modifier.cases.rowAnchor.make({key: line.key})])
				.children(
					text(line.title, [Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')})]),
					text(line.rule, [Modifier.cases.font.make({textStyle: Option.some('body')})])
				),
			...Array.flatMap(line.cited, source => citation(screen, theme, source))
		])
	)
}

function unavailableColumn(screen: StashScreen, options: Parameters<typeof unavailable<never>>[1]) {
	return {
		content: () => unavailable<never>(system, options),
		noun: 'notes',
		read: absenceConfirmed(screen.shownRead) ? READY : screen.shownRead,
		title: ''
	} satisfies ColumnOptions<never>
}

export function detail(screen: StashScreen, theme: Theme): ColumnOptions<never> {
	return Option.match(screen.detail, {
		// A search that found nothing leaves the detail empty, as the list says why; otherwise no tag has rules yet.
		onNone: () =>
			String.isEmpty(String.trim(screen.searchText))
				? unavailableColumn(screen, {
						cause: 'Rules appear once Stash tags a saved link.',
						symbol: 'text.book.closed',
						title: NO_RULES
					})
				: {content: Function.constUndefined, read: READY, title: ''},
		onSome: found => {
			const tag = found.tag
			if (!screen.articleOpen && Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailableColumn(screen, {
					cause: 'No saved note carries this tag.',
					symbol: 'questionmark.folder',
					title: NOT_FOUND
				})
			}
			const reader = screen.articleOpen ? article(screen, theme) : undefined
			return {
				content: layout =>
					screen.selection.back(sourceView<never>().prop('reading', screen.articleOpen), 'back').children(
						list<never>(system, {
							key: `rules:${tag}`,
							rows: [
								...rules(screen, theme, RULE_GROUPS.added, found.added),
								...rules(screen, theme, RULE_GROUPS.changed, found.changed),
								...rules(screen, theme, found.added.length + found.changed.length > 0 ? 'Rules' : '', found.rest),
								Array.isReadonlyArrayNonEmpty(found.notes) &&
									section<never>(
										system,
										'notes',
										'Notes',
										Array.map(found.notes, note => noteLink(screen, theme, note, `note:${note.id}`, tag))
									)
							]
						}),
						Predicate.isNotUndefined(reader) &&
							PaneRead.match(reader.read, {
								Failed: failed =>
									unavailable<never>(system, {symbol: 'exclamationmark.triangle', title: failed.message}),
								// The open save's summary stands while its body is read; a save not yet known waits as any pane does.
								Loading: () =>
									Predicate.isUndefined(reader.waiting) ? loadingView<never>(system) : reader.waiting(layout),
								Ready: () => reader.content(layout)
							}),
						reader?.accessory
					),
				noun: 'rules',
				place: `stash:${screen.accountGeneration}:tag:${tag}`,
				// A saved article opens offline even if its parent page is absent from the device.
				read: screen.articleOpen ? READY : screen.pageRead,
				subtitle: screen.articleOpen ? undefined : Option.getOrUndefined(found.updated),
				title: screen.articleOpen ? '' : String.capitalize(tag)
			}
		}
	})
}
