import {Array, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {historyPlot, historyAxis, historyTicks, historyReference, MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, type Content} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'
import {HOUR} from '#reads'

import {
	CAPACITY_MIDPOINT,
	capacityAxis,
	capacityBands,
	capacityPoints,
	hasReadings,
	LABEL,
	sortLabel,
	subtree,
	peakSlot,
	peakTone,
	ranked,
	timeline
} from './screen.ts'
import type {Metric, Series, TimelineMetric} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {
	JOB_SYMBOL,
	RESTART_SYMBOL,
	SECTIONS,
	cornerOf,
	markOf,
	processMark,
	rowLabel,
	symbolOf
} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import type {Directory} from '#machine/iphone.ts'
import {MACHINE, RESOURCE_SYMBOLS, fixedLinePoints} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

type App = DeployScreen['list'][number]
export type Machine = Option.Option.Value<DeployScreen['machine']>

const FILL = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

const RESOURCE_ICON = {cpu: RESOURCE_SYMBOLS.CPU, memory: RESOURCE_SYMBOLS.RAM} as const

export function nativeProcessIcon(theme: Theme, name: string, title = '') {
	const mark = processMark(name, title)
	const palette = iphonePalettes[theme.scheme]
	const backed = mark.pale && theme.scheme === 'light'
	return Option.match(mark.source, {
		onNone: () =>
			system
				.Image<never>()
				.prop('systemName', mark.symbol)
				.prop('modifiers', [
					Modifier.cases.font.make({size: Option.some(13)}),
					Modifier.cases.foregroundStyle.make({style: palette.ink2}),
					Modifier.cases.frame.make({height: Option.some(16), width: Option.some(16)}),
					HIDDEN
				]),
		onSome: src =>
			system
				.Stack<never>()
				.prop('modifiers', [
					HIDDEN,
					Modifier.cases.frame.make({height: Option.some(16), width: Option.some(16)}),
					...(backed
						? [
								Modifier.cases.background.make({
									cornerRadius: Option.some(4),
									shape: Option.some('roundedRectangle'),
									style: iphonePalettes.dark.group
								})
							]
						: [])
				])
				.children(
					system.sourceImage<never>(src, [
						Modifier.cases.frame.make({height: Option.some(14), width: Option.some(14)}),
						HIDDEN
					])
				)
	})
}

// With no readouts or raw counts Swift Charts uses the fixed domain without a scrubber.
function nativeSparkline(
	theme: Theme,
	points: Series,
	capacity: number,
	metric: Metric,
	options: {readonly label: string; readonly pending?: boolean}
) {
	const palette = iphonePalettes[theme.scheme]
	const best = peakSlot(points, capacity)

	const color =
		palette[
			Option.getOrUndefined(Option.map(best, found => peakTone(found.fraction))) ??
				({cpu: 'progress', memory: 'scheduled'} as const)[metric]
		]
	const up = fixedLinePoints(points, color, capacity)
	const frame = Modifier.cases.frame.make({height: Option.some(22), maxWidth: Option.some(Infinity)})
	if (Array.isReadonlyArrayEmpty(up)) {
		return text(options.pending === true ? '…' : '—', [
			SECONDARY,
			Modifier.cases.font.make({textStyle: Option.some('caption2')}),
			frame,
			HIDDEN
		])
	}
	function line(series: typeof up) {
		return MirrorChart<never>({
			down: [],
			history: series === up,
			label: options.label,
			line: true,
			readouts: [],
			slots: SLOTS,
			span: HOUR,
			ticks: [],
			unit: metric === 'cpu' ? 'percent' : 'bytes',
			up: series
		})
	}
	// The same domain positions the isolated peak marker at any column width.
	return system
		.Overlay<never>()
		.prop('modifiers', [frame, HIDDEN])
		.children(
			line(up),
			Option.getOrUndefined(Option.map(best, found => line([{color: palette.ink, x: found.index, y: found.fraction}])))
		)
}

function nativeRestartBadge(theme: Theme, count: number) {
	if (count <= 0) return false
	const palette = iphonePalettes[theme.scheme]
	const label = `${count === 1 ? '1 restart' : `${count} restarts`} in 1 h`
	return system
		.Stack<never>()
		.prop('spacing', 2)
		.prop('modifiers', [
			Modifier.cases.foregroundStyle.make({style: count > 1 ? palette.warning : palette.ink2}),
			Modifier.cases.fixedSize.make({horizontal: true}),
			Modifier.cases.accessibilityLabel.make({label})
		])
		.children(
			system
				.Image<never>()
				.prop('systemName', RESTART_SYMBOL)
				.prop('modifiers', [Modifier.cases.font.make({size: Option.some(11), weight: Option.some('medium')}), HIDDEN]),
			system
				.Text<never>()
				.prop('text', String.String(count))
				.prop('modifiers', [
					Modifier.cases.font.make({size: Option.some(11), weight: Option.some('medium')}),
					Modifier.cases.monospacedDigit.make({})
				])
		)
}

function seriesSummary(metric: TimelineMetric, points: Series, capacity: number) {
	if (capacity <= 0 || !Array.some(points, Option.isSome)) return `${LABEL[metric]} not read`
	return Option.match(peakSlot(points, capacity), {
		onNone: () => `${LABEL[metric]} idle`,
		onSome: found => `${LABEL[metric]} peak ${metric === 'cpu' ? percentOf(found.value) : bytesLabel(found.value)}`
	})
}

function resourceHeaderIcon(theme: Theme, screen: DeployScreen, metric: Metric) {
	const palette = iphonePalettes[theme.scheme]
	const sorted = Option.filter(screen.sort, current => current.metric === metric)
	const ascending = Option.exists(sorted, Struct.get('ascending'))
	const label = sortLabel(sorted, metric)
	return screen.order(
		system
			.Button<never>()
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				Modifier.cases.accessibilityLabel.make({label})
			])
			.children(
				system
					.Stack<never>()
					.prop('spacing', 3)
					.children(
						system
							.Image<never>()
							.prop('systemName', RESOURCE_ICON[metric])
							.prop('modifiers', [
								Modifier.cases.font.make({size: Option.some(12)}),
								Modifier.cases.foregroundStyle.make({style: Option.isSome(sorted) ? palette.ink : palette.ink2}),
								HIDDEN
							]),
						Option.isSome(sorted) &&
							system
								.Image<never>()
								.prop('systemName', ascending ? 'arrow.up' : 'arrow.down')
								.prop('modifiers', [
									Modifier.cases.font.make({size: Option.some(10), weight: Option.some('semibold')}),
									Modifier.cases.foregroundStyle.make({style: palette.ink}),
									HIDDEN
								])
					)
			),
		'buttonPress',
		metric
	)
}

