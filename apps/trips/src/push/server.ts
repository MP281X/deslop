import {Array, Context, DateTime, Effect, Layer, Metric, Option, Redacted, Schema, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {FetchHttpClient} from 'effect/http'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'
import type {Delivered} from '@deslop/runtime/shared/apns'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {activityDelivery} from './activity-delivery.ts'
import {AbandonedAlert, AlertDelivery, Device, PushError, RegisteredDevice, SentAlert} from './contract.ts'
import {cooldowns} from './cooldown.ts'
import {migrations} from './migrations.ts'
import {payloadFingerprints} from './payload.ts'
import type {Alert} from './policy.ts'
import {pushSessions} from './sessions.ts'

import {announced, perDevice, unannouncedDevices} from '#activities/policy.ts'
import type {FlightsError} from '#flights/contract.ts'
import {FlightId} from '#flights/contract.ts'
// Each APNs answer as the delivery counter names it.
const DELIVERY_OUTCOMES = {
	Accepted: 'accepted',
	ChannelGone: 'channel-gone',
	DeadToken: 'dead-token',
	Refused: 'refused',
	Retry: 'retry',
	TooLarge: 'too-large'
} as const satisfies Record<ApnsAnswer['_tag'], string>
// Alert pushes Apple answered, by how it answered.
const pushDeliveries = Metric.counter('trips.push.deliveries', {description: 'Push deliveries by APNs answer'})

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

type DeviceReceipt = Omit<typeof AlertDelivery.insert.Type, 'disposition'>

// The iPhones that took Trips' tokens, and what each was told: the alerts the round sends as notifications and the receipts that keep each sent once; the Live Activities read and write the same receipts for the changes they tell themselves.
export class Push extends Context.Service<Push>()('@deslop/trips/push/server/Push', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const apns = yield* Apns
		const retries = yield* cooldowns
		const fingerprint = yield* payloadFingerprints
		const sessions = yield* pushSessions

		const listDevices = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Device,
			execute: () =>
				sql`SELECT * FROM ${sql(RegisteredDevice.table)} WHERE registeredAt IS NOT NULL ORDER BY registeredAt DESC, token`
		})
		const stillRegistered = SqlSchema.findOneOption({
			Request: Device.insert,
			Result: Schema.Struct({phone: Device.fields.phone}),
			execute: device => sql`
				SELECT phone FROM ${sql(RegisteredDevice.table)}
				WHERE token = ${device.token} AND bundle = ${device.bundle} AND kind = ${device.kind}
					AND phone = ${device.phone} AND registeredAt IS NOT NULL
			`
		})
		const saveDevice = SqlSchema.void({
			Request: RegisteredDevice.insert,
			execute: row => sql`
				INSERT INTO ${sql(RegisteredDevice.table)} ${sql.insert(row)}
				ON CONFLICT (token) DO UPDATE SET bundle = excluded.bundle, kind = excluded.kind, phone = excluded.phone,
					registeredAt = excluded.registeredAt, sessionId = excluded.sessionId
			`
		})
		// The newest phone still starts the app's Live Activity. Keep each phone's current token so revoking one cannot unregister another.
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
		const recordSent = SqlSchema.void({
			Request: Schema.NonEmptyArray(SentAlert.insert),
			execute: rows => sql`
				INSERT INTO ${sql(SentAlert.table)} ${sql.insert(rows)}
				ON CONFLICT DO UPDATE SET sentAt = excluded.sentAt, disposition = excluded.disposition
			`
		})
		const listDeliveries = SqlSchema.findAll({
			Request: FlightId,
			Result: AlertDelivery,
			execute: id => sql`SELECT * FROM ${sql(AlertDelivery.table)} WHERE flightId = ${id} ORDER BY sentAt`
		})
		const recordDelivery = SqlSchema.void({
			Request: AlertDelivery.insert,
			execute: row =>
				sql`INSERT INTO ${sql(AlertDelivery.table)} ${sql.insert(row)} ON CONFLICT DO UPDATE SET sentAt = excluded.sentAt, disposition = excluded.disposition`
		})
		// Only Apple's acceptance records a receipt as accepted.
		function recordAccepted(rows: readonly DeviceReceipt[], _proof: Delivered) {
			return Effect.forEach(rows, row => recordDelivery({...row, disposition: 'accepted'}), {
				concurrency: 1,
				discard: true
			})
		}
		const findAbandoned = SqlSchema.findOneOption({
			Request: AbandonedAlert.insert,
			Result: Schema.Struct({payload: Schema.String}),
			execute: row => sql`
				SELECT payload FROM ${sql(AbandonedAlert.table)} WHERE flightId = ${row.flightId}
				AND category = ${row.category} AND token = ${row.token}
			`
		})
		const abandon = SqlSchema.void({
			Request: AbandonedAlert.insert,
			execute: row => sql`
				INSERT INTO ${sql(AbandonedAlert.table)} ${sql.insert(row)}
				ON CONFLICT (flightId, category, token) DO UPDATE SET payload = excluded.payload
			`
		})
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

		function forget(device: Device) {
			return asPushSaveError(forgetDevice(device))
		}

		const devices = asPushReadError(Effect.andThen(sessions.prune, listDevices()))
		const alertDevices = Effect.map(devices, rows => Array.filter(rows, device => device.kind === 'alert'))

		const notify = Effect.fnUntraced(function* (device: Device, alert: Alert, row: Omit<DeviceReceipt, 'token'>) {
			const body = {
				aps: {alert: {body: alert.body, title: alert.title}, sound: 'default', 'thread-id': row.flightId},
				body: {flightId: row.flightId}
			}
			const receipt = {...row, token: device.token}
			const rejected = {
				category: row.category,
				flightId: row.flightId,
				payload: yield* fingerprint(body),
				token: device.token
			}
			// A refused gate must not hold back a new one. APNs applies its own device-wide backoff.
			const key = `${device.bundle}:${Redacted.value(device.token)}:${rejected.payload}`
			if (yield* retries.held(key)) return
			if (Option.exists(yield* findAbandoned(rejected), prior => prior.payload === rejected.payload)) return
			// A send to another phone may have held this one after the round read its targets.
			yield* sessions.prune
			if (Option.isNone(yield* stillRegistered(device))) return
			const answer = yield* Effect.tapError(
				apns.sendToDevice(
					device,
					'alert',
					body,
					10,
					// Replace a previous gate or boarding time the phone must end on.
					perDevice(alert) ? Option.some(`${row.flightId}-${row.category}`) : Option.none()
				),
				() => retries.defer(key)
			)
			yield* Metric.update(Metric.withAttributes(pushDeliveries, {outcome: DELIVERY_OUTCOMES[answer._tag]}), 1)
			yield* ApnsAnswer.match(answer, {
				Accepted: proof => recordAccepted([receipt], proof),
				ChannelGone: () => retries.defer(key),
				DeadToken: () => forget(device),
				Refused: () => retries.defer(key),
				// The shared client already holds Retry answers. A cached answer must not extend that hold locally.
				Retry: () => Effect.void,
				TooLarge: () => abandon(rejected)
			})
		})

		// The APNs send is outside SQL. A new phone may have registered during it; only summarize what every current token took.
		const summarize = Effect.fnUntraced(function* (row: Omit<DeviceReceipt, 'token'>, alert: Alert) {
			const current = Array.filter(yield* listDevices(), device => device.kind === 'alert')
			if (Array.isReadonlyArrayEmpty(current)) return
			const delivered = yield* listDeliveries(row.flightId)
			if (Array.isReadonlyArrayNonEmpty(unannouncedDevices(current, delivered, alert))) return
			// A historical receipt can suppress duplicates, but must not be reclassified as accepted.
			const legacy = Array.isReadonlyArrayNonEmpty(
				unannouncedDevices(
					current,
					Array.filter(delivered, receipt => receipt.disposition === 'accepted'),
					alert
				)
			)
			yield* recordSent([{...row, disposition: legacy ? ('legacy' as const) : ('accepted' as const)}])
		})

		const announceDue = Effect.fnUntraced(function* (
			flightId: FlightId,
			now: DateTime.Utc,
			candidates: readonly Alert[]
		) {
			if (Array.isReadonlyArrayEmpty(candidates)) return
			const sent = yield* asPushReadError(listSent(flightId))
			const due = Array.filter(candidates, alert => perDevice(alert) || !announced(sent, alert))
			if (Array.isReadonlyArrayEmpty(due)) return
			const delivered = yield* asPushReadError(listDeliveries(flightId))
			for (const alert of due) {
				const row = {category: alert.category, flightId, sentAt: now, value: alert.value}
				const pending = unannouncedDevices(yield* alertDevices, delivered, alert)
				if (Array.isReadonlyArrayNonEmpty(pending) || !announced(sent, alert)) {
					yield* Effect.forEach(
						pending,
						device => Effect.ignore(notify(device, alert, row), {log: 'Warn', message: 'An alert was not sent'}),
						{concurrency: 1, discard: true}
					)
					yield* asPushSaveError(sql.withTransaction(summarize(row, alert)))
				}
			}
		})

		return {
			// Only a flight with something to say reads its receipts, through their index on (flightId, sentAt).
			announce: Effect.fn('Push.announce')(function* (
				flightId: FlightId,
				now: DateTime.Utc,
				candidates: readonly Alert[]
			) {
				yield* Effect.annotateCurrentSpan('channel', 'apns')
				return yield* withOutcome(announceDue(flightId, now, candidates))
			}),
			// The registered tokens, which the round reads once and the Live Activities pick their targets from.
			devices,
			// APNs can forget a dead token without affecting another token of the phone.
			forget,
			// Nothing reads the alerts of a flight that left.
			forgetAlertsExcept: Effect.fn('Push.forgetAlertsExcept')(function* (ids: readonly FlightId[]) {
				yield* Effect.all([forgetSentExcept(ids), forgetDeliveriesExcept(ids), forgetAbandonedExcept(ids)], {
					concurrency: 1,
					discard: true
				})
			}),
			// What a flight's alerts have sent so far, and which phone took each.
			receipts: (id: FlightId) =>
				asPushReadError(Effect.all({delivered: listDeliveries(id), sent: listSent(id)}, {concurrency: 1})),
			// A change a Live Activity told as its own alert counts as delivered to its iPhone, so no notification repeats it there.
			record: (rows: readonly DeviceReceipt[], proof: Delivered) => asPushSaveError(recordAccepted(rows, proof)),
			register: Effect.fn('Push.register')(function* (
				device: typeof Device.insert.Type,
				secret: Option.Option<string> = Option.none()
			) {
				const sessionId = yield* sessions.bind(secret)
				const registeredAt = DateTime.toEpochMillis(yield* DateTime.now)
				yield* pipe(
					Effect.gen(function* () {
						yield* saveDevice({...device, registeredAt: Option.some(registeredAt), sessionId})
						if (device.kind === 'start') yield* forgetOtherStarters(device)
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
