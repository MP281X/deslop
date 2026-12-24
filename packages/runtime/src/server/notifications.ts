import {
	Array,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Hash,
	HashSet,
	Layer,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Path,
	Predicate,
	Queue,
	Record,
	Redacted,
	Result,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {HttpClientRequest, HttpServerRequest, HttpServerResponse} from 'effect/http'
import type {HttpClient} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Apns, layerApnsClient} from '#server/apns.ts'
import {Auth, identifyRequestOf, route} from '#server/auth.ts'
import {layerHttp} from '#server/http.ts'
import {notificationMigrations} from '#server/notification-migrations.ts'
import {Origins} from '#server/origins.ts'
import {everySoOften} from '#server/rounds.ts'
import {SCRATCH_PORTS} from '#server/scratch.ts'
import {dataDirectory} from '#server/store.ts'
import {ApnsAnswer} from '#shared/apns.ts'
import {ACTIVE_SESSIONS_PATH, SessionId, SessionIds, failureOptions} from '#shared/auth.ts'
import {bundleIds} from '#shared/bundle-id.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {
	BUTTON_ACTIONS,
	NOTIFICATION_ACTIONS_PATH,
	NOTIFICATIONS_PATH,
	NoticeActionRequest,
	NoticeButtons,
	NoticeLevel,
	NotificationToken
} from '#shared/notifications.ts'
import type {NoticeAction} from '#shared/notifications.ts'

// How far each level interrupts, so an update that does not raise it arrives quietly.
const INTERRUPTS = {active: 1, passive: 0, 'time-sensitive': 2} as const satisfies Record<NoticeLevel, number>

// A muted incident stays on the phone but sends nothing more for this long.
export const MUTE = Duration.hours(1)
// A closed receipt still holds back reopening the same incident, and telling a lasting notice again for as long as the app names it.
const RECEIPT_MEMORY = Duration.days(7)

// One incident of one app, such as a failing route, a refused key or a visit. It is the phone's notification identifier too.
export type NoticeId = typeof NoticeId.Type
export const NoticeId = pipe(Schema.NonEmptyString, Schema.brand('NoticeId'))

// One incident's notification: a later notice with the same id replaces the one shown instead of stacking.
// `subject` names what a button acts on and never leaves the server.
export class Notice extends Schema.Class<Notice, {readonly brand: unique symbol}>('runtime/Notice')({
	actions: Schema.OptionFromOptionalKey(NoticeButtons).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	body: Schema.String,
	// The browser session the notice is about is not news to the phone signed in with it.
	except: Schema.OptionFromOptionalKey(SessionId).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	id: NoticeId,
	// News rather than an incident, such as a new chapter: told once and again whenever it changes, never withdrawn, and not told to a phone that registers later.
	lasting: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	level: NoticeLevel.pipe(Schema.withConstructorDefault(Effect.succeed('active' as const))),
	// What an `open` button opens, such as Scope at the crashing app's logs.
	link: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// The screen a tap opens, as the app's own URL path; the web serves the same path.
	path: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// How long after this incident last opened it may open again; the app's cooldown otherwise.
	reopen: Schema.OptionFromOptionalKey(Schema.Duration).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Only replaces the notification of the same id already on a phone, never opens one: a recovery or a summary.
	replaces: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// What alone makes it worth telling again, such as a gate, in place of its title and level.
	revision: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	subject: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	thread: Schema.String,
	title: Schema.String
}) {
	// What makes a notice worth sending again. A body that only counts on, such as runs failed or minutes so far, is not.
	static print(notice: Notice) {
		// The last separator is part of every receipt already stored.
		return Option.getOrElse(notice.revision, () => `${Hash.string(`${notice.title}\u0000${notice.level}\u0000`)}`)
	}

	static allows(notice: Notice, action: NoticeAction) {
		return Option.exists(notice.actions, buttons => Array.contains(BUTTON_ACTIONS[buttons], action))
	}
}

// Apple's collapse identifier holds at most 64 bytes; a longer id is shortened to a stable hash.
export function collapseOf(id: NoticeId) {
	return new TextEncoder().encode(id).length <= 64 ? id : `h:${Hash.string(id)}`
}

// What the phone shows and reads: the alert, how it interrupts, its stack and buttons, and where a tap goes.
export function noticePayload(notice: Notice) {
	return {
		aps: {
			alert: {body: notice.body, title: notice.title},
			'interruption-level': notice.level,
			...(notice.level === 'passive' ? {} : {sound: 'default'}),
			'thread-id': notice.thread,
			...Option.match(notice.actions, {onNone: () => ({}), onSome: buttons => ({category: `deslop.${buttons}`})})
		},
		id: notice.id,
		...Option.match(notice.link, {onNone: () => ({}), onSome: link => ({link})}),
		...Option.match(notice.path, {onNone: () => ({}), onSome: path => ({path})})
	}
}

