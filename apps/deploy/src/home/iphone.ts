import {Array, Number, Option, Predicate, String} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {historyPlot, historyAxis, historyTicks, MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {list, section, type Content} from '@deslop/components/native/pane'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes, resourceInks} from '@deslop/components/tokens'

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
	trackAxis
} from './screen.ts'
import type {Metric, Series, TimelineMetric} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {JOB_SYMBOL, RESTART_SYMBOL, cornerOf, markOf, processMark, rowLabel, symbolOf} from '#inventory/screen.ts'
import type {Directory} from '#machine/iphone.ts'
import {fixedLinePoints} from '#machine/screen.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

type App = DeployScreen['list'][number]
export type Machine = Option.Option.Value<DeployScreen['machine']>

const FILL = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const NAME = Modifier.cases.frame.make({alignment: Option.some('leading'), width: Option.some(120)})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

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
	const up = fixedLinePoints(points, resourceInks[theme.scheme][metric], capacity)
	const frame = Modifier.cases.frame.make({height: Option.some(32), maxWidth: Option.some(Infinity)})
	if (Array.isReadonlyArrayEmpty(up)) {
		return text(options.pending === true ? '…' : '—', [
			SECONDARY,
			Modifier.cases.font.make({textStyle: Option.some('caption2')}),
			frame,
			HIDDEN
		])
	}
	return MirrorChart<never>({
		down: [],
		history: true,
		label: options.label,
		line: true,
		readouts: [],
		slots: SLOTS,
		span: HOUR,
		ticks: [],
		unit: metric === 'cpu' ? 'percent' : 'bytes',
		up,
		verticalGuide: false
	}).prop('modifiers', [frame, HIDDEN])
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

