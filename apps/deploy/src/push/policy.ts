import {Array, Boolean, DateTime, Function, Option, pipe} from 'effect'

import type {Snapshot} from '#inventory/contract.ts'
import {workloadName} from '#inventory/shared.ts'

// Failed is systemd's unexpected exit. A requested stop becomes inactive, and a recovering service is activating or running.
export function persistentStops(snapshot: Snapshot) {
	return Array.flatMap(snapshot.items, item => {
		if (item.kind !== 'service' || item.running || item.health !== 'error' || Option.contains(item.scheduled, true)) {
			return []
		}
		const source = Option.match(item.scope, {
			onNone: Function.constant(''),
			onSome: scope =>
				Boolean.match(scope === 'system', {
					onFalse: Function.constant('User services'),
					onTrue: Function.constant('System services')
				})
		})
		if (!Array.some(snapshot.sources, row => row.name === source && Option.isNone(row.error))) return []
		const at = pipe(
			item.failure,
			Option.flatMap(failure => failure.at),
			Option.getOrUndefined
		)
		if (at === undefined || pipe(at, DateTime.add({minutes: 5}), DateTime.isGreaterThan(snapshot.time))) return []
		return [{id: item.id, name: workloadName(item), stoppedAt: DateTime.toEpochMillis(at)}]
	})
}
