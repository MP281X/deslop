import {Array, Function, Number, Option, Predicate, Struct} from 'effect'

import {percentOf} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {disclosure, list, meter, opensMark, readingBar, row, section, stateMark} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {iphonePalettes, stateTone} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {SECTIONS, groupSummary, markOf, shown, symbolOf} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {noticeRow} from '#machine/iphone.ts'
import type {Directory} from '#machine/iphone.ts'
import {MACHINE, NEARLY_FULL} from '#machine/screen.ts'
import {NO_USAGE, bytesLabel, meansOf} from '#metrics/screen.ts'
import type {Usage} from '#metrics/screen.ts'

const COLUMNS = {cpu: 54, memory: 62} as const
const FOOTNOTE = Modifier.cases.font.make({textStyle: Option.some('footnote')})
const DIGITS = Modifier.cases.monospacedDigit.make({})

type App = DeployScreen['list'][number]
type Scale = {readonly cpu: number; readonly memory: number}

// A service's readings as bars on the scale of the busiest service, or a job's next run.
function serviceValues(theme: Theme, app: App, usage: Usage, peak: Scale) {
	function reading(key: keyof Usage, format: (value: number) => string) {
		const value = usage[key]
		const label = shown(value, format)
		if (theme.large) return text(`${key === 'cpu' ? 'CPU' : 'RAM'} ${label}`, [DIGITS, SECONDARY])
		return Option.match(value, {
			onNone: () =>
				text(label, [
					SECONDARY,
					Modifier.cases.frame.make({alignment: Option.some('trailing'), width: Option.some(COLUMNS[key])})
				]),
			onSome: found =>
				readingBar<never>(system, theme.scheme, {
					fraction: peak[key] > 0 ? found / peak[key] : 0,
					value: label,
					width: COLUMNS[key]
				})
		})
	}
	if (app.job) {
		return text(app.next.text, [
			DIGITS,
			Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme][stateTone(app.next.tone)]})
		])
	}
	if (app.item.kind === 'port') return undefined
	return (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.prop('spacing', 4)
		.children(reading('cpu', percentOf), reading('memory', bytesLabel))
}

function serviceRow(screen: DeployScreen, theme: Theme, app: App, usage: Usage, peak: Scale, layout: ColumnLayout) {
	const mark = markOf(app.title, Option.some(app.item))
	const badge = Option.getOrUndefined(app.badge)
	const state = badge?.tone === 'quiet' ? 'progress' : (badge?.tone ?? app.status.tone)
	const icon = LogoTile<never>(system, {
		...(Predicate.isNotUndefined(mark) && {pale: mark.pale, source: mark.source}),
		scheme: theme.scheme,
		state,
		stateLabel: app.status.text,
		symbol: app.job ? 'arrow.clockwise' : symbolOf(app.title)
	})
	const values = serviceValues(theme, app, usage, peak)
	const running = app.job && app.item.running ? app.status.text : undefined
	return swipeRow<never>(system, {
		actions: app.swipe,
		choose: screen.choose,
		content: row<never>(system, theme, {
			// Beside the detail the column is too narrow for the readings and the name on one line, so the readings take the line under it.
			action: layout.beside
				? undefined
				: system.Stack<never>().prop('spacing', 8).children(values, opensMark<never>(system, 'inside')),
			figures: layout.beside ? values : undefined,
			id: app.id,
			mark: icon,
			name: app.title,
			subtitle: Predicate.isNotUndefined(app.reason) ? `${app.status.text} · ${app.reason}` : (badge?.label ?? running),
			subtitleColor: iphonePalettes[theme.scheme][stateTone(state)],
			wrap: Predicate.isNotUndefined(app.reason)
		}),
		id: app.id,
		tint: iphonePalettes[theme.scheme].ink
	})
}

function gauge(theme: Theme, label: string, value: Option.Option<number>, capacity: number, layout: ColumnLayout) {
	const fraction = Option.filter(value, () => capacity > 0)
	const amount = shown(value, label === 'CPU' ? percentOf : bytesLabel)
	const share = Option.match(fraction, {onNone: Function.constant(0), onSome: used => used / capacity})
	const tone = share >= NEARLY_FULL ? 'warning' : 'healthy'
	const percent = Option.isSome(fraction) ? percentOf(share * 100) : '—'
	// The label over its amount beside the detail, where a third of the column cannot hold both on one line; one line otherwise.
	const captioned =
		layout.beside || theme.large
			? system
					.Column<never>()
					.prop('spacing', 0)
					.children(text(label, [FOOTNOTE, SECONDARY]), text(amount, [FOOTNOTE, DIGITS]))
			: system
					.Stack<never>()
					.prop('spacing', 4)
					.children(text(`${label} ·`, [FOOTNOTE, SECONDARY]), text(amount, [FOOTNOTE, DIGITS]))
	return system
		.Column<never>()
		.key(label)
		.prop('spacing', 6)
		.prop('modifiers', [
			Modifier.cases.frame.make({maxWidth: Option.some(Infinity)}),
			Modifier.cases.accessibilityElement.make({children: 'ignore'}),
			Modifier.cases.accessibilityLabel.make({label: `${label} ${amount}${amount === percent ? '' : `, ${percent}`}`})
		])
		.children(
			system
				.Overlay<never>()
				.prop('alignment', 'center')
				.children(
					meter<never>(system, theme.scheme, share, {
						label,
						ring: 56,
						tone: Option.isNone(fraction) ? 'inactive' : tone
					}),
					// The share inside the ring's hole, 56 pt less two strokes of 13% each, on one line that shrinks before it reaches the stroke.
					text(percent, [
						DIGITS,
						Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('semibold')}),
						Modifier.cases.lineLimit.make({limit: 1}),
						Modifier.cases.minimumScaleFactor.make({factor: 0.7}),
						Modifier.cases.frame.make({maxWidth: Option.some(38)})
					])
				),
			// The label alone where the ring already says the amount, as CPU's share; else its amount too.
			amount === percent ? text(label, [FOOTNOTE, SECONDARY]) : captioned
		)
}

