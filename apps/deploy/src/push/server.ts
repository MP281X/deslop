import {
	Array,
	Context,
	DateTime,
	Effect,
	Layer,
	Option,
	Predicate,
	Redacted,
	Ref,
	Schedule,
	Schema,
	Struct
} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {HttpClientRequest} from 'effect/http'
import type {HttpClient} from 'effect/http'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {Apns, layerApnsClient} from '@deslop/runtime/server/apns'
import {Origins} from '@deslop/runtime/server/origins'
import {dataDirectory} from '@deslop/runtime/server/store'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'
import {SessionId} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import {AlertDevice} from './contract.ts'
import {migrations} from './migrations.ts'
import type {Observation} from './policy.ts'
import {changes, notification, observations, settled} from './policy.ts'

import {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'
import {liveHostControls} from '#machine/controls.ts'
import {Metrics} from '#metrics/server.ts'

// A device row, tied to the session that registered it so a sign-out stops its alerts.
class Registered extends AlertDevice.extend<Registered>('deploy/Registered')({
	sessionId: Schema.OptionFromNullOr(SessionId)
}) {}

// A device with the services it was last told are failing.
class Target extends Registered.extend<Target>('deploy/AlertTarget')({
	open: Schema.fromJsonString(Schema.Array(Schema.String))
}) {}

export class ServiceAlerts extends Context.Service<ServiceAlerts>()('@deslop/deploy/push/server/ServiceAlerts', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const inventory = yield* Inventory
		const metrics = yield* Metrics
		const previous = yield* Ref.make<readonly Observation[]>([])
		const apns = yield* Apns
		const http = yield* Effect.context<HttpClient.HttpClient>()
		const issuer = Option.map((yield* Origins).domain, Struct.get('gateway'))
		const digest = yield* Digest.Digest
		const targets = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Target,
			execute: () =>
				sql`SELECT d.*, (SELECT json_group_array(s.item) FROM service_alerts s WHERE s.token = d.token) AS open FROM alert_devices d`
		})
		const save = SqlSchema.void({
			Request: Registered,
			execute: row =>
				sql`INSERT INTO alert_devices ${sql.insert(row)} ON CONFLICT(token) DO UPDATE SET sessionId = excluded.sessionId`
		})
		const active = Effect.fnUntraced(function* (id: SessionId) {
			const request = yield* HttpClientRequest.bodyJson(
				HttpClientRequest.post(new URL('/api/sessions/active', yield* Effect.fromOption(issuer))),
				[id]
			)
			return Array.contains(
				yield* Effect.provideContext(fetchDecoded(request, okJson(Schema.Array(SessionId)), '10 seconds'), http),
				id
			)
		})
		const deliver = Effect.fnUntraced(function* (device: Target, events: Array.NonEmptyReadonlyArray<Observation>) {
			const token = Redacted.value(device.token)
			const session = Option.getOrUndefined(device.sessionId)
			if (Predicate.isNotUndefined(session) && !(yield* active(session))) {
				yield* sql`DELETE FROM alert_devices WHERE token = ${token} AND sessionId = ${session}`
				return
			}
			const answer = yield* apns.sendToDevice(device, 'alert', notification(events), 10, Option.none())
			if (ApnsAnswer.isAnyOf(['Accepted'])(answer)) {
				yield* sql.withTransaction(
					Effect.forEach(
						events,
						event =>
							event.recovered
								? sql`DELETE FROM service_alerts WHERE token = ${token} AND item = ${event.key}`
								: sql`INSERT INTO service_alerts (token, item, stoppedAt) VALUES (${token}, ${event.key}, ${DateTime.toEpochMillis(event.since)})
					ON CONFLICT(token, item) DO UPDATE SET stoppedAt = excluded.stoppedAt`,
						{concurrency: 1, discard: true}
					)
				)
			}
			if (ApnsAnswer.isAnyOf(['DeadToken'])(answer)) yield* sql`DELETE FROM alert_devices WHERE token = ${token}`
		})
		const send = Effect.gen(function* () {
			const devices = yield* targets()
			if (Array.isArrayEmpty(devices)) return
			const snapshot = yield* inventory.serviceSnapshot
			const resources = yield* metrics.recent
			const readings = yield* Ref.updateAndGet(previous, last => observations(last, snapshot, resources))
			for (const device of devices) {
				// A failed close keeps the alert open on this device rather than opening the same incident twice.
				yield* Effect.ignore(
					Effect.gen(function* () {
						const quiet = settled(snapshot, device.open)
						if (Array.isArrayNonEmpty(quiet)) {
							yield* sql`DELETE FROM service_alerts WHERE token = ${Redacted.value(device.token)} AND item IN ${sql.in(quiet)}`
						}
						const events = changes(readings, Array.difference(device.open, quiet))
						if (Array.isArrayNonEmpty(events)) yield* deliver(device, events)
					}),
					{log: 'Warn', message: 'A Deploy alert could not be delivered to one device'}
				)
			}
		})
		if (apns.enabled && (yield* liveHostControls(yield* dataDirectory))) {
			yield* send.pipe(
				Effect.ignore({log: 'Warn', message: 'Service alerts could not be delivered'}),
				Effect.repeat(Schedule.spaced('15 seconds')),
				Effect.forkScoped
			)
		}
		return {
			register: Effect.fn('ServiceAlerts.register')(
				function* (device: AlertDevice, secret: Option.Option<string>) {
					const sessionId = yield* Option.match(secret, {
						onNone: () => Effect.succeedNone,
						onSome: value =>
							Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(value)), hash =>
								Option.some(SessionId.make(Base64Url.encode(hash)))
							)
					})
					const id = Option.getOrUndefined(sessionId)
					if (Predicate.isNotUndefined(id) && !(yield* active(id))) {
						return yield* DeployError.make({message: 'Sign in again to register this device.'})
					}
					yield* save(Registered.make(Struct.assign(device, {sessionId})))
				},
				Effect.mapError(cause =>
					DeployError.make({cause: Option.some(cause), message: 'Service alerts could not be updated'})
				)
			)
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), [
		Layer.effectDiscard(Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'alerts_migrations'})),
		Layer.provide(Apns.layer, layerApnsClient),
		Digest.layerWebCrypto
	])
}
