import {Array, Boolean, Function, Number, Option, String, pipe} from 'effect'

import {ItemId} from '#inventory/contract.ts'
import type {Snapshot} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {ownerNames} from '#inventory/shared.ts'
import type {MachineHistory} from '#metrics/contract.ts'
import {cpuPercentOf, diskReadings, gibOf, machineReadings, workloadUsage} from '#metrics/screen.ts'

export const MACHINE = ItemId.make('machine')

export function machineHost(snapshot: Snapshot) {
	return pipe(
		snapshot.items,
		Array.findFirst(item => Option.contains(item.self, true)),
		Option.flatMap(item => item.hostname)
	)
}

function machineName(snapshot: Snapshot) {
	return Option.match(machineHost(snapshot), {
		onNone: Function.constant('Machine'),
		onSome: hostname => Array.headNonEmpty(String.split(hostname, '.'))
	})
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
		memory: Option.match(Option.fromUndefinedOr(latest), {
			onNone: Function.constant('—'),
			onSome: sample => `${gibOf(sample.memoryUsed)} / ${gibOf(sample.memoryTotal)} GiB`
		}),
		name: machineName(snapshot),
		readings,
		usage: workloadUsage(history),
		workloadNames: ownerNames(snapshot)
	}
}

export function loadAverages(history?: MachineHistory) {
	if (Array.isReadonlyArrayEmpty(history?.load ?? [])) return undefined
	return pipe(
		history?.load ?? [],
		Array.map(value => value.toFixed(2)),
		Array.join(' / ')
	)
}