// Apple delivers passive pushes when it suits the phone's power; the rest at once.
export function noticePriority(notice: Notice) {
	return notice.level === 'passive' ? (5 as const) : (10 as const)
}

// What one phone was last sent for an incident: when it opened or last closed, whether it is still shown, what it said and how loudly.
export class Receipt extends Schema.Class<Receipt, {readonly brand: unique symbol}>('runtime/Receipt')({
	at: Schema.Finite,
	id: NoticeId,
	level: NoticeLevel,
	open: Schema.Boolean,
	print: Schema.String
}) {
	// News that was told: there is no incident to close.
	static told(notice: Notice, now: DateTime.Utc) {
		return Receipt.make({
			at: DateTime.toEpochMillis(now),
			id: notice.id,
			level: notice.level,
			open: false,
			print: Notice.print(notice)
		})
	}
}

// What a phone is owed: a notification sent or replaced, or one withdrawn.
export type Step = typeof Step.Type
export const Step = Schema.TaggedUnion({Send: {notice: Notice, receipt: Receipt}, Withdraw: {receipt: Receipt}})

export class Registered extends Schema.Class<Registered, {readonly brand: unique symbol}>('runtime/Registered')({
	receipts: Schema.fromJsonString(Schema.Array(Receipt)),
	// The hashed browser session it registered with; none from the tailnet.
	session: Schema.OptionFromNullOr(SessionId),
	starts: Schema.OptionFromNullOr(Schema.String),
	token: NotificationToken.fields.token
}) {
	static readonly table = 'notification_devices'

	// The sends and withdrawals one phone is owed, in order, and the receipts it keeps meanwhile.
	// A new incident opens, a changed one replaces itself, a recovery replaces only what the phone shows, and an incident gone without one is withdrawn.
	static plan(
		device: Registered,
		notices: readonly Notice[],
		now: DateTime.Utc,
		options: {readonly cooldown: Duration.Input; readonly muted: (id: NoticeId) => boolean}
	) {
		const millis = DateTime.toEpochMillis(now)
		const cooldown = Duration.fromInputUnsafe(options.cooldown)
		const reaching = Array.filter(
			notices,
			notice => !Option.exists(notice.except, session => Option.contains(device.session, session))
		)
		const current = HashSet.fromIterable(Array.map(reaching, Struct.get('id')))
		const kept = Array.filter(
			device.receipts,
			receipt =>
				receipt.open || HashSet.has(current, receipt.id) || millis - receipt.at < Duration.toMillis(RECEIPT_MEMORY)
		)
		const receipts = Record.fromIterableBy(kept, Struct.get('id'))
		return {
			kept,
			steps: pipe(
				reaching,
				Array.flatMap(notice => {
					// A mute silences the incident, never its recovery.
					if (!notice.replaces && options.muted(notice.id)) return Array.empty<Step>()
					const print = Notice.print(notice)
					const previous = Option.fromUndefinedOr(receipts[notice.id])
					const open = Option.filter(previous, Struct.get('open'))
					if (notice.lasting) {
						return Option.exists(previous, receipt => receipt.print === print)
							? Array.empty<Step>()
							: Array.of<Step>(Step.cases.Send.make({notice, receipt: Receipt.told(notice, now)}))
					}
					if (notice.replaces || Option.isSome(open)) {
						return pipe(
							open,
							Option.filter(receipt => receipt.print !== print),
							// An update that does not raise the level replaces the alert quietly; a recovery closes it, and any reopening waits from then.
							Option.map(receipt =>
								Step.cases.Send.make({
									notice:
										INTERRUPTS[notice.level] > INTERRUPTS[receipt.level]
											? notice
											: Notice.make(Struct.assign(notice, {level: 'passive' as const})),
									receipt: Receipt.make(
										Struct.assign(receipt, {
											at: notice.replaces ? millis : receipt.at,
											level: notice.level,
											open: !notice.replaces,
											print
										})
									)
								})
							),
							Option.toArray
						)
					}
					const wait = Duration.toMillis(Option.getOrElse(notice.reopen, () => cooldown))
					if (Option.exists(previous, receipt => millis - receipt.at < wait)) return Array.empty<Step>()
					return Array.of<Step>(
						Step.cases.Send.make({
							notice,
							receipt: Receipt.make({at: millis, id: notice.id, level: notice.level, open: true, print})
						})
					)
				}),
				Array.appendAll(
					pipe(
						kept,
						Array.filter(receipt => receipt.open && !HashSet.has(current, receipt.id)),
						Array.map(receipt =>
							Step.cases.Withdraw.make({receipt: Receipt.make(Struct.assign(receipt, {at: millis, open: false}))})
						)
					)
				)
			)
		}
	}
}

