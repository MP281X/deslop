import {
	Array,
	Clock,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Filter,
	Function,
	Hash,
	HashSet,
	Layer,
	MutableRef,
	Option,
	Predicate,
	PubSub,
	Record,
	Redacted,
	Result,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {HttpClient, HttpClientRequest, HttpServerRequest, HttpServerResponse} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Apns, layerApnsClient} from '#server/apns.ts'
import {Auth, route, sessionIdOf} from '#server/auth.ts'
import {identifyRequestOf} from '#server/callers.ts'
import {layerHttp} from '#server/http.ts'
import {machineClient} from '#server/machine.ts'
import {notificationMigrations} from '#server/notification-migrations.ts'
import {Origins} from '#server/origins.ts'
import {Owner, Phones} from '#server/owner.ts'
import {appName} from '#server/package.ts'
import {everySoOften} from '#server/rounds.ts'
import {ApnsAnswer} from '#shared/apns.ts'
import type {MemberAccess} from '#shared/auth.ts'
import {ACTIVE_SESSIONS_PATH, SessionId, SessionIds, SessionsAsked, failureOptions} from '#shared/auth.ts'
import {bundleIds} from '#shared/bundle-id.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {NOTIFICATIONS_PATH, NoticeLevel, NotificationToken} from '#shared/notifications.ts'

// How far each level interrupts, so an update that does not raise it arrives quietly.
const INTERRUPTS = {active: 1, passive: 0, 'time-sensitive': 2} as const satisfies Record<NoticeLevel, number>

// A closed receipt still holds back reopening the same incident, and telling a lasting notice again for as long as the app names it.
const RECEIPT_MEMORY = Duration.days(7)

// One incident of one app, such as a failing route, a refused key or a visit. It is the phone's notification identifier too.
export type NoticeId = typeof NoticeId.Type
export const NoticeId = pipe(Schema.NonEmptyString, Schema.brand('NoticeId'))

// One incident's notification: a later notice with the same id replaces the one shown instead of stacking.
export class Notice extends Schema.Class<Notice, {readonly brand: unique symbol}>('runtime/Notice')({
	// News published before a phone first registered is not owed to it.
	announcedAt: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis).pipe(
		Schema.withConstructorDefault(Effect.succeedNone)
	),
	body: Schema.String,
	// The browser session the notice is about is not news to the phone signed in with it.
	except: Schema.OptionFromOptionalKey(SessionId).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	id: NoticeId,
	// News rather than an incident, such as a new chapter: told once and again whenever it changes, never withdrawn.
	lasting: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	level: NoticeLevel.pipe(Schema.withConstructorDefault(Effect.succeed('active' as const))),
	// The screen a tap opens, as the app's own URL path; the web serves the same path.
	path: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// How long after this incident last opened it may open again; the app's cooldown otherwise.
	reopen: Schema.OptionFromOptionalKey(Schema.Duration).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Only replaces the notification of the same id already on a phone, never opens one: a recovery or a summary.
	replaces: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	// What alone makes it worth telling again, such as a gate, in place of its title and level.
	revision: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	thread: Schema.String,
	title: Schema.String
}) {
	// What makes a notice worth sending again. A body that only counts on, such as runs failed or minutes so far, is not.
	static print(notice: Notice) {
		// The last separator is part of every receipt already stored.
		return Option.getOrElse(notice.revision, () => `${Hash.string(`${notice.title}\u0000${notice.level}\u0000`)}`)
	}
}

// Apple's collapse identifier holds at most 64 bytes; a longer id is shortened to a stable hash.
export function collapseOf(id: NoticeId) {
	return new TextEncoder().encode(id).length <= 64 ? id : `h:${Hash.string(id)}`
}