export function resourceBands(theme: Theme, machine: Machine, board: Board, id: Option.Option<AppId>) {
	const palette = iphonePalettes[theme.scheme]
	const bands = capacityBands(board, machine, id)
	if (!hasReadings(bands)) return text('No readings in the last hour', [SECONDARY, FILL])
	return system
		.Column<never>()
		.prop('spacing', 16)
		.children(
			...Array.map(bands, band =>
				system
					.Stack<never>()
					.key(band.metric)
					.prop('spacing', 8)
					.prop('modifiers', [
						Modifier.cases.accessibilityLabel.make({label: seriesSummary(band.metric, band.points, band.capacity)})
					])
					.children(
						system
							.Image<never>()
							.prop('systemName', RESOURCE_SYMBOLS[band.note])
							.prop('modifiers', [
								Modifier.cases.font.make({size: Option.some(16)}),
								SECONDARY,
								Modifier.cases.frame.make({width: Option.some(24)})
							]),
						historyPlot(capacityPoints(band, palette), SLOTS, CAPACITY_MIDPOINT)
					)
			),
			historyAxis(capacityAxis(board), 32, CAPACITY_MIDPOINT)
		)
}

function previewRow(screen: DeployScreen, app: App, content: Content<never>) {
	const modifiers = [NO_SEPARATOR, Modifier.cases.rowAnchor.make({key: app.id})]
	if (Predicate.isUndefined(app.previewUrl)) {
		return system.Group<never>().key(app.id).prop('modifiers', modifiers).children(content)
	}
	return screen.openUrl(
		system
			.Button<never>()
			.key(app.id)
			.prop('modifiers', [...modifiers, Modifier.cases.buttonStyle.make({style: 'plain'})])
			.children(content),
		'buttonPress',
		app.previewUrl
	)
}

