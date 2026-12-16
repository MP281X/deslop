import {Array, Function, Number, Option, Predicate, Record, Struct, pipe} from 'effect'

import {Figure, memoryFigure, percentFigure, percentOf, rangeLabel} from '@deslop/components/format'
import {colors} from '@deslop/components/tokens'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter, quantity} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {visuallyHidden} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {SECTIONS, cornerOf, recognizable, rowLabel} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE, RESOURCE_SYMBOLS} from '#machine/screen.ts'
import type {Resource} from '#machine/screen.ts'
import {opening} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'
import {NO_USAGE, bytesLabel} from '#metrics/screen.ts'
import type {Usage} from '#metrics/screen.ts'

const UNREAD = Figure.make({prefix: '', slot: 'none', unit: '', value: '—'})

export type App = DeployScreen['list'][number]
type Machine = Option.Option.Value<DeployScreen['machine']>

// The MCP table's reading: the measured value beside its share of capacity, a ring for the machine; a dash where the range read nothing.
function reading(
	h: WebHost,
	label: string,
	value: Option.Option<number>,
	options: {
		readonly figure: (value: number) => Figure
		readonly ring: boolean
		readonly whole: number
		readonly width: number
	}
) {
	return h.span
		.class('deploy-reading')
		.children(
			h.span.style(visuallyHidden).children(`${label} `),
			quantity(
				h,
				Option.match(value, {
					onNone: Function.constant(0),
					onSome: found => (options.whole > 0 ? found / options.whole : 0)
				}),
				Option.match(value, {onNone: Function.constant(UNREAD), onSome: options.figure}),
				options.ring ? {ring: 16, tone: 'healthy', width: options.width} : {width: options.width}
			)
		)
}

// One row of the MCP table: its mark and name, its state in colour, then its measured CPU and RAM.
export function usageRow(
	h: WebHost,
	unit: {
		readonly key: string
		readonly mark: ReturnType<typeof LogoTile<never>>
		readonly reason?: string | undefined
		readonly state?: ReturnType<typeof Row.State<never>>
		readonly title: string
		readonly tone?: Tone | undefined
	},
	usage: Usage,
	scale: {readonly cpu: number; readonly memory: number; readonly ring: boolean}
) {
	return Row.Root(h, {key: unit.key})
		.class('deploy-row')
		.children(
			Row.Content(h)
				.class('deploy-row-content')
				.children(
					h.span.class('deploy-name').children(
						unit.mark,
						Predicate.isUndefined(unit.reason)
							? Row.Title(h, {text: unit.title})
							: Row.Labels(h).children(
									Row.Title(h, {text: unit.title, wrap: true}),
									Row.Line(h, {wrap: true})
										.style({color: colors[unit.tone ?? 'warning']})
										.children(unit.reason)
								)
					),
					h.span.class('deploy-state').children(unit.state),
					reading(h, 'CPU', usage.cpu, {figure: percentFigure, ring: scale.ring, whole: scale.cpu, width: 48}),
					reading(h, 'RAM', usage.memory, {
						figure: bytes => memoryFigure(bytes / 1e6),
						ring: scale.ring,
						whole: scale.memory,
						width: 56
					})
				)
		)
}

function appState(h: WebHost, app: App) {
	const badge = Option.getOrUndefined(app.badge)
	if (badge?.symbol === 'arrow.clockwise' && app.item.health === 'quiet') {
		return Row.Status(h, {tone: badge.tone === 'quiet' ? 'progress' : badge.tone})
			.attr('title', badge.label)
			.children(Icon(h, badge.symbol, 14), h.span.children(badge.text))
	}
	return Row.State(h, app.status.tone, app.status.text)
}

// The MCP App's groups: the same readings and exceptions as the list, with every measured value.
export function workloadSections(h: WebHost, apps: readonly App[], means: Directory['means'], memoryTotal: number) {
	const groups = Array.groupBy(apps, Struct.get('section'))
	const scale = {cpu: 100, memory: memoryTotal, ring: false}
	return Array.map(SECTIONS, title => {
		const rows = groups[title] ?? []
		return (
			Array.isReadonlyArrayNonEmpty(rows) &&
			section(
				h,
				title,
				title,
				Array.map(rows, app => {
					const mark = cover(h, app.item)
					if (app.job || app.item.kind === 'port') {
						return Row.Root(h, {key: app.id}).children(
							Row.Content(h).children(
								mark,
								Row.Labels(h).children(
									Row.Title(h, {text: app.title, wrap: Predicate.isNotUndefined(app.reason)}),
									Predicate.isNotUndefined(app.reason) &&
										Row.Line(h, {wrap: true}).style({color: colors[app.status.tone]}).children(app.reason),
									app.job && app.status.text !== app.next.text && Row.Line(h).children(app.next.text)
								),
								appState(h, app)
							)
						)
					}
					return usageRow(
						h,
						{key: app.id, mark, reason: app.reason, state: appState(h, app), title: app.title, tone: app.status.tone},
						pipe(
							means,
							Option.flatMap(found => Record.get(found.apps, itemOwner(app.item))),
							Option.getOrElse(Function.constant(NO_USAGE))
						),
						scale
					)
				}),
				{count: rows.length}
			)
		)
	})
}

