import {Array, Boolean, DateTime, Function, MutableHashMap, Option, Record, String, pipe} from 'effect'

import {axisPosition} from '@deslop/components/chart'
import type {Reading} from '@deslop/components/chart'
import {clockOf} from '@deslop/runtime/shared/format'

import {processTree} from './shared.ts'
import type {ProcessNode} from './shared.ts'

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

function rowOf(role: Role, key: string, depth: number, readings?: readonly Reading[], line = '') {
	return {
		cpu: Option.match(role.cpu, {onNone: Function.constant('—'), onSome: cpuPercentOf}),
		depth,
		key,
		label: pipe([role.label.name, role.label.detail], Array.filter(String.isNonEmpty), Array.join(' ')),
		line,
		memory: memoryOf(role.memory),
		readings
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
