import {Array, Boolean, DateTime, Duration, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {HEADROOM, SLOTS, bars} from '@deslop/components/board'
import type {BarPart} from '@deslop/components/board'
import {timeFrameDuration} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {AppId, ItemId} from '#inventory/contract.ts'
import type {Snapshot} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {itemOwner, ownerNames, workloadName} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import type {AppSample, MachineHistory, Sample} from '#metrics/contract.ts'
import {cpuPercentOf, diskReadings, gibOf, machineReadings, workloadUsage} from '#metrics/screen.ts'

const GIB = 1024 ** 3
// A service stays on the board when, in the range, it used this much CPU (of the machine) or memory (GiB) at some moment.
const BUSY_CPU = 4
const BUSY_MEMORY = 1

export const MACHINE = ItemId.make('machine')

export function machineHost(snapshot: Snapshot) {
	return pipe(
		snapshot.items,
		Array.findFirst(item => Option.contains(item.self, true)),
		Option.flatMap(item => item.hostname)
	)
}

export function memoryLabel(gib: number) {
	if (gib >= 10) return `${gib.toFixed(0)} GB`
	if (gib >= 1) return `${gib.toFixed(1)} GB`
	return `${(gib * 1024).toFixed(0)} MB`
}

// What a total of storage reads as, in TB from a terabyte up.
export function storageLabel(gib: number) {
	if (gib >= 1024) return `${(gib / 1024).toFixed(2)} TB`
	return memoryLabel(gib)
}

export function machineDetail(snapshot: Snapshot, history?: MachineHistory) {
	const latest = Option.getOrUndefined(Array.last(history?.samples ?? []))
	const readings = machineReadings(history)
	const disks = history?.disks ?? []
	const used = Number.sumAll(Array.map(disks, disk => disk.used))
	const total = Number.sumAll(Array.map(disks, disk => disk.total))

	return {
		cpu: shown(Option.fromUndefinedOr(history?.latestCpu), cpuPercentOf),
		disk: Boolean.match(total > 0, {
			onFalse: Function.constant('—'),
			onTrue: () => `${gibOf(used)} / ${gibOf(total)} GiB`
		}),
		diskReadings: diskReadings(total, history),
		history,
		memory: Option.match(Option.fromUndefinedOr(latest), {
			onNone: Function.constant('—'),
			onSome: sample => `${gibOf(sample.memoryUsed)} / ${gibOf(sample.memoryTotal)} GiB`
		}),
		name: Option.match(machineHost(snapshot), {
			onNone: Function.constant('Machine'),
			onSome: hostname => Array.headNonEmpty(String.split(hostname, '.'))
		}),
		readings,
		usage: workloadUsage(history),
		// What the hard header shows now, in the units the board's figures use.
		usedDisk: Boolean.match(total > 0, {onFalse: Function.constant('—'), onTrue: () => storageLabel(used / GIB)}),
		usedMemory: Option.match(Option.fromUndefinedOr(latest), {
			onNone: Function.constant('—'),
			onSome: sample => memoryLabel(sample.memoryUsed / GIB)
		}),
		workloadNames: ownerNames(snapshot)
	}
}

// A row of Details: a name, its value and, under the name, what the value covers.
export type Fact = {label: string; line?: string; value: string}

export type MachineHistoryOptions = {history: MachineHistory; name: string; range: TimeFrame}

// The load averages as a fact, its windows on the line under the name so a narrow row keeps both.
export function load(label: string, value?: string): readonly Fact[] {
	if (value === undefined) return []
	return [{label, line: '1m / 5m / 15m', value}]
}

export function loadAverages(history?: MachineHistory) {
	if (Array.isReadonlyArrayEmpty(history?.load ?? [])) return undefined
	return pipe(
		history?.load ?? [],
		Array.map(value => value.toFixed(2)),
		Array.join(' / ')
	)
}

// `cpuRead` is whether the CPU was measured in the moment: when not, the 0 stands for unknown.
export type Use = {readonly cpu: number; readonly cpuRead: boolean; readonly memory: number}

// One slot's readings; `cpu` and `memory` are the machine's, the apps' are each service's, memory in GiB.
export type Moment = {
	readonly apps: Readonly<Record<AppId, Use>>
	// Whether the services were read in the moment: when not, their use is unknown, not none.
	readonly appsRead: boolean
	readonly cpu: Option.Option<number>
	readonly memory: Option.Option<number>
	readonly memoryFill: number
	readonly storageFill: Option.Option<number>
}

export type Board = {
	readonly end: number
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	readonly length: number
	readonly memoryPeak: number
	readonly moments: readonly Option.Option<Moment>[]
	// The index of the machine's busiest moment.
	readonly peak: number
	readonly services: readonly AppId[]
}

function fill(used: number, total: number) {
	if (total <= 0) return 0
	return Number.clamp(used / total, {maximum: 1, minimum: 0})
}

function slotNumber(slot: number, time: number) {
	return Math.ceil(time / slot)
}

// The history's slots as the board's 60, and which services were busy in them.
export function boardOf(history: MachineHistory, range: TimeFrame) {
	const slot = Duration.toMillis(timeFrameDuration(range)) / SLOTS
	const first = slotNumber(slot, DateTime.toEpochMillis(history.time)) - (SLOTS - 1)
	const storageTotal = Number.sumAll(Array.map(history.disks, disk => disk.total))
	const samples = Array.map(history.samples, (sample: Sample) => ({
		index: Number.clamp(slotNumber(slot, DateTime.toEpochMillis(sample.time)) - first, {
			maximum: SLOTS - 1,
			minimum: 0
		}),
		moment: {
			apps: pipe(
				sample.apps,
				Option.filter(() => Duration.isPositive(sample.appsCoverage)),
				Option.getOrElse(Array.empty<AppSample>),
				Array.map(
					app =>
						[
							app.id,
							{
								cpu: Option.getOrElse(app.cpu, Function.constant(0)),
								cpuRead: Option.isSome(app.cpu),
								memory: app.memory / GIB
							}
						] as const
				),
				Record.fromEntries
			),
			appsRead: Duration.isPositive(sample.appsCoverage),
			cpu: Option.filter(sample.cpu, () => Duration.isPositive(sample.cpuCoverage)),
			memory: Option.liftPredicate(
				sample.memoryUsed / GIB,
				() => Duration.isPositive(sample.memoryCoverage) && sample.memoryTotal > 0
			),
			memoryFill: fill(sample.memoryUsed, sample.memoryTotal),
			storageFill: pipe(
				sample.storageUsed,
				Option.filter(() => storageTotal > 0),
				Option.map(used => fill(used, storageTotal))
			)
		} satisfies Moment
	}))
	const moments = Array.makeBy(SLOTS, index =>
		pipe(
			samples,
			Array.findLast(sample => sample.index === index),
			Option.map(sample => sample.moment)
		)
	)
	const known = Array.getSomes(moments)
	const peaks = pipe(
		known,
		Array.flatMap(moment => Record.toEntries(moment.apps)),
		Array.groupBy(entry => entry[0]),
		Record.map(entries => ({
			cpu: Array.reduce(entries, 0, (peak, entry) => Number.max(peak, entry[1].cpu)),
			memory: Array.reduce(entries, 0, (peak, entry) => Number.max(peak, entry[1].memory))
		}))
	)
	// Labels name each slot's start, as Scope's do, so the newest never lies ahead of now.
	return {
		end: (first + SLOTS - 2) * slot,
		first,
		length: (SLOTS - 1) * slot,
		memoryPeak: Array.reduce(known, 0, (peak, moment) =>
			Number.max(peak, Option.getOrElse(moment.memory, Function.constant(0)))
		),
		moments,
		peak: pipe(
			moments,
			Array.map((moment, index) => ({
				cpu: pipe(
					moment,
					Option.flatMap(found => found.cpu),
					Option.getOrElse(Function.constant(-1))
				),
				index
			})),
			Array.reduce({cpu: -1, index: SLOTS - 1}, (best, next) =>
				Boolean.match(next.cpu > best.cpu, {onFalse: Function.constant(best), onTrue: Function.constant(next)})
			),
			point => point.index
		),
		services: pipe(
			Record.toEntries(peaks),
			Array.filter(entry => entry[1].cpu >= BUSY_CPU || entry[1].memory >= BUSY_MEMORY),
			Array.map(entry => AppId.make(entry[0])),
			Array.sort(Order.String)
		)
	}
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < SLOTS)
}

