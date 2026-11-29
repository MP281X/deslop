import {Array, DateTime, Function, Option, String} from 'effect'

import type {Reading} from '#src/shared/chart.ts'
import type {RowData} from '#src/shared/model.ts'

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

export const rows: readonly RowData[] = [
	{
		id: 'duo-preview',
		line: 'worker · 23446',
		problem: {reason: 'Exited with code 3 · just now', status: 'error'},
		title: 'Duo preview',
		trailing: '14:42'
	},
	{id: 'minecraft', line: 'worker · 25565', title: 'Minecraft', trailing: '14:38'},
	{id: 't3', line: 'worker · 3773', title: 'T3 Code', trailing: '14:34'},
	{id: 'stash', line: 'worker · 5104', title: 'Stash', trailing: '14:29'},
	{id: 'scope', line: 'worker · 5101', title: 'Scope', trailing: '14:23'},
	{id: 'deploy', line: 'worker · 5103', title: 'Deploy', trailing: '14:12'},
	{id: 'auth', line: 'worker · 5102', title: 'Auth', trailing: '13:56'},
	{id: 'trips', line: 'worker · 5105', title: 'Trips', trailing: '13:45'},
	{id: 'portfolio', line: 'worker · 5109', title: 'Portfolio', trailing: '13:38'},
	{id: 'opm', line: 'worker · 5106', title: 'OPM', trailing: '13:29'},
	{id: 'queue', line: 'worker · 23447', title: 'Preview queue', trailing: '13:18'},
	{id: 'registry', line: 'worker · 23448', title: 'Registry', trailing: '13:09'},
	{id: 'notes', line: 'worker · 23449', title: 'Notes', trailing: '12:54'},
	{
		id: 'agent-swarms',
		line: '',
		overline: {text: 'Nathan Flurry', time: '19m'},
		summary:
			'Flurry says one agent tries one solution, so swarms suit agentic fuzzing; Noah says most tasks need about 3 subagents at most.',
		title: 'Agent swarms: useful for agentic fuzzing, not most tasks'
	},
	{id: 'api-key', line: 'sk-••••••••a91f · 5110', title: 'API key', trailing: '12:31'}
]

export function detailBody(row: RowData) {
	return row.problem?.reason ?? row.line
}

export function detailFigure(row: RowData) {
	return `Last update   ${row.trailing ?? '—'}`
}

export function logLines(row: RowData) {
	return Array.join(
		[
			`14:41:58 ${row.title} started`,
			`14:42:01 listening on :${Option.getOrElse(Array.last(String.split(row.line, ' · ')), Function.constant(''))}`,
			`14:42:07 ${row.problem?.reason ?? 'health check ok'}`
		],
		'\n'
	)
}
