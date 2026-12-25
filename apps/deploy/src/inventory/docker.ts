import {NodeHttpClient} from '@effect/platform-node'

import type {Duration} from 'effect'
import {
	Array,
	Config,
	Context,
	DateTime,
	Effect,
	Layer,
	Number,
	Option,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'
import type {HttpClientResponse} from 'effect/http'

import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import {InventoryItem, ItemId} from './contract.ts'
import {readRows} from './parse.ts'
import {failureReason} from './runs.ts'

import {DeployError} from '#machine/contract.ts'

// A container as `/containers/json` lists it.
class Container extends Schema.Class<Container, {readonly brand: unique symbol}>('deploy/Container')({
	Id: Schema.NonEmptyString,
	Image: Schema.OptionFromOptionalKey(Schema.String),
	Names: Schema.NonEmptyArray(Schema.String),
	Ports: Schema.Array(
		Schema.Struct({
			IP: Schema.OptionFromOptionalKey(Schema.String),
			PublicPort: Schema.OptionFromOptionalKey(Schema.Int),
			Type: Schema.String
		})
	),
	State: Schema.String,
	Status: Schema.String
}) {}

// When a container's last run began and ended, from `/containers/<id>/json`.
export class Run extends Schema.Class<Run, {readonly brand: unique symbol}>('deploy/Run')({
	State: Schema.Struct({FinishedAt: Schema.String, StartedAt: Schema.String})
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

// Docker itself, asked at its own socket: its command takes ten times as long to start as Docker does to answer.
export class Docker extends Context.Service<Docker>()('@deslop/deploy/inventory/docker', {
	make: Effect.gen(function* () {
		const host = yield* Config.withDefault(Config.String('DOCKER_HOST'), 'unix:///var/run/docker.sock')
		const http = yield* Effect.provideServiceEffect(
			NodeHttpClient.makeNodeHttp,
			NodeHttpClient.HttpAgent,
			NodeHttpClient.makeAgent({socketPath: String.replace(host, 'unix://', '')})
		)
		function ask<A, E, R>(
			path: string,
			read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E, R>,
			deadline: Duration.Input
		) {
			return fetchDecoded(HttpClientRequest.get(`http://docker/containers/${path}`), read, deadline).pipe(
				Effect.mapError(cause => DeployError.make({cause: Option.some(cause), message: 'Docker did not answer'})),
				Effect.provideService(HttpClient.HttpClient, http)
			)
		}
		return {
			containers: ask('json?all=true', okJson(Schema.Array(Schema.Unknown)), '10 seconds'),
			// None once it is gone, as one may be since it was listed.
			run: Effect.fn('Docker.run')((id: string) =>
				ask(
					`${id}/json`,
					response => (response.status === 404 ? Effect.succeedNone : Effect.asSome(okJson(Run)(response))),
					'3 seconds'
				)
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

// Every container, and when each running one started and each failed one ended; unread, neither is known.
export const dockerSource = Effect.fn('Docker.dockerSource')(function* (docker: Docker['Service']) {
	const containers = yield* Effect.flatMap(docker.containers, listing =>
		Effect.fromResult(readRows(Array.map(listing, row => Schema.decodeUnknownResult(Container)(row))))
	)
	const runs = yield* pipe(
		containers.rows,
		Array.filter(row => row.State === 'running' || healthOf(row) === 'error'),
		Effect.forEach(
			row =>
				pipe(
					docker.run(row.Id),
					Effect.option,
					Effect.map(Option.flatten),
					Effect.map(
						Option.map(run =>
							Tuple.make(row.Id, {began: momentOf(run.State.StartedAt), ended: momentOf(run.State.FinishedAt)})
						)
					)
				),
			{concurrency: 'unbounded'}
		),
		Effect.map(times => Record.fromEntries(Array.getSomes(times)))
	)
	return {
		rows: Array.map(containers.rows, row => {
			const run = Record.get(runs, row.Id)
			return InventoryItem.make({
				active: Array.contains(['running', 'restarting', 'paused'], row.State),
				failure: pipe(
					row.Status,
					String.match(/^(?:Exited|Restarting) \((?<code>[1-9][0-9]*)\)/u),
					Option.map(found => ({
						at: Option.flatMap(run, Struct.get('ended')),
						reason: failureReason('exit-code', Number.parse(found.groups?.['code'] ?? ''), {ran: true})
					}))
				),
				health: healthOf(row),
				// Twelve digits of its ID, as Docker's own commands name it.
				id: ItemId.make(`docker:${String.slice(row.Id, 0, 12)}`),
				image: row.Image,
				kind: 'container',
				name: String.replace(row.Names[0], /^\//u, ''),
				// The TCP ones 127.0.0.1 reaches.
				ports: pipe(
					row.Ports,
					Array.filter(
						port => port.Type === 'tcp' && Option.exists(port.IP, Schema.is(Schema.Literals(['127.0.0.1', '0.0.0.0'])))
					),
					Array.map(Struct.get('PublicPort')),
					Array.getSomes
				),
				// A restarting container is between runs, as an activating unit is.
				running: Array.contains(['running', 'restarting'], row.State),
				started: pipe(
					run,
					Option.filter(() => row.State === 'running'),
					Option.flatMap(Struct.get('began'))
				),
				state: String.includes(row.Status, 'unhealthy') ? 'unhealthy' : row.State,
				url: Option.none()
			})
		}),
		unreadable: containers.unreadable
	}
})
