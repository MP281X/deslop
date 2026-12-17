import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {percentOf, STATUS} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {historyAxis, historyPlot} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {
	disclosure,
	fact,
	linkRow,
	list,
	row,
	section,
	statusChip,
	type ChipState,
	type Leaf
} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes, resourceInks} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {
	CAPACITY_MIDPOINT,
	capacityAxis,
	capacityBands,
	capacityPoints,
	LABEL,
	subtree,
	peakSlot,
	restartsLine,
	saysState
} from './screen.ts'
import type {Series, TimelineMetric} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {JOB_SYMBOL, markOf, processMark, symbolOf} from '#inventory/screen.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {usageLabel} from '#processes/screen.ts'
import {PAGES} from '#workspace/screen.ts'

type App = DeployScreen['list'][number]
export type Machine = Option.Option.Value<DeployScreen['machine']>

// The newest reading of the hour, which a row's figures report.
function latest(series: Series) {
	return Option.flatten(Array.findLast(series, Option.isSome))
}

// A row's figures: the newest CPU and RAM, such as the inventory's own reading while the hour loads, or that the hour is still being read when nothing is read yet, so the line holds its place either way.
function usageOf(series: {readonly cpu: Series; readonly memory: Series}, options: {readonly pending: boolean}) {
	const cpu = latest(series.cpu)
	const memory = latest(series.memory)
	return options.pending && Option.isNone(cpu) && Option.isNone(memory) ? 'Reading…' : usageLabel(cpu, memory)
}

function seriesSummary(metric: TimelineMetric, points: Series, capacity: number) {
	if (capacity <= 0 || !Array.some(points, Option.isSome)) return `${LABEL[metric]} not read`
	return Option.match(peakSlot(points, capacity), {
		onNone: () => `${LABEL[metric]} idle`,
		onSome: found => `${LABEL[metric]} peak ${metric === 'cpu' ? percentOf(found.value) : bytesLabel(found.value)}`
	})
}

