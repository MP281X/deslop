import {
	Array,
	Config,
	DateTime,
	Effect,
	HashSet,
	Layer,
	MutableHashSet,
	Number,
	Option,
	Path,
	Redacted,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'
import type {Duration} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {HttpClientRequest, HttpServerRequest, HttpServerResponse} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Apns, layerApnsClient} from '#server/apns.ts'
import {identifyRequestOf, route} from '#server/auth.ts'
import {layerHttp} from '#server/http.ts'
import {notificationMigrations} from '#server/notification-migrations.ts'
import {Origins} from '#server/origins.ts'
import {dataDirectory} from '#server/store.ts'
import type {ApnsToken} from '#shared/apns.ts'
import {ApnsAnswer} from '#shared/apns.ts'
import {CurrentUser, SessionId, UserId} from '#shared/auth.ts'
import {bundleIds} from '#shared/bundle-id.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {
	NOTIFICATIONS_PATH,
	NotificationToken,
	Recipient,
	RECIPIENTS_PATH,
	RecipientRoles,
	Recipients
} from '#shared/notifications.ts'

// Keys stay on the server. They name the still-open incidents covered by a single message.
export class Notice extends Schema.Class<Notice, {readonly brand: unique symbol}>('runtime/Notice')({
	audience: Schema.Union([Schema.Literals(['admin', 'members']), Schema.Struct({owner: UserId})]),
	body: Schema.String,
	keys: Schema.Array(Schema.String),
	path: Schema.OptionFromOptionalKey(Schema.Literal('/?section=people')).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	title: Schema.String
}) {
	// Whether a phone of this owner, whose account Gateway checked as this role, may show the notice.
	static reaches(notice: Notice, owner: UserId, role: RecipientRoles[number]) {
		if (notice.audience === 'members') return true
		if (notice.audience === 'admin') return role === 'admin'
		return notice.audience.owner === owner
	}
}

export class Registered extends Schema.Class<Registered, {readonly brand: unique symbol}>('runtime/Registered')({
	...NotificationToken.fields,
	delivered: Schema.fromJsonString(Schema.Array(Schema.String)),
	owner: UserId,
	sentAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	session: Schema.OptionFromNullOr(SessionId)
}) {
	// The receipts still open, and the notices this phone has not been sent yet unless its cooldown is still running.
	static pending(
		device: Registered,
		notices: readonly Notice[],
		role: RecipientRoles[number],
		now: DateTime.Utc,
		cooldown: Duration.Input
	) {
		const eligible = Array.filter(notices, notice => Notice.reaches(notice, device.owner, role))
		const keys = HashSet.fromIterable(Array.flatMap(eligible, Struct.get('keys')))
		const kept = Array.filter(device.delivered, key => HashSet.has(keys, key))
		const previous = HashSet.fromIterable(kept)
		// Approval requests can expire within Gateway's normal cooldown. A faster
		// reminder must not acknowledge unrelated alerts we did not send.
		const pending = Array.filter(eligible, notice => {
			const wait = Option.contains(notice.path, '/?section=people') ? '1 minute' : cooldown
			if (Option.exists(device.sentAt, at => pipe(at, DateTime.addDuration(wait), DateTime.isGreaterThan(now)))) {
				return false
			}
			return Array.some(notice.keys, key => !HashSet.has(previous, key))
		})
		return {kept, open: Array.dedupe(Array.appendAll(kept, Array.flatMap(pending, Struct.get('keys')))), pending}
	}

	static recipient(this: void, device: Registered) {
		return Recipient.make({owner: device.owner, session: device.session})
	}
}