export function usageHead(h: WebHost, range: TimeFrame) {
	return h.div
		.key('head')
		.class('deploy-head')
		.attr('aria-hidden', 'true')
		.children(
			h.span.children(`Mean · ${rangeLabel(range)} window`),
			h.span.attr('data-state', '').children('State'),
			h.span.children('CPU'),
			h.span.children('RAM')
		)
}

// A meter of the hour's mean at one scale across every row: still reading, not read, or read.
function gauge(
	h: WebHost,
	label: Resource,
	value: Option.Option<number>,
	options: {readonly history: DeployScreen['history']; readonly whole: number}
) {
	const cpu = label === 'CPU'
	return h.span
		.class('deploy-gauge')
		.attr('title', label)
		.children(
			Icon(h, RESOURCE_SYMBOLS[label], 14),
			options.history === 'pending'
				? h.span.class('deploy-pending').attrs({'aria-label': `${label} reading`, role: 'img'})
				: pipe(
						value,
						Option.filter(() => options.whole > 0),
						Option.match({
							onNone: () => h.span.attrs({'aria-label': `${label} not read`, role: 'img'}).children('—'),
							onSome: found =>
								meter(h, found / options.whole, {
									label: `${label} ${cpu ? percentOf(found) : bytesLabel(found)}`,
									tone: cpu ? 'progress' : 'scheduled'
								})
						})
					)
		)
}

// One row of the list: the mark, which names our own apps by itself, its corner saying what needs a look; then the hour's CPU and RAM, or when a job runs.
function overviewRow(h: WebHost, screen: DeployScreen, directory: Directory, app: App) {
	const open = opening(screen, app.id)
	const shown = !recognizable(app.title, app.item)
	const usage = pipe(
		directory.means,
		Option.flatMap(found => Record.get(found.apps, itemOwner(app.item))),
		Option.getOrElse(Function.constant(NO_USAGE))
	)
	const memoryTotal = Option.getOrUndefined(screen.machine)?.memoryTotal ?? 0
	// A job says when it runs next, a port that it listens.
	const when = app.job ? app.next.text : app.status.text
	return Row.Root(h, {key: app.id})
		.class('deploy-row')
		.children(
			Row.Content(h, {current: open.active, label: rowLabel(app), target: open.link})
				.class('deploy-row-content')
				.attr('data-overview', '')
				.children(
					h.span.class('deploy-name').children(cover(h, app.item, cornerOf(app))),
					shown && Row.Title(h, {text: app.title}),
					...(app.job || app.item.kind === 'port'
						? [Row.Value(h, {text: when})]
						: [
								gauge(h, 'CPU', usage.cpu, {history: screen.history, whole: 100}),
								gauge(h, 'RAM', usage.memory, {history: screen.history, whole: memoryTotal})
							])
				)
		)
}

// The list: the machine, then each group of workloads, those that need a look first.
export function home(h: WebHost, screen: DeployScreen, directory: Directory) {
	const groups = Array.groupBy(screen.list, Struct.get('section'))
	return list(h, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.machine, (machine: Machine) => {
					const open = opening(screen, MACHINE)
					const usage = Option.match(directory.means, {
						onNone: Function.constant(NO_USAGE),
						onSome: Struct.get('machine')
					})
					return section(
						h,
						'machine',
						machine.name,
						Row.Root(h, {key: MACHINE})
							.class('deploy-row deploy-machine')
							.children(
								Row.Content(h, {current: screen.machineSelected, label: machine.name, target: open.link})
									.class('deploy-row-content')
									.attr('data-overview', '')
									.children(
										h.span.class('deploy-name').children(LogoTile(h, {symbol: 'server.rack'})),
										gauge(h, 'CPU', usage.cpu, {history: screen.history, whole: 100}),
										gauge(h, 'RAM', usage.memory, {history: screen.history, whole: Number.max(1, machine.memoryTotal)}),
										// Disk is what the disks hold now, as the machine's page says; the hour doesn't average it.
										gauge(h, 'Disk', machine.diskUsed, {history: screen.history, whole: machine.diskTotal})
									)
							),
						// How old the list is once it isn't live, at its first heading's end.
						{
							trailing: Option.getOrUndefined(
								Option.map(screen.age, age =>
									h.span
										.class('deploy-age')
										.attr('role', 'status')
										.children(Icon(h, 'clock', 12), age)
								)
							)
						}
					)
				})
			),
			...Array.map(SECTIONS, title => {
				const rows = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(rows) &&
					section(
						h,
						title,
						title,
						Array.map(rows, app => overviewRow(h, screen, directory, app))
					)
				)
			})
		]
	})
}