// What a service uses in a moment; none when the moment wasn't read.
function useOf(moment: Option.Option<Moment>, id: AppId) {
	return pipe(
		moment,
		Option.flatMapNullishOr(found => found.apps[id]),
		Option.getOrElse(() => ({cpu: 0, cpuRead: false, memory: 0}))
	)
}

// What each busy service uses at the index, the ones using most first.
export function servicesAt(board: Board, index: number) {
	const moment = Option.flatten(Option.fromUndefinedOr(board.moments[index]))
	return pipe(
		board.services,
		Array.map(id => {
			const read = Option.exists(moment, found => found.appsRead)
			const use = useOf(moment, id)
			return {id, read, ...use, cpuRead: read && use.cpuRead}
		}),
		Array.sort(Order.mapInput(Order.flip(Order.Number), (use: Use) => use.cpu + use.memory * 2))
	)
}

export function cpuLabel(percent: number) {
	if (percent >= 1) return `${Number.round(percent, 0)}%`
	if (percent >= 0.1) return `${percent.toFixed(1)}%`
	return '0%'
}

// A total's named parts, scaled down if they claim more than the total, and the rest unnamed.
function stacked(total: number, named: readonly BarPart[], rest: string) {
	const claimed = Number.sumAll(Array.map(named, part => part.value))
	const fit = Boolean.match(claimed > total, {onFalse: Function.constant(1), onTrue: () => total / claimed})
	return [
		...Array.map(named, part => ({color: part.color, value: part.value * fit})),
		{color: rest, value: Number.max(0, total - claimed * fit)}
	]
}

