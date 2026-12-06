import {
	Array,
	Boolean,
	DateTime,
	Function,
	HashSet,
	MutableHashMap,
	Number,
	Option,
	Order,
	Record,
	String,
	pipe
} from 'effect'

import {axisPosition, restartPositions} from '@deslop/components/chart'
import type {Reading} from '@deslop/components/chart'
import type {Absent, Selection} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {clockOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {processTree} from './shared.ts'
import type {ProcessNode} from './shared.ts'

import {artwork} from '#inventory/artwork.gen.ts'
import type {InventoryItem, ProcessLabel} from '#inventory/contract.ts'
import type {AppHour} from '#metrics/contract.ts'
import {memoryOf, cpuPercentOf} from '#metrics/screen.ts'
import {processKey, processTrackUsage} from '#metrics/shared.ts'

type Samples = AppHour['processes'][number]['samples']

const traces = new WeakMap<Samples, readonly Reading[]>()

function processReadingsOf(samples: Samples) {
	const cached = traces.get(samples)
	if (cached !== undefined) return cached
	const readings = Array.map(samples, (sample, index) => {
		const at = DateTime.toEpochMillis(sample.time)
		const since = pipe(
			samples,
			Array.get(index - 1),
			Option.match({onNone: () => at - 5000, onSome: previous => DateTime.toEpochMillis(previous.time)})
		)
		return {
			from: DateTime.makeUnsafe(
				Boolean.match(at - since <= 8000, {onFalse: () => at - 5000, onTrue: Function.constant(since)})
			),
			time: sample.time,
			value: sample.cpu
		}
	})
	traces.set(samples, readings)
	return readings
}

type Role = {readonly cpu: Option.Option<number>; readonly label: ProcessLabel; readonly memory: number}

const executableArtwork: Readonly<Record<string, string>> = {
	bun: artwork.bun,
	'bun.native': artwork.bun,
	cloudflared: artwork.cloudflare,
	docker: artwork.docker,
	dockerd: artwork.docker,
	esbuild: artwork.esbuild,
	node: artwork.nodejs,
	nodejs: artwork.nodejs,
	postgres: artwork.postgresql,
	postmaster: artwork.postgresql,
	redis: artwork.redis,
	'redis-server': artwork.redis,
	t3code: artwork.t3Light,
	turbo: artwork.turborepoIconDark,
	vite: artwork.vite
}

function processMarkOf(executable: string) {
	if (executable === 'Process' || String.isEmpty(executable)) return undefined
	const source = Option.getOrUndefined(Record.get(executableArtwork, executable))
	return {
		artwork: source,
		pale: source === artwork.nodejs || source === artwork.t3Light || source === artwork.turborepoIconDark
	}
}

function labelOf(label: ProcessLabel) {
	return pipe([label.name, label.detail], Array.filter(String.isNonEmpty), Array.join(' '))
}

function rowOf(role: Role, key: string, depth: number, readings?: readonly Reading[], line = '') {
	return {
		cpu: Option.match(role.cpu, {onNone: Function.constant('—'), onSome: cpuPercentOf}),
		depth,
		key,
		label: labelOf(role.label),
		line,
		mark: processMarkOf(role.label.name),
		memory: memoryOf(role.memory),
		readings,
		track: processKey(role.label)
	}
}

// What a process's last-hour trend says: that it has readings in the hour, or why it has none, with the app's restarts counted.
export function trendOf(now: DateTime.Utc, history?: AppHour, readings?: readonly Reading[]) {
	const restarts = history?.restarts ?? []
	const count = restartPositions(restarts, now).length
	const marks = {0: '', 1: ' · 1 service restart'}[count] ?? ` · ${count} service restarts`
	const measured = Array.some(
		readings ?? [],
		reading =>
			Option.isSome(reading.value) && axisPosition(reading.time, now) > 0 && DateTime.isLessThan(reading.from, now)
	)
	return {
		label: pipe(
			[
				{if: readings === undefined, text: 'History grouped by executable'},
				{if: measured, text: `CPU history · Last hour${marks}`},
				{if: history === undefined || Option.isSome(history.processError), text: `CPU history unavailable${marks}`}
			],
			Array.findFirst(case_ => case_.if),
			Option.match({onNone: () => `No CPU readings in the last hour${marks}`, onSome: found => found.text})
		),
		restarts: Boolean.match(readings === undefined, {
			onFalse: Function.constant(restarts),
			onTrue: Array.empty<DateTime.Utc>
		})
	}
}

export function processRows(item: InventoryItem, now: DateTime.Utc, history?: AppHour) {
	const live = Option.getOrElse(item.processes, Array.empty)
	const current = processTrackUsage(live)
	const groups = Array.groupBy(live, row => processKey(row.label))
	const past = Record.fromIterableBy(history?.processes ?? [], track => track.key)
	const instance = MutableHashMap.empty<string, number>()

	function visit(nodes: readonly ProcessNode[], depth: number): readonly ReturnType<typeof rowOf>[] {
		return Array.flatMap(nodes, node => {
			const key = processKey(node.label)
			const index = pipe(instance, MutableHashMap.get(key), Option.getOrElse(Function.constant(0)))
			MutableHashMap.set(instance, key, index + 1)
			return [
				rowOf(
					node,
					`live:${key}:${index}`,
					depth,
					Boolean.match(groups[key]?.length === 1 && Array.isReadonlyArrayEmpty(past[key]?.samples ?? []), {
						onFalse: Function.constUndefined,
						onTrue: Array.empty<Reading>
					})
				),
				...visit(node.children, depth + 1)
			]
		})
	}

	return [
		...visit(processTree(live, {live: true}), 0),
		// The samples describe every instance that ran then, even when only one is still live.
		...Array.flatMap(current, role => {
			const count = groups[role.key]?.length ?? 0
			const trace = pipe(
				past,
				Record.get(role.key),
				Option.match({onNone: Array.empty<Reading>, onSome: track => processReadingsOf(track.samples)})
			)
			if (count <= 1 && Array.isReadonlyArrayEmpty(trace)) return []
			return [
				rowOf(
					role,
					role.key,
					0,
					trace,
					Boolean.match(count > 1, {
						onFalse: Function.constant('All instances over time'),
						onTrue: () => `All ${count} live instances`
					})
				)
			]
		}),
		...Array.flatMap(history?.processes ?? [], track => {
			if (Record.has(groups, track.key)) return []
			return pipe(
				track.samples,
				Array.findLast(sample => {
					const at = axisPosition(sample.time, now)
					return at >= 0 && at <= 100
				}),
				Option.map(sample =>
					rowOf(
						{...sample, label: track.label},
						track.key,
						0,
						processReadingsOf(track.samples),
						`Last measured at ${clockOf(sample.time)}`
					)
				),
				Option.toArray
			)
		})
	]
}

type TimedUsage = Usage & {readonly at: number; readonly key: string}
type Usage = {readonly cpu: Option.Option<number>; readonly memory: number}
type Measure = (usage: Usage) => Option.Option<number>
type Frame = {readonly at: number; readonly from: number; readonly roles: Readonly<Record<string, Usage>>}
type Span = {readonly at: number; readonly from: number; readonly values: readonly number[]}
export type ProcessMeter = {
	readonly depth: number
	readonly label: string
	readonly mark: ReturnType<typeof processMarkOf>
	readonly track: string
}
// What the charts plot: the service's last hour, or only the process picked in its tree.
export type PlotOptions = {readonly focus?: string | Absent; readonly history?: AppHour; readonly now: DateTime.Utc}
export type ProcessHistoryOptions = PlotOptions & {
	readonly app: string
	readonly range: TimeFrame
	readonly rows: readonly ProcessMeter[]
	// Picks a process in the tree; picked again, the charts return to the whole service.
	readonly select: Selection['select']
}

// Each frame's named roles, and the rest summed when the others are shown too.
function stacks(frames: readonly Frame[], roles: readonly string[], others: boolean, measure: Measure) {
	const named = HashSet.fromIterable(roles)
	return Array.flatMap(frames, frame => {
		const values = Array.map(roles, role => pipe(frame.roles, Record.get(role), Option.flatMap(measure)))
		const rest = pipe(
			frame.roles,
			Record.toEntries,
			Array.filter(entry => others && !HashSet.has(named, entry[0])),
			Array.map(entry => measure(entry[1])),
			Array.getSomes
		)
		if (Array.isArrayEmpty(rest) && Array.every(values, Option.isNone)) return []
		return [
			{
				at: frame.at,
				from: frame.from,
				values: [...Array.map(values, value => Option.getOrElse(value, Function.constant(0))), Number.sumAll(rest)]
			}
		] satisfies readonly Span[]
	})
}

function limits(spans: readonly Span[]) {
	return Array.reduce(spans, 1, (peak, span) => Number.max(peak, Number.sumAll(span.values)))
}

export function processPlot(options: PlotOptions) {
	// Process and restart history stay at one rolling hour, whatever range the page picked.
	const end = DateTime.toEpochMillis(DateTime.max(options.now, options.history?.time ?? options.now))
	const start = end - 3_600_000
	const tracks = options.history?.processes ?? []
	const entries = pipe(
		tracks,
		Array.flatMap(track =>
			Array.map(track.samples, sample => ({...sample, at: DateTime.toEpochMillis(sample.time), key: track.key}))
		),
		Array.filter(point => point.at > start && point.at <= end),
		Array.groupBy(point => String.String(point.at)),
		Record.values,
		Array.sort(Order.mapInput(Order.Number, (points: Array.NonEmptyReadonlyArray<TimedUsage>) => points[0].at))
	)
	const frames = Array.map(entries, (points, index) => {
		const at = points[0].at
		const previous = entries[index - 1]?.[0].at ?? start
		return {
			at,
			from: Number.max(start, Boolean.match(at - previous <= 8000, {onFalse: () => at - 5000, onTrue: () => previous})),
			roles: Record.fromIterableBy(points, point => point.key)
		} satisfies Frame
	})
	// A picked process is charted alone; the whole service, as its three heaviest processes and the rest.
	const focus = Option.fromUndefinedOr(options.focus)
	const named = Option.match(focus, {
		onNone: () =>
			pipe(
				tracks,
				Array.sort(
					Order.mapInput(Order.flip(Order.Number), (track: AppHour['processes'][number]) =>
						Array.reduce(track.samples, 0, (peak, sample) => Number.max(peak, sample.memory))
					)
				),
				Array.take(3)
			),
		onSome: key => Array.filter(tracks, track => track.key === key)
	})
	const roles = Array.map(named, track => track.key)
	const others = Option.isNone(focus)
	const memory = stacks(frames, roles, others, usage => Option.some(usage.memory))
	const cpu = stacks(frames, roles, others, usage => usage.cpu)
	return {
		columns: [
			{label: 'Memory', max: limits(memory), spans: memory, symbol: 'memorychip' as const},
			{label: 'CPU', max: limits(cpu), spans: cpu, symbol: 'cpu' as const}
		],
		end,
		focus,
		frames,
		legend: [
			...Array.map(named, track => track.label.name),
			...Boolean.match(others && tracks.length > named.length, {onFalse: Array.empty<string>, onTrue: () => ['Other']})
		],
		restarts: Array.map(options.history?.restarts ?? [], DateTime.toEpochMillis),
		start,
		// The charts' caption: the picked process's name, else the whole service's readings.
		title: pipe(
			focus,
			Option.flatMap(() => Array.head(named)),
			Option.match({onNone: Function.constant('Process readings'), onSome: track => labelOf(track.label)})
		)
	}
}

export type ProcessPlot = ReturnType<typeof processPlot>

export function processReadout(plot: ProcessPlot, fraction?: number) {
	const at = Boolean.match(fraction === undefined, {
		onFalse: () => plot.start + (plot.end - plot.start) * Number.clamp(fraction ?? 0, {maximum: 1, minimum: 0}),
		onTrue: () => pipe(plot.frames, Array.last, Option.match({onNone: () => plot.end, onSome: frame => frame.at}))
	})
	const frame = Array.findFirst(plot.frames, row => row.from < at && at <= row.at)
	// The charts' readings: the picked process's, else the whole service's.
	const totals = pipe(
		frame,
		Option.map(value =>
			Option.match(plot.focus, {
				onNone: () => Record.values(value.roles),
				onSome: key => Option.toArray(Record.get(value.roles, key))
			})
		),
		Option.getOrElse(Array.empty<Usage>)
	)
	const cpu = Array.getSomes(Array.map(totals, usage => usage.cpu))
	const values = [
		Option.match(frame, {
			onNone: Function.constant('—'),
			onSome: () => memoryOf(Number.sumAll(Array.map(totals, usage => usage.memory)))
		}),
		Boolean.match(Array.isReadonlyArrayEmpty(cpu), {
			onFalse: () => cpuPercentOf(Number.sumAll(cpu)),
			onTrue: Function.constant('—')
		})
	]
	return {
		at,
		fraction: (at - plot.start) / (plot.end - plot.start),
		roles: Option.map(frame, value => value.roles),
		values
	}
}

export function meterValues(
	read: ReturnType<typeof processReadout>,
	key: string,
	maximum: {readonly cpu: number; readonly memory: number}
) {
	const usage = Option.flatMap(read.roles, Record.get(key))
	return {
		cpu: pipe(
			usage,
			Option.flatMap(value => value.cpu),
			Option.match({
				onNone: () => ({amount: 0, text: '—'}),
				onSome: value => ({amount: Number.min(100, (value * 100) / maximum.cpu), text: cpuPercentOf(value)})
			})
		),
		memory: Option.match(usage, {
			onNone: () => ({amount: 0, text: '—'}),
			onSome: value => ({amount: Number.min(100, (value.memory * 100) / maximum.memory), text: memoryOf(value.memory)})
		})
	}
}

export function stackGeometry(column: ProcessPlot['columns'][number], plot: ProcessPlot) {
	return Array.flatMap(column.spans, span => {
		const duration = plot.end - plot.start
		const left = Number.clamp(((span.from - plot.start) * 100) / duration, {maximum: 100, minimum: 0})
		const right = Number.clamp(((span.at - plot.start) * 100) / duration, {maximum: 100, minimum: 0})
		if (right <= left) return []
		return [{left, right, values: Array.map(span.values, value => (value * 100) / column.max)}]
	})
}
export function bands(layer: number) {
	return [colors.accent.deploy, colors.accent.scope, colors.outline][layer] ?? colors.quiet
}

export function processClock() {
	const clock = new Intl.DateTimeFormat(undefined, {hour: '2-digit', hourCycle: 'h23', minute: '2-digit'})
	return {axis: (at: number) => clock.format(at), cursor: (at: number) => clock.format(at)}
}
