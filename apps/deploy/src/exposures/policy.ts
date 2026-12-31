import {
	Array,
	Equal,
	Function,
	HashSet,
	Number,
	Option,
	Record,
	Result,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {STATED_PORT_HEADER} from '@deslop/runtime/shared/auth'
import {RUNTIME_PATH} from '@deslop/runtime/shared/schema'
import type {RuntimeConfig} from '@deslop/runtime/shared/schema'
import {answered} from '@deslop/runtime/shared/spans'

import {Exposure} from './contract.ts'
import type {ExposeInput} from './contract.ts'

import {ExposureName, ProcessIdFromString} from '#inventory/contract.ts'
import type {ProcessId} from '#inventory/contract.ts'
import type {loopbackSockets, unitProperties} from '#inventory/parse.ts'
import {DeployError} from '#machine/contract.ts'

const UNVERIFIED = 'Could not verify what answers on the local port'

// One site as the Caddyfile holds it. Caddy serves the port only while the app of this name answers there. It looks every five seconds and holds a request for ten, so a restart is a wait. A closed port or another name counts at once and only silence gets the long wait: a busy app was once quiet for 42 seconds. The traced header keeps looks that go well out of Scope. The port, which replaces one a caller made up, tells Gateway who on this machine calls.
export function siteOf(row: Exposure) {
	return `${row.hostname} {
	encode
	reverse_proxy 127.0.0.1:${row.port} {
		lb_try_duration 10s
		health_uri ${RUNTIME_PATH}
		health_interval 5s
		health_timeout 45s
		health_status 200
		health_body \`"name":"${row.name}"\`
		health_headers {
			traceparent 00-00000000000000000000000000000001-0000000000000001-00
		}
		header_up ${STATED_PORT_HEADER} "{http.request.proto} {remote_port}"
	}
}
`
}

// Caddy's own JSON shape for the routes Deploy writes; never constructed here.
const CaddyConfig = Schema.fromJsonString(
	Schema.Struct({
		apps: Schema.OptionFromOptionalKey(
			Schema.Struct({
				http: Schema.OptionFromOptionalKey(
					Schema.Struct({
						servers: Schema.OptionFromOptionalKey(
							Schema.Record(
								Schema.String,
								Schema.Struct({
									routes: Schema.OptionFromOptionalKey(
										Schema.Array(
											Schema.Struct({
												handle: Schema.OptionFromOptionalKey(
													Schema.Array(
														Schema.Struct({
															routes: Schema.OptionFromOptionalKey(
																Schema.Array(
																	Schema.Struct({
																		handle: Schema.OptionFromOptionalKey(
																			Schema.Array(
																				Schema.Struct({
																					health_checks: Schema.OptionFromOptionalKey(
																						Schema.Struct({active: Schema.Struct({expect_body: Schema.String})})
																					),
																					upstreams: Schema.OptionFromOptionalKey(
																						Schema.Array(Schema.Struct({dial: Schema.String}))
																					)
																				})
																			)
																		)
																	})
																)
															)
														})
													)
												),
												match: Schema.OptionFromOptionalKey(
													Schema.Array(Schema.Struct({host: Schema.OptionFromOptionalKey(Schema.Array(Schema.String))}))
												)
											})
										)
									)
								})
							)
						)
					})
				)
			})
		)
	})
)

// The sites a configuration Caddy runs holds, by its own account.
export function sitesIn(config: string) {
	return pipe(
		Schema.decodeOption(CaddyConfig)(config),
		Option.flatMap(Struct.get('apps')),
		Option.flatMap(Struct.get('http')),
		Option.flatMap(Struct.get('servers')),
		Option.map(Record.values),
		Option.getOrElse(() => Array.empty()),
		Array.flatMap(server => Option.getOrElse(server.routes, () => Array.empty())),
		Array.map(route => {
			const hostname = pipe(
				route.match,
				Option.flatMap(Array.head),
				Option.flatMap(Struct.get('host')),
				Option.flatMap(Array.head)
			)
			const handlers = pipe(
				route.handle,
				Option.getOrElse(() => Array.empty()),
				Array.flatMap(sub => Option.getOrElse(sub.routes, () => Array.empty())),
				Array.flatMap(inner => Option.getOrElse(inner.handle, () => Array.empty()))
			)
			return Option.flatMap(
				Option.all({
					hostname,
					name: Array.findFirst(handlers, handler =>
						pipe(
							handler.health_checks,
							Option.flatMap(checks => String.match(checks.active.expect_body, /^"name":"(?<name>[^"]+)"$/u)),
							Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['name']))
						)
					),
					port: Array.findFirst(handlers, handler =>
						pipe(
							handler.upstreams,
							Option.flatMap(Array.head),
							Option.flatMap(upstream => String.match(upstream.dial, /^127\.0\.0\.1:(?<port>\d+)$/u)),
							Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['port'])),
							Option.flatMap(Number.parse)
						)
					)
				}),
				site => Exposure.makeOption({hostname: site.hostname, name: ExposureName.make(site.name), port: site.port})
			)
		}),
		Array.getSomes
	)
}

