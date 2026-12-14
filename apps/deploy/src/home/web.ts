import {Array, DateTime, Function, Number, Option, Schema, Struct, Tuple, pipe} from 'effect'

import {Figure, inZone, memoryFigure, percentFigure, rangeLabel} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row, quantity} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {visuallyHidden} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {itemOwner} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {MACHINE, meanUsage} from '#machine/screen.ts'
import {opening} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'

// The groups drawn as rows; containers and jobs fold away under one line each.
export type DrawnGroup = typeof DrawnGroup.Type
export const DrawnGroup = Schema.Literals(['Services', 'Apps', 'Previews'])

const UNREAD = Figure.make({prefix: '', slot: 'none', unit: '', value: '—'})

export type App = DeployScreen['list'][number]
export type Usage = {readonly cpu: Option.Option<number>; readonly memory: Option.Option<number>}
type Machine = Option.Option.Value<DeployScreen['machine']>

const NONE: Usage = {cpu: Option.none(), memory: Option.none()}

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
		readonly current?: boolean
		readonly key: string
		readonly mark: ReturnType<typeof LogoTile<never>>
		readonly state: ReturnType<typeof Row.State<never>>
		readonly target?: Target<never> | undefined
		readonly title: string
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
					h.span.class('deploy-name').children(unit.mark, Row.Title(h, {text: unit.title})),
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

function unitRow(
	h: WebHost,
	screen: DeployScreen,
	unit: {
		readonly id: App['id']
		readonly mark: ReturnType<typeof LogoTile<never>>
		readonly state: ReturnType<typeof Row.State<never>>
		readonly title: string
	},
	usage: Usage,
	scale: {readonly cpu: number; readonly memory: number; readonly ring: boolean}
) {
	const open = opening(screen, unit.id)
	return usageRow(
		h,
		{
			// The machine is the detail shown beside the list until a service is chosen.
			current: open.active || (unit.id === MACHINE && screen.machineSelected),
			key: unit.id,
			mark: unit.mark,
			state: unit.state,
			target: open.link,
			title: unit.title
		},
		usage,
		scale
	)
}

// What a service is doing, in its state's colour: a badge when it has one, else whether it runs or when it runs next.
export function appState(h: WebHost, app: App) {
	const running: State = app.item.running ? 'healthy' : 'inactive'
	const word = app.item.running ? 'Running' : 'Stopped'
	return Option.match(app.badge, {
		onNone: () => (app.job ? Row.State(h, 'progress', `Next ${app.next}`) : Row.State(h, running, word)),
		onSome: found =>
			Row.Status(h, {tone: found.tone === 'quiet' ? undefined : found.tone})
				.attr('title', found.label)
				.children(Icon(h, found.symbol, 14), h.span.children(found.text))
	})
}

// Containers and jobs: one line each with their count and what holds for all of them, opening to their rows.
function fold(
	h: WebHost,
	options: {
		readonly key: string
		readonly rows: readonly ReturnType<typeof unitRow>[]
		readonly state: readonly [State, string]
		readonly symbol: SymbolName
		readonly title: string
	}
) {
	return h.details
		.key(options.key)
		.class('deploy-fold')
		.children(
			h.summary.children(
				h.span.class('deploy-chevron').children(Icon(h, 'chevron.right', 12)),
				LogoTile(h, {symbol: options.symbol}),
				h.span.class('deploy-fold-title').children(options.title),
				h.span.class('deploy-fold-count').children(`${options.rows.length}`),
				h.span.class('deploy-fold-state').children(Row.State(h, ...options.state))
			),
			h.div.attr('role', 'list').children(options.rows)
		)
}

// The list: the range's mean for the machine, then every service and app with its state and its CPU and RAM drawn against the heaviest, then containers and jobs folded away.
export function home(h: WebHost, screen: DeployScreen, directory: Directory) {
	const groups = Array.groupBy(screen.list, Struct.get('section'))
	function usageOf(app: App) {
		return Option.match(directory.board, {
			onNone: Function.constant(NONE),
			onSome: board => meanUsage(board, Option.some(itemOwner(app.item)))
		})
	}
	const drawn = pipe(
		DrawnGroup.literals,
		Array.flatMap(title => groups[title] ?? []),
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
		return unitRow(
			h,
			screen,
			{id: app.id, mark: cover(h, app.item), state: appState(h, app), title: app.title},
			usageOf(app),
			scale
		)
	}
	const containers = groups['Containers'] ?? []
	const jobs = groups['Jobs'] ?? []
	const running = Array.countBy(containers, app => app.item.running)
	const next = pipe(
		jobs,
		Array.flatMap(app => Option.toArray(app.item.next)),
		Array.match({
			onEmpty: () => Option.none<DateTime.Utc>(),
			onNonEmpty: found => Option.some(Array.min(found, DateTime.Order))
		})
	)
	return list(h, {
		key: 'home',
		rows: [
			h.div
				.key('head')
				.class('deploy-head')
				.attr('aria-hidden', 'true')
				.children(
					h.span.children(`${rangeLabel(screen.historyRange)} mean`),
					h.span.attr('data-state', '').children('State'),
					h.span.children('CPU'),
					h.span.children('RAM')
				),
			...Option.toArray(
				Option.map(screen.machine, (machine: Machine) =>
					section(
						h,
						'machine',
						'',
						unitRow(
							h,
							screen,
							{
								id: MACHINE,
								mark: LogoTile(h, {symbol: 'server.rack'}),
								state: Row.State(h, 'healthy', 'Online'),
								title: machine.name
							},
							Option.match(directory.board, {
								onNone: Function.constant(NONE),
								onSome: board => meanUsage(board, Option.none())
							}),
							{cpu: 100, memory: Number.max(1, machine.memoryTotal), ring: true}
						).class('deploy-machine')
					)
				)
			),
			...Array.map(DrawnGroup.literals, title => {
				const apps = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(apps) && section(h, title, title, Array.map(apps, draw), {count: apps.length})
				)
			}),
			(Array.isReadonlyArrayNonEmpty(containers) || Array.isReadonlyArrayNonEmpty(jobs)) &&
				h.div
					.key('folds')
					.class('deploy-folds')
					.children(
						Array.isReadonlyArrayNonEmpty(containers) &&
							fold(h, {
								key: 'containers',
								rows: Array.map(containers, draw),
								state:
									running === 0
										? Tuple.make<[State, string]>('inactive', 'All stopped')
										: Tuple.make<[State, string]>('healthy', `${running} running`),
								symbol: 'cube',
								title: 'Containers'
							}),
						Array.isReadonlyArrayNonEmpty(jobs) &&
							fold(h, {
								key: 'jobs',
								rows: Array.map(jobs, draw),
								state: Option.match(next, {
									onNone: () => Tuple.make<[State, string]>('inactive', 'None scheduled'),
									onSome: at => Tuple.make<[State, string]>('progress', `Next ${inZone(at, 'minute')}`)
								}),
								symbol: 'arrow.clockwise',
								title: 'Jobs'
							})
					)
		]
	})
}