function machineSection(
	screen: DeployScreen,
	machine: Option.Option.Value<DeployScreen['machine']>,
	usage: Usage,
	theme: Theme,
	layout: ColumnLayout
) {
	const online = Option.isNone(screen.listStatus)
	const gauges = (theme.large ? system.Column<never>() : system.Stack<never>().prop('alignment', 'top'))
		.key(MACHINE)
		.prop('spacing', 4)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: MACHINE}),
			Modifier.cases.tag.make({tag: MACHINE}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
		])
		.children(
			gauge(theme, 'CPU', usage.cpu, 100, layout),
			gauge(theme, 'RAM', usage.memory, machine.memoryTotal, layout),
			gauge(theme, 'Disk', machine.diskUsed, machine.diskTotal, layout)
		)
	return system
		.Section<never>()
		.key('machine')
		.children(
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(
					// A custom header takes the list header's ink itself; the state keeps its own colour.
					system
						.Stack<never>()
						.prop('spacing', 4)
						.prop('modifiers', [SECONDARY])
						.children(
							text(machine.name),
							system.Spacer<never>().prop('minLength', 0),
							online && stateMark<never>(system, theme.scheme, 'healthy', 'Online'),
							online &&
								text('Online', [
									FOOTNOTE,
									Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].healthy})
								])
						)
				),
			system.Slot<never>().prop('name', 'content').children(gauges)
		)
}

function unit(label: string, width: number, trailing: number) {
	return text(label, [
		FOOTNOTE,
		SECONDARY,
		Modifier.cases.frame.make({alignment: Option.some('trailing'), width: Option.some(width)}),
		Modifier.cases.padding.make({trailing: Option.some(trailing)})
	])
}

function columnsSection(title: string, rows: Content<never>, layout: ColumnLayout) {
	return system
		.Section<never>()
		.key(title)
		.children(
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(
					system
						.Stack<never>()
						.prop('alignment', 'firstTextBaseline')
						.prop('spacing', 4)
						.prop('modifiers', [SECONDARY])
						.children(
							text(title),
							system.Spacer<never>().prop('minLength', 0),
							// Beside the detail the readings sit under each name, where their units say which is which.
							!layout.beside && unit('CPU', COLUMNS.cpu, 0),
							!layout.beside && unit('RAM', COLUMNS.memory, 19)
						)
				),
			system.Slot<never>().prop('name', 'content').children(rows)
		)
}

export function home(screen: DeployScreen, directory: Directory, layout: ColumnLayout) {
	const history = Option.flatMap(screen.machine, Struct.get('history'))
	const means = meansOf(Option.getOrUndefined(history)?.samples ?? [])
	const apps = Array.map(screen.list, app => ({app, usage: means.apps[itemOwner(app.item)] ?? NO_USAGE}))
	const sections = Array.groupBy(apps, entry => entry.app.section)
	const first = Array.findFirst(SECTIONS, title => Predicate.isNotUndefined(sections[title]))
	const peak = Array.reduce(apps, {cpu: 0, memory: 0}, (best, entry) =>
		entry.app.job
			? best
			: {
					cpu: Number.max(best.cpu, Option.getOrElse(entry.usage.cpu, Function.constant(0))),
					memory: Number.max(best.memory, Option.getOrElse(entry.usage.memory, Function.constant(0)))
				}
	)
	return list<never>(system, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.machine, machine => machineSection(screen, machine, means.machine, directory.theme, layout))
			),
			PaneRead.is('Failed')(screen.historyRead) &&
				section<never>(
					system,
					'history',
					'',
					noticeRow(screen, directory, 'history', {line: screen.historyRead.message, retry: screen.historyRead.retry})
				),
			...Array.map(SECTIONS, title => {
				const group = sections[title] ?? []
				if (Array.isReadonlyArrayEmpty(group)) return false
				const foldable = title === 'Jobs' || title === 'Containers'
				const summary = foldable ? groupSummary(title, Array.map(group, Struct.get('app'))) : undefined
				const open = foldable
					? Option.getOrElse(
							screen.expanded(title),
							() =>
								summary?.attention === true ||
								Array.some(group, entry => Option.contains(screen.selection.id, entry.app.id))
						)
					: true
				const rows = open
					? Array.map(group, entry => serviceRow(screen, directory.theme, entry.app, entry.usage, peak, layout))
					: []
				if (foldable && Predicate.isNotUndefined(summary)) {
					return section<never>(
						system,
						title,
						'',
						disclosure<never>(
							system,
							{
								key: title,
								mark: LogoTile<never>(system, {
									scheme: directory.theme.scheme,
									state: summary.status.tone,
									symbol: summary.symbol
								}),
								open,
								rows,
								title: `${title} ${summary.count}`,
								value: Option.match(summary.after, {
									onNone: () => summary.status.text,
									onSome: after => `${summary.status.text} · ${after}`
								})
							},
							el => screen.expand(el, 'isExpandedChange', title)
						)
					)
				}
				return Option.contains(first, title) && !directory.theme.large
					? columnsSection(title, rows, layout)
					: section<never>(system, title, title, rows)
			})
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: Option.some(MACHINE)}),
			select: screen.chosen
		}
	})
}
