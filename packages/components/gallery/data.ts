import {Array, DateTime, Option} from 'effect'

import type {Reading} from '#src/shared/chart.ts'
import type {RowData} from '#src/shared/model.ts'

const SERVICES: readonly RowData[] = [
	{id: 'minecraft', line: 'minecraft.service', title: 'Minecraft', trailing: '10,427 MiB'},
	{id: 't3', line: ':3773', title: 'T3 Code', trailing: '2,157 MiB'},
	{id: 'stash', line: 'stash.mp281x.xyz', title: 'Stash', trailing: '155 MiB'},
	{id: 'scope', line: 'scope.mp281x.xyz', title: 'Scope', trailing: '146 MiB'},
	{id: 'deploy', line: 'deploy.mp281x.xyz', title: 'Deploy', trailing: '303 MiB'},
	{id: 'auth', line: 'auth.mp281x.xyz', title: 'Auth', trailing: '130 MiB'}
]

// A pixel-art face standing in for an app's mark.
export const mark =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAALklEQVR4nGNggIL8yQ/+I2MGZIAhgCwGYyArQhHDphtFIUkmoDsQwx14HY7LmwAi0ErbKrj57QAAAABJRU5ErkJggg=='

// The gallery's own clock, so its charts never move.
export const now = DateTime.makeUnsafe(1_764_000_000_000)

function minutesBefore(minutes: number) {
	return DateTime.makeUnsafe(DateTime.toEpochMillis(now) - minutes * 60_000)
}

// A busy hour: CPU in percent, once a minute.
export const readings: readonly Reading[] = Array.makeBy(60, minute => ({
	from: minutesBefore(60 - minute),
	time: minutesBefore(59 - minute),
	value: Option.some(0.3 + (0.9 * Math.abs(Math.sin(minute / 6)) * (1 + Math.sin(minute * 1.7))) / 2)
}))

export const restarts = [minutesBefore(22)]

export const jobs: readonly RowData[] = [
	{
		id: 'duo-preview',
		line: 'worker · 23446',
		problem: {reason: 'Exited with code 3 · just now', status: 'error'},
		title: 'Duo preview',
		trailing: '14:42'
	},
	{id: 'registry', line: 'worker · 23448', title: 'Registry sync', trailing: '13:09'},
	{id: 'notes', line: 'worker · 23449', title: 'Notes backup', trailing: '12:54'}
]

export const rows: readonly RowData[] = [...jobs, ...SERVICES]

export function detailBody(row: RowData) {
	return row.problem?.reason ?? row.line
}
