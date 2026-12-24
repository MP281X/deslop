import {Array, DateTime, Effect, Function, Number, Option, Record, Result, Schema, String, Struct, pipe} from 'effect'

import {InventoryItem, ItemId} from './contract.ts'
import {readRows} from './parse.ts'
import {failureReason} from './runs.ts'
import type {Command} from './sources.ts'

// A row of `docker ps`, as Docker names its fields.
class Container extends Schema.Class<Container, {readonly brand: unique symbol}>('deploy/Container')({
	ID: Schema.brand('DeployContainerId')(Schema.String),
	Labels: Schema.OptionFromOptionalKey(Schema.String),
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

// The host ports one entry of Docker's list publishes, a range on each of its ports; a port alone publishes none. SCTP has no place among the bindings.
function publishedPorts(entry: string) {
	if (Option.isSome(String.match(entry, /^(?:[0-9]+(?:-[0-9]+)?\/(?:tcp|udp|sctp))?$/iu))) return Result.succeed([])

	return pipe(
		String.match(
			entry,
			/^(?<host>[0-9.]+|\[[^\]]+\]|::):(?<from>[0-9]+)(?:-(?<to>[0-9]+))?->[0-9]+(?:-[0-9]+)?\/(?<protocol>tcp|udp|sctp)$/iu
		),
		Option.flatMap(match => {
			const from = Number.parse(match.groups?.['from'] ?? '')
			return Option.all({
				from,
				host: Option.fromUndefinedOr(match.groups?.['host']),
				protocol: Option.map(Option.fromUndefinedOr(match.groups?.['protocol']), String.toLowerCase),
				to: Option.match(Option.fromUndefinedOr(match.groups?.['to']), {onNone: () => from, onSome: Number.parse})
			})
		}),
		Option.filter(range => range.from > 0 && range.from <= range.to && range.to <= 65_535),
		Option.map(range =>
			range.protocol === 'sctp'
				? []
				: Array.map(Array.range(range.from, range.to), port => ({
						address: `${range.host}:${port}`,
						port,
						protocol: range.protocol === 'udp' ? ('udp' as const) : ('tcp' as const)
					}))
		),
		Result.fromOption(() => entry)
	)
}

function bindingsOf(row: Container) {
	const [published, unread] = pipe(
		row.Ports,
		String.split(','),
		Array.map(entry => publishedPorts(String.trim(entry))),
		Array.separate
	)
	return {published: Array.flatten(published), whole: Array.isArrayEmpty(unread)}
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

// One JSON container per line of `docker ps --format '{{json .}}'`, then when each running one started and each failed one ended, unless nobody needs the times; unread, neither is known.
export function dockerSource(command: Command, options: {readonly times?: boolean} = {}) {
	return command('docker', ['ps', '--all', '--format', '{{json .}}']).pipe(
		Effect.flatMap((listing: string) =>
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
					Array.filter(row => options.times !== false && (row.State === 'running' || healthOf(row) === 'error')),
					Array.map(Struct.get('ID'))
				),
				{
					onEmpty: () => Effect.succeed({containers, runs: containerRuns('', [])}),
					onNonEmpty: ids =>
						command(
							'docker',
							['inspect', '--format', '{{.Id}} {{.State.StartedAt}} {{.State.FinishedAt}}', ...ids],
							'3 seconds'
						).pipe(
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
					bindings: Option.some(
						Array.filter(
							[
								...Array.map(
									Array.fromIterable(
										pipe(
											row.Labels,
											Option.getOrElse(Function.constant('')),
											String.matchAll(/traefik\.http\.services\.[^=,]+\.loadbalancer\.server\.port=(?<port>[0-9]+)/gu)
										)
									),
									match => ({
										address: 'container',
										port: Option.getOrElse(Number.parse(match.groups?.['port'] ?? ''), Function.constant(0)),
										protocol: 'tcp' as const
									})
								),
								...bindingsOf(row).published
							],
							binding => binding.port > 0 && binding.port <= 65_535
						)
					),
					detail: row.Status,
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
					kind: 'container',
					links: row.Labels.pipe(
						Option.getOrElse(Function.constant('')),
						String.matchAll(/Host\(`(?<host>[^`]+)`\)/gu),
						Array.fromIterable,
						Array.flatMap(match => Option.toArray(Option.fromUndefinedOr(match.groups?.['host']))),
						Array.map(host => `https://${host}`),
						Array.dedupe,
						Option.some
					),
					name: row.Names,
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
			// A container with a port it could not read counts too: that port must not pass for a free one.
			unreadable: read.containers.unreadable + Array.countBy(read.containers.rows, row => !bindingsOf(row).whole)
		}))
	)
}
