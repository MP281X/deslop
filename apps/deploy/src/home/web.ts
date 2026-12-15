import {Array, Function, Number, Option, Predicate, Record, Schema, Struct, pipe} from 'effect'

import {Figure, memoryFigure, percentFigure, rangeLabel} from '@deslop/components/format'
import {colors, stateTone} from '@deslop/components/tokens'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row, quantity} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'
import {list, rowList, section} from '@deslop/components/web/split'
import {visuallyHidden} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {Foldable, groupSummary} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE} from '#machine/screen.ts'
import {opening} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'
import {NO_USAGE} from '#metrics/screen.ts'
import type {Usage} from '#metrics/screen.ts'

// The groups drawn as rows; containers and jobs fold away under one line each.
export type DrawnGroup = typeof DrawnGroup.Type
export const DrawnGroup = Schema.Literals(['Services', 'Apps', 'Previews'])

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
	return Row.Root(h, {key: unit.key})
		.class('deploy-row')
		.children(
			Row.Content(h, {current: unit.current, target: unit.target})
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

// The same readings, exceptions and disclosures in the standalone list and the MCP App.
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
	function draw(app: App) {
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
							Row.Line(h, {wrap: true})
								.style({color: colors[stateTone(app.status.tone)]})
								.children(app.reason),
						app.job && app.status.text !== app.next.text && Row.Line(h).children(app.next.text)
					),
					appState(h, app)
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
				state: appState(h, app),
				title: app.title,
				tone: stateTone(app.status.tone)
			},
			usageOf(app),
			scale
		)
	}
	const folds = Array.flatMap(Foldable.literals, title => {
		const rows = groups[title] ?? []
		if (Array.isReadonlyArrayEmpty(rows)) return []
		const summary = groupSummary(title, rows)
		return [
			h.details
				.key(title)
				.class('deploy-fold')
				.attr(
					'open',
					summary.attention ||
						Array.some(rows, row => Option.exists(screen, found => Option.contains(found.id, row.id)))
						? ''
						: undefined
				)
				.children(
					h.summary.children(
						Row.Disclosure(h),
						LogoTile(h, {symbol: summary.symbol}),
						h.span.class('deploy-fold-title').children(title),
						h.span.class('deploy-fold-count').children(summary.count),
						h.span
							.class('deploy-fold-state')
							.children(
								Row.State(h, summary.status.tone, summary.status.text),
								Option.getOrUndefined(Option.map(summary.after, after => h.span.children(` · ${after}`)))
							)
					),
					rowList(h).children(Array.map(rows, draw))
				)
		]
	})
	return [
		...Array.map(DrawnGroup.literals, title => {
			const rows = groups[title] ?? []
			return (
				Array.isReadonlyArrayNonEmpty(rows) && section(h, title, title, Array.map(rows, draw), {count: rows.length})
			)
		}),
		Array.isArrayNonEmpty(folds) && h.div.key('folds').class('deploy-folds').children(folds)
	]
}

export function usageHead(h: WebHost, range: DeployScreen['historyRange']) {
	return h.div
		.key('head')
		.class('deploy-head')
		.attr('aria-hidden', 'true')
		.children(
			h.span.children(`${rangeLabel(range)} mean`),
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
			usageHead(h, screen.historyRange),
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
								state: Row.State(h, 'healthy', 'Online'),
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