// The phones an app reaches: registering one, forgetting it, whether it is still signed in, and what each was told.
export class NotificationDevices extends Context.Service<NotificationDevices>()(
	'@deslop/runtime/server/notifications/NotificationDevices',
	{
		make: Effect.gen(function* () {
			const sql = yield* SqlClient.SqlClient
			const apns = yield* Apns
			const domain = (yield* Origins).domain
			const http = yield* Effect.context<HttpClient.HttpClient>()
			// A phone keeps what it was told when it registers again; an app's new push-to-start token takes over from its last.
			const register = SqlSchema.void({
				Request: Registered,
				execute: device => sql`INSERT INTO notification_devices ${sql.insert(device)}
					ON CONFLICT(starts) DO UPDATE SET token = excluded.token, session = excluded.session
					ON CONFLICT(token) DO UPDATE SET session = excluded.session`
			})
			// One step, so a phone forgotten just before is answered as unknown rather than taken for one that still has its receipts.
			const renew = SqlSchema.findOneOption({
				Request: Registered,
				Result: Schema.Struct({token: Registered.fields.token}),
				execute: device => sql`UPDATE notification_devices SET session = ${device.session}
					WHERE token = ${device.token} RETURNING token`
			})
			const list = SqlSchema.findAll({
				Request: Schema.Void,
				Result: Registered,
				execute: () => sql`SELECT token, session, starts, receipts FROM notification_devices`
			})
			// Apple may answer after the phone renewed its session or its push-to-start token: the receipts stay with it.
			const save = SqlSchema.void({
				Request: Registered,
				execute: device => sql`UPDATE notification_devices SET receipts = ${device.receipts}
					WHERE token = ${device.token} OR starts = ${device.starts}`
			})
			// Only the registration that was checked: one made since stays.
			const forget = SqlSchema.void({
				Request: Registered,
				execute: device => sql`DELETE FROM notification_devices WHERE token = ${device.token}
					AND session IS ${device.session}`
			})
			const active = Effect.fnUntraced(function* (sessions: readonly SessionId[]) {
				if (Array.isReadonlyArrayEmpty(sessions)) return sessions
				const url = new URL(ACTIVE_SESSIONS_PATH, (yield* Effect.fromOption(domain)).gateway)
				const request = yield* HttpClientRequest.bodyJson(HttpClientRequest.post(url), sessions)
				return yield* Effect.provideContext(fetchDecoded(request, okJson(SessionIds), '10 seconds'), http)
			})
			return {
				deliver: Effect.fn('NotificationDevices.deliver')(
					function* (
						device: Registered,
						notices: readonly Notice[],
						settings: {app: string; cooldown: Duration.Input; muted: (id: NoticeId) => boolean}
					) {
						const plan = Registered.plan(device, notices, yield* DateTime.now, settings)
						const receipts = MutableRef.make(Record.fromIterableBy(plan.kept, Struct.get('id')))
						const record = Effect.suspend(() =>
							save(Registered.make(Struct.assign(device, {receipts: Record.values(MutableRef.get(receipts))})))
						)
						if (plan.kept.length !== device.receipts.length) yield* record
						const target = {bundle: bundleIds(settings.app).release, token: device.token}
						for (const step of plan.steps) {
							const answer = yield* Step.match(step, {
								Send: send =>
									apns.sendToDevice(
										target,
										'alert',
										noticePayload(send.notice),
										noticePriority(send.notice),
										Option.some(collapseOf(send.notice.id))
									),
								// A silent push the phone answers by removing the notification it shows under this identifier.
								Withdraw: withdrawal =>
									apns.sendToDevice(
										target,
										'background',
										{aps: {'content-available': 1}, withdraw: collapseOf(withdrawal.receipt.id)},
										5,
										Option.none()
									)
							}).pipe(
								Effect.asSome,
								// The next round tries it again; the others still go out.
								Effect.catch(() => Effect.as(Effect.logWarning('A push did not reach Apple'), Option.none()))
							)
							if (Option.exists(answer, ApnsAnswer.isAnyOf(['DeadToken']))) return yield* Effect.asVoid(forget(device))
							// A refused or oversized push would only be refused again: it counts as sent, so it is not repeated every round. Each is recorded before the next goes out, so one that fails repeats none before it.
							if (Option.exists(answer, ApnsAnswer.isAnyOf(['Accepted', 'Refused', 'TooLarge']))) {
								MutableRef.update(receipts, Record.set(step.receipt.id, step.receipt))
								yield* record
							}
						}
					},
					Effect.catch(() => Effect.logWarning('Notification delivery failed for a device'))
				),
				forget,
				list: list(),
				register,
				renew,
				save,
				// Tells the phones whose session ended from those still signed in; one on the tailnet has none to end. Without Gateway's answer it fails, so nothing is sent and nobody is forgotten.
				signedIn: Effect.fn('NotificationDevices.signedIn')(function* (devices: readonly Registered[]) {
					const live = yield* active(Array.flatMap(devices, device => Option.toArray(device.session)))
					function stands(device: Registered) {
						return Option.match(device.session, {
							onNone: Function.constTrue,
							onSome: session => Array.contains(live, session)
						})
					}
					return {gone: Array.filter(devices, Predicate.not(stands)), kept: Array.filter(devices, stands)}
				})
			}
		})
	}
) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), [notificationMigrations, layerApnsClient])
}

