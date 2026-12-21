import type {DateTime} from 'effect'
import {Array, Function, Number, Option, Predicate} from 'effect'

import {SLOTS} from '@deslop/components/board'
import {STATUS, READING, percentOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {historyTicks} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {ChipState} from '@deslop/components/native/pane'
import {disclosure, fact, statusChip} from '@deslop/components/native/pane'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {TrendTrack} from '@deslop/components/native/trend'
import {iphonePalettes, resourceInks} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import type {Track, TimelineMetric, Series, Alarm, subtree} from './screen.ts'
import {capacityAxis, capacityBands, latestOf, restartTrack, trackOf} from './screen.ts'

import type {AppId} from '#inventory/contract.ts'
import {processMark} from '#inventory/screen.ts'
import type {Board} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

export type Machine = Option.Option.Value<DeployScreen['machine']>

// A row's figures: the newest CPU and RAM, such as the inventory's own reading while the hour loads, or that the hour is still being read when nothing is read yet, so the line holds its place either way.
function usageOf(series: {readonly cpu: Series; readonly memory: Series}, options: {readonly pending: boolean}) {
	const cpu = latestOf(series.cpu)
	const memory = latestOf(series.memory)
	if (options.pending && Option.isNone(cpu) && Option.isNone(memory)) return READING
	return `${Option.match(cpu, {onNone: Function.constant('—'), onSome: percentOf})} · ${Option.match(memory, {onNone: Function.constant('—'), onSome: bytesLabel})}`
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
		action: Option.getOrUndefined(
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
		),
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
