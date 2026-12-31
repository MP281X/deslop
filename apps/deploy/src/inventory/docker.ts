import {NodeHttpClient} from '@effect/platform-node'

import type {Duration} from 'effect'
import {
	Array,
	Config,
	Context,
	DateTime,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import {listenedTo} from './changes.ts'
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

// A container between crashed runs is in trouble, as a unit waiting out its restart is.
function hasFailed(row: Container) {
	return (
		row.State === 'restarting' ||
		String.includes(row.Status, 'unhealthy') ||
		Option.isSome(String.match(row.Status, /Exited \([1-9]/u))
	)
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
				Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
				Effect.provideService(HttpClient.HttpClient, http)
			)
		}
		// What changes a container as it is listed, not the commands its health check runs in it.
		const changes = yield* Schema.encodeEffect(
			Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(Schema.String)))
		)({
			event: [
				'create',
				'destroy',
				'die',
				'health_status',
				'pause',
				'rename',
				'restart',
				'start',
				'stop',
				'unpause',
				'update'
			],
			type: ['container']
		})
		const events = yield* listenedTo('Docker', tell =>
			HttpClient.withScope(http)
				.execute(HttpClientRequest.get('http://docker/events', {urlParams: {filters: changes}}))
				.pipe(
					Effect.flatMap(HttpClientResponse.filterStatusOk),
					// It answers once it listens.
					Effect.tap(tell(1)),
					HttpClientResponse.stream,
					Stream.runForEach(() => tell(1)),
					Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue)
				)
		)
		return {
			containers: ask('json?all=true', okJson(Schema.Array(Schema.Unknown)), '10 seconds'),
			heard: events.heard,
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

function containerOf(row: Container, run: Option.Option<Run>) {
	const at = Option.flatMap(run, found => momentOf(found.State.FinishedAt))
	return InventoryItem.make({
		active: Array.contains(['running', 'restarting', 'paused'], row.State),
		failed: hasFailed(row),
		failure: pipe(
			row.Status,
			String.match(/^(?:Exited|Restarting) \((?<code>[1-9][0-9]*)\)/u),
			Option.map(found => ({
				at,
				reason: failureReason('exit-code', Number.parse(found.groups?.['code'] ?? ''), {ran: true})
			}))
		),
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
			Option.flatMap(found => momentOf(found.State.StartedAt))
		),
		state: String.includes(row.Status, 'unhealthy') ? 'unhealthy' : row.State
	})
}

// Every container, and when each running one started and each failed one ended; unread, neither is known.
export const dockerSource = Effect.fn('Docker.dockerSource')(function* (docker: Docker['Service']) {
	const containers = yield* Effect.flatMap(docker.containers, listing =>
		Effect.fromResult(readRows(Array.map(listing, row => Schema.decodeUnknownResult(Container)(row))))
	)
	const runs = yield* Effect.forEach(
		containers.rows,
		row => Effect.option(row.State === 'running' || hasFailed(row) ? docker.run(row.Id) : Effect.succeedNone),
		{concurrency: 'unbounded'}
	)
	return {
		rows: Array.zipWith(containers.rows, runs, (row, run) => containerOf(row, Option.flatten(run))),
		settled: containers.unreadable === 0 && Array.every(runs, Option.isSome),
		unreadable: containers.unreadable
	}
})
