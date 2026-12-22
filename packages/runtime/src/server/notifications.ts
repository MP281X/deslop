import {
	Array,
	Config,
	DateTime,
	Duration,
	Effect,
	Hash,
	HashSet,
	Layer,
	MutableHashMap,
	MutableHashSet,
	MutableRef,
	Number,
	Option,
	Path,
	Predicate,
	Queue,
	Record,
	Redacted,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {HttpClientRequest, HttpServerRequest, HttpServerResponse} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Apns, layerApnsClient} from '#server/apns.ts'
import {identifyRequestOf, route} from '#server/auth.ts'
import {layerHttp} from '#server/http.ts'
import {notificationMigrations} from '#server/notification-migrations.ts'
import {Origins} from '#server/origins.ts'
import {SCRATCH_PORTS} from '#server/scratch.ts'
import {dataDirectory} from '#server/store.ts'
import type {ApnsToken} from '#shared/apns.ts'
import {ApnsAnswer} from '#shared/apns.ts'
import {CurrentUser, SessionId, UserId} from '#shared/auth.ts'
import {bundleIds} from '#shared/bundle-id.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {
	BUTTON_ACTIONS,
	NOTIFICATION_ACTIONS_PATH,
	NOTIFICATIONS_PATH,
	NoticeActionRequest,
	NoticeButtons,
	NoticeLevel,
	NotificationToken,
	Recipient,
	RECIPIENTS_PATH,
	RecipientRoles,
	Recipients
} from '#shared/notifications.ts'
import type {NoticeAction} from '#shared/notifications.ts'

// How far each level interrupts, so an update that does not raise it arrives quietly.
const INTERRUPTS = {active: 1, passive: 0, 'time-sensitive': 2} as const satisfies Record<NoticeLevel, number>

// A muted incident stays on the phone but sends nothing more for this long.
export const MUTE = Duration.hours(1)
// A closed receipt still holds back reopening the same incident; nothing waits longer than a day.
const RECEIPT_MEMORY = Duration.days(1)

// One incident of one app, such as a failing route, a person waiting or a visit. It is the phone's notification identifier too.
export type NoticeId = typeof NoticeId.Type
export const NoticeId = pipe(Schema.NonEmptyString, Schema.brand('NoticeId'))

// One incident's notification: a later notice with the same id replaces the one shown instead of stacking.
// `subject` names what a button acts on and never leaves the server.
export class Notice extends Schema.Class<Notice, {readonly brand: unique symbol}>('runtime/Notice')({
	actions: Schema.OptionFromOptionalKey(NoticeButtons).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	audience: Schema.Union([Schema.Literals(['admin', 'members']), Schema.Struct({owner: UserId})]),
	body: Schema.String,
	// The browser session the notice is about is not news to the phone signed in with it.
	except: Schema.OptionFromOptionalKey(SessionId).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	id: NoticeId,
	// Stays on the phone once its incident ends, such as an hour's digest: replaced whenever it changes, never withdrawn.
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
	// A change worth replacing the notification for even though its title and level stay the same.
	revision: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(''))),
	subject: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	thread: Schema.String,
	title: Schema.String
}) {
	// Whether a phone of this owner, whose account Gateway checked as this role, may show the notice.
	static reaches(notice: Notice, owner: UserId, role: RecipientRoles[number]) {
		if (role === 'denied') return false
		if (notice.audience === 'members') return true
		if (notice.audience === 'admin') return role === 'admin'
		return notice.audience.owner === owner
	}

	// What makes a notice worth sending again. A body that only counts on, such as runs failed or minutes so far, is not.
	static print(notice: Notice) {
		return `${Hash.string(`${notice.title}\u0000${notice.level}\u0000${notice.revision}`)}`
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
}) {}

// What a phone is owed: a notification sent or replaced, or one withdrawn.
export type Step = typeof Step.Type
export const Step = Schema.TaggedUnion({Send: {notice: Notice, receipt: Receipt}, Withdraw: {receipt: Receipt}})