// Whether this server may reach phones: it holds the push key and runs on the live data, never on a test port.
const mayDeliver = Effect.fnUntraced(function* (app: string) {
	const home = yield* Config.option(Config.String('HOME'))
	const path = yield* Path.Path
	const directory = yield* dataDirectory
	return (
		(yield* Apns).enabled &&
		Option.isSome((yield* Origins).domain) &&
		Option.exists(home, root => directory === path.join(root, '.deslop', app)) &&
		!Number.between(yield* Config.Port('PORT'), SCRATCH_PORTS)
	)
})

// Where every phone registers, for alerts or to have Live Activities started. `told` is the news a phone new here counts as told already.
export const registrationRoutes = Effect.fn('Notifications.registrationRoutes')(function* <E, E2, R2>(options: {
	readonly app: string
	readonly registered: (device: Registered) => Effect.Effect<void, E>
	readonly told: Effect.Effect<readonly Receipt[], E2, R2>
}) {
	const devices = yield* NotificationDevices
	const digest = yield* Digest.Digest
	const enabled = yield* mayDeliver(options.app)
	return [
		route.member(
			'GET',
			NOTIFICATIONS_PATH,
			Effect.map(
				HttpServerResponse.schemaJson(Schema.Boolean)(enabled),
				HttpServerResponse.setHeader('cache-control', 'no-store')
			)
		),
		route.member(
			'POST',
			NOTIFICATIONS_PATH,
			Effect.gen(function* () {
				if (!enabled) return HttpServerResponse.empty({status: 403})
				const request = yield* HttpServerRequest.HttpServerRequest
				// Read first, so a body that arrives late cannot put a session that ended meanwhile over a new one.
				const input = yield* HttpServerRequest.schemaBodyJson(NotificationToken)
				const account = yield* Effect.result((yield* Auth).recheck(request.headers))
				if (Result.isFailure(account)) return HttpServerResponse.empty(failureOptions(account.failure))
				// A tailnet phone may still send a session that ended: it is let in without one, so none is kept.
				const secret = account.success.signOut
					? identifyRequestOf(request.headers, 'verify').session
					: Option.none<Redacted.Redacted>()
				const session = Option.isNone(secret)
					? Option.none<SessionId>()
					: Option.some(
							SessionId.make(
								Base64Url.encode(
									yield* digest.digest(Digest.sha256, new TextEncoder().encode(Redacted.value(secret.value)))
								)
							)
						)
				const device = Registered.make({receipts: [], session, starts: input.starts, token: input.token})
				if (Option.isNone(yield* devices.renew(device))) {
					yield* devices.register(Registered.make(Struct.assign(device, {receipts: yield* options.told})))
				}
				yield* options.registered(device)
				return HttpServerResponse.empty()
			}).pipe(
				Effect.catchTag('SqlError', () => Effect.succeed(HttpServerResponse.empty({status: 503}))),
				Effect.catch(() =>
					Effect.as(Effect.logWarning('Invalid notification registration'), HttpServerResponse.empty({status: 400}))
				)
			)
		)
	]
})