type TrackLayout = {readonly colWidth: number; readonly stacked: boolean}

function tracks(
	theme: Theme,
	machine: Machine,
	layout: TrackLayout,
	title: string,
	values: Record<Metric, Series>,
	options: {readonly pending?: boolean} = {}
) {
	return system
		.Stack<never>()
		.prop('spacing', 8)
		.children(
			layout.stacked && system.Spacer<never>(),
			...Array.map(['cpu', 'memory'] as const, metric =>
				system
					.Column<never>()
					.prop('modifiers', [Modifier.cases.frame.make({width: Option.some(layout.colWidth)})])
					.children(
						nativeSparkline(theme, values[metric], metric === 'cpu' ? 100 : machine.memoryTotal, metric, {
							label: `${title} ${LABEL[metric]}`,
							...options
						})
					)
			),
			historyReference(CAPACITY_MIDPOINT)
		)
}

function processTracks(theme: Theme, machine: Machine, layout: TrackLayout, proc: ReturnType<typeof subtree>) {
	const palette = iphonePalettes[theme.scheme]
	return Array.map(proc.rows, entry => {
		const rowKey = `${proc.id}:${entry.row.key}`
		const indent = Number.min(5, Number.increment(entry.depth)) * 8

		return (layout.stacked ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
			.key(rowKey)
			.prop('spacing', 8)
			.prop('modifiers', [
				NO_SEPARATOR,
				Modifier.cases.rowAnchor.make({key: rowKey}),
				Modifier.cases.accessibilityElement.make({children: 'combine'}),
				Modifier.cases.accessibilityLabel.make({
					label: Array.join(
						[
							entry.row.stopped ? `${entry.title}, stopped` : entry.title,
							seriesSummary('cpu', entry.row.cpu, 100),
							seriesSummary('memory', entry.row.memory, machine.memoryTotal)
						],
						', '
					)
				})
			])
			.children(
				system
					.Stack<never>()
					.prop('spacing', 6)
					.prop('modifiers', [FILL, Modifier.cases.padding.make({leading: Option.some(indent)})])
					.children(
						nativeProcessIcon(theme, entry.row.label.name, entry.title),
						system
							.Text<never>()
							.prop('text', entry.title)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('footnote')}),
								Modifier.cases.foregroundStyle.make({style: palette.ink2}),
								...(layout.stacked ? [] : [Modifier.cases.lineLimit.make({limit: 2})])
							]),
						entry.row.stopped &&
							system
								.Image<never>()
								.prop('systemName', 'stop')
								.prop('modifiers', [
									Modifier.cases.font.make({size: Option.some(10)}),
									Modifier.cases.foregroundStyle.make({style: palette.ink3}),
									HIDDEN
								])
					),
				tracks(theme, machine, layout, entry.title, entry.row, {pending: proc.pending})
			)
	})
}