// What the phone shows and reads: the alert, how it interrupts, its stack, and where a tap goes.
export function noticePayload(notice: Notice) {
	return {
		aps: {
			alert: {body: notice.body, title: notice.title},
			'interruption-level': notice.level,
			...(notice.level === 'passive' ? {} : {sound: 'default'}),
			'thread-id': notice.thread
		},
		id: notice.id,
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
	print: Schema.String,
	// Closed by a word in its place, which the phone still shows and a later one may replace.
	replaced: Schema.Boolean.pipe(
		Schema.withDecodingDefaultKey(Effect.succeed(false)),
		Schema.withConstructorDefault(Effect.succeed(false))
	)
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

type Step = typeof Step.Type
// What a phone is owed: a notification sent or replaced, or one withdrawn.
export const Step = Schema.TaggedUnion({Send: {notice: Notice, receipt: Receipt}, Withdraw: {receipt: Receipt}})

export class Registered extends Schema.Class<Registered, {readonly brand: unique symbol}>('runtime/Registered')({
	receipts: Schema.fromJsonString(Schema.Array(Receipt)),
	registeredAt: Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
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
		options: {readonly cooldown: Duration.Input}
	) {
		const millis = DateTime.toEpochMillis(now)
		const cooldown = Duration.fromInputUnsafe(options.cooldown)
		const reaching = Array.filter(
			notices,
			notice =>
				!Option.exists(notice.announcedAt, at => DateTime.toEpochMillis(at) < device.registeredAt) &&
				!Option.exists(notice.except, session => Option.contains(device.session, session))
		)
		const current = HashSet.fromIterable(Array.map(reaching, Struct.get('id')))
		const kept = Array.filter(
			device.receipts,
			receipt =>
				receipt.open || HashSet.has(current, receipt.id) || millis - receipt.at < Duration.toMillis(RECEIPT_MEMORY)
		)
		const receipts = Record.fromIterableBy(kept, Struct.get('id'))
		return {
			device,
			kept,
			receipts,
			steps: pipe(
				reaching,
				Array.flatMap(notice => {
					const print = Notice.print(notice)
					const previous = Option.fromUndefinedOr(receipts[notice.id])
					const shown = Option.filter(previous, receipt => receipt.open || (notice.replaces && receipt.replaced))
					if (notice.lasting) {
						return Option.exists(previous, receipt => receipt.print === print)
							? Array.empty<Step>()
							: Array.of<Step>(Step.cases.Send.make({notice, receipt: Receipt.told(notice, now)}))
					}
					if (notice.replaces || Option.isSome(shown)) {
						return pipe(
							shown,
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
											at: notice.replaces && receipt.open ? millis : receipt.at,
											level: notice.level,
											open: !notice.replaces,
											print,
											replaced: notice.replaces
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
			const http = yield* machineClient
			// A phone keeps what it was told when it registers again; an app's new push-to-start token takes over from its last.
			const register = SqlSchema.void({
				Request: Registered,
				execute: device => sql`INSERT INTO notification_devices ${sql.insert(device)}
					ON CONFLICT(starts) DO UPDATE SET token = excluded.token, session = excluded.session
					ON CONFLICT(token) DO UPDATE SET session = excluded.session`
			})
			const list = SqlSchema.findAll({
				Request: Schema.Void,
				Result: Registered,
				execute: () => sql`SELECT token, session, starts, receipts, registeredAt FROM notification_devices`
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
			const letGo = SqlSchema.void({
				Request: Schema.Struct(Struct.pick(Registered.fields, ['token'])),
				execute: phone => sql`DELETE FROM notification_devices WHERE token = ${phone.token}`
			})
			const person = (yield* Owner).person
			const active = Effect.fnUntraced(function* (sessions: readonly SessionId[]) {
				if (Array.isReadonlyArrayEmpty(sessions)) return sessions
				const url = new URL(ACTIVE_SESSIONS_PATH, (yield* Effect.fromOption(domain)).gateway)
				const request = yield* HttpClientRequest.schemaBodyJson(SessionsAsked)(
					HttpClientRequest.post(url),
					SessionsAsked.make({person, sessions})
				)
				return yield* Effect.provideService(
					fetchDecoded(request, okJson(SessionIds), '10 seconds'),
					HttpClient.HttpClient,
					http
				)
			})
			// A phone reaches whoever used the app on it last: once it registers in another person's copy, this one lets it go.
			const phones = yield* Phones
			yield* phones.pipe(
				Stream.fromPubSub,
				Stream.filter(phone => !Equal.equals(phone.person, person)),
				Stream.runForEach(phone =>
					Effect.ignore(letGo(phone), {log: 'Warn', message: 'A phone someone else uses now could not be let go'})
				),
				Effect.forkScoped({startImmediately: true})
			)
			return {
				deliver: Effect.fn('NotificationDevices.deliver')(
					function* (plan: ReturnType<typeof Registered.plan>, app: string) {
						const receipts = MutableRef.make(plan.receipts)
						const record = Effect.suspend(() =>
							save(Registered.make(Struct.assign(plan.device, {receipts: Record.values(MutableRef.get(receipts))})))
						)
						if (plan.kept.length !== plan.device.receipts.length) yield* record
						const target = {bundle: bundleIds(app).release, token: plan.device.token}
						for (const step of plan.steps) {
							const answer = yield* Step.match(step, {
								Send: send =>
									apns.sendToDevice(target, 'alert', noticePayload(send.notice), {
										collapseId: Option.some(collapseOf(send.notice.id)),
										priority: noticePriority(send.notice)
									}),
								// A silent push the phone answers by removing the notification it shows under this identifier.
								Withdraw: withdrawal =>
									apns.sendToDevice(
										target,
										'background',
										{aps: {'content-available': 1}, withdraw: collapseOf(withdrawal.receipt.id)},
										{collapseId: Option.none(), priority: 5}
									)
							}).pipe(
								Effect.asSome,
								// The next round tries it again; the others still go out.
								Effect.catch(() => Effect.as(Effect.logWarning('A push did not reach Apple'), Option.none()))
							)
							if (Option.exists(answer, ApnsAnswer.isAnyOf(['DeadToken']))) {
								return yield* Effect.asVoid(forget(plan.device))
							}
							// A refused or oversized push would only be refused again: it counts as sent, so it is not repeated every round. Each is recorded before the next goes out, so one that fails repeats none before it.
							// A 403 is Apple refusing our key, not the push: it goes out once the key is right.
							if (
								Option.exists(
									answer,
									given => given.status !== 403 && ApnsAnswer.isAnyOf(['Accepted', 'Refused', 'TooLarge'])(given)
								)
							) {
								MutableRef.update(receipts, Record.set(step.receipt.id, step.receipt))
								yield* record
							}
						}
					},
					Effect.catch(() => Effect.logWarning('Notification delivery failed for a device'))
				),
				forget,
				list: list(),
				// Whether it did: in a person's own copy only a phone signed in as them does, so one that is not theirs keeps hearing what its own account hears.
				register: Effect.fn('NotificationDevices.register')(function* (device: Registered) {
					if (Option.isSome(person) && Array.isReadonlyArrayEmpty(yield* active(Option.toArray(device.session)))) {
						return false
					}
					yield* register(device)
					yield* PubSub.publish(phones, {person, token: device.token})
					return true
				}),
				save,
				// Tells the phones whose session ended from those still signed in; one on the tailnet has none to end. Without Gateway's answer it fails, so nothing is sent and nobody is forgotten.
				signedIn: Effect.fn('NotificationDevices.signedIn')(function* (devices: readonly Registered[]) {
					const live = HashSet.fromIterable(
						yield* active(Array.dedupe(Array.flatMap(devices, device => Option.toArray(device.session))))
					)
					const [kept, gone] = Array.partition(
						devices,
						Filter.fromPredicate(device =>
							Option.match(device.session, {onNone: Function.constTrue, onSome: session => HashSet.has(live, session)})
						)
					)
					return {gone, kept}
				})
			}
		})
	}
) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), [notificationMigrations, layerApnsClient])
}

// Where every phone registers, for alerts or to have Live Activities started.
export const registrationRoutes = Effect.fnUntraced(function* <E = never>(options: {
	readonly access: MemberAccess
	readonly registered?: (device: Registered) => Effect.Effect<void, E>
}) {
	const devices = yield* NotificationDevices
	const app = yield* appName
	const digest = yield* Digest.Digest
	const enabled = (yield* Apns).enabled
	return [
		route[options.access](
			'GET',
			NOTIFICATIONS_PATH,
			Effect.map(
				HttpServerResponse.schemaJson(Schema.Boolean)(enabled),
				HttpServerResponse.setHeader('cache-control', 'no-store')
			)
		),
		route[options.access](
			'POST',
			NOTIFICATIONS_PATH,
			Effect.catch(
				Effect.gen(function* () {
					if (!enabled) return HttpServerResponse.empty({status: 403})
					const request = yield* HttpServerRequest.HttpServerRequest
					// Read first, so a body that arrives late cannot put a session that ended meanwhile over a new one.
					const input = yield* Effect.result(HttpServerRequest.schemaBodyJson(NotificationToken))
					if (Result.isFailure(input)) return HttpServerResponse.empty({status: 400})
					const account = yield* Effect.result((yield* Auth).recheck(request.headers, options.access))
					if (Result.isFailure(account)) return HttpServerResponse.empty(failureOptions(account.failure))
					// A tailnet phone may still send a session that ended: it is let in without one, so none is kept.
					const secret = account.success.account.signOut
						? identifyRequestOf(app, request.headers, 'verify').session
						: Option.none<Redacted.Redacted>()
					const session = Option.isNone(secret)
						? Option.none<SessionId>()
						: Option.some(yield* sessionIdOf(digest, Redacted.value(secret.value)))
					const device = Registered.make({
						receipts: [],
						registeredAt: yield* Clock.currentTimeMillis,
						session,
						starts: input.success.starts,
						token: input.success.token
					})
					if ((yield* devices.register(device)) && Predicate.isNotUndefined(options.registered)) {
						yield* options.registered(device)
					}
					return HttpServerResponse.empty()
				}),
				() => Effect.as(Effect.logWarning('Notification registration failed'), HttpServerResponse.empty({status: 503}))
			)
		)
	]
})

// One scan per app and one Gateway check for the batch. A failed read leaves all receipts alone.
export function layerNotifications<E, R>(options: {
	// Whose phones hear it.
	readonly access: MemberAccess
	readonly cooldown: Duration.Input
	readonly every: Duration.Input
	readonly read: Effect.Effect<readonly Notice[], E, R>
	readonly when?: Stream.Stream<unknown, never, R> | undefined
}) {
	return Layer.provide(
		layerHttp(
			Effect.gen(function* () {
				const store = yield* NotificationDevices
				const app = yield* appName
				const enabled = (yield* Apns).enabled
				const check = Effect.gen(function* () {
					const devices = yield* store.list
					if (Array.isReadonlyArrayEmpty(devices)) return false
					const notices = yield* options.read
					const now = yield* DateTime.now
					// Gateway is asked only about phones owed something.
					const candidates = Array.flatMap(devices, device => {
						const plan = Registered.plan(device, notices, now, options)
						return plan.kept.length !== device.receipts.length || Array.isReadonlyArrayNonEmpty(plan.steps)
							? [plan]
							: []
					})
					if (Array.isReadonlyArrayEmpty(candidates)) return false
					const asked = yield* store.signedIn(Array.map(candidates, Struct.get('device')))
					yield* Effect.forEach(asked.gone, store.forget, {concurrency: 1, discard: true})
					const kept = HashSet.fromIterable(asked.kept)
					yield* pipe(
						candidates,
						Array.filter(plan => HashSet.has(kept, plan.device)),
						// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- store.deliver logs and recovers inside the device callback, so delivery to another device can continue.
						Effect.forEach(plan => store.deliver(plan, app), {concurrency: 4, discard: true})
					)
					return true
				})
				if (enabled) {
					yield* everySoOften(
						'Notifications.check',
						{every: options.every, failed: 'Notifications could not be checked', when: options.when},
						check
					)
				}
				return yield* registrationRoutes({access: options.access})
			})
		),
		[Layer.provideMerge(NotificationDevices.layer, Layer.provide(Apns.layer, layerApnsClient)), Digest.layerWebCrypto]
	)
}
