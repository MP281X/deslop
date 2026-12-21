import type {DateTime} from 'effect'
import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {STATUS, READING} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {historyTicks} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {
	disclosure,
	fact,
	linkRow,
	list,
	MONO_VALUE,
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
import {TrendTrack} from '@deslop/components/native/trend'
import {sectionOf} from '@deslop/components/sections'
import {iphonePalettes, resourceInks} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {
	capacityAxis,
	capacityBands,
	appLine,
	chipOf,
	figuresOf,
	latestOf,
	restartTrack,
	subtree,
	PREVIEW,
	stateLine,
	trackOf
} from './screen.ts'
import type {Alarm, Series, TimelineMetric, Track} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {processMark, workloadCover} from '#inventory/screen.ts'
import type {Board} from '#machine/screen.ts'
import {usageLabel} from '#processes/screen.ts'
import {SECTIONS} from '#workspace/screen.ts'

export type App = DeployScreen['list'][number]
export type Machine = Option.Option.Value<DeployScreen['machine']>

// A row's figures: the newest CPU and RAM, such as the inventory's own reading while the hour loads, or that the hour is still being read when nothing is read yet, so the line holds its place either way. A process reads its figures bare; an app names its CPU.
function usageOf(
	series: {readonly cpu: Series; readonly memory: Series},
	options: {readonly named?: boolean; readonly pending: boolean}
) {
	const cpu = latestOf(series.cpu)
	const memory = latestOf(series.memory)
	if (options.pending && Option.isNone(cpu) && Option.isNone(memory)) return READING
	return options.named === true ? figuresOf(cpu, memory) : usageLabel(cpu, memory)
}

// A track header's size: a caption over the host strip's narrow columns, a footnote over a detail's full-width tracks.
export const CAPTION = Modifier.cases.font.make({textStyle: Option.some('caption')})
export const FOOTNOTE = Modifier.cases.font.make({textStyle: Option.some('footnote')})
const ONE_LINE = Modifier.cases.lineLimit.make({limit: 1})
const DIGITS = Modifier.cases.monospacedDigit.make({})

// A track's line ink: CPU and RAM in their resource ink, disk in the quiet ink.
export function trackInk(theme: Theme, metric: TimelineMetric) {
	return metric === 'storage' ? iphonePalettes[theme.scheme].ink2 : resourceInks[theme.scheme][metric]
}

// A track's quiet header: what it is, and its peak or count, in a state's ink only where it needs a look: trailing on one line over a detail's full width, or under it in the host strip's narrow columns, so neither is ever cut.
export function trackHeader(
	theme: Theme,
	track: {readonly label: string; readonly note: string; readonly tone?: Alarm | undefined},
	options: {readonly font: Modifier; readonly stacked: boolean}
) {
	const label = text(track.label, [options.font, SECONDARY, ONE_LINE])
	const note = text(track.note, [
		options.font,
		DIGITS,
		// A narrow column wraps its figure under the word `peak`, which a no-break space keeps whole; a full-width line has room for it on one line.
		options.stacked ? Modifier.cases.lineLimit.make({limit: 2}) : ONE_LINE,
		Predicate.isUndefined(track.tone)
			? SECONDARY
			: Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme][track.tone]})
	])
	if (options.stacked) {
		return system.Column<never>().prop('alignment', 'leading').prop('spacing', 0).children(label, note)
	}
	return system.Stack<never>().prop('spacing', 6).children(label, system.Spacer<never>().prop('minLength', 0), note)
}

// A resource's line over the span, its peak dotted in its state's ink once it needs a look.
export function trackLine(theme: Theme, track: Track, height: number) {
	const palette = iphonePalettes[theme.scheme]
	return TrendTrack<never>({
		color: trackInk(theme, track.metric),
		peak: Option.getOrUndefined(
			Option.flatMap(track.peak, found =>
				Option.map(Option.fromUndefinedOr(track.tone), tone => ({...found, color: palette[tone]}))
			)
		),
		points: track.points,
		slots: SLOTS
	}).prop('modifiers', [
		Modifier.cases.frame.make({height: Option.some(height)}),
		Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})
	])
}