// Whether two configurations say the same; Caddy writes its own in another order than it adapts one.
export function sameConfig(a: string) {
	return (b: string) =>
		a === b ||
		Option.exists(
			Schema.decodeOption(Schema.fromJsonString(Schema.Tuple([Schema.Json, Schema.Json])))(`[${a},${b}]`),
			both => Equal.equals(both[0], both[1])
		)
}

// Where a public app is served: its own name on the domain its Gateway answers on, or a domain of its own outside it; none for an app without a domain, on another Gateway than Deploy's, or claiming another name on the shared domain.
export function publicHost(runtime: RuntimeConfig, sharedGateway: Option.Option<string> = Option.none()) {
	return pipe(
		runtime.gateway,
		Option.filter(gateway => Option.isNone(sharedGateway) || Option.contains(sharedGateway, gateway)),
		Option.flatMap(String.match(/^https:\/\/gateway\.(?<domain>[^/:]+)\/?$/u)),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['domain'])),
		Option.flatMap(domain => {
			const own = `${runtime.name}.${domain}`
			return Option.match(runtime.hostname, {
				onNone: () => Option.some(own),
				onSome: host =>
					Option.liftPredicate(
						host,
						value => value === own || (value !== domain && !String.endsWith(value, `.${domain}`))
					)
			})
		})
	)
}

export function unitOf(app: Pick<ExposeInput, 'name'>) {
	return `deslop-${app.name}.service`
}

// What a port said: whether anything took a connection, and what answered there as a Deslop app.
export type Answer = {readonly connects: boolean; readonly runtime: Option.Option<RuntimeConfig>}

// What a public app's port showed: its answer, the processes behind each of its listeners and the main process of the app's own service.
export type Seen = Answer & {
	readonly listeners: readonly (readonly ProcessId[])[]
	readonly main: Option.Option<ProcessId>
}

// The listeners of this machine and what systemd says of the services of public apps.
export type PortsRead = {
	readonly sockets: Option.Option.Value<ReturnType<typeof loopbackSockets>>
	readonly units: ReturnType<typeof unitProperties>
}

// The main process of an app's own service, none while it is stopped.
export function mainOf(app: Pick<ExposeInput, 'name'>, read: PortsRead) {
	return pipe(
		read.units,
		Array.findFirst(unit => unit['Id'] === unitOf(app)),
		Option.flatMap(unit => Schema.decodeOption(ProcessIdFromString)(unit['MainPID'] ?? '')),
		Option.filter(Number.isGreaterThan(0))
	)
}

export function seenOf(app: ExposeInput | Exposure, answer: Answer, read: PortsRead): Seen {
	return {
		...answer,
		listeners: pipe(
			read.sockets,
			Array.filter(socket => socket.port === app.port),
			Array.map(Struct.get('processes'))
		),
		main: mainOf(app, read)
	}
}

