import type {Record} from 'effect'
import {
	Array,
	Cache,
	Context,
	DateTime,
	Effect,
	Equal,
	HashSet,
	Layer,
	Option,
	Ref,
	Result,
	Schema,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlModel, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'
import type {Delivered} from '@deslop/runtime/shared/apns'

import {refreshActiveActivities} from './active.ts'
import {ACTIVITY_NAME, Activity, ActivityProps, ActivityPropsJson, ChannelId, ShowAction} from './contract.ts'
import type {ActivityLeg} from './contract.ts'
import {ACTIVITY_CATEGORIES, holds, ridingAlerts, showPlan, startAlert, urgencyOf} from './policy.ts'
import type {Span} from './policy.ts'
import {alertText, projection} from './projection.ts'
import {UNSTARTED, retirements} from './retirements.ts'
import {contentState, dayUrl, runningOn} from './running.ts'
import {startAnswers} from './start.ts'

import {FlightId} from '#flights/contract.ts'
import type {Flight} from '#flights/contract.ts'
import {stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {Device, PhoneId, PushBundle} from '#push/contract.ts'
import {PushError} from '#push/contract.ts'
import type {Alert} from '#push/policy.ts'
import {Push, asPushReadError, asPushSaveError} from '#push/server.ts'

// The day an activity shows, and the flight it is at.
type Showing = {
	flight: Flight
	journey: Journey
	leg: ActivityLeg
	now: DateTime.Utc
	props: ActivityProps
	window: Span
}
// A change the activity tells as its own alert, with the flight it is about.
type Riding = {alert: Alert; flightId: FlightId}
export type RoundState = {activities: readonly Activity[]; devices: readonly Device[]}

function freshness(props: ActivityProps) {
	return Option.match(props.freshUntil, {
		onNone: () => ({}),
		onSome: until => ({'stale-date': DateTime.toEpochSeconds(until)})
	})
}

function receiptsOf(riding: readonly Riding[], now: DateTime.Utc) {
	return Array.map(riding, item => ({
		category: item.alert.category,
		flightId: item.flightId,
		sentAt: now,
		value: item.alert.value
	}))
}

// The Live Activity of each day: started on the iPhone that registered last, updated through its broadcast channel, ended and its channel deleted once its window passed.
export class Activities extends Context.Service<Activities>()('@deslop/trips/activities/server/Activities', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const push = yield* Push
		const apns = yield* Apns
		const starts = yield* startAnswers
		const digest = yield* Digest.Digest

		const activities = yield* SqlModel.makeRepository(Activity, {
			idColumn: 'channel',
			spanPrefix: 'Activities',
			tableName: Activity.table
		})
		const listActivities = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Activity,
			execute: () => sql`SELECT * FROM ${sql(Activity.table)}`
		})
		// A started activity replaces any earlier one of its leg on its app.
		const startActivity = SqlSchema.void({
			Request: Activity.insert,
			execute: row => sql`INSERT OR REPLACE INTO ${sql(Activity.table)} ${sql.insert(row)}`
		})
		const findRunning = SqlSchema.findOneOption({
			Request: Activity.insert,
			Result: Activity,
			execute: row => sql`
				SELECT * FROM ${sql(Activity.table)}
				WHERE flightId = ${row.flightId} AND leg = ${row.leg} AND bundle = ${row.bundle} AND endedAt IS NULL
			`
		})
		const finishRunning = SqlSchema.findOneOption({
			Request: Schema.Struct({channel: ChannelId, endedAt: Schema.DateTimeUtcFromMillis}),
			Result: Activity,
			execute: row => sql`
				UPDATE activities SET endedAt = ${row.endedAt} WHERE channel = ${row.channel} AND endedAt IS NULL
				RETURNING *
			`
		})
		const confirmUpdate = SqlSchema.findOneOption({
			Request: Schema.Struct({channel: ChannelId, props: ActivityPropsJson}),
			Result: Schema.Struct({channel: ChannelId}),
			execute: row => sql`
				UPDATE activities SET props = ${row.props}, abandonedUpdate = NULL
				WHERE channel = ${row.channel} AND endedAt IS NULL
				RETURNING channel
			`
		})
		const abandonUpdate = SqlSchema.void({
			Request: Schema.Struct({channel: ChannelId, payload: Schema.String}),
			execute: row => sql`
				UPDATE activities SET abandonedUpdate = ${row.payload} WHERE channel = ${row.channel} AND endedAt IS NULL
			`
		})
		const forgetEnded = SqlSchema.void({
			Request: Schema.Struct({before: Schema.DateTimeUtcFromMillis, days: Schema.Array(FlightId)}),
			execute: asked => sql`
				DELETE FROM ${sql(Activity.table)}
				WHERE endedAt < ${asked.before} OR (endedAt IS NOT NULL AND flightId NOT IN ${sql.in(asked.days)})
			`
		})
		const channels = yield* retirements
		// Channels Apple answered it no longer has, until the activity of each is forgotten; known in memory only, so a restart asks Apple once more.
		const lost = yield* Ref.make(HashSet.empty<ChannelId>())
		// Apple has no such channel, so nothing is owed for it: the activity is forgotten and the next round starts its leg afresh, one start per round at most, as after a start that failed. The channel stays known as gone until the write succeeds, so a failed one is tried again without asking Apple.
		const forget = Effect.fnUntraced(function* (activity: Activity) {
			yield* Ref.update(lost, HashSet.add(activity.channel))
			yield* asPushSaveError(activities.delete(activity.channel))
			yield* Ref.update(lost, HashSet.remove(activity.channel))
		})

		// An activity ends in the transaction that queues its channel's retirement; the worker then sends the end and deletes the channel.
		const finish = Effect.fn('Activities.finish')(function* (activity: Activity, now: DateTime.Utc) {
			if (HashSet.has(yield* Ref.get(lost), activity.channel)) return yield* forget(activity)
			yield* finishRunning({channel: activity.channel, endedAt: now}).pipe(
				Effect.flatMap(
					Option.match({
						onNone: () => Effect.void,
						onSome: finished =>
							channels.recordRetirement({
								bundle: finished.bundle,
								channel: finished.channel,
								props: Option.some(finished.props),
								retiredAt: now
							})
					})
				),
				sql.withTransaction,
				asPushSaveError
			)
			yield* Effect.andThen(refreshActiveActivities(sql), channels.wake)
		})

		// A channel is written down as owed before its start is sent, so a crash or a refused start leaves it for the worker to delete; the transaction that saves the started activity removes that row, and the one it replaces is retired in it.
		const startOn = Effect.fnUntraced(function* (
			target: Device,
			showing: Showing,
			body: Parameters<Apns['Service']['startActivity']>[3],
			riding: readonly Riding[]
		) {
			const channel = ChannelId.make(yield* apns.createChannel(target.bundle))
			yield* Effect.acquireUseRelease(
				Ref.update(channels.starting, HashSet.add(channel)),
				Effect.fnUntraced(function* () {
					yield* asPushSaveError(
						channels.recordRetirement({bundle: target.bundle, channel, props: Option.none(), retiredAt: UNSTARTED})
					)
					const started = {aps: {...body.aps, 'content-state': yield* contentState(channel, showing.props)}}
					const proof = yield* apns.startActivity(target, showing.leg, channel, started)
					yield* starts.settle(proof, target)
					if (!ApnsAnswer.isAnyOf(['Accepted'])(proof)) return
					const row = {
						abandonedUpdate: Option.none(),
						bundle: target.bundle,
						channel,
						endedAt: Option.none(),
						flightId: Array.headNonEmpty(showing.journey).id,
						leg: showing.leg,
						phone: target.phone,
						props: showing.props,
						startedAt: showing.now
					}
					yield* channels
						.forgetRetirement(channel)
						.pipe(
							Effect.andThen(findRunning(row)),
							Effect.tap(
								Option.match({
									onNone: () => Effect.void,
									onSome: activity =>
										channels.recordRetirement({
											bundle: activity.bundle,
											channel: activity.channel,
											props: Option.some(activity.props),
											retiredAt: showing.now
										})
								})
							),
							Effect.andThen(startActivity(row)),
							Effect.andThen(push.record(target, receiptsOf(riding, showing.now), proof)),
							Effect.andThen(refreshActiveActivities(sql)),
							sql.withTransaction,
							asPushSaveError
						)
				}),
				() => pipe(channels.starting, Ref.update(HashSet.remove(channel)), Effect.andThen(channels.wake))
			)
		})

		// A start waits while Apple has not confirmed deleting an earlier channel of its app that never started, so an outage makes no more channels; an ended activity's channel awaiting its delete does not hold one.
		const launch = Effect.fnUntraced(function* (target: Device, showing: Showing, riding: readonly Riding[]) {
			if (yield* starts.isHeld(target)) return
			if (Option.isSome(yield* asPushReadError(channels.findUnstarted(target.bundle)))) {
				return yield* PushError.make({message: 'Apple has not confirmed deleting the channel of an earlier start.'})
			}
			const body: Parameters<Apns['Service']['startActivity']>[3] = {
				aps: {
					alert: alertText(
						Option.match(Array.head(riding), {
							onNone: () => startAlert(showing.flight, showing.now),
							onSome: item => item.alert
						})
					),
					// The day's link: the phone opens the flight the day is at when it is tapped, since an activity's attributes never change.
					attributes: {
						startedAt: DateTime.toEpochMillis(showing.now),
						url: dayUrl(target.bundle, Array.headNonEmpty(showing.journey).id)
					},
					'attributes-type': 'LiveActivityAttributes',
					'content-state': {name: ACTIVITY_NAME, props: yield* Schema.encodeEffect(ActivityPropsJson)(showing.props)},
					event: 'start',
					...freshness(showing.props),
					'relevance-score': 100,
					timestamp: DateTime.toEpochSeconds(showing.now)
				}
			}
			yield* Option.match(yield* apns.startHeld(target, showing.leg, body), {
				onNone: () => startOn(target, showing, body, riding),
				onSome: answer => starts.settle(answer, target)
			})
		})

		// Keep Apple's last accepted projection. An update and the alerts it carried share one commit.
		const refresh = Effect.fnUntraced(function* (activity: Activity, showing: Showing, riding: readonly Riding[]) {
			if (HashSet.has(yield* Ref.get(lost), activity.channel)) return yield* forget(activity)
			const key = Tuple.make('refresh', activity.channel)
			if (yield* Cache.has(channels.retries, key)) return
			// Ignore the delivery time when comparing the display and hashing a rejected update.
			if (
				Array.isReadonlyArrayEmpty(riding) &&
				pipe(activity.props, Struct.omit(['updatedAt']), Equal.equals(Struct.omit(showing.props, ['updatedAt'])))
			) {
				return
			}
			const state = yield* contentState(activity.channel, showing.props)
			const props = {
				'content-state': state,
				event: 'update' as const,
				...freshness(showing.props),
				...Array.match(riding, {
					onEmpty: () => ({}),
					onNonEmpty: alerts => ({alert: {...alertText(Array.headNonEmpty(alerts).alert), sound: 'default'}})
				})
			}
			// Keep only the identity of a rejected payload, not a second copy of its text.
			const payload = yield* asPushSaveError(
				Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(props).pipe(
					Effect.map(text => new TextEncoder().encode(text)),
					Effect.flatMap(bytes => digest.digestHex(Digest.sha256, bytes))
				)
			)
			if (Option.contains(activity.abandonedUpdate, payload)) return
			// What the phones riding this update are told, recorded only once Apple accepts it.
			const updated = ActivityProps.make(Struct.assign(showing.props, {updatedAt: Option.some(showing.now)}))
			const receipts = receiptsOf(riding, showing.now)
			const answer = yield* Effect.tapError(
				apns.broadcast(
					activity.bundle,
					activity.channel,
					{
						...props,
						'content-state': yield* contentState(activity.channel, updated),
						timestamp: DateTime.toEpochSeconds(showing.now)
					},
					Equal.equals(urgencyOf(activity.props), urgencyOf(showing.props)) && Array.isReadonlyArrayEmpty(riding)
						? (5 as const)
						: (10 as const),
					showing.now
				),
				() => Cache.set(channels.retries, key, undefined)
			)
			yield* ApnsAnswer.match(answer, {
				Accepted: Effect.fnUntraced(
					function* (proof: Delivered) {
						if (Option.isNone(yield* confirmUpdate({channel: activity.channel, props: updated}))) return
						yield* push.record(activity, receipts, proof)
					},
					sql.withTransaction,
					asPushSaveError
				),
				ChannelGone: () => forget(activity),
				DeadToken: () => finish(activity, showing.now),
				Refused: () => Cache.set(channels.retries, key, undefined),
				Retry: () => Cache.set(channels.retries, key, undefined),
				TooLarge: () => asPushSaveError(abandonUpdate({channel: activity.channel, payload}))
			})
		})

		// The changes of each flight of the day its activity tells as its own alert; receipts are read only for a flight with such a change.
		const ridingOf = Effect.fnUntraced(function* (
			journey: Journey,
			alerts: Record.ReadonlyRecord<string, readonly Alert[]>,
			devices: readonly Device[],
			activity: Activity | Device
		) {
			return pipe(
				yield* Effect.forEach(
					journey,
					Effect.fnUntraced(function* (flight) {
						const candidates = alerts[flight.id] ?? []
						if (
							Array.isReadonlyArrayEmpty(
								pipe(candidates, Array.map(Struct.get('category')), Array.intersection(ACTIVITY_CATEGORIES))
							)
						) {
							return {alerts: Array.empty<Alert>(), flight}
						}
						const receipts = yield* push.receipts(flight.id)
						return {alerts: ridingAlerts(candidates, receipts.sent, receipts.delivered, devices, activity), flight}
					}),
					{concurrency: 1}
				),
				Array.flatMap(part => Array.cartesian([part.flight.id], part.alerts)),
				Array.map(pair => ({alert: pair[1], flightId: pair[0]})),
				// Only acknowledge the alert actually carried. Others remain due on the next round.
				Array.take(1)
			)
		})

		return {
			// A fresh registration can try a start again without waiting for a past refusal to expire.
			clearStartHold: starts.clearStartHold,
			// Ends an activity, which the worker then retires.
			finish,
			// Nothing reads an activity two days after it ended, nor one whose day left; a day that comes back, such as at Undo, starts afresh.
			forgetEnded,
			list: asPushReadError(listActivities()),
			running(this: void, phone: {bundle: PushBundle; phone: PhoneId}) {
				return runningOn(sql, phone)
			},
			// Shows the day on each app: refreshes the activity that covers the window, or starts one on the app's start token.
			show: Effect.fn('Activities.show')(function* (
				journey: Journey,
				window: Span & {leg: ActivityLeg},
				now: DateTime.Utc,
				state: RoundState,
				context: {alerts: Record.ReadonlyRecord<string, readonly Alert[]>}
			) {
				const current = stepOf(journey, now)

				const showing = {
					flight: current.flight,
					journey,
					leg: window.leg,
					now,
					props: projection(journey, current, now),
					window
				} satisfies Showing
				const id = Array.headNonEmpty(journey).id
				// An activity that cannot cover the window ends, and the window starts afresh.
				const ended = yield* pipe(
					state.activities,
					Array.filter(
						activity =>
							activity.flightId === id &&
							activity.leg === window.leg &&
							Option.isNone(activity.endedAt) &&
							!holds(activity, window)
					),
					Effect.forEach(
						Effect.fnUntraced(function* (activity) {
							return {bundle: activity.bundle, result: yield* Effect.result(finish(activity, now))}
						}),
						{concurrency: 1}
					)
				)
				// An app's window starts only once its earlier activity ended, so a start never retires a channel Apple no longer has while its activity waits to be forgotten; an activity that covers the window is refreshed all the same.
				const held = pipe(
					ended,
					Array.filter(end => Result.isFailure(end.result)),
					Array.map(Struct.get('bundle'))
				)
				const outcomes = yield* Effect.forEach(
					showPlan(state.devices, state.activities, journey, window),
					Effect.fnUntraced(function* (action) {
						const riding = yield* Effect.result(ridingOf(journey, context.alerts, state.devices, action.target))
						if (Result.isFailure(riding)) return riding
						if (!ShowAction.isAnyOf(['launch'])(action)) {
							return yield* Effect.result(refresh(action.target, showing, riding.success))
						}
						if (Array.contains(held, action.target.bundle)) return yield* Effect.result(Effect.void)
						return yield* Effect.result(launch(action.target, showing, riding.success))
					}),
					{concurrency: 1}
				)
				const failure = pipe([...Array.map(ended, Struct.get('result')), ...outcomes], Array.getFailures, Array.head)
				if (Option.isSome(failure)) return yield* failure.value
			})
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