export const notificationStore = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const apns = yield* Apns
	// The worker runs one batch at a time. Skip only phones registered again while Gateway was answering.
	const changed = MutableHashSet.empty<ApnsToken>()
	const register = SqlSchema.void({
		Request: Schema.Struct({...NotificationToken.fields, owner: UserId, session: Registered.fields.session}),
		execute: device => sql`INSERT INTO notification_devices ${sql.insert(device)} ON CONFLICT(token) DO UPDATE SET
			owner = excluded.owner, session = excluded.session,
			delivered = CASE WHEN owner = excluded.owner THEN delivered ELSE '[]' END,
			sentAt = CASE WHEN owner = excluded.owner THEN sentAt ELSE NULL END
			WHERE owner <> excluded.owner OR session IS NOT excluded.session`
	})
	const targets = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Registered,
		execute: () => sql`SELECT * FROM notification_devices`
	})
	// A receipt follows the same owner across session renewal. Revocation still requires the exact registration.
	const save = SqlSchema.void({
		Request: Registered,
		execute: device => sql`UPDATE notification_devices SET delivered = ${device.delivered}, sentAt = ${device.sentAt}
			WHERE token = ${device.token} AND owner = ${device.owner}`
	})
	const forget = SqlSchema.void({
		Request: Registered,
		execute: device => sql`DELETE FROM notification_devices WHERE token = ${device.token}
			AND owner = ${device.owner} AND session IS ${device.session}`
	})
	return {
		deliver: Effect.fnUntraced(
			function* (
				device: Registered,
				notices: readonly Notice[],
				role: RecipientRoles[number],
				options: {app: string; cooldown: Duration.Input; quiet: boolean}
			) {
				if (MutableHashSet.has(changed, Redacted.value(device.token))) return
				if (role === 'denied') return yield* Effect.asVoid(forget(device))
				const now = yield* DateTime.now
				const delivery = Registered.pending(device, notices, role, now, options.cooldown)
				if (delivery.kept.length !== device.delivered.length) {
					yield* save(Registered.make(Struct.assign(device, {delivered: delivery.kept})))
				}
				if (!Array.isReadonlyArrayNonEmpty(delivery.pending)) return
				const first = Array.headNonEmpty(delivery.pending)
				const path = pipe(
					delivery.pending,
					Array.findFirst(item => Option.isSome(item.path)),
					Option.flatMap(Struct.get('path'))
				)
				const alert = {
					body: pipe(delivery.pending, Array.map(Struct.get('body')), Array.join(' ')),
					title: delivery.pending.length === 1 ? first.title : 'Multiple issues need attention'
				}
				if (MutableHashSet.has(changed, Redacted.value(device.token))) return
				const answer = yield* apns.sendToDevice(
					{bundle: bundleIds(options.app).release, token: device.token},
					'alert',
					{
						...Option.match(path, {onNone: () => ({}), onSome: destination => ({path: destination})}),
						aps: {alert, ...(options.quiet ? {'interruption-level': 'passive'} : {sound: 'default'})}
					},
					options.quiet ? 5 : 10,
					Option.some(options.app)
				)
				// Portfolio's room throttles visits in memory. Even an acceptance time would record a visit.
				if (ApnsAnswer.isAnyOf(['Accepted'])(answer) && !options.quiet) {
					yield* save(Registered.make(Struct.assign(device, {delivered: delivery.open, sentAt: Option.some(now)})))
				}
				if (ApnsAnswer.isAnyOf(['DeadToken'])(answer)) yield* forget(device)
			},
			Effect.catch(() => Effect.logWarning('Notification delivery failed for a device'))
		),
		register: Effect.fnUntraced(function* (device: Parameters<typeof register>[0]) {
			yield* register(device)
			MutableHashSet.add(changed, Redacted.value(device.token))
		}),
		targets: Effect.fnUntraced(function* () {
			MutableHashSet.clear(changed)
			return yield* targets()
		})
	}
})

