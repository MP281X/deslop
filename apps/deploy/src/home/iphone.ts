import {Array, Function, Option, String, Struct} from 'effect'

import {figureText} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, opensMark, section} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import type {ItemId} from '#inventory/contract.ts'
import {MACHINE_MARK, Mark, shown} from '#inventory/screen.ts'
import {MACHINE} from '#machine/screen.ts'
import type {UsageFigures} from '#machine/screen.ts'

// Each column holds its widest value, so the name keeps the rest of the row.
const COLUMNS = {cpu: 56, ram: 64} as const

// The space the system's chevron takes after the last column, so the RAM heading sits over its numbers.
const CHEVRON = 19

type App = DeployScreen['list'][number]

// A workload's 28 pt mark, hidden from VoiceOver because the row names it.
function markTile(mark: Mark, theme: Theme) {
	return LogoTile<never>(system, {
		...Mark.match(mark, {
			Icon: icon => ({source: icon.source}),
			Letter: letter => ({letter: letter.letter}),
			Symbol: symbol => ({symbol: symbol.symbol})
		}),
		scheme: theme.scheme,
		tint: iphonePalettes[theme.scheme].ink
	})
}

// A column's number in the secondary colour.
function columnText(text: string, width: number) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			SECONDARY,
			Modifier.cases.monospacedDigit.make({}),
			Modifier.cases.lineLimit.make({limit: 1}),
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.frame.make({alignment: Option.some('trailing'), width: Option.some(width)})
		])
}

// A row: its mark and name, any state under the name, then its mean CPU and RAM, or when a job runs next. At accessibility sizes the row stacks and each number names itself.
function usageRow(
	theme: Theme,
	options: {
		// Folded, a row opens its detail over the list and says so with the system's chevron; beside the detail, the selection says it.
		readonly chevron: boolean
		readonly id: ItemId
		readonly line: Option.Option<{readonly color: Option.Option<string>; readonly text: string}>
		readonly mark: Mark
		readonly name: string
		readonly next: Option.Option<string>
		readonly usage: UsageFigures
	}
) {
	const cpu = shown(options.usage.cpu, figureText)
	const ram = shown(options.usage.memory, figureText)
	const name = system
		.Text<never>()
		.prop('text', options.name)
		// A name never breaks inside a word: one line, cut at its end when the row is too narrow.
		.prop('modifiers', theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 1})])
	const line = Option.getOrUndefined(
		Option.map(options.line, found =>
			system
				.Text<never>()
				.prop('text', found.text)
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
					Option.match(found.color, {
						onNone: Function.constant(SECONDARY),
						onSome: color => Modifier.cases.foregroundStyle.make({style: color})
					})
				])
		)
	)
	const modifiers = [Modifier.cases.tag.make({tag: options.id}), Modifier.cases.contentShape.make({shape: 'rectangle'})]
	const chevron = options.chevron && opensMark<never>(system, 'inside')
	if (theme.large) {
		const stacked = system
			.Column<never>()
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.prop('modifiers', [
				Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
			])
			.children(
				markTile(options.mark, theme),
				name,
				line,
				system
					.Text<never>()
					.prop(
						'text',
						// A number keeps its unit on its line, so a narrow row breaks after the column's name instead.
						Option.match(options.next, {
							onNone: () =>
								`CPU ${String.replaceAll(cpu, ' ', '\u00a0')}\nRAM ${String.replaceAll(ram, ' ', '\u00a0')}`,
							onSome: next => `Next ${next}`
						})
					)
					.prop('modifiers', [SECONDARY, Modifier.cases.monospacedDigit.make({})])
			)
		return system
			.Stack<never>()
			.key(options.id)
			.prop('spacing', 12)
			.prop('modifiers', modifiers)
			.children(stacked, chevron)
	}
	return system
		.Stack<never>()
		.key(options.id)
		.prop('spacing', 12)
		.prop('modifiers', modifiers)
		.children(
			markTile(options.mark, theme),
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 2)
				.prop('modifiers', [
					Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
				])
				.children(name, line),
			Option.match(options.next, {
				onNone: () =>
					system.Stack<never>().prop('spacing', 4).children(columnText(cpu, COLUMNS.cpu), columnText(ram, COLUMNS.ram)),
				onSome: next =>
					system
						.Text<never>()
						.prop('text', next)
						.prop('modifiers', [SECONDARY, Modifier.cases.monospacedDigit.make({})])
			}),
			chevron
		)
}

function appRow(
	screen: DeployScreen,
	theme: Theme,
	app: App,
	options: {readonly chevron: boolean; readonly quietStop: boolean}
) {
	const palette = iphonePalettes[theme.scheme]
	// Logs and Expose sit under a swipe on the row, so neither needs the detail first.
	return swipeRow<never>(system, {
		actions: app.swipe,
		choose: screen.choose,
		content: usageRow(theme, {
			chevron: options.chevron,
			id: app.id,
			// A state only when it is not normal, under the name in its colour; a stopped row says so quietly unless its whole group is stopped.
			line: Option.match(app.badge, {
				onNone: () =>
					app.stopped && !options.quietStop ? Option.some({color: Option.none(), text: 'Stopped'}) : Option.none(),
				onSome: found =>
					Option.some({
						color: found.tone === 'quiet' ? Option.none() : Option.some(palette[found.tone]),
						text: found.label
					})
			}),
			mark: app.mark,
			name: app.title,
			next: Option.liftPredicate(app.next, () => app.job),
			usage: app.usage
		}),
		id: app.id,
		tint: iphonePalettes[theme.scheme].ink
	})
}

