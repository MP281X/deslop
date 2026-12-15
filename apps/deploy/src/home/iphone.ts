import {Array, Function, Number, Option, Predicate, Struct} from 'effect'

import {percentOf} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, meter, row, section, stateMark} from '@deslop/components/native/pane'
import {segments} from '@deslop/components/native/range'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {SECTIONS, markOf, shown, symbolOf} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {noticeRow} from '#machine/iphone.ts'
import type {Directory} from '#machine/iphone.ts'
import {MACHINE, NEARLY_FULL} from '#machine/screen.ts'
import {NO_USAGE, bytesLabel, meansOf} from '#metrics/screen.ts'
import type {Usage} from '#metrics/screen.ts'

type App = DeployScreen['list'][number]
type Scale = {readonly cpu: number; readonly memory: number}

// Each resource has one scale across all workloads. A missing sample stays distinct from a measured zero.
function serviceValues(theme: Theme, app: App, usage: Usage, peak: Scale) {
	if (app.job || app.item.kind === 'port') return undefined
	function reading(key: keyof Usage, label: string, format: (value: number) => string) {
		const value = usage[key]
		return system
			.Stack<never>()
			.prop('spacing', 6)
			.prop('modifiers', [Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})])
			.children(
				system
					.Image<never>()
					.prop('systemName', key === 'cpu' ? 'cpu' : 'memorychip')
					.prop('modifiers', [
						SECONDARY,
						Modifier.cases.font.make({textStyle: Option.some('caption')}),
						Modifier.cases.accessibilityHidden.make({hidden: true})
					]),
				Option.match(value, {
					onNone: () => text('—', [SECONDARY]),
					onSome: found =>
						meter<never>(system, theme.scheme, peak[key] > 0 ? found / peak[key] : 0, {
							label: `${label} ${format(found)}`,
							tone: key === 'cpu' ? 'progress' : 'new'
						})
				})
			)
	}
	return (theme.large ? system.Column<never>() : system.Stack<never>())
		.prop('spacing', 12)
		.children(reading('cpu', 'CPU', percentOf), reading('memory', 'RAM', bytesLabel))
}

function serviceRow(screen: DeployScreen, theme: Theme, app: App, usage: Usage, peak: Scale) {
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
	return swipeRow<never>(system, {
		actions: app.swipe,
		choose: screen.choose,
		content: row<never>(system, theme, {
			figures: serviceValues(theme, app, usage, peak),
			id: app.id,
			mark: icon,
			name: app.title,
			subtitle: Predicate.isNotUndefined(app.reason) ? `${app.status.text} · ${app.reason}` : badge?.label,
			subtitleColor: iphonePalettes[theme.scheme][state],
			wrap: Predicate.isNotUndefined(app.reason)
		}),
		id: app.id,
		tint: iphonePalettes[theme.scheme].ink
	})
}

function gauge(theme: Theme, label: string, value: Option.Option<number>, capacity: number) {
	const fraction = Option.filter(value, () => capacity > 0)
	const amount = shown(value, label === 'CPU' ? percentOf : bytesLabel)
	const share = Option.match(fraction, {onNone: Function.constant(0), onSome: used => used / capacity})
	const tone = share >= NEARLY_FULL ? 'warning' : 'healthy'
	const percent = Option.isSome(fraction) ? percentOf(share * 100) : '—'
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
			meter<never>(system, theme.scheme, share, {label, ring: 56, tone: Option.isNone(fraction) ? 'inactive' : tone}),
			text(label, [SECONDARY])
		)
}

function machineSection(
	screen: DeployScreen,
	machine: Option.Option.Value<DeployScreen['machine']>,
	usage: Usage,
	theme: Theme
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
			gauge(theme, 'CPU', usage.cpu, 100),
			gauge(theme, 'RAM', usage.memory, machine.memoryTotal),
			gauge(theme, 'Disk', machine.diskUsed, machine.diskTotal)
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
							online && stateMark<never>(system, theme.scheme, 'healthy', 'Online')
						)
				),
			system.Slot<never>().prop('name', 'content').children(gauges)
		)
}

export function pageSwitch(screen: DeployScreen) {
	return segments<never>(system, {...screen.pages, choose: screen.choose, key: 'pages', standalone: true})
}

export function home(screen: DeployScreen, directory: Directory, layout: ColumnLayout) {
	const history = Option.flatMap(screen.machine, Struct.get('history'))
	const means = meansOf(Option.getOrUndefined(history)?.samples ?? [])
	const apps = Array.map(screen.list, app => ({app, usage: means.apps[itemOwner(app.item)] ?? NO_USAGE}))
	const sections = Array.groupBy(apps, entry => entry.app.section)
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
			pageSwitch(screen),
			...Option.toArray(
				Option.map(screen.machine, machine => machineSection(screen, machine, means.machine, directory.theme))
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
				const rows = Array.map(group, entry => serviceRow(screen, directory.theme, entry.app, entry.usage, peak))
				return section<never>(system, title, title, rows)
			})
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: Option.some(MACHINE)}),
			select: screen.chosen
		}
	})
}
