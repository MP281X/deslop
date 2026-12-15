import {Array, Function, Number, Option, Predicate, Record, Struct, pipe} from 'effect'

import {Figure, memoryFigure, percentFigure, rangeLabel} from '@deslop/components/format'
import {colors} from '@deslop/components/tokens'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter, quantity, stateMark} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {visuallyHidden} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {SECTIONS} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE} from '#machine/screen.ts'
import {opening} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'
import {NO_USAGE} from '#metrics/screen.ts'
import type {Usage} from '#metrics/screen.ts'

const UNREAD = Figure.make({prefix: '', slot: 'none', unit: '', value: '—'})

export type App = DeployScreen['list'][number]
type Machine = Option.Option.Value<DeployScreen['machine']>

// A reading drawn against the heaviest in the list, or as a ring of what the machine has, then its figure; a dash where the range read nothing.
function reading(
	h: WebHost,
	label: string,
	value: Option.Option<number>,
	options: {
		readonly figure: (value: number) => Figure
		readonly overview: boolean
		readonly ring: boolean
		readonly whole: number
		readonly width: number
	}
) {
	if (options.overview) {
		const cpu = label === 'CPU'
		return h.span
			.class('deploy-gauge')
			.attr('title', label)
			.children(
				Icon(h, cpu ? 'cpu' : 'memorychip', 14),
				Option.match(value, {
					onNone: () => h.span.children('—'),
					onSome: found => meter(h, found / options.whole, {label, tone: cpu ? 'progress' : 'new'})
				})
			)
	}
	return h.span
		.class('deploy-reading')
		.children(
			h.span.style(visuallyHidden).children(`${label} `),
			quantity(
				h,
				Option.match(value, {onNone: Function.constant(0), onSome: found => found / options.whole}),
				Option.match(value, {onNone: Function.constant(UNREAD), onSome: options.figure}),
				options.ring ? {ring: 16, tone: 'healthy', width: options.width} : {width: options.width}
			)
		)
}

// One row: its mark and name, its state in colour, then its CPU and RAM; the list's rows open their item, an MCP view's do not.
export function usageRow(
	h: WebHost,
	unit: {
		readonly current?: boolean | undefined
		readonly key: string
		readonly mark: ReturnType<typeof LogoTile<never>>
		readonly reason?: string | undefined
		readonly state: ReturnType<typeof Row.State<never>>
		readonly target?: Target<never> | undefined
		readonly title: string
		readonly tone?: Tone | undefined
	},
	usage: Usage,
	scale: {readonly cpu: number; readonly memory: number; readonly ring: boolean}
) {
	const overview = Predicate.isNotUndefined(unit.target)
	return Row.Root(h, {key: unit.key})
		.class('deploy-row')
		.children(
			Row.Content(h, {current: unit.current, target: unit.target})
				.class('deploy-row-content')
				.attr('data-overview', overview ? '' : undefined)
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
					reading(h, 'CPU', usage.cpu, {
						figure: percentFigure,
						overview,
						ring: scale.ring,
						whole: scale.cpu,
						width: 48
					}),
					reading(h, 'RAM', usage.memory, {
						figure: bytes => memoryFigure(bytes / 1e6),
						overview,
						ring: scale.ring,
						whole: scale.memory,
						width: 56
					})
				)
		)
}

function status(h: WebHost, tone: App['status']['tone'], label: string) {
	return Row.Status(h, {tone}).attrs({'aria-label': label, role: 'img', title: label}).children(stateMark(h, tone))
}
function appState(h: WebHost, app: App, options: {readonly overview: boolean}) {
	if (options.overview) return status(h, app.status.tone, app.status.text)
	const badge = Option.getOrUndefined(app.badge)
	if (badge?.symbol === 'arrow.clockwise' && app.item.health === 'quiet') {
		return Row.Status(h, {tone: badge.tone === 'quiet' ? 'progress' : badge.tone})
			.attr('title', badge.label)
			.children(Icon(h, badge.symbol, 14), h.span.children(badge.text))
	}
	return Row.State(h, app.status.tone, app.status.text)
}

// The same readings, exceptions and groups in the standalone list and the MCP App.
export function workloadSections(
	h: WebHost,
	apps: readonly App[],
	means: Directory['means'],
	screen: Option.Option<DeployScreen>
) {
	const groups = Array.groupBy(apps, Struct.get('section'))
	function usageOf(app: App) {
		return pipe(
			means,
			Option.flatMap(found => Record.get(found.apps, itemOwner(app.item))),
			Option.getOrElse(Function.constant(NO_USAGE))
		)
	}
	const drawn = pipe(
		apps,
		Array.filter(app => !app.job),
		Array.map(usageOf)
	)
	function peakOf(read: (usage: Usage) => Option.Option<number>) {
		return pipe(
			drawn,
			Array.flatMap(found => Option.toArray(read(found))),
			Array.reduce(1e-9, Number.max)
		)
	}
	const scale = {cpu: peakOf(Struct.get('cpu')), memory: peakOf(Struct.get('memory')), ring: false}
	return Array.map(SECTIONS, title => {
		const rows = groups[title] ?? []
		return (
			Array.isReadonlyArrayNonEmpty(rows) &&
			section(
				h,
				title,
				title,
				Array.map(rows, app => {
					const open = Option.getOrUndefined(Option.map(screen, found => opening(found, app.id)))
					const target = {current: open?.active, target: open?.link}
					const mark = cover(h, app.item)
					if (app.job || app.item.kind === 'port') {
						return Row.Root(h, {key: app.id}).children(
							Row.Content(h, target).children(
								mark,
								Row.Labels(h).children(
									Row.Title(h, {text: app.title, wrap: Predicate.isNotUndefined(app.reason)}),
									Predicate.isNotUndefined(app.reason) &&
										Row.Line(h, {wrap: true}).style({color: colors[app.status.tone]}).children(app.reason),
									Option.isNone(screen) &&
										app.job &&
										app.status.text !== app.next.text &&
										Row.Line(h).children(app.next.text)
								),
								appState(h, app, {overview: Option.isSome(screen)})
							)
						)
					}
					return usageRow(
						h,
						{
							...target,
							key: app.id,
							mark,
							reason: app.reason,
							state: appState(h, app, {overview: Option.isSome(screen)}),
							title: app.title,
							tone: app.status.tone
						},
						usageOf(app),
						scale
					)
				}),
				Option.isNone(screen) ? {count: rows.length} : {}
			)
		)
	})
}

export function usageHead(h: WebHost, range: DeployScreen['historyRange']) {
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

export function home(h: WebHost, screen: DeployScreen, directory: Directory) {
	const open = opening(screen, MACHINE)
	return list(h, {
		key: 'home',
		rows: [
			...Option.toArray(
				Option.map(screen.machine, (machine: Machine) =>
					section(
						h,
						'machine',
						'',
						usageRow(
							h,
							{
								current: screen.machineSelected,
								key: MACHINE,
								mark: LogoTile(h, {symbol: 'server.rack'}),
								state: status(h, 'healthy', 'Online'),
								target: open.link,
								title: machine.name
							},
							Option.match(directory.means, {onNone: Function.constant(NO_USAGE), onSome: Struct.get('machine')}),
							{cpu: 100, memory: Number.max(1, machine.memoryTotal), ring: true}
						).class('deploy-machine')
					)
				)
			),
			...workloadSections(h, screen.list, directory.means, Option.some(screen))
		]
	})
}
