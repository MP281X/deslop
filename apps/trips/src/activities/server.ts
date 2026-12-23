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
import {Migrator, SqlClient, SqlModel, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import {notificationMigrations} from '@deslop/runtime/server/notification-migrations'
import {NotificationDevices} from '@deslop/runtime/server/notifications'
import type {Notice, Registered} from '@deslop/runtime/server/notifications'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'

import {refreshActiveActivities} from './active.ts'
import {ACTIVITY_NAME, Activity, ActivityProps, ActivityPropsJson, ChannelId} from './contract.ts'
import type {ActivityLeg} from './contract.ts'
import {holds, isSameSession, noticeOf, ridingOf, showPlan, startAlert, startersOf, urgencyOf} from './policy.ts'
import type {Span, Starter} from './policy.ts'
import {alertText, projection} from './projection.ts'
import {UNSTARTED, retirements} from './retirements.ts'
import {contentState, dayUrl, runningOn} from './running.ts'
import {startAnswers} from './start.ts'

import {FlightId} from '#flights/contract.ts'
import type {Flight} from '#flights/contract.ts'
import {stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {PushBundle} from '#push/contract.ts'
import {PushError} from '#push/contract.ts'
import {migrations} from '#push/migrations.ts'
import type {Alert} from '#push/policy.ts'
import {asPushReadError, asPushSaveError} from '#push/server.ts'

// The day an activity shows, and the flight it is at.
type Showing = {
	flight: Flight
	journey: Journey
	leg: ActivityLeg
	now: DateTime.Utc
	props: ActivityProps
	window: Span
}
// The change an activity tells as its own alert, and its phone once Apple took it.
type Riding = Option.Option<{notice: Notice; told: Registered}>
export type RoundState = {activities: readonly Activity[]; starters: readonly Starter[]}

function freshness(props: ActivityProps) {
	return Option.match(props.freshUntil, {
		onNone: () => ({}),
		onSome: until => ({'stale-date': DateTime.toEpochSeconds(until)})
	})
}

// The Live Activity of each day: started on the iPhone that registered last, updated through its broadcast channel, ended and its channel deleted once its window passed.
export class Activities extends Context.Service<Activities>()('@deslop/trips/activities/server/Activities', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const devices = yield* NotificationDevices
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
		// The activities of a phone whose session ended go, and their channels are deleted with no final push to it. The phone keeps what it was told, so signing in again repeats nothing.
		const signOut = Effect.fnUntraced(function* (starter: Starter) {
			// One that signed in again meanwhile keeps its activities.
			if (!Array.containsWith(isSameSession)(yield* devices.list, starter.device)) return
			yield* sql`UPDATE retirements SET props = NULL WHERE bundle = ${starter.bundle}`
			yield* sql`
				INSERT INTO retirements (bundle, channel, props, retiredAt)
				SELECT bundle, channel, NULL, ${DateTime.toEpochMillis(yield* DateTime.now)} FROM activities
				WHERE endedAt IS NULL AND bundle = ${starter.bundle} ON CONFLICT (channel) DO NOTHING
			`
			yield* sql`DELETE FROM activities WHERE bundle = ${starter.bundle}`
		}, sql.withTransaction)
		// The phones to show the day on, once those that signed out are let go. A round asks at its start and again before each push, since a sign-out can come while Apple answers.
		const signedIn = Effect.gen(function* () {
			const asked = yield* devices.signedIn(yield* devices.list)
			yield* Effect.forEach(startersOf(asked.gone), signOut, {concurrency: 1, discard: true})
			return startersOf(Array.differenceWith(isSameSession)(yield* devices.list, asked.gone))
		}).pipe(
			Effect.mapError(cause =>
				PushError.make({cause: Option.some(cause), message: 'The signed-in phones could not be read.'})
			),
			Effect.withSpan('Activities.signedIn')
		)
		const channels = yield* retirements(signedIn)
		// Channels Apple answered it no longer has, until the activity of each is forgotten; known in memory only, so a restart asks Apple once more.
		const lost = yield* Ref.make(HashSet.empty<ChannelId>())
		// Apple has no such channel, so nothing is owed for it: the activity is forgotten and the next round starts its leg afresh, one start per round at most, as after a start that failed. The channel stays known as gone until the write succeeds, so a failed one is tried again without asking Apple.
		const forget = Effect.fnUntraced(function* (activity: Activity) {
			yield* Ref.update(lost, HashSet.add(activity.channel))
			yield* asPushSaveError(activities.delete(activity.channel))
			yield* Ref.update(lost, HashSet.remove(activity.channel))
		})

		// Records what the phone was told, in the transaction that saves what Apple accepted.
		const recordTold = Effect.fnUntraced(function* (riding: Riding) {
			if (Option.isSome(riding)) yield* devices.save(riding.value.told)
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
			target: Starter,
			showing: Showing,
			body: Parameters<Apns['Service']['startActivity']>[3],
			riding: Riding
		) {
			const channel = ChannelId.make(yield* apns.createChannel(target.bundle))
			yield* Effect.acquireUseRelease(
				Ref.update(channels.starting, HashSet.add(channel)),
				Effect.fnUntraced(function* () {
					yield* asPushSaveError(
						channels.recordRetirement({bundle: target.bundle, channel, props: Option.none(), retiredAt: UNSTARTED})
					)
					// Apple is asked for nothing on a token that another took over meanwhile.
					if (
						!pipe(
							yield* signedIn,
							Array.map(Struct.get('device')),
							Array.map(Struct.get('token')),
							Array.contains(target.device.token)
						)
					) {
						return
					}
					const started = {aps: {...body.aps, 'content-state': yield* contentState(channel, showing.props)}}
					const proof = yield* apns.startActivity(
						{bundle: target.bundle, token: target.device.token},
						showing.leg,
						channel,
						started
					)
					yield* starts.settle(proof, target)
					if (!ApnsAnswer.isAnyOf(['Accepted'])(proof)) return
					const row = {
						abandonedUpdate: Option.none(),
						bundle: target.bundle,
						channel,
						endedAt: Option.none(),
						flightId: Array.headNonEmpty(showing.journey).id,
						leg: showing.leg,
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
							Effect.andThen(recordTold(riding)),
							Effect.andThen(refreshActiveActivities(sql)),
							sql.withTransaction,
							asPushSaveError
						)
				}),
				() => pipe(channels.starting, Ref.update(HashSet.remove(channel)), Effect.andThen(channels.wake))
			)
		})

		// A start waits while Apple has not confirmed deleting an earlier channel of its app that never started, so an outage makes no more channels; an ended activity's channel awaiting its delete does not hold one.
		const launch = Effect.fnUntraced(function* (target: Starter, showing: Showing, riding: Riding) {
			if (yield* starts.isHeld(target)) return
			if (Option.isSome(yield* asPushReadError(channels.findUnstarted(target.bundle)))) {
				return yield* PushError.make({message: 'Apple has not confirmed deleting the channel of an earlier start.'})
			}
			const body: Parameters<Apns['Service']['startActivity']>[3] = {
				aps: {
					alert: alertText(
						Option.match(riding, {onNone: () => startAlert(showing.flight, showing.now), onSome: Struct.get('notice')})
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
			yield* Option.match(
				yield* apns.startHeld({bundle: target.bundle, token: target.device.token}, showing.leg, body),
				{onNone: () => startOn(target, showing, body, riding), onSome: answer => starts.settle(answer, target)}
			)
		})

		// Keep Apple's last accepted projection. An update and the alerts it carried share one commit.
		const refresh = Effect.fnUntraced(function* (activity: Activity, showing: Showing, riding: Riding) {
			if (HashSet.has(yield* Ref.get(lost), activity.channel)) return yield* forget(activity)
			const key = Tuple.make('refresh', activity.channel)
			if (yield* Cache.has(channels.retries, key)) return
			// Ignore the delivery time when comparing the display and hashing a rejected update.
			if (
				Option.isNone(riding) &&
				pipe(activity.props, Struct.omit(['updatedAt']), Equal.equals(Struct.omit(showing.props, ['updatedAt'])))
			) {
				return
			}
			const state = yield* contentState(activity.channel, showing.props)
			const props = {
				'content-state': state,
				event: 'update' as const,
				...freshness(showing.props),
				...Option.match(riding, {
					onNone: () => ({}),
					onSome: item => ({alert: {...alertText(item.notice), sound: 'default'}})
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
			if (!pipe(yield* signedIn, Array.map(Struct.get('bundle')), Array.contains(activity.bundle))) return
			const updated = ActivityProps.make(Struct.assign(showing.props, {updatedAt: Option.some(showing.now)}))
			const answer = yield* Effect.tapError(
				apns.broadcast(
					activity.bundle,
					activity.channel,
					{
						...props,
						'content-state': yield* contentState(activity.channel, updated),
						timestamp: DateTime.toEpochSeconds(showing.now)
					},
					Equal.equals(urgencyOf(activity.props), urgencyOf(showing.props)) && Option.isNone(riding)
						? (5 as const)
						: (10 as const),
					showing.now
				),
				() => Cache.set(channels.retries, key, undefined)
			)
			yield* ApnsAnswer.match(answer, {
				Accepted: Effect.fnUntraced(
					// What the phone was told is recorded only once Apple accepts it.
					function* () {
						if (Option.isNone(yield* confirmUpdate({channel: activity.channel, props: updated}))) return
						yield* recordTold(riding)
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

		return {
			// A fresh registration can try a start again without waiting for a past refusal to expire.
			clearStartHold: starts.clearStartHold,
			// Ends an activity, which the worker then retires.
			finish,
			// Nothing reads an activity two days after it ended, nor one whose day left; a day that comes back, such as at Undo, starts afresh.
			forgetEnded,
			list: asPushReadError(listActivities()),
			running(this: void, app: {bundle: PushBundle}) {
				return runningOn(sql, app)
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
				const due = Array.flatMap(journey, flight =>
					Array.cartesianWith([flight.id], context.alerts[flight.id] ?? [], noticeOf)
				)
				const outcomes = yield* Effect.forEach(
					showPlan(state.starters, state.activities, journey, window),
					Effect.fnUntraced(function* (plan) {
						const riding = ridingOf(plan.target.device, due, now)
						if (Option.isSome(plan.covering)) return yield* Effect.result(refresh(plan.covering.value, showing, riding))
						if (Array.contains(held, plan.target.bundle)) return yield* Effect.result(Effect.void)
						return yield* Effect.result(launch(plan.target, showing, riding))
					}),
					{concurrency: 1}
				)
				const failure = pipe([...Array.map(ended, Struct.get('result')), ...outcomes], Array.getFailures, Array.head)
				if (Option.isSome(failure)) return yield* failure.value
			}),
			signedIn
		}
	})
}) {
	// The phones move to the shared ledger, which runs first.
	static readonly migrations = Layer.provide(
		Layer.effectDiscard(Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'push_migrations'})),
		notificationMigrations
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), [this.migrations, Digest.layerWebCrypto])
}