// The hour's CPU and RAM, and Disk for the machine, on fixed 0–100% of real capacity. Until the hour is read the same bands stand empty and redacted, so nothing moves when it lands.
export function resourceBands(
	theme: Theme,
	machine: Machine,
	board: Board,
	id: Option.Option<AppId>,
	options: {readonly pending: boolean}
) {
	const palette = iphonePalettes[theme.scheme]
	const bands = capacityBands(board, machine, id)
	return system
		.Column<never>()
		.prop('spacing', 16)
		.prop('modifiers', [
			NO_SEPARATOR,
			...(options.pending
				? [
						Modifier.cases.redacted.make({reasons: ['placeholder']}),
						Modifier.cases.accessibilityLabel.make({label: 'Loading'})
					]
				: [])
		])
		.children(
			historyAxis(capacityAxis(board), 64, CAPACITY_MIDPOINT),
			...Array.map(bands, band =>
				system
					.Stack<never>()
					.key(band.metric)
					.prop('spacing', 8)
					.prop('modifiers', [
						Modifier.cases.accessibilityElement.make({children: 'ignore'}),
						Modifier.cases.accessibilityLabel.make({label: seriesSummary(band.metric, band.points, band.capacity)})
					])
					.children(
						text(LABEL[band.metric], [
							SECONDARY,
							Modifier.cases.lineLimit.make({limit: 1}),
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

// A state a row reports in words, as the web's chip; a healthy one is muted, as the web leaves it untoned.
type Chip = {readonly label: string; readonly state: ChipState}

// What trails a row with a disclosure: its state in words, then the disclosure. Without one the row trails its chip alone.
function trailing(theme: Theme, chip: Option.Option<Chip>, toggle: Option.Option<Leaf<never>>) {
	return Option.getOrUndefined(
		Option.map(toggle, control =>
			system
				.Stack<never>()
				.prop('spacing', 0)
				.children(
					Option.getOrUndefined(
						Option.map(chip, found => statusChip<never>(system, theme.scheme, found.state, found.label))
					),
					control
				)
		)
	)
}

// A process under its service, in the list and in the detail alike: its program's mark, indented by depth, its name and figures, a stopped one says so, and a parent opens its children.
export function processRow(
	screen: DeployScreen,
	theme: Theme,
	process: {
		readonly depth: number
		readonly key: string
		readonly name: string
		readonly stopped: boolean
		readonly title: string
		readonly toggle: Option.Option<{readonly expanded: boolean; readonly target: string}>
		readonly usage: string
	}
) {
	const mark = processMark(process.name, process.title)
	const chip = Option.liftPredicate({label: STATUS.stopped, state: 'inactive'} satisfies Chip, () => process.stopped)
	const toggle = Option.map(process.toggle, found =>
		disclosure<never>(
			system,
			{expanded: found.expanded, label: `${found.expanded ? 'Collapse' : 'Expand'} ${process.title}`},
			el => screen.toggleRoot(el, 'buttonPress', found.target)
		)
	)
	// A process opens nothing, so it carries no selection tag.
	return fact<never>(system, theme, {
		action: trailing(theme, chip, toggle),
		chip: Option.getOrUndefined(chip),
		color: process.stopped ? iphonePalettes[theme.scheme].ink2 : undefined,
		id: process.key,
		mark: system
			.Stack<never>()
			.prop('modifiers', [Modifier.cases.padding.make({leading: Option.some(Number.min(5, process.depth) * 16)})])
			.children(
				LogoTile<never>(system, {
					...Option.getOrUndefined(Option.map(mark.source, source => ({pale: mark.pale, source}))),
					scheme: theme.scheme,
					symbol: mark.symbol
				})
			),
		name: process.title,
		subtitle: process.usage,
		subtitleMono: true
	})
}

// A service's processes from its hour: the list's expanded forest, or the detail's, where only a top-level process opens its branch.
export function subtreeRows(screen: DeployScreen, theme: Theme, proc: ReturnType<typeof subtree>) {
	return [
		proc.error &&
			fact<never>(system, theme, {
				color: iphonePalettes[theme.scheme].warning,
				id: `${proc.id}:incomplete`,
				name: 'Process history incomplete'
			}),
		...Array.map(proc.rows, entry =>
			processRow(screen, theme, {
				depth: entry.depth,
				key: `${proc.id}:${entry.row.key}`,
				name: entry.row.label.name,
				stopped: entry.row.stopped,
				title: entry.title,
				toggle: Option.map(entry.toggle, target => ({expanded: entry.expanded, target})),
				usage: usageOf(entry.row, {pending: proc.pending})
			})
		)
	]
}

// A service, job or listener: a tap opens its detail, a preview opens its site. Its state shows in words only when it isn't running as it should, why under its name in the state's ink; otherwise its figures. A service with processes opens them with its own disclosure.
function appRow(screen: DeployScreen, theme: Theme, app: App, usage: Option.Option<string>) {
	const palette = iphonePalettes[theme.scheme]
	// The state in words where the web says it, its own words; a job waiting for its next run says when as its value instead.
	const chip = Option.liftPredicate(
		{label: app.trailing, state: app.status.tone === 'healthy' ? 'muted' : app.status.tone} satisfies Chip,
		found => saysState(app) && found.state !== 'scheduled' && found.label !== '—'
	)
	// A healthy row with a reason is a quiet warning.
	const ink = palette[app.status.tone === 'healthy' ? 'warning' : app.status.tone]
	const line = pipe(
		Option.fromUndefinedOr(app.reason),
		Option.map(reason => ({subtitle: reason, subtitleColor: ink})),
		Option.getOrElse(() =>
			pipe(
				app.restarts,
				Option.liftPredicate(count => count > 0),
				Option.match({
					onNone: () => ({subtitle: Option.getOrUndefined(usage)}),
					// Repeated restarts are the warning the web's restart badge gives.
					onSome: count => ({
						subtitle: restartsLine(count),
						subtitleColor: count > 1 ? palette.warning : undefined,
						subtitleDetail: Option.getOrUndefined(Option.map(usage, figures => ` · ${figures}`))
					})
				})
			)
		)
	)
	const proc = Option.liftPredicate(
		subtree(screen.processBoard, app.item, screen),
		() => app.page === 'apps' && app.item.kind !== 'port'
	)
	const mark = app.job ? undefined : markOf(app.title, Option.some(app.item))
	const options = {
		...line,
		action: trailing(
			theme,
			chip,
			pipe(
				proc,
				Option.filter(Struct.get('hasChildren')),
				Option.map(found =>
					disclosure<never>(system, {expanded: found.expanded, label: `${found.action} processes`}, el =>
						screen.toggleRoot(el, 'buttonPress', found.id)
					)
				)
			)
		),
		chip: Option.getOrUndefined(chip),
		id: app.id,
		mark: LogoTile<never>(system, {
			...(Predicate.isNotUndefined(mark) && {pale: mark.pale, source: mark.source}),
			scheme: theme.scheme,
			symbol: app.job ? JOB_SYMBOL : symbolOf(app.title)
		}),
		name: app.title,
		// Services sharing a long prefix differ at their end.
		nameMiddle: true,
		subtitleMono: Predicate.isUndefined(app.reason),
		// A job waiting for its next run says when.
		value: app.job && app.status.tone === 'scheduled' ? app.trailing : undefined
	}
	if (app.page === 'previews') {
		// A preview opens its site; one without a site opens nothing.
		return [
			Option.match(Option.fromUndefinedOr(app.previewUrl), {
				onNone: () => fact<never>(system, theme, options),
				onSome: url =>
					linkRow<never>(system, theme, {...options, opens: 'outside'}, el => screen.openUrl(el, 'buttonPress', url))
			})
		]
	}
	return [
		row<never>(system, theme, options),
		...pipe(
			proc,
			Option.filter(Struct.get('expanded')),
			Option.match({onNone: () => [], onSome: found => subtreeRows(screen, theme, found)})
		)
	]
}

// A page's rows, problems first as the inventory orders them; a tap opens the row's detail beside the list or over it.
export function home(screen: DeployScreen, theme: Theme) {
	if (Array.isReadonlyArrayEmpty(screen.list)) {
		return unavailable<never>(system, {symbol: PAGES[screen.page].symbol, title: screen.emptyLabel})
	}
	const pending = screen.history === 'pending'
	const workloads = Array.flatMap(screen.workloads, found =>
		appRow(screen, theme, found.app, Option.some(usageOf(found, {pending})))
	)
	return list<never>(system, {
		key: screen.page,
		rows: section<never>(system, 'workloads', '', [
			...workloads,
			...Array.flatMap(screen.simple, app => appRow(screen, theme, app, Option.none()))
		]),
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