// The bars of the machine's chart, CPU up and memory down with each service in its colour and the rest in `rest`, and of each busy service's, all on one scale per half.
export function barsOf(board: Board, colorOf: (id: AppId) => string, rest: string) {
	const cpuPeak = Array.reduce(board.moments, 1, (peak, moment) =>
		Number.max(
			peak,
			pipe(
				moment,
				Option.flatMap(found => found.cpu),
				Option.getOrElse(Function.constant(0))
			)
		)
	)
	const memoryScale = Number.max(1, board.memoryPeak * HEADROOM)
	const cpuMax = Array.reduce(board.moments, 1e-6, (peak, moment) =>
		Array.reduce(board.services, peak, (most, id) => Number.max(most, useOf(moment, id).cpu))
	)
	const memoryMax = Array.reduce(board.moments, 1e-6, (peak, moment) =>
		Array.reduce(board.services, peak, (most, id) => Number.max(most, useOf(moment, id).memory))
	)
	function named(read: (use: Use) => number, moment: Option.Option<Moment>) {
		return Array.map(board.services, id => ({color: colorOf(id), value: read(useOf(moment, id))}))
	}
	return {
		machine: {
			down: Array.flatMap(board.moments, (moment, at) =>
				pipe(
					moment,
					Option.flatMap(found => found.memory),
					Option.match({
						onNone: Array.empty<ReturnType<typeof bars>[number]>,
						onSome: memory =>
							bars(
								at,
								stacked(
									memory,
									named(use => use.memory, moment),
									rest
								),
								memoryScale,
								memory / board.memoryPeak
							)
					})
				)
			),
			memoryScale,
			up: Array.flatMap(board.moments, (moment, at) =>
				pipe(
					moment,
					Option.flatMap(found => found.cpu),
					Option.match({
						onNone: Array.empty<ReturnType<typeof bars>[number]>,
						onSome: cpu =>
							bars(
								at,
								stacked(
									cpu,
									named(use => use.cpu, moment),
									rest
								),
								100,
								cpu / cpuPeak
							)
					})
				)
			)
		},
		rows: Record.fromIterableWith(board.services, id => [
			id,
			{
				down: Array.flatMap(board.moments, (moment, at) => {
					const memory = useOf(moment, id).memory
					return bars(at, [{color: colorOf(id), value: memory}], memoryMax, memory / memoryMax)
				}),
				up: Array.flatMap(board.moments, (moment, at) => {
					const cpu = useOf(moment, id).cpu
					return bars(at, [{color: colorOf(id), value: cpu}], cpuMax, cpu / cpuMax)
				})
			}
		])
	}
}

// The order the services take their colours in: those the inventory names first, the same on every host and range, then the ones only a range's history holds.
export function colorOrder(labels: Readonly<Record<string, string>>, board: Board) {
	const named = Array.sort(Record.keys(labels), Order.String)
	const unnamed = pipe(board.services, Array.difference(named), Array.sort(Order.String))
	return [...named, ...unnamed]
}

// A busy service's inventory item, if it still has one, and the name it goes by.
export function serviceOf(rows: readonly Row[], labels: Readonly<Record<string, string>>, id: AppId) {
	const item = pipe(
		rows,
		Array.findFirst(row => itemOwner(row.item) === id),
		Option.map(row => row.item)
	)
	return {
		item,
		name: Option.match(Option.fromUndefinedOr(labels[id]), {
			onNone: () => Option.match(item, {onNone: Function.constant<string>(id), onSome: workloadName}),
			onSome: Function.identity
		})
	}
}