// One scan per app and one machine-only Gateway check for the batch. A failed read leaves all receipts alone.
export function layerNotifications<E, R>(options: {
	readonly app: string
	readonly cooldown: Duration.Input
	readonly eligible: (owner: UserId, admin: boolean) => boolean
	readonly events: Stream.Stream<void, never, R>
	readonly quiet?: true
	readonly read: (owners: readonly UserId[]) => Effect.Effect<readonly Notice[], E, R>
}) {
	return Layer.provide(
		layerHttp(
			Effect.gen(function* () {
				const store = yield* notificationStore
				const digest = yield* Digest.Digest
				const domain = (yield* Origins).domain
				const home = yield* Config.option(Config.String('HOME'))
				const path = yield* Path.Path
				const directory = yield* dataDirectory
				const enabled =
					(yield* Apns).enabled &&
					Option.isSome(domain) &&
					Option.exists(home, root => directory === path.join(root, '.deslop', options.app)) &&
					!Number.between(yield* Config.Port('PORT'), {maximum: 29_999, minimum: 20_000})
				const check = Effect.gen(function* () {
					const devices = yield* store.targets()
					if (Array.isReadonlyArrayEmpty(devices)) return
					const notices = yield* options.read(Array.dedupe(Array.map(devices, Struct.get('owner'))))
					const now = yield* DateTime.now
					const candidates = Array.filter(devices, device => {
						const delivery = Registered.pending(device, notices, 'admin', now, options.cooldown)
						return delivery.kept.length !== device.delivered.length || Array.isReadonlyArrayNonEmpty(delivery.pending)
					})
					if (Array.isReadonlyArrayEmpty(candidates)) return
					const recipients = Array.map(candidates, Registered.recipient)
					const request = yield* HttpClientRequest.bodyJson(
						HttpClientRequest.post(new URL(RECIPIENTS_PATH, (yield* Effect.fromOption(domain)).gateway)),
						yield* Schema.encodeEffect(Recipients)(recipients)
					)
					const roles = yield* fetchDecoded(request, okJson(RecipientRoles), '10 seconds')
					if (roles.length !== candidates.length) {
						return yield* Effect.logWarning('Gateway returned an incomplete device check')
					}
					// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- store.deliver logs and recovers inside the device callback, so delivery to another device can continue.
					yield* Effect.forEach(
						candidates,
						(device, index) => {
							const role = roles[index] ?? 'denied'
							return store.deliver(
								device,
								notices,
								options.eligible(device.owner, role === 'admin') ? role : 'denied',
								{app: options.app, cooldown: options.cooldown, quiet: options.quiet === true}
							)
						},
						{concurrency: 4, discard: true}
					)
				})
				if (enabled) {
					yield* options.events.pipe(
						Stream.runForEach(() => Effect.catch(check, () => Effect.logWarning('Notifications could not be checked'))),
						Effect.withTracerEnabled(options.quiet !== true),
						Effect.forkScoped
					)
				}
				const eligible = Effect.map(CurrentUser, user => enabled && options.eligible(user.id, user.admin))
				return [
					route.member(
						'GET',
						NOTIFICATIONS_PATH,
						Effect.flatMap(eligible, allowed =>
							Effect.map(
								HttpServerResponse.schemaJson(Schema.Boolean)(allowed),
								HttpServerResponse.setHeader('cache-control', 'no-store')
							)
						)
					),
					route.member(
						'POST',
						NOTIFICATIONS_PATH,
						Effect.gen(function* () {
							if (!(yield* eligible)) return HttpServerResponse.empty({status: 403})
							const request = yield* HttpServerRequest.HttpServerRequest
							const secret = identifyRequestOf(request.headers, 'verify').session
							const session = Option.isNone(secret)
								? Option.none<SessionId>()
								: Option.some(
										SessionId.make(
											Base64Url.encode(
												yield* digest.digest(Digest.sha256, new TextEncoder().encode(Redacted.value(secret.value)))
											)
										)
									)
							const input = yield* HttpServerRequest.schemaBodyJson(NotificationToken)
							yield* store.register(Struct.assign(input, {owner: (yield* CurrentUser).id, session}))
							return HttpServerResponse.empty()
						}).pipe(
							Effect.catchTag('SqlError', () => Effect.succeed(HttpServerResponse.empty({status: 503}))),
							Effect.catch(() =>
								Effect.as(
									Effect.logWarning('Invalid notification registration'),
									HttpServerResponse.empty({status: 400})
								)
							)
						)
					)
				]
			})
		),
		[notificationMigrations, Layer.provide(Apns.layer, layerApnsClient), Digest.layerWebCrypto]
	)
}
