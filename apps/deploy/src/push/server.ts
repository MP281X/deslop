import {Array, Context, DateTime, Effect, Layer, Option, Redacted, Schedule, Schema} from 'effect'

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
import {persistentStops} from './policy.ts'

import {DeployError} from '#machine/contract.ts'
import {liveHostControls} from '#machine/controls.ts'
import {Machine} from '#machine/server.ts'

type Registered = typeof Registered.Type
const Registered = Schema.Struct({...AlertDevice.fields, sessionId: Schema.OptionFromNullOr(SessionId)})
export class ServiceAlerts extends Context.Service<ServiceAlerts>()('@deslop/deploy/push/server/ServiceAlerts', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const machine = yield* Machine
		const apns = yield* Apns
		const http = yield* Effect.context<HttpClient.HttpClient>()
		const issuer = Option.map((yield* Origins).domain, domain => domain.auth)
		const digest = yield* Digest.Digest
		const targets = SqlSchema.findAll({
			Request: Schema.Struct({item: Schema.String, stoppedAt: Schema.DateTimeUtcFromMillis}),
			Result: Registered,
			execute: stop => sql`SELECT * FROM alert_devices d WHERE NOT EXISTS (
				SELECT 1 FROM service_alerts s WHERE s.token = d.token AND s.item = ${stop.item} AND s.stoppedAt = ${stop.stoppedAt})`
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
		const deliver = Effect.fnUntraced(function* (device: Registered, stop: ReturnType<typeof persistentStops>[number]) {
			const token = Redacted.value(device.token)
			const session = Option.getOrUndefined(device.sessionId)
			if (session !== undefined && !(yield* active(session))) {
				yield* sql`DELETE FROM alert_devices WHERE token = ${token} AND sessionId = ${session}`
				return
			}
			const answer = yield* apns.sendToDevice(
				device,
				'alert',
				{
					aps: {
						alert: {body: 'The service stopped unexpectedly on worker.', title: `${stop.name} is still down`},
						sound: 'default'
					},
					body: {item: stop.id}
				},
				10,
				Option.none()
			)
			if (ApnsAnswer.isAnyOf(['Accepted'])(answer)) {
				yield* sql`INSERT INTO service_alerts (token, item, stoppedAt) VALUES (${token}, ${stop.id}, ${DateTime.toEpochMillis(stop.stoppedAt)})
					ON CONFLICT(token, item) DO UPDATE SET stoppedAt = excluded.stoppedAt`
			}
			if (ApnsAnswer.isAnyOf(['DeadToken'])(answer)) yield* sql`DELETE FROM alert_devices WHERE token = ${token}`
		})
		const send = Effect.gen(function* () {
			if (Array.isReadonlyArrayEmpty(yield* sql`SELECT 1 FROM alert_devices LIMIT 1`)) return
			for (const stop of persistentStops(yield* machine.snapshot)) {
				// One device's Auth or APNs failure leaves the others' alerts going.
				for (const device of yield* targets({item: stop.id, stoppedAt: stop.stoppedAt})) {
					yield* Effect.ignore(deliver(device, stop), {
						log: 'Warn',
						message: 'A service alert could not be delivered to one device'
					})
				}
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
					if (id !== undefined && !(yield* active(id))) {
						return yield* DeployError.make({cause: Option.none(), message: 'Sign in again to register this device.'})
					}
					yield* save({...device, sessionId})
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
