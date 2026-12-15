import {Array, Function, Option, Predicate, Struct, pipe} from 'effect'

import {percentOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, meter, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {SECTIONS, markOf, shown, symbolOf} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import type {Directory} from '#machine/iphone.ts'
import {MACHINE, NEARLY_FULL, RESOURCE_SYMBOLS, type Resource, cpuAt, memoryAt, linePoints} from '#machine/screen.ts'
import {NO_USAGE, bytesLabel, meansOf} from '#metrics/screen.ts'
import type {Usage} from '#metrics/screen.ts'

type App = DeployScreen['list'][number]
type Scale = {readonly cpu: number; readonly memory: number}

// Each resource has one scale across all workloads. A missing sample stays distinct from a measured zero.
function serviceValues(theme: Theme, app: App, usage: Usage, capacity: Scale) {
	if (app.job || app.item.kind === 'port') return undefined
	function reading(key: keyof Usage, label: string, format: (value: number) => string) {
		const value = Option.filter(usage[key], () => capacity[key] > 0)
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
						meter<never>(system, theme.scheme, found / capacity[key], {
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

function serviceRow(theme: Theme, app: App, usage: Usage, capacity: Scale) {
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
	return row<never>(system, theme, {
		figures: serviceValues(theme, app, usage, capacity),
		id: app.id,
		mark: icon,
		name: app.title,
		subtitle: Predicate.isNotUndefined(app.reason) ? `${app.status.text} · ${app.reason}` : badge?.label,
		subtitleColor: iphonePalettes[theme.scheme][state],
		wrap: true
	})
}

function gauge(theme: Theme, label: Resource, value: Option.Option<number>, capacity: number) {
	const fraction = Option.filter(value, () => capacity > 0)
	const amount = shown(value, label === 'CPU' ? percentOf : bytesLabel)
	const share = Option.match(fraction, {onNone: Function.constant(0), onSome: used => used / capacity})
	const tone = share >= NEARLY_FULL ? 'warning' : 'healthy'
	const percent = Option.isSome(fraction) ? percentOf(share * 100) : '—'
	return meter<never>(system, theme.scheme, share, {
		label: `${label} ${amount}${amount === percent ? '' : `, ${percent}`}`,
		ring: {size: 52, symbol: RESOURCE_SYMBOLS[label]},
		tone: Option.isNone(fraction) ? 'inactive' : tone
	})
		.key(label)
		.prop('modifiers', [Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})])
}

function machineSection(
	machine: Option.Option.Value<DeployScreen['machine']>,
	usage: Usage,
	directory: Directory,
	layout: ColumnLayout
) {
	const theme = directory.theme
	const board = Option.getOrUndefined(directory.board)
	const compact = layout.beside || Predicate.isUndefined(board)
	function resource(label: Resource, value: Option.Option<number>, capacity: number, read: typeof memoryAt) {
		const ring = gauge(theme, label, value, capacity)
		if (compact || Predicate.isUndefined(board)) return ring
		const up = linePoints(board, directory.lineColor, Option.none(), read)
		return system
			.Stack<never>()
			.key(label)
			.prop('spacing', 16)
			.children(
				ring.prop('modifiers', [Modifier.cases.frame.make({width: Option.some(56)})]),
				Array.isArrayEmpty(up)
					? text('—', [SECONDARY])
					: MirrorChart<never>({
							down: [],
							line: true,
							readouts: [],
							slots: board.moments.length,
							span: directory.range,
							ticks: [],
							up
						}).prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(40), maxWidth: Option.some(Infinity)}),
							Modifier.cases.accessibilityHidden.make({hidden: true})
						])
			)
	}

	const gauges = (!compact || theme.large ? system.Column<never>() : system.Stack<never>().prop('alignment', 'top'))
		.key(MACHINE)
		.prop('spacing', compact ? 4 : 12)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key: MACHINE}),
			Modifier.cases.tag.make({tag: MACHINE}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)})
		])
		.children(
			resource('CPU', usage.cpu, 100, cpuAt),
			resource('RAM', usage.memory, machine.memoryTotal, memoryAt),
			resource('Disk', machine.diskUsed, machine.diskTotal, moment => Option.flatMap(moment, Struct.get('storage')))
		)
	return system
		.Section<never>()
		.key('machine')
		.children(
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(text(machine.name, [SECONDARY])),
			system.Slot<never>().prop('name', 'content').children(gauges)
		)
}

export function home(screen: DeployScreen, directory: Directory, layout: ColumnLayout) {
	const history = Option.flatMap(screen.machine, Struct.get('history'))
	const means = meansOf(Option.getOrUndefined(history)?.samples ?? [])
	const sections = pipe(
		screen.list,
		Array.map(app => ({app, usage: means.apps[itemOwner(app.item)] ?? NO_USAGE})),
		Array.groupBy(entry => entry.app.section)
	)
	const capacity = {cpu: 100, memory: Option.getOrUndefined(screen.machine)?.memoryTotal ?? 0}
	return list<never>(system, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.machine, machine => machineSection(machine, means.machine, directory, layout))
			),
			...Array.map(SECTIONS, title => {
				const group = sections[title] ?? []
				if (Array.isReadonlyArrayEmpty(group)) return false
				const rows = Array.map(group, entry => serviceRow(directory.theme, entry.app, entry.usage, capacity))
				return section<never>(system, title, title, rows)
			})
		],
		selection: {
			id: shownItem<string>({beside: layout.beside, chosen: screen.selection.id, opensOn: Option.some(MACHINE)}),
			select: screen.chosen
		}
	})
}
