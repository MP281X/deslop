import {Array, Equal, Function, Number, Option, Record, Result, Schema, String, Struct, Tuple, pipe} from 'effect'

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

// The sites a configuration Caddy runs holds, by its own account.
export function sitesIn(config: string) {
	return pipe(
		String.matchAll(
			config,
			/"dial":"127\.0\.0\.1:(?<port>\d+)"[^"]*"match":\[\{"host":\["(?<hostname>(?<name>[^."]+)[^"]*)"/gu
		),
		Array.fromIterable,
		Array.map(match =>
			Exposure.makeOption({
				hostname: match.groups?.['hostname'] ?? '',
				name: ExposureName.make(match.groups?.['name'] ?? ''),
				port: Option.getOrElse(Number.parse(match.groups?.['port'] ?? ''), Function.constant(0))
			})
		),
		Array.getSomes
	)
}

// Whether two configurations say the same; Caddy writes its own in another order than it adapts one.
export function sameConfig(a: string, b: string) {
	return Option.exists(
		Schema.decodeOption(Schema.fromJsonString(Schema.Tuple([Schema.Json, Schema.Json])))(`[${a},${b}]`),
		both => Equal.equals(both[0], both[1])
	)
}

// Where a public app is served: its own name on the domain its Gateway answers on; none for an app without a domain.
export function publicHost(runtime: RuntimeConfig) {
	return pipe(
		runtime.gateway,
		Option.flatMap(String.match(/^https:\/\/gateway\.(?<domain>[^/]+)\/?$/u)),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['domain'])),
		Option.map(domain => `${runtime.name}.${domain}`)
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

export function seenOf(
	app: ExposeInput | Exposure,
	answer: Answer,
	read: {
		readonly sockets: Option.Option.Value<ReturnType<typeof loopbackSockets>>
		readonly units: ReturnType<typeof unitProperties>
	}
): Seen {
	return {
		...answer,
		listeners: pipe(
			read.sockets,
			Array.filter(socket => socket.port === app.port),
			Array.map(Struct.get('processes'))
		),
		main: pipe(
			read.units,
			Array.findFirst(unit => unit['Id'] === unitOf(app)),
			Option.flatMap(unit => Schema.decodeOption(ProcessIdFromString)(unit['MainPID'] ?? ''))
		)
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

export function trouble(row: Exposure, seen: Seen): Option.Option<Trouble> {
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
			Option.contains(publicHost(runtime), row.hostname)
				? Option.none()
				: Option.some({
						passes: false,
						reason: `Port ${row.port} no longer answers as ${row.hostname}, so that is closed until it does`
					})
	})
}

// What is said of each app while its port cannot be read.
export function unread(rows: readonly Exposure[], reason: string): Record<ExposureName, Trouble> {
	return Record.fromIterableWith(rows, row => Tuple.make(row.name, {passes: true, reason}))
}

// The exposure this app may be saved as over what its port showed, or why none.
export function admit(app: ExposeInput, seen: Seen) {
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
				publicHost(runtime),
				Function.constant('Only an app that runs with a domain can be public, at its own name on that domain')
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