export function resourceBands(theme: Theme, machine: Machine, board: Board, id: Option.Option<AppId>) {
	const palette = iphonePalettes[theme.scheme]
	const bands = capacityBands(board, machine, id)
	if (!hasReadings(bands)) return text('No readings in the last hour', [SECONDARY, FILL])
	return system
		.Column<never>()
		.prop('spacing', 16)
		.children(
			historyAxis(capacityAxis(board), 64, CAPACITY_MIDPOINT),
			...Array.map(bands, band =>
				system
					.Stack<never>()
					.key(band.metric)
					.prop('spacing', 8)
					.prop('modifiers', [
						Modifier.cases.accessibilityLabel.make({label: seriesSummary(band.metric, band.points, band.capacity)})
					])
					.children(
						text(LABEL[band.metric], [
							SECONDARY,
							Modifier.cases.frame.make({alignment: Option.some('leading'), width: Option.some(56)})
						]),
						historyPlot(
							capacityPoints(band, {
								...palette,
								progress: band.metric === 'storage' ? palette.ink2 : resourceInks[theme.scheme][band.metric]
							}),
							SLOTS,
							CAPACITY_MIDPOINT,
							{verticalGuide: false}
						)
					)
			)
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

function lane(content: Content<never>, options: {readonly axis: boolean}) {
	return system
		.Stack<never>()
		.prop('spacing', 4)
		.children(
			system.Column<never>().prop('modifiers', [FILL]).children(content),
			text(CAPACITY_MIDPOINT, [
				SECONDARY,
				Modifier.cases.font.make({size: Option.some(10)}),
				Modifier.cases.fixedSize.make({horizontal: true}),
				HIDDEN,
				...(options.axis ? [Modifier.cases.opacity.make({value: 0})] : [])
			])
		)
}

function tracks(
	theme: Theme,
	machine: Machine,
	title: string,
	values: Record<Metric, Series>,
	options: {readonly pending?: boolean} = {}
) {
	return Array.map(['cpu', 'memory'] as const, metric =>
		lane(
			nativeSparkline(theme, values[metric], metric === 'cpu' ? 100 : machine.memoryTotal, metric, {
				label: `${title} ${LABEL[metric]}`,
				...options
			}),
			{axis: false}
		)
	)
}

function processTracks(screen: DeployScreen, theme: Theme, machine: Machine, proc: ReturnType<typeof subtree>) {
	const palette = iphonePalettes[theme.scheme]
	return Array.map(proc.rows, entry => {
		const rowKey = `${proc.id}:${entry.row.key}`
		const indent = Number.min(5, entry.depth) * 10
		const action = entry.expanded ? 'Collapse processes' : 'Expand processes'

		const content = (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
			.key(rowKey)
			.prop('spacing', 8)
			.prop('modifiers', [
				...(Option.isSome(entry.toggle) ? [] : [NO_SEPARATOR, Modifier.cases.rowAnchor.make({key: rowKey})]),
				Modifier.cases.contentShape.make({shape: 'rectangle'}),
				Modifier.cases.accessibilityElement.make({children: 'combine'}),
				Modifier.cases.accessibilityLabel.make({
					label: Array.join(
						[
							...(Option.isSome(entry.toggle) ? [action] : []),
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
					.prop('modifiers', [Modifier.cases.padding.make({leading: Option.some(indent)}), theme.large ? FILL : NAME])
					.children(
						nativeProcessIcon(theme, entry.row.label.name, entry.title),
						system
							.Text<never>()
							.prop('text', entry.title)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('footnote')}),
								Modifier.cases.foregroundStyle.make({style: palette.ink2}),
								...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 2})])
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
				theme.large
					? system
							.Stack<never>()
							.prop('spacing', 8)
							.children(tracks(theme, machine, entry.title, entry.row, {pending: proc.pending}))
					: tracks(theme, machine, entry.title, entry.row, {pending: proc.pending})
			)
		const target = Option.getOrUndefined(entry.toggle)
		if (Predicate.isUndefined(target)) return content
		return screen.toggleRoot(
			system
				.Button<never>()
				.key(rowKey)
				.prop('modifiers', [
					NO_SEPARATOR,
					Modifier.cases.rowAnchor.make({key: rowKey}),
					Modifier.cases.buttonStyle.make({style: 'plain'})
				])
				.children(content),
			'buttonPress',
			target
		)
	})
}

function workloadRows(
	theme: Theme,
	screen: DeployScreen,
	machine: Machine,
	board: Board,
	series: Record<Metric, Series> & {readonly app: App}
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
	const rootRow = (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(series.app.id)
		.prop('spacing', 8)
		.prop('modifiers', [
			...(proc.hasChildren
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
						proc.hasChildren ? `${proc.action} processes, ${rowLabel(series.app)}` : rowLabel(series.app),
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
				.prop('modifiers', [theme.large ? FILL : NAME])
				.children(
					tile,
					system
						.Text<never>()
						.prop('text', series.app.title)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')}),
							...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 1})])
						]),
					nativeRestartBadge(theme, series.app.restarts)
				),
			theme.large
				? system
						.Stack<never>()
						.prop('spacing', 8)
						.children(tracks(theme, machine, series.app.title, series, {pending: screen.history === 'pending'}))
				: tracks(theme, machine, series.app.title, series, {pending: screen.history === 'pending'})
		)

	return [
		proc.hasChildren
			? system
					.ContextMenu<never>()
					.key(series.app.id)
					.prop('modifiers', [NO_SEPARATOR, Modifier.cases.rowAnchor.make({key: series.app.id})])
					.children(
						system
							.Slot<never>()
							.prop('name', 'trigger')
							.children(
								screen.toggleRoot(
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
			: rootRow,
		proc.error && text('Process history incomplete', [SECONDARY]),
		...processTracks(screen, theme, machine, proc)
	]
}

function simpleRow(screen: DeployScreen, theme: Theme, app: App) {
	const mark = app.job ? undefined : markOf(app.title, Option.some(app.item))
	const corner = cornerOf(app)

	const content = (theme.large ? system.Column<never>().prop('alignment', 'leading') : system.Stack<never>())
		.key(app.id)
		.prop('spacing', 10)
		.prop('modifiers', [
			...(app.page === 'previews'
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
	return app.page === 'previews' ? previewRow(screen, app, content) : content
}

function processAxis(screen: DeployScreen, board: Board, theme: Theme) {
	const axis = trackAxis(board, screen)
	return system
		.Stack<never>()
		.key('time')
		.prop('spacing', 8)
		.prop('modifiers', [NO_SEPARATOR])
		.children(
			!theme.large && system.Spacer<never>().prop('minLength', 0).prop('modifiers', [NAME]),
			Array.map(['cpu', 'memory'] as const, metric => {
				const sorted = Option.filter(screen.sort, current => current.metric === metric)
				const ticks = Option.match(sorted, {
					onNone: () => axis,
					onSome: sort => [axis[0] ?? '', sort.ascending ? '↑' : '↓', axis[1] ?? '']
				})
				return lane(
					screen.order(
						system
							.Button<never>()
							.prop('modifiers', [
								Modifier.cases.buttonStyle.make({style: 'plain'}),
								Modifier.cases.accessibilityLabel.make({label: sortLabel(sorted, metric)})
							])
							.children(historyTicks(ticks)),
						'buttonPress',
						metric
					),
					{axis: true}
				)
			})
		)
}

export function detailHistories(screen: DeployScreen, directory: Directory) {
	const machine = Option.getOrUndefined(screen.machine)
	if (Predicate.isUndefined(screen.detail) || !screen.detail.charted || Predicate.isUndefined(machine)) return
	const processes = subtree(screen.processBoard, screen.detail.item, screen, {detail: true})
	if (!processes.hasChildren) return
	return [
		processAxis(screen, screen.processBoard, directory.theme),
		...processTracks(screen, directory.theme, machine, processes)
	]
}

export function home(screen: DeployScreen, directory: Directory) {
	const host = Option.getOrUndefined(screen.machine)
	const apps = screen.page === 'apps'
	return list<never>(system, {
		key: screen.page,
		rows: section<never>(system, 'workloads', '', [
			Array.isReadonlyArrayEmpty(screen.list) && text(screen.emptyLabel, [SECONDARY]),
			apps &&
				Option.isNone(screen.board) &&
				text(screen.history === 'pending' ? 'Reading history…' : 'History unavailable', [SECONDARY, FILL]),
			...(Predicate.isNotUndefined(host) && Array.isReadonlyArrayNonEmpty(screen.workloads)
				? [
						processAxis(screen, screen.processBoard, directory.theme),
						...Array.flatMap(screen.workloads, row =>
							workloadRows(directory.theme, screen, host, screen.processBoard, row)
						)
					]
				: []),
			...Array.map(screen.simple, app => simpleRow(screen, directory.theme, app))
		]),
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