// Whether anything but the main process of the app's own service is behind its port. A container's port names no process this account can see, and a connection nothing listed here listens for is taken elsewhere, such as a container behind a forwarding rule.
function isForeign(seen: Seen) {
	if (Array.isReadonlyArrayEmpty(seen.listeners)) return seen.connects
	return Array.some(
		seen.listeners,
		processes =>
			Array.isReadonlyArrayEmpty(processes) || Array.some(processes, process => !Option.contains(seen.main, process))
	)
}

// Why an app is not served as saved. What `passes` is how an app that restarts or is busy looks, and Caddy waits for it. Anything else has no place at this address, so the site is closed.
export type Trouble = {readonly passes: boolean; readonly reason: string}

export function trouble(
	row: Exposure,
	seen: Seen,
	sharedGateway: Option.Option<string> = Option.none()
): Option.Option<Trouble> {
	if (isForeign(seen)) {
		return Option.some({
			passes: false,
			reason: `Port ${row.port} is not held by ${unitOf(row)} alone, so ${row.hostname} is closed until it is`
		})
	}
	return Option.match(seen.runtime, {
		onNone: () =>
			Option.some({
				passes: true,
				reason: Array.isReadonlyArrayEmpty(seen.listeners)
					? `Nothing listens on 127.0.0.1:${row.port}`
					: `${row.name} does not answer on 127.0.0.1:${row.port}`
			}),
		onSome: runtime =>
			Option.contains(publicHost(runtime, sharedGateway), row.hostname)
				? Option.none()
				: Option.some({
						passes: false,
						reason: `Port ${row.port} no longer answers as ${row.hostname}, so that is closed until it does`
					})
	})
}

// What is said of each app while nobody can tell who holds its port. The command that failed has its own span.
export function unread(rows: readonly Exposure[]): Record<ExposureName, Trouble> {
	return Record.fromIterableWith(rows, row =>
		Tuple.make(row.name, {passes: true, reason: `Cannot tell who holds port ${row.port}`})
	)
}

// The sites to keep closed: those something else is behind, and those closed before until their own app is seen there again, not merely nothing.
export function closedSites(
	rows: readonly Exposure[],
	found: Readonly<Record<ExposureName, Trouble>>,
	before: HashSet.HashSet<string>
) {
	return pipe(
		rows,
		Array.filter(row =>
			pipe(
				found,
				Record.get(row.name),
				Option.exists(one => !one.passes || HashSet.has(before, siteOf(row)))
			)
		),
		Array.map(siteOf),
		HashSet.fromIterable
	)
}

// The exposure this app may be saved as over what its port showed, or why none.
export function admit(app: ExposeInput, seen: Seen, sharedGateway: Option.Option<string> = Option.none()) {
	return pipe(
		seen.runtime,
		Result.fromOption(() =>
			Array.isReadonlyArrayEmpty(seen.listeners) && !seen.connects
				? `Nothing listens on 127.0.0.1:${app.port}; start it before publishing it`
				: UNVERIFIED
		),
		Result.filterOrFail(
			runtime => runtime.name === app.name,
			runtime => `Port ${app.port} belongs to ${runtime.name}; publish it only under the name ${runtime.name}`
		),
		Result.flatMap(runtime =>
			Result.fromOption(
				publicHost(runtime, sharedGateway),
				Function.constant(
					'Only an app that runs with a domain can be public, at its own name on that domain or at the domain the app itself states'
				)
			)
		),
		Result.flatMap(hostname =>
			Result.fromOption(
				Exposure.makeOption({hostname, name: app.name, port: app.port}),
				() => `${hostname} is not a name DNS can publish`
			)
		),
		Result.filterOrFail(
			() => !isForeign(seen),
			() => `Port ${app.port} is not held by ${unitOf(app)} alone, and only an installed app can be public`
		),
		// An app that hangs or answers wrongly is a fault, unlike one that may not be published.
		Result.mapError(message => {
			const error = DeployError.make({message})
			return message === UNVERIFIED ? error : answered(error)
		})
	)
}