// The span's CPU and RAM, Disk for the machine, and a service's restarts, stacked in one card on one time axis, so a spike reads straight down to the restart that caused it. Until the span is read the same tracks stand empty and redacted, so nothing moves when it lands.
export function resourceBands(
	theme: Theme,
	machine: Machine,
	board: Board,
	id: Option.Option<AppId>,
	options: {
		readonly pending: boolean
		readonly restarts: Option.Option<{readonly at: readonly DateTime.Utc[]; readonly pending: boolean}>
	}
) {
	const palette = iphonePalettes[theme.scheme]
	const tracks = Array.map(capacityBands(board, machine, id), band =>
		trackOf(band, {note: 'reading', service: Option.isSome(id)})
	)
	const restarts = Option.map(options.restarts, found => restartTrack(board, found))
	return system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 14)
		.prop('modifiers', [
			NO_SEPARATOR,
			Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)}),
			...(options.pending ? [Modifier.cases.redacted.make({reasons: ['placeholder']})] : [])
		])
		.children(
			historyTicks(capacityAxis(board)).key('axis'),
			...Array.map(tracks, track =>
				system
					.Column<never>()
					.key(track.metric)
					.prop('alignment', 'leading')
					.prop('spacing', 6)
					.prop('modifiers', [
						Modifier.cases.accessibilityElement.make({children: 'ignore'}),
						Modifier.cases.accessibilityLabel.make({
							label: options.pending ? `${track.label}, ${READING}` : track.summary
						})
					])
					.children(trackHeader(theme, track, {font: FOOTNOTE, stacked: false}), trackLine(theme, track, 44))
			),
			Option.getOrUndefined(
				Option.map(restarts, track =>
					system
						.Column<never>()
						.key('restarts')
						.prop('alignment', 'leading')
						.prop('spacing', 6)
						.prop('modifiers', [
							Modifier.cases.accessibilityElement.make({children: 'ignore'}),
							Modifier.cases.accessibilityLabel.make({label: track.summary})
						])
						.children(
							trackHeader(theme, track, {font: FOOTNOTE, stacked: false}),
							TrendTrack<never>({
								color: palette.ink2,
								events: {
									at: track.at,
									color: Predicate.isUndefined(track.tone) ? palette.ink2 : palette[track.tone],
									from: track.from,
									to: track.to
								},
								slots: SLOTS
							}).prop('modifiers', [
								Modifier.cases.frame.make({height: Option.some(12)}),
								Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})
							])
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

// On the home a row says its state word first in its line, never in a chip, and trails the figure it is ranked by, each in its state's ink where it needs a look.
export type HomeRowOptions = {
	readonly subtitle?: Option.Option<string> | undefined
	readonly subtitleColor?: string | undefined
	readonly value: string
	readonly valueColor?: string | undefined
}

// A service, job or listener: a tap opens its detail, a preview opens its site. Its line describes it in words: how long it has run, or its restarts or why it stopped, then its CPU and memory. A chip appears only when it needs a look. A service with processes opens them with its own disclosure.
export function appRow(
	screen: DeployScreen,
	theme: Theme,
	app: App,
	usage: Option.Option<string>,
	homeRow: Option.Option<HomeRowOptions> = Option.none()
) {
	// A preview among the apps says it is one in place of a state that needs no look, such as Running.
	const preview = app.page === 'previews'
	const chip: Option.Option<Chip> = pipe(
		chipOf(app),
		Option.filter(found => !preview || found.state !== 'muted'),
		Option.orElse(() => Option.liftPredicate({label: PREVIEW, state: 'muted' as const}, () => preview)),
		Option.filter(() => Option.isNone(homeRow))
	)
	const subtitle = Option.getOrUndefined(
		Option.match(homeRow, {onNone: () => appLine(app, usage), onSome: found => found.subtitle ?? stateLine(app)})
	)
	const proc = Option.liftPredicate(
		subtree(screen.processBoard, app.item, screen),
		// The heat list keeps its figure trailing on every name: a row's processes open in its detail instead.
		() => app.page === 'apps' && app.item.kind !== 'port' && Option.isNone(homeRow)
	)
	const cover = workloadCover(app.title, app.item)
	const options = {
		// The home's figure is its action: it stays trailing however long the line under the name runs.
		action: Option.match(homeRow, {
			onNone: () =>
				trailing(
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
			onSome: found =>
				text(found.value, [
					MONO_VALUE,
					Predicate.isUndefined(found.valueColor)
						? SECONDARY
						: Modifier.cases.foregroundStyle.make({style: found.valueColor}),
					Modifier.cases.lineLimit.make({limit: 1})
				])
		}),
		chip: Option.getOrUndefined(chip),
		id: app.id,
		mark: LogoTile<never>(system, {
			...(Predicate.isNotUndefined(cover.mark) && {pale: cover.mark.pale, source: cover.mark.source}),
			scheme: theme.scheme,
			symbol: cover.symbol
		}),
		name: app.title,
		// Services sharing a long prefix differ at their end.
		nameMiddle: true,
		subtitle,
		subtitleColor: Option.getOrUndefined(Option.flatMapNullishOr(homeRow, Struct.get('subtitleColor'))),
		// The home's line says a state in words, as the web's does; elsewhere it holds figures.
		subtitleMono: Option.isNone(homeRow),
		// A job waiting for its next run says when.
		value: Option.isNone(homeRow) && app.job && app.status.tone === 'scheduled' ? app.trailing : undefined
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
	if (Array.isReadonlyArrayEmpty(screen.list) && Array.isReadonlyArrayEmpty(screen.previews)) {
		return unavailable<never>(system, {symbol: sectionOf(SECTIONS, screen.page).symbol, title: screen.emptyLabel})
	}
	const pending = screen.history === 'pending'
	const workloads = Array.flatMap(screen.workloads, found =>
		appRow(screen, theme, found.app, Option.some(usageOf(found, {named: true, pending})))
	)
	return list<never>(system, {
		key: screen.page,
		rows: section<never>(system, 'workloads', '', [
			...workloads,
			...Array.flatMap(screen.simple, app => appRow(screen, theme, app, Option.none())),
			...Array.flatMap(screen.previews, app => appRow(screen, theme, app, Option.none()))
		]),
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