// A column's heading, over its numbers.
function unit(text: string, width: number, trailing: number) {
	return system
		.Text<never>()
		.prop('text', text)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('footnote')}),
			SECONDARY,
			Modifier.cases.frame.make({alignment: Option.some('trailing'), width: Option.some(width)}),
			Modifier.cases.padding.make({trailing: Option.some(trailing)})
		])
}

// The first section's header names the columns once, over the numbers; at accessibility sizes each number names itself instead.
function columnsSection(
	screen: DeployScreen,
	theme: Theme,
	options: {readonly chevron: boolean; readonly rows: Content<never>}
) {
	const trailing = options.chevron ? CHEVRON : 0
	return system
		.Section<never>()
		.key('machine')
		.children(
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(
					system
						.Stack<never>()
						.prop('alignment', 'firstTextBaseline')
						.prop('spacing', 4)
						.children(
							system
								.Text<never>()
								.prop('text', screen.meanLabel)
								.prop('modifiers', [
									Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
								]),
							...(theme.large ? [] : [unit('CPU', COLUMNS.cpu, 0), unit('RAM', COLUMNS.ram, trailing)])
						)
				),
			system.Slot<never>().prop('name', 'content').children(options.rows)
		)
}

// A group that folds, as the system's disclosure group: its count and the one thing worth knowing beside its name.
function disclosure(options: {
	readonly key: string
	readonly open: boolean
	readonly rows: Content<never>
	readonly title: string
	readonly value: string
}) {
	return system
		.Disclosure<never>()
		.key(options.key)
		.prop('isExpanded', options.open)
		.children(
			system
				.Slot<never>()
				.prop('name', 'label')
				.children(
					system
						.Stack<never>()
						.prop('spacing', 8)
						.children(
							system.Text<never>().prop('text', options.title),
							system.Spacer<never>().prop('minLength', 0),
							system
								.Text<never>()
								.prop('text', options.value)
								.prop('modifiers', [SECONDARY, Modifier.cases.monospacedDigit.make({})])
						)
				),
			options.rows
		)
}

// The home: the machine, then every service and app with its mean CPU and RAM over the range, then containers and jobs folded.
export function home(screen: DeployScreen, theme: Theme, layout: {readonly beside: boolean}) {
	const groups = Array.groupBy(screen.list, Struct.get('section'))
	const containers = groups['Containers'] ?? []
	const jobs = groups['Jobs'] ?? []
	const allStopped = Array.isReadonlyArrayNonEmpty(containers) && Array.every(containers, Struct.get('stopped'))
	function chosen(apps: readonly App[]) {
		return Array.some(apps, app => Option.contains(screen.selection.id, app.id))
	}
	return list<never>(system, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.machine, machine =>
					// Beside the open detail the list selects rows instead of drawing a chevron on each.
					columnsSection(screen, theme, {
						chevron: !layout.beside,
						rows: usageRow(theme, {
							chevron: !layout.beside,
							id: MACHINE,
							line: Option.none(),
							mark: MACHINE_MARK,
							name: machine.name,
							next: Option.none(),
							usage: machine.usage
						})
					})
				)
			),
			...Array.map(
				['Services', 'Apps', 'Previews'] as const,
				title =>
					Array.isReadonlyArrayNonEmpty(groups[title] ?? []) &&
					section<never>(
						system,
						title,
						title,
						Array.map(groups[title] ?? [], app =>
							appRow(screen, theme, app, {chevron: !layout.beside, quietStop: false})
						)
					)
			),
			(Array.isReadonlyArrayNonEmpty(containers) || Array.isReadonlyArrayNonEmpty(jobs)) &&
				section<never>(system, 'folded', '', [
					Array.isReadonlyArrayNonEmpty(containers) &&
						disclosure({
							key: 'containers',
							open: chosen(containers),
							rows: Array.map(containers, app =>
								appRow(screen, theme, app, {chevron: !layout.beside, quietStop: allStopped})
							),
							title: 'Containers',
							value: allStopped ? `${containers.length} stopped` : `${containers.length}`
						}),
					Array.isReadonlyArrayNonEmpty(jobs) &&
						disclosure({
							key: 'jobs',
							open: chosen(jobs),
							rows: Array.map(jobs, app => appRow(screen, theme, app, {chevron: !layout.beside, quietStop: true})),
							title: 'Jobs',
							value: `${jobs.length}`
						})
				])
		],
		// Beside the open detail, the row it shows is selected before any tap.
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: screen.id}),
			select: screen.chosen
		}
	})
}
