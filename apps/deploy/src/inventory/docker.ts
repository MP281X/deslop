import {Array, DateTime, Effect, Function, Number, Option, Record, Schema, String, Struct, pipe} from 'effect'

import type {Ended} from '@deslop/runtime/server/process'

import {InventoryItem, ItemId} from './contract.ts'
import {readRows} from './parse.ts'
import {failureReason} from './runs.ts'
import type {Command} from './sources.ts'

// A row of `docker ps`, as Docker names its fields.
class Container extends Schema.Class<Container, {readonly brand: unique symbol}>('deploy/Container')({
	ID: Schema.brand('DeployContainerId')(Schema.String),
	Image: Schema.OptionFromOptionalKey(Schema.String),
	Names: Schema.String,
	Ports: Schema.String,
	State: Schema.String,
	Status: Schema.String
}) {}

function healthOf(row: {readonly State: string; readonly Status: string}) {
	if (String.includes(row.Status, 'unhealthy') || Option.isSome(String.match(row.Status, /Exited \([1-9]/u))) {
		return 'error' as const
	}
	// A container between crashed runs is in trouble, as a unit waiting out its restart is.
	if (row.State === 'restarting') return 'error' as const
	return 'quiet' as const
}

// Docker writes a time that never came as the year 1.
function momentOf(text: string) {
	return pipe(
		DateTime.make(text),
		Option.map(DateTime.toUtc),
		Option.filter(at => DateTime.toEpochMillis(at) > 0)
	)
}

// When each container's last run began and ended, by the ID `docker ps` shows, from one line per container. Docker's full ID starts with the short one.
export function containerRuns(text: string, ids: readonly string[]) {
	return pipe(
		text,
		String.split('\n'),
		Array.flatMap(line =>
			pipe(
				String.match(String.trim(line), /^(?<full>[0-9a-f]+) (?<began>\S+) (?<ended>\S+)$/u),
				Option.flatMap(found =>
					Option.all([
						Array.findFirst(ids, id => String.isNonEmpty(id) && String.startsWith(found.groups?.['full'] ?? '', id)),
						Option.some({
							began: momentOf(found.groups?.['began'] ?? ''),
							ended: momentOf(found.groups?.['ended'] ?? '')
						})
					])
				),
				Option.toArray
			)
		),
		Record.fromEntries
	)
}

// Docker exits with 1 when a container went since the listing, and still says when the others ran.
export function inspected(ended: Ended) {
	return pipe(ended.stderr, String.match(/^(?:.*no such object.*(?:\n|$))+$/iu), Option.as(ended.stdout))
}

// One JSON container per line of `docker ps --format '{{json .}}'`, then when each running one started and each failed one ended; unread, neither is known.
export function dockerSource(command: Command) {
	return command('docker', ['ps', '--all', '--format', '{{json .}}']).pipe(
		Effect.flatMap(listing =>
			pipe(
				listing,
				String.split('\n'),
				Array.filter(String.isNonEmpty),
				Array.map(line => Schema.decodeResult(Schema.fromJsonString(Container))(line)),
				readRows,
				Effect.fromResult
			)
		),
		Effect.flatMap(containers =>
			Array.match(
				pipe(
					containers.rows,
					Array.filter(row => row.State === 'running' || healthOf(row) === 'error'),
					Array.map(Struct.get('ID'))
				),
				{
					onEmpty: () => Effect.succeed({containers, runs: containerRuns('', [])}),
					onNonEmpty: ids =>
						command('docker', ['inspect', '--format', '{{.Id}} {{.State.StartedAt}} {{.State.FinishedAt}}', ...ids], {
							answer: inspected,
							timeout: '3 seconds'
						}).pipe(
							Effect.option,
							Effect.map(text => ({
								containers,
								runs: containerRuns(Option.getOrElse(text, Function.constant('')), ids)
							}))
						)
				}
			)
		),
		Effect.map(read => ({
			rows: Array.map(read.containers.rows, row =>
				InventoryItem.make({
					active: Array.contains(['running', 'restarting', 'paused'], row.State),
					failure: pipe(
						row.Status,
						String.match(/^Exited \((?<code>[1-9][0-9]*)\)/u),
						Option.map(found => ({
							at: pipe(read.runs, Record.get(row.ID), Option.flatMap(Struct.get('ended'))),
							reason: failureReason('exit-code', Number.parse(found.groups?.['code'] ?? ''), {ran: true})
						}))
					),
					health: healthOf(row),
					id: ItemId.make(`docker:${row.ID}`),
					image: row.Image,
					kind: 'container',
					name: row.Names,
					// The TCP ones 127.0.0.1 reaches, a range on each of its ports.
					ports: Array.flatMap(
						Array.fromIterable(
							String.matchAll(row.Ports, /(?:127\.0\.0\.1|0\.0\.0\.0):(?<from>\d+)(?:-(?<to>\d+))?->[\d-]+\/tcp/gu)
						),
						match =>
							Option.match(Number.parse(match.groups?.['from'] ?? ''), {
								onNone: Array.empty<number>,
								onSome: from =>
									Array.range(from, Option.getOrElse(Number.parse(match.groups?.['to'] ?? ''), Function.constant(from)))
							})
					),
					// A restarting container is between runs, as an activating unit is.
					running: Array.contains(['running', 'restarting'], row.State),
					started: pipe(
						Record.get(read.runs, row.ID),
						Option.filter(() => row.State === 'running'),
						Option.flatMap(Struct.get('began'))
					),
					state: String.includes(row.Status, 'unhealthy') ? 'unhealthy' : row.State,
					url: Option.none()
				})
			),
			unreadable: read.containers.unreadable
		}))
	)
}