function workloadRows(
	theme: Theme,
	screen: DeployScreen,
	machine: Machine,
	board: Board,
	series: Record<Metric, Series> & {readonly app: App},
	layout: TrackLayout
) {
	const proc = subtree(board, series.app.item, screen)

	const mark = markOf(series.app.title, Option.some(series.app.item))
	const corner = cornerOf(series.app)
	const tile = LogoTile<never>(system, {
		...(Predicate.isNotUndefined(mark) && {pale: mark.pale, source: mark.source}),
		...(Predicate.isNotUndefined(corner.state) ? {state: corner.state} : {}),
		scheme: theme.scheme,
		symbol: symbolOf(series.app.title)
	})
	const rootRow = (layout.stacked ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(series.app.id)
		.prop('spacing', 8)
		.prop('modifiers', [
			...(proc.hasChildren || series.app.section === 'Previews'
				? []
				: [
						NO_SEPARATOR,
						Modifier.cases.rowAnchor.make({key: series.app.id}),
						Modifier.cases.tag.make({tag: series.app.id})
					]),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			Modifier.cases.accessibilityLabel.make({
				label: Array.join(
					[
						proc.hasChildren && series.app.section !== 'Previews'
							? `${proc.action} processes, ${rowLabel(series.app)}`
							: rowLabel(series.app),
						seriesSummary('cpu', series.cpu, 100),
						seriesSummary('memory', series.memory, machine.memoryTotal)
					],
					', '
				)
			})
		])
		.children(
			system
				.Stack<never>()
				.prop('spacing', 6)
				.prop('modifiers', [FILL])
				.children(
					tile,
					system
						.Text<never>()
						.prop('text', series.app.title)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')}),
							...(layout.stacked ? [] : [Modifier.cases.lineLimit.make({limit: 1})])
						]),
					nativeRestartBadge(theme, series.app.restarts)
				),
			tracks(theme, machine, layout, series.app.title, series)
		)

	const root =
		proc.hasChildren && series.app.section !== 'Previews'
			? system
					.ContextMenu<never>()
					.key(series.app.id)
					.prop('modifiers', [NO_SEPARATOR, Modifier.cases.rowAnchor.make({key: series.app.id})])
					.children(
						system
							.Slot<never>()
							.prop('name', 'trigger')
							.children(
								screen.toggleCollapse(
									system
										.Button<never>()
										.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'plain'})])
										.children(rootRow),
									'buttonPress',
									proc.id
								)
							),
						system
							.Slot<never>()
							.prop('name', 'items')
							.children(
								screen.selection.select(
									system.Button<never>().prop('label', 'Show details').prop('systemImage', 'info.circle'),
									'buttonPress',
									series.app.id
								)
							)
					)
			: rootRow
	return [
		series.app.section === 'Previews' ? previewRow(screen, series.app, rootRow) : root,
		proc.error && text('Process history incomplete', [SECONDARY]),
		...processTracks(theme, machine, layout, proc)
	]
}

function simpleRow(screen: DeployScreen, theme: Theme, app: App) {
	const mark = app.job ? undefined : markOf(app.title, Option.some(app.item))
	const corner = cornerOf(app)

	const content = (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(app.id)
		.prop('spacing', 10)
		.prop('modifiers', [
			...(app.section === 'Previews'
				? []
				: [Modifier.cases.rowAnchor.make({key: app.id}), Modifier.cases.tag.make({tag: app.id})]),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			Modifier.cases.accessibilityLabel.make({label: `${rowLabel(app)}, ${app.trailing}`})
		])
		.children(
			LogoTile<never>(system, {
				...(Predicate.isNotUndefined(mark) && {pale: mark.pale, source: mark.source}),
				...(Predicate.isNotUndefined(corner.state) ? {state: corner.state} : {}),
				scheme: theme.scheme,
				symbol: app.job ? JOB_SYMBOL : symbolOf(app.title)
			}),
			system
				.Text<never>()
				.prop('text', app.title)
				.prop('modifiers', [FILL, ...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 1})])]),
			nativeRestartBadge(theme, app.restarts),
			system
				.Text<never>()
				.prop('text', app.trailing)
				.prop('modifiers', [
					SECONDARY,
					Modifier.cases.monospacedDigit.make({}),
					Modifier.cases.lineLimit.make({limit: 1}),
					Modifier.cases.minimumScaleFactor.make({factor: 0.85}),
					Modifier.cases.fixedSize.make({horizontal: true})
				])
		)
	return app.section === 'Previews' ? previewRow(screen, app, content) : content
}

function group(key: string, title: string, age: Option.Option<string>, rows: Content<never>) {
	return system
		.Section<never>()
		.key(key)
		.children(
			!String.isEmpty(title) &&
				system
					.Slot<never>()
					.prop('name', 'header')
					.children(
						system
							.Stack<never>()
							.children(
								text(title, [SECONDARY]),
								...Option.match(age, {
									onNone: () => [],
									onSome: found => [
										system.Spacer<never>().prop('minLength', 8),
										system.Image<never>().prop('systemName', 'clock').prop('modifiers', [SECONDARY, HIDDEN]),
										text(found, [SECONDARY, Modifier.cases.monospacedDigit.make({})])
									]
								})
							)
					),
			system.Slot<never>().prop('name', 'content').children(rows)
		)
}