export class Registered extends Schema.Class<Registered, {readonly brand: unique symbol}>('runtime/Registered')({
	...NotificationToken.fields,
	owner: UserId,
	receipts: Schema.fromJsonString(Schema.Array(Receipt)),
	session: Schema.OptionFromNullOr(SessionId)
}) {
	// The sends and withdrawals one phone is owed, in order, and the receipts it keeps meanwhile.
	// A new incident opens, a changed one replaces itself, a recovery replaces only what the phone shows, and an incident gone without one is withdrawn.
	static plan(
		device: Registered,
		notices: readonly Notice[],
		role: RecipientRoles[number],
		now: DateTime.Utc,
		options: {readonly cooldown: Duration.Input; readonly muted: (id: NoticeId) => boolean}
	) {
		const millis = DateTime.toEpochMillis(now)
		const cooldown = Duration.fromInputUnsafe(options.cooldown)
		const reaching = Array.filter(
			notices,
			notice =>
				Notice.reaches(notice, device.owner, role) &&
				!Option.exists(notice.except, session => Option.contains(device.session, session))
		)
		const kept = Array.filter(
			device.receipts,
			receipt => receipt.open || millis - receipt.at < Duration.toMillis(RECEIPT_MEMORY)
		)
		// The receipts by incident, and the incidents still current.
		const index = {
			current: HashSet.fromIterable(Array.map(reaching, Struct.get('id'))),
			receipts: Record.fromIterableBy(kept, Struct.get('id'))
		}
		return {
			kept,
			steps: pipe(
				reaching,
				Array.flatMap(notice => {
					// A mute silences the incident, never its recovery.
					if (!notice.replaces && options.muted(notice.id)) return Array.empty<Step>()
					const print = Notice.print(notice)
					const previous = Option.fromUndefinedOr(index.receipts[notice.id])
					const open = Option.filter(previous, Struct.get('open'))
					if (notice.lasting) {
						return Option.exists(previous, receipt => receipt.print === print)
							? Array.empty<Step>()
							: Array.of<Step>(
									Step.cases.Send.make({
										notice,
										receipt: Receipt.make({at: millis, id: notice.id, level: notice.level, open: false, print})
									})
								)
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
						Array.filter(receipt => receipt.open && !HashSet.has(index.current, receipt.id)),
						Array.map(receipt =>
							Step.cases.Withdraw.make({receipt: Receipt.make(Struct.assign(receipt, {at: millis, open: false}))})
						)
					)
				)
			)
		}
	}

	static recipient(this: void, device: Registered) {
		return Recipient.make({owner: device.owner, session: device.session})
	}
}

// Portfolio's receipts are kept per phone and person.
function memoryKey(device: {readonly owner: UserId; readonly token: Redacted.Redacted<ApnsToken>}) {
	return `${Redacted.value(device.token)}\n${device.owner}`
}

export const notificationStore = Effect.fn('Notifications.notificationStore')(function* (options: {
	readonly ephemeral: boolean
}) {
	const sql = yield* SqlClient.SqlClient
	const apns = yield* Apns
	// The worker runs one batch at a time. Skip only phones registered again while Gateway was answering.
	const changed = MutableHashSet.empty<ApnsToken>()
	// Portfolio's receipts would record visits, so they live only as long as the process.
	const remembered = MutableHashMap.empty<string, readonly Receipt[]>()
	const register = SqlSchema.void({
		Request: Schema.Struct({...NotificationToken.fields, owner: UserId, session: Registered.fields.session}),
		execute: device => sql`INSERT INTO notification_devices ${sql.insert(device)} ON CONFLICT(token) DO UPDATE SET
			owner = excluded.owner, session = excluded.session,
			receipts = CASE WHEN owner = excluded.owner THEN receipts ELSE '[]' END
			WHERE owner <> excluded.owner OR session IS NOT excluded.session`
	})
	const targets = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Registered,
		execute: () => sql`SELECT token, owner, session, receipts FROM notification_devices`
	})
	// A receipt follows the same owner across session renewal. Revocation still requires the exact registration.
	const save = SqlSchema.void({
		Request: Registered,
		execute: device => sql`UPDATE notification_devices SET receipts = ${device.receipts}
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
				settings: {app: string; cooldown: Duration.Input; muted: (id: NoticeId) => boolean}
			) {
				if (MutableHashSet.has(changed, Redacted.value(device.token))) return
				if (role === 'denied') return yield* Effect.asVoid(forget(device))
				const plan = Registered.plan(device, notices, role, yield* DateTime.now, settings)
				const receipts = MutableRef.make(Record.fromIterableBy(plan.kept, Struct.get('id')))
				const dirty = MutableRef.make(plan.kept.length !== device.receipts.length)
				const target = {bundle: bundleIds(settings.app).release, token: device.token}
				for (const step of plan.steps) {
					if (MutableHashSet.has(changed, Redacted.value(device.token))) return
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
					})
					if (ApnsAnswer.isAnyOf(['DeadToken'])(answer)) return yield* Effect.asVoid(forget(device))
					// A refused or oversized push would only be refused again: it counts as sent, so it is not repeated every round.
					if (ApnsAnswer.isAnyOf(['Accepted', 'Refused', 'TooLarge'])(answer)) {
						MutableRef.update(receipts, Record.set(step.receipt.id, step.receipt))
						MutableRef.set(dirty, true)
					}
				}
				if (!MutableRef.get(dirty)) return
				const kept = Record.values(MutableRef.get(receipts))
				if (!options.ephemeral) return yield* save(Registered.make(Struct.assign(device, {receipts: kept})))
				MutableHashMap.set(remembered, memoryKey(device), kept)
			},
			Effect.catch(() => Effect.logWarning('Notification delivery failed for a device'))
		),
		find: Effect.fnUntraced(function* (token: ApnsToken) {
			return Array.findFirst(yield* targets(), device => Redacted.value(device.token) === token)
		}),
		register: Effect.fnUntraced(function* (device: Parameters<typeof register>[0]) {
			yield* register(device)
			MutableHashSet.add(changed, Redacted.value(device.token))
		}),
		targets: Effect.fnUntraced(function* () {
			MutableHashSet.clear(changed)
			const devices = yield* targets()
			if (!options.ephemeral) return devices
			return Array.map(devices, device => {
				const receipts = pipe(remembered, MutableHashMap.get(memoryKey(device)), Option.getOrElse(Array.empty))
				return Registered.make(Struct.assign(device, {receipts}))
			})
		})
	}
})

// A person's mute of one incident, until when.
function muteKey(owner: UserId, id: NoticeId) {
	return `${owner}\n${id}`
}

// One scan per app and one machine-only Gateway check for the batch. A failed read leaves all receipts alone.
export function layerNotifications<E, R, E2 = never, R2 = never>(options: {
	readonly act?: (request: {
		readonly action: Exclude<NoticeAction, 'mute'>
		readonly notice: Notice
		readonly owner: UserId
	}) => Effect.Effect<void, E2, R2>
	readonly app: string
	readonly cooldown: Duration.Input
	readonly eligible: (owner: UserId, admin: boolean) => boolean
	// Keeps receipts and mutes in memory only, so nothing about a notice outlives the process.
	readonly ephemeral?: true
	readonly events: Stream.Stream<void, never, R>
	readonly read: (owners: readonly UserId[]) => Effect.Effect<readonly Notice[], E, R>
}) {
	return Layer.provide(
		layerHttp(
			Effect.gen(function* () {
				const store = yield* notificationStore({ephemeral: options.ephemeral === true})
				const digest = yield* Digest.Digest
				const domain = (yield* Origins).domain
				const home = yield* Config.option(Config.String('HOME'))
				const path = yield* Path.Path
				const directory = yield* dataDirectory
				const enabled =
					(yield* Apns).enabled &&
					Option.isSome(domain) &&
					Option.exists(home, root => directory === path.join(root, '.deslop', options.app)) &&
					!Number.between(yield* Config.Port('PORT'), SCRATCH_PORTS)
				// Mutes are per person and incident, and as disposable as the hour they last.
				const mutes = MutableHashMap.empty<string, number>()
				// A pressed button checks again at once, so its effect reaches the phone without waiting for the next tick.
				const wake = yield* Queue.sliding<void>(1)
				function mutedFor(owner: UserId, now: DateTime.Utc) {
					return (id: NoticeId) =>
						pipe(
							mutes,
							MutableHashMap.get(muteKey(owner, id)),
							Option.exists(until => until > DateTime.toEpochMillis(now))
						)
				}
				const roles = Effect.fnUntraced(function* (devices: readonly Registered[]) {
					const request = yield* HttpClientRequest.bodyJson(
						HttpClientRequest.post(new URL(RECIPIENTS_PATH, (yield* Effect.fromOption(domain)).gateway)),
						yield* Schema.encodeEffect(Recipients)(Array.map(devices, Registered.recipient))
					)
					const found = yield* fetchDecoded(request, okJson(RecipientRoles), '10 seconds')
					if (found.length === devices.length) return Option.some(found)
					yield* Effect.logWarning('Gateway returned an incomplete device check')
					return Option.none<RecipientRoles>()
				})
				const check = Effect.gen(function* () {
					const devices = yield* store.targets()
					if (Array.isReadonlyArrayEmpty(devices)) return
					const notices = yield* options.read(Array.dedupe(Array.map(devices, Struct.get('owner'))))
					const now = yield* DateTime.now
					// Gateway is asked only about phones owed something even at the widest reach.
					const candidates = Array.filter(devices, device => {
						const muted = mutedFor(device.owner, now)
						const plan = Registered.plan(device, notices, 'admin', now, {cooldown: options.cooldown, muted})
						return plan.kept.length !== device.receipts.length || Array.isReadonlyArrayNonEmpty(plan.steps)
					})
					if (Array.isReadonlyArrayEmpty(candidates)) return
					const checked = Option.getOrUndefined(yield* roles(candidates))
					if (Predicate.isUndefined(checked)) return
					// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- store.deliver logs and recovers inside the device callback, so delivery to another device can continue.
					yield* Effect.forEach(
						candidates,
						(device, index) => {
							const role = checked[index] ?? 'denied'
							return store.deliver(
								device,
								notices,
								options.eligible(device.owner, role === 'admin') ? role : 'denied',
								{app: options.app, cooldown: options.cooldown, muted: mutedFor(device.owner, now)}
							)
						},
						{concurrency: 4, discard: true}
					)
				})
				if (enabled) {
					yield* Stream.merge(options.events, Stream.fromQueue(wake)).pipe(
						Stream.runForEach(() => Effect.catch(check, () => Effect.logWarning('Notifications could not be checked'))),
						Effect.withTracerEnabled(options.ephemeral !== true),
						Effect.forkScoped
					)
				}
				// A button pressed on the phone: the notice must still reach that phone, offer that button and be current.
				const act = Effect.fnUntraced(function* (request: NoticeActionRequest) {
					const device = Option.getOrUndefined(yield* store.find(Redacted.value(request.token)))
					if (Predicate.isUndefined(device)) return 404
					const role = Option.getOrUndefined(Option.flatMap(yield* roles([device]), Array.head))
					if (Predicate.isUndefined(role) || !options.eligible(device.owner, role === 'admin')) return 403
					const notice = Option.getOrUndefined(
						Array.findFirst(
							yield* options.read([device.owner]),
							found =>
								found.id === request.notice &&
								!found.replaces &&
								Notice.reaches(found, device.owner, role) &&
								Notice.allows(found, request.action)
						)
					)
					if (Predicate.isUndefined(notice)) return 404
					if (request.action === 'mute') {
						const until = DateTime.toEpochMillis(DateTime.addDuration(yield* DateTime.now, MUTE))
						MutableHashMap.set(mutes, muteKey(device.owner, notice.id), until)
						return 204
					}
					if (Predicate.isUndefined(options.act)) return 404
					yield* options.act({action: request.action, notice, owner: device.owner})
					Queue.offerUnsafe(wake, undefined)
					return 204
				})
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
					),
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
		[notificationMigrations, Layer.provide(Apns.layer, layerApnsClient), Digest.layerWebCrypto]
	)
}
