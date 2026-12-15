import {Array, Clock, Context, Effect, Layer, Option, Schema, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {FetchHttpClient} from 'effect/http'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import type {Delivered} from '@deslop/runtime/shared/apns'

import {activityDelivery} from './activity-delivery.ts'
import {AbandonedAlert, AlertDelivery, Device, PushError, RegisteredDevice, SentAlert} from './contract.ts'
import {migrations} from './migrations.ts'
import {pushSessions} from './sessions.ts'

import type {FlightsError} from '#flights/contract.ts'
import {FlightId} from '#flights/contract.ts'

export function deliveryRows(
	rows: readonly Omit<typeof SentAlert.insert.Type, 'disposition'>[],
	token: Device['token']
) {
	return Array.map(rows, row => ({...row, disposition: 'accepted' as const, token}))
}

export function asPushError(message: string) {
	return Effect.mapError(
		(
			cause:
				| SqlError.SqlError
				| Schema.SchemaError
				| FlightsError
				| PushError
				| Effect.Error<ReturnType<typeof Apns.Service.startActivity>>
		) => PushError.make({cause: Option.some(cause), message})
	)
}

export const asPushReadError = asPushError('The push state could not be read.')
export const asPushSaveError = asPushError('The push state could not be saved.')

type DeviceReceipt = Omit<typeof SentAlert.insert.Type, 'disposition'>

// The iPhones that registered for Live Activities and the delivery receipts for changes.
export class Push extends Context.Service<Push>()('@deslop/trips/push/server/Push', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const sessions = yield* pushSessions

		const listDevices = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Device,
			execute: () =>
				sql`SELECT * FROM ${sql(RegisteredDevice.table)} WHERE registeredAt IS NOT NULL AND kind='start' ORDER BY registeredAt DESC, token`
		})
		const saveDevice = SqlSchema.void({
			Request: RegisteredDevice.insert,
			execute: row => sql`
				INSERT INTO ${sql(RegisteredDevice.table)} ${sql.insert(row)}
				ON CONFLICT (token) DO UPDATE SET bundle = excluded.bundle, kind = excluded.kind, phone = excluded.phone,
					registeredAt = excluded.registeredAt, sessionId = excluded.sessionId
			`
		})
		// Token rotation must preserve receipts for the same phone, including a gate that changed back.
		const transferReceipts = SqlSchema.void({
			Request: Device.insert,
			execute: row => sql`
				INSERT INTO deliveries (flightId,category,value,sentAt,token,disposition)
				SELECT flightId,category,value,sentAt,${row.token},disposition FROM deliveries
				WHERE token IN (SELECT token FROM devices WHERE bundle = ${row.bundle} AND phone = ${row.phone}
				AND kind = 'start' AND token <> ${row.token})
				ON CONFLICT DO UPDATE SET sentAt = excluded.sentAt, disposition = excluded.disposition
				WHERE deliveries.sentAt < excluded.sentAt`
		})
		const forgetOtherStarters = SqlSchema.void({
			Request: Device.insert,
			execute: row => sql`
				DELETE FROM ${sql(RegisteredDevice.table)}
				WHERE bundle = ${row.bundle} AND phone = ${row.phone} AND kind = 'start' AND token <> ${row.token}
			`
		})
		// Only while the token is still the one stored, so a token rotated meanwhile stays.
		const forgetDevice = SqlSchema.void({
			Request: Device.insert,
			execute: row => sql`
				DELETE FROM ${sql(RegisteredDevice.table)}
				WHERE bundle = ${row.bundle} AND kind = ${row.kind} AND token = ${row.token}
			`
		})
		const listSent = SqlSchema.findAll({
			Request: FlightId,
			Result: SentAlert,
			execute: id => sql`SELECT * FROM ${sql(SentAlert.table)} WHERE flightId = ${id} ORDER BY sentAt`
		})
		const listDeliveries = SqlSchema.findAll({
			Request: FlightId,
			Result: AlertDelivery,
			execute: id => sql`SELECT * FROM ${sql(AlertDelivery.table)} WHERE flightId = ${id} ORDER BY sentAt`
		})
		const recordDeliveries = SqlSchema.void({
			Request: Schema.NonEmptyArray(AlertDelivery.insert),
			execute: rows =>
				sql`INSERT INTO ${sql(AlertDelivery.table)} ${sql.insert(Array.map(rows, row => ({...row})))} ON CONFLICT DO UPDATE SET sentAt = excluded.sentAt, disposition = excluded.disposition`
		})
		// Only Apple's acceptance records a receipt as accepted.
		const forgetAbandonedExcept = SqlSchema.void({
			Request: Schema.Array(FlightId),
			execute: ids => sql`DELETE FROM ${sql(AbandonedAlert.table)} WHERE flightId NOT IN ${sql.in(ids)}`
		})
		const forgetSentExcept = SqlSchema.void({
			Request: Schema.Array(FlightId),
			execute: ids => sql`DELETE FROM ${sql(SentAlert.table)} WHERE flightId NOT IN ${sql.in(ids)}`
		})
		const forgetDeliveriesExcept = SqlSchema.void({
			Request: Schema.Array(FlightId),
			execute: ids => sql`DELETE FROM ${sql(AlertDelivery.table)} WHERE flightId NOT IN ${sql.in(ids)}`
		})

		return {
			// Users receive only Live Activities. Ignore old alert registrations.
			devices: asPushReadError(Effect.andThen(sessions.prune, listDevices())),
			// APNs can forget a dead token without affecting another token of the phone.
			forget: Effect.fn('Push.forget')((device: Device) => asPushSaveError(forgetDevice(device))),
			// Nothing reads the alerts of a flight that left.
			forgetAlertsExcept: Effect.fn('Push.forgetAlertsExcept')(function* (ids: readonly FlightId[]) {
				yield* Effect.all([forgetSentExcept(ids), forgetDeliveriesExcept(ids), forgetAbandonedExcept(ids)], {
					concurrency: 1,
					discard: true
				})
			}),
			// What a flight's alerts have sent so far, and which phone took each.
			receipts: Effect.fn('Push.receipts')((id: FlightId) =>
				asPushReadError(Effect.all({delivered: listDeliveries(id), sent: listSent(id)}, {concurrency: 1}))
			),
			// APNs can accept a broadcast after the phone rotates its token. Resolve it inside the same transaction as the receipts.
			record: Effect.fn('Push.record')(function* (
				target: {bundle: string; phone: Device['phone']},
				rows: readonly DeviceReceipt[],
				_proof: Delivered
			) {
				if (Array.isReadonlyArrayEmpty(rows)) return
				const deliveries = pipe(
					yield* listDevices(),
					Array.filter(device => device.phone === target.phone && device.bundle === target.bundle),
					Array.flatMap(device => deliveryRows(rows, device.token))
				)
				if (Array.isReadonlyArrayNonEmpty(deliveries)) yield* recordDeliveries(deliveries)
			}, asPushSaveError),
			register: Effect.fn('Push.register')(function* (
				device: typeof Device.insert.Type,
				secret: Option.Option<string> = Option.none()
			) {
				if (device.kind !== 'start') return
				const sessionId = yield* sessions.bind(secret)
				const registeredAt = yield* Clock.currentTimeMillis
				yield* pipe(
					Effect.gen(function* () {
						yield* saveDevice({...device, registeredAt: Option.some(registeredAt), sessionId})
						yield* transferReceipts(device)
						yield* forgetOtherStarters(device)
					}),
					sql.withTransaction,
					asPushSaveError
				)
			})
		}
	})
}) {
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'push_migrations'})
	)

	static readonly layer = Layer.provide(
		Layer.effectContext(
			Effect.gen(function* () {
				const push = yield* Push.make
				const sessions = yield* pushSessions
				const apns = yield* activityDelivery(yield* Apns, sessions.prune)
				return Context.add(Context.make(Push, push), Apns, apns)
			})
		),
		[this.migrations, Digest.layerWebCrypto, FetchHttpClient.layer]
	)
}