// The overview list: machine last-hour histories (icons only), time-aligned app & expanded process table, then jobs/ports.
function processHeader(directory: Directory, screen: DeployScreen, width: number) {
	return system
		.Stack<never>()
		.key('headers')
		.prop('spacing', 8)
		.prop('modifiers', [NO_SEPARATOR])
		.children(
			system.Spacer<never>(),
			...Array.map(['cpu', 'memory'] as const, metric =>
				system
					.Column<never>()
					.prop('modifiers', [Modifier.cases.frame.make({width: Option.some(width)})])
					.children(resourceHeaderIcon(directory.theme, screen, metric))
			),
			historyReference(CAPACITY_MIDPOINT, {hidden: true})
		)
}

function processAxis(board: Board, colWidth: number) {
	const axis = Array.filter(capacityAxis(board), (_tick, index) => colWidth >= 150 || index !== 1)
	return system
		.Stack<never>()
		.key('time')
		.prop('spacing', 8)
		.prop('modifiers', [NO_SEPARATOR])
		.children(
			system.Spacer<never>(),
			...Array.makeBy(2, () =>
				historyTicks(axis).prop('modifiers', [Modifier.cases.frame.make({width: Option.some(colWidth)})])
			),
			historyReference(CAPACITY_MIDPOINT, {hidden: true})
		)
}

export function detailHistories(screen: DeployScreen, directory: Directory) {
	const board = Option.getOrUndefined(directory.board)
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(screen.detail) || Predicate.isUndefined(board) || Predicate.isUndefined(machine)) return
	const processes = subtree(board, screen.detail.item, {collapsed: [], sort: screen.sort, track: screen.track})
	if (!processes.hasChildren) return
	const width = 72
	return [
		processHeader(directory, screen, width),
		...processTracks(directory.theme, machine, {colWidth: width, stacked: directory.theme.large}, processes),
		processAxis(board, width)
	]
}

export function home(screen: DeployScreen, directory: Directory, layout: ColumnLayout) {
	const board = Option.getOrUndefined(directory.board)
	const host = Option.getOrUndefined(screen.machine)
	const ready = Predicate.isNotUndefined(board) && Predicate.isNotUndefined(host)
	// The full-width overview has room for both histories. Only the open
	// detail constrains this table to the sidebar.
	const sidebar = layout.beside && Option.isSome(screen.selection.id)
	const overviewWidth = layout.beside ? 168 : 68
	const colWidth = sidebar ? 84 : overviewWidth

	const trackedApps = ready
		? pipe(
				screen.list,
				Array.filter(app => !app.job && app.item.kind !== 'port'),
				Array.map(app => ({...timeline(board, Option.some(itemOwner(app.item))), app})),
				rows => Option.match(screen.sort, {onNone: () => rows, onSome: sort => ranked(rows, sort)})
			)
		: Array.empty()

	const remaining = pipe(
		screen.list,
		Array.filter(app => !ready || app.job || app.item.kind === 'port'),
		Array.groupBy(Struct.get('section'))
	)

	return list<never>(system, {
		key: 'home',
		rows: [
			Predicate.isNotUndefined(host) &&
				group('machine', host.name, screen.age, [
					system
						.Column<never>()
						.key(MACHINE)
						.prop('modifiers', [
							NO_SEPARATOR,
							Modifier.cases.rowAnchor.make({key: MACHINE}),
							Modifier.cases.tag.make({tag: MACHINE}),
							Modifier.cases.contentShape.make({shape: 'rectangle'})
						])
						.children(
							Option.match(directory.board, {
								onNone: () =>
									text(screen.history === 'pending' ? 'Reading history…' : 'History unavailable', [SECONDARY, FILL]),
								onSome: found => resourceBands(directory.theme, host, found, Option.none())
							})
						)
				]),
			ready &&
				Array.isReadonlyArrayNonEmpty(trackedApps) &&
				group('workloads', '', Option.none(), [
					processHeader(directory, screen, colWidth),
					...Array.flatMap(trackedApps, row =>
						workloadRows(directory.theme, screen, host, board, row, {
							colWidth,
							stacked: sidebar || directory.theme.large
						})
					),
					processAxis(board, colWidth)
				]),
			...Array.map(SECTIONS, title => {
				const rows = remaining[title] ?? []
				if (Array.isReadonlyArrayEmpty(rows)) return false
				return group(
					title,
					title,
					Option.none(),
					Array.map(rows, app => simpleRow(screen, directory.theme, app))
				)
			})
		],
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