// One scan per app and one Gateway check for the batch. A failed read leaves all receipts alone.
export function layerNotifications<E, R, E2 = never, R2 = never>(options: {
	readonly act?: (request: {
		readonly action: Exclude<NoticeAction, 'mute'>
		readonly notice: Notice
	}) => Effect.Effect<void, E2, R2>
	readonly app: string
	readonly cooldown: Duration.Input
	readonly every: Duration.Input
	readonly read: () => Effect.Effect<readonly Notice[], E, R>
	readonly when?: Stream.Stream<unknown, never, R> | undefined
}) {
	return Layer.provide(
		layerHttp(
			Effect.gen(function* () {
				const store = yield* NotificationDevices
				const enabled = yield* mayDeliver(options.app)
				// Until when each incident is muted, as disposable as the hour that lasts.
				const mutes = MutableHashMap.empty<NoticeId, number>()
				// A pressed button checks again at once, so its effect reaches the phone without waiting for the next tick.
				const wake = yield* Queue.sliding<void>(1)
				const check = Effect.gen(function* () {
					const devices = yield* store.list
					if (Array.isReadonlyArrayEmpty(devices)) return false
					const notices = yield* options.read()
					const now = yield* DateTime.now
					function muted(id: NoticeId) {
						return pipe(
							mutes,
							MutableHashMap.get(id),
							Option.exists(until => until > DateTime.toEpochMillis(now))
						)
					}
					// Gateway is asked only about phones owed something.
					const candidates = Array.filter(devices, device => {
						const plan = Registered.plan(device, notices, now, {cooldown: options.cooldown, muted})
						return plan.kept.length !== device.receipts.length || Array.isReadonlyArrayNonEmpty(plan.steps)
					})
					if (Array.isReadonlyArrayEmpty(candidates)) return false
					const asked = yield* store.signedIn(candidates)
					yield* Effect.forEach(asked.gone, store.forget, {concurrency: 1, discard: true})
					// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- store.deliver logs and recovers inside the device callback, so delivery to another device can continue.
					yield* Effect.forEach(
						asked.kept,
						device => store.deliver(device, notices, {app: options.app, cooldown: options.cooldown, muted}),
						{concurrency: 4, discard: true}
					)
					return true
				})
				if (enabled) {
					yield* everySoOften(
						'Notifications.check',
						{
							every: options.every,
							failed: 'Notifications could not be checked',
							when: Stream.merge(options.when ?? Stream.empty, Stream.fromQueue(wake))
						},
						check
					)
				}
				// A button pressed on the phone: the notice must still reach that phone, offer that button and be current.
				const act = Effect.fnUntraced(function* (request: NoticeActionRequest) {
					const device = Array.filter(
						yield* store.list,
						found => Redacted.value(found.token) === Redacted.value(request.token)
					)
					if (Array.isReadonlyArrayEmpty(device)) return 404
					if (Array.isReadonlyArrayEmpty((yield* store.signedIn(device)).kept)) return 403
					const notice = Option.getOrUndefined(
						Array.findFirst(
							yield* options.read(),
							found => found.id === request.notice && !found.replaces && Notice.allows(found, request.action)
						)
					)
					if (Predicate.isUndefined(notice)) return 404
					if (request.action === 'mute') {
						const until = DateTime.toEpochMillis(DateTime.addDuration(yield* DateTime.now, MUTE))
						MutableHashMap.set(mutes, notice.id, until)
						return 204
					}
					if (Predicate.isUndefined(options.act)) return 404
					yield* options.act({action: request.action, notice})
					Queue.offerUnsafe(wake, undefined)
					return 204
				})
				return [
					...(yield* registrationRoutes({
						app: options.app,
						registered: () => Effect.void,
						told: Effect.gen(function* () {
							const now = yield* DateTime.now
							return pipe(
								yield* options.read(),
								Array.filter(Struct.get('lasting')),
								Array.map(notice => Receipt.told(notice, now))
							)
						})
					})),
					// The phone may press a button while the app is closed and holds no session then: its push token identifies it.
					route.public(
						'POST',
						NOTIFICATION_ACTIONS_PATH,
						Effect.catch(
							Effect.gen(function* () {
								if (!enabled) return HttpServerResponse.empty({status: 404})
								const request = yield* HttpServerRequest.schemaBodyJson(NoticeActionRequest)
								return HttpServerResponse.empty({status: yield* act(request)})
							}),
							() =>
								Effect.as(
									Effect.logWarning('A notification action could not be completed'),
									HttpServerResponse.empty({status: 400})
								)
						)
					)
				]
			})
		),
		[Layer.provideMerge(NotificationDevices.layer, Layer.provide(Apns.layer, layerApnsClient)), Digest.layerWebCrypto]
	)
}
