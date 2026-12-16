import {Array, Option, Predicate, String} from 'effect'

import {PlatformColor} from 'react-native'

import {text} from '@deslop/components/native/grouped'
import {SECONDARY, Modifier} from '@deslop/components/native/modifiers'
import {list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {loadingView, unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, READY} from '@deslop/components/panes'

import type {StashScreen} from '#app'

import {article, noteLink, sourceIcon} from '#notes/iphone.ts'
import {absenceConfirmed} from '#rules/screen.ts'
import type {ruleSections} from '#rules/screen.ts'

const leading = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const plain = Modifier.cases.buttonStyle.make({style: 'plain'})
const blue = Modifier.cases.foregroundStyle.make({style: PlatformColor('link')})
const sourceView = packageView<{reading: boolean}>(
	'StashSourceView',
	{topBack: (node, payload: unknown, host) => host.fire(node, 'back', payload)},
	'StashNative'
)

function citation(
	screen: StashScreen,
	theme: Theme,
	source: ReturnType<typeof ruleSections>['added'][number]['cited'][number]
) {
	const byline = String.isNonEmpty(source.note.byline) ? source.note.byline : source.note.mark.label
	const toggle = screen.toggleSource(
		system
			.Button<never>()
			.prop('modifiers', [
				plain,
				Modifier.cases.accessibilityLabel.make({
					label: `${source.expanded ? 'Collapse' : 'Expand'} ${source.note.title}, ${byline}`
				})
			])
			.children(
				system
					.Stack<never>()
					.prop('spacing', 10)
					.prop('modifiers', [
						Modifier.cases.frame.make({minHeight: Option.some(44)}),
						Modifier.cases.contentShape.make({shape: 'rectangle'})
					])
					.children(
						sourceIcon(theme.scheme, source.note),
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.children(
								text(source.note.title, [
									Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
									...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 2})])
								]),
								text(byline, [Modifier.cases.font.make({textStyle: Option.some('caption')}), SECONDARY])
							),
						system.Spacer<never>().prop('minLength', 0),
						system
							.Image<never>()
							.prop('systemName', source.expanded ? 'minus' : 'plus')
							.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), blue])
					)
			),
		'buttonPress',
		source.key,
		source.note.id
	)
	return system
		.Column<never>()
		.key(source.key)
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [Modifier.cases.rowAnchor.make({key: source.key})])
		.children(
			toggle,
			source.expanded &&
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 0)
					.prop('modifiers', [
						leading,
						Modifier.cases.padding.make({leading: Option.some(12), top: Option.some(12), trailing: Option.some(12)}),
						Modifier.cases.background.make({
							cornerRadius: Option.some(12),
							shape: Option.some('roundedRectangle'),
							style: PlatformColor('systemGroupedBackground')
						})
					])
					.children(
						text(source.text, [Modifier.cases.font.make({textStyle: Option.some('subheadline')})]),
						screen.openSource(
							system
								.Button<never>()
								.prop('modifiers', [
									plain,
									blue,
									Modifier.cases.accessibilityLabel.make({label: `Open note, ${source.note.title}`})
								])
								.children(
									text('Open note', [
										Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
										Modifier.cases.frame.make({minHeight: Option.some(44)})
									])
								),
							'buttonPress',
							source.note.id,
							source.tag
						)
					)
		)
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
			...Array.map(line.cited, source => citation(screen, theme, source))
		])
	)
}

function unavailableColumn(screen: StashScreen, options: Parameters<typeof unavailable<never>>[1]) {
	return {
		content: () => unavailable<never>(system, options),
		noun: 'Notes',
		read: absenceConfirmed(screen.shownRead) ? READY : screen.shownRead,
		title: ''
	} satisfies ColumnOptions<never>
}

export function detail(screen: StashScreen, theme: Theme): ColumnOptions<never> {
	return Option.match(screen.detail, {
		onNone: () =>
			unavailableColumn(screen, {
				cause: 'Rules appear once Stash tags a saved link.',
				symbol: 'text.book.closed',
				title: 'No Rules Yet'
			}),
		onSome: found => {
			const tag = found.tag
			if (!screen.articleOpen && Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailableColumn(screen, {
					cause: 'No saved note carries this tag.',
					symbol: 'questionmark.folder',
					title: 'Not Found'
				})
			}
			const reader = screen.articleOpen ? article(screen, theme) : undefined
			return {
				content: layout =>
					screen.selection.back(sourceView<never>().prop('reading', screen.articleOpen), 'back').children(
						list<never>(system, {
							key: `rules:${tag}`,
							rows: [
								...rules(screen, theme, 'Added', found.added),
								...rules(screen, theme, 'Changed', found.changed),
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
								Loading: () => loadingView<never>(system),
								Ready: () => reader.content(layout)
							}),
						reader?.accessory
					),
				large: !screen.articleOpen,
				noun: 'Rules',
				place: `stash:${screen.accountGeneration}:tag:${tag}`,
				// A saved article opens offline even if its parent page is absent from the device.
				read: screen.articleOpen ? READY : screen.pageRead,
				subtitle: screen.articleOpen ? undefined : Option.getOrUndefined(found.updated),
				title: screen.articleOpen ? '' : String.capitalize(tag)
			}
		}
	})
}
