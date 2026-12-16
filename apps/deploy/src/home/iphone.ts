import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {percentOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, meter} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'

import type {DeployScreen} from '#app'

import {SECTIONS, cornerOf, markOf, recognizable, rowLabel, symbolOf} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import type {Directory} from '#machine/iphone.ts'
import {MACHINE, RESOURCE_SYMBOLS} from '#machine/screen.ts'
import type {Resource} from '#machine/screen.ts'
import {NO_USAGE, bytesLabel, meansOf} from '#metrics/screen.ts'
import type {Usage} from '#metrics/screen.ts'

type App = DeployScreen['list'][number]

const FILL = Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})

// A meter of the hour's mean at one scale across every row: still reading, not read, or read.
function gauge(
	theme: Theme,
	label: Resource,
	value: Option.Option<number>,
	options: {readonly history: DeployScreen['history']; readonly whole: number}
) {
	const cpu = label === 'CPU'
	return system
		.Stack<never>()
		.key(label)
		.prop('spacing', 6)
		.prop('modifiers', [FILL])
		.children(
			system
				.Image<never>()
				.prop('systemName', RESOURCE_SYMBOLS[label])
				.prop('modifiers', [
					SECONDARY,
					Modifier.cases.font.make({textStyle: Option.some('caption')}),
					Modifier.cases.accessibilityHidden.make({hidden: true})
				]),
			options.history === 'pending'
				? system
						.Stack<never>()
						.prop('modifiers', [FILL, Modifier.cases.opacity.make({value: 0.4})])
						.children(meter<never>(system, theme.scheme, 0, {label: `${label} reading`, tone: 'inactive'}))
				: pipe(
						value,
						Option.filter(() => options.whole > 0),
						Option.match({
							onNone: () =>
								text('—', [SECONDARY, Modifier.cases.accessibilityLabel.make({label: `${label} not read`})]),
							onSome: found =>
								meter<never>(system, theme.scheme, found / options.whole, {
									label: `${label} ${cpu ? percentOf(found) : bytesLabel(found)}`,
									tone: cpu ? 'progress' : 'scheduled'
								})
						})
					)
		)
}

// A row of the list: its mark, which names our own apps by itself, then the hour's CPU and RAM, or when a job runs.
function overviewRow(
	theme: Theme,
	options: {
		// The machine's disks, what they hold now beside the hour's CPU and RAM; a workload has none of its own.
		readonly disk: Option.Option<{readonly total: number; readonly used: Option.Option<number>}>
		readonly history: DeployScreen['history']
		readonly id: string
		readonly label: string
		readonly mark: ReturnType<typeof LogoTile<never>>
		readonly name: Option.Option<string>
		readonly trailing: Option.Option<string>
		readonly usage: Usage
		readonly whole: {readonly cpu: number; readonly memory: number}
	}
) {
	return (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(options.id)
		.prop('spacing', 12)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: options.id}),
			Modifier.cases.tag.make({tag: options.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			Modifier.cases.accessibilityLabel.make({label: options.label})
		])
		.children(
			options.mark,
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 4)
				.prop('modifiers', [
					Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
				])
				.children(
					...Option.toArray(Option.map(options.name, name => text(name))),
					Option.match(options.trailing, {
						onNone: () =>
							(theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
								.prop('spacing', 12)
								.children(
									...Option.toArray(
										Option.map(options.disk, disk =>
											gauge(theme, 'Disk used', disk.used, {history: options.history, whole: disk.total})
										)
									),
									gauge(theme, 'CPU', options.usage.cpu, {history: options.history, whole: options.whole.cpu}),
									gauge(theme, 'RAM', options.usage.memory, {history: options.history, whole: options.whole.memory})
								),
						// A job's next run or a port's state ends the row, across the gauges' width, as on the web.
						onSome: line =>
							text(line, [
								SECONDARY,
								Modifier.cases.monospacedDigit.make({}),
								Modifier.cases.frame.make({alignment: Option.some('trailing'), maxWidth: Option.some(Infinity)})
							])
					})
				)
		)
}

function appRow(theme: Theme, screen: DeployScreen, app: App, usage: Usage) {
	const mark = markOf(app.title, Option.some(app.item))
	const corner = cornerOf(app)
	return overviewRow(theme, {
		disk: Option.none(),
		history: screen.history,
		id: app.id,
		label: rowLabel(app),
		mark: LogoTile<never>(system, {
			...(Predicate.isNotUndefined(mark) && {pale: mark.pale, source: mark.source}),
			...(Predicate.isNotUndefined(corner.state) ? {state: corner.state} : {}),
			...(Predicate.isUndefined(corner.state) && Predicate.isNotUndefined(corner.badge) ? {badge: corner.badge} : {}),
			scheme: theme.scheme,
			symbol: app.job ? 'arrow.clockwise' : symbolOf(app.title)
		}),
		name: Option.liftPredicate(app.title, () => !recognizable(app.title, app.item)),

		// A job says when it runs next, a port that it listens.
		trailing: Option.liftPredicate(
			app.job ? app.next.text : app.status.text,
			() => app.job || app.item.kind === 'port'
		),
		usage,
		whole: {cpu: 100, memory: Option.getOrUndefined(screen.machine)?.memoryTotal ?? 0}
	})
}

function group(
	key: string,
	title: string,
	age: Option.Option<string>,
	rows: readonly ReturnType<typeof overviewRow>[]
) {
	return system
		.Section<never>()
		.key(key)
		.children(
			// The heading, with how old the list is at its end once it isn't live.
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(
					system.Stack<never>().children(
						text(title, [SECONDARY]),
						...Option.match(age, {
							onNone: () => [],
							onSome: found => [
								system.Spacer<never>().prop('minLength', 8),
								system
									.Image<never>()
									.prop('systemName', 'clock')
									.prop('modifiers', [SECONDARY, Modifier.cases.accessibilityHidden.make({hidden: true})]),
								text(found, [SECONDARY, Modifier.cases.monospacedDigit.make({})])
							]
						})
					)
				),
			system.Slot<never>().prop('name', 'content').children(rows)
		)
}

// The list: the machine, then each group of workloads, those that need a look first.
export function home(screen: DeployScreen, directory: Directory, layout: ColumnLayout) {
	const history = Option.flatMap(screen.machine, Struct.get('history'))
	const means = meansOf(Option.getOrUndefined(history)?.samples ?? [])
	const groups = Array.groupBy(screen.list, Struct.get('section'))
	return list<never>(system, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.machine, machine =>
					group('machine', machine.name, screen.age, [
						overviewRow(directory.theme, {
							disk: Option.some({total: machine.diskTotal, used: machine.diskUsed}),
							history: screen.history,
							id: MACHINE,
							label: machine.name,
							mark: LogoTile<never>(system, {scheme: directory.theme.scheme, symbol: 'server.rack'}),
							name: Option.none(),

							trailing: Option.none(),
							usage: means.machine,
							whole: {cpu: 100, memory: Number.max(1, machine.memoryTotal)}
						})
					])
				)
			),
			...Array.map(SECTIONS, title => {
				const rows = groups[title] ?? []
				if (Array.isReadonlyArrayEmpty(rows)) return false

				return group(
					title,
					title,
					Option.none(),
					Array.map(rows, app => appRow(directory.theme, screen, app, means.apps[itemOwner(app.item)] ?? NO_USAGE))
				)
			})
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: Option.some(MACHINE)}),
			select: screen.chosen
		}
	})
}
