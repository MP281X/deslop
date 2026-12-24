import type {Record} from 'effect'
import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	HashSet,
	Layer,
	MutableHashMap,
	Option,
	Schema,
	Struct,
	pipe
} from 'effect'

import {Migrator, SqlClient, SqlModel, SqlSchema} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import {notificationMigrations} from '@deslop/runtime/server/notification-migrations'
import {NotificationDevices} from '@deslop/runtime/server/notifications'
import type {Notice, Registered} from '@deslop/runtime/server/notifications'
import {ApnsAnswer} from '@deslop/runtime/shared/apns'

import {Activity, ActivityProps, ChannelId} from './contract.ts'
import type {ActivityLeg} from './contract.ts'
import {holds, isSameSession, noticeOf, ridingOf, showPlan, startAlert, startersOf, urgencyOf} from './policy.ts'
import type {Span, Starter} from './policy.ts'
import {alertText, projection} from './projection.ts'
import {contentState, dayUrl, runningOn} from './running.ts'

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
type Showing = {flight: Flight; journey: Journey; leg: ActivityLeg; now: DateTime.Utc; props: ActivityProps}
// The change an activity tells as its own alert, and its phone once Apple took it.
type Riding = Option.Option<{notice: Notice; told: Registered}>
export type RoundState = {activities: readonly Activity[]; starters: readonly Starter[]}

function freshness(props: ActivityProps) {
	return Option.match(props.freshUntil, {
		onNone: () => ({}),
		onSome: until => ({'stale-date': DateTime.toEpochSeconds(until)})
	})
}

function refusal(message: string, answer: ApnsAnswer) {
	return PushError.make({cause: Option.some(answer), message})
}

// The Live Activity of each day: started on the iPhone that registered last, updated through its broadcast channel, ended and its channel deleted once its window passed. What Apple did not take, the next round sends again.
export class Activities extends Context.Service<Activities>()('@deslop/trips/activities/server/Activities', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const devices = yield* NotificationDevices
		const apns = yield* Apns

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
		// A started activity replaces the ended one of its leg on its app.
		const startActivity = SqlSchema.void({
			Request: Activity.insert,
			execute: row => sql`INSERT OR REPLACE INTO ${sql(Activity.table)} ${sql.insert(row)}`
		})
		const forgetEnded = SqlSchema.void({
			Request: Schema.Struct({before: Schema.DateTimeUtcFromMillis, days: Schema.Array(FlightId)}),
			execute: asked => sql`
				DELETE FROM ${sql(Activity.table)}
				WHERE endedAt < ${asked.before} OR (endedAt IS NOT NULL AND flightId NOT IN ${sql.in(asked.days)})
			`
		})
		// Apple keeps ten thousand channels per app, so one it does not delete now is only left behind.
		function drop(app: {bundle: string; channel: ChannelId}) {
			return Effect.ignore(apns.deleteChannel(app.bundle, app.channel), {
				log: 'Warn',
				message: 'A Live Activity channel was not deleted'
			})
		}
		// The phones to show the day on. A round asks at its start and again before each push, since a sign-out can come while Apple answers. The activities of a phone whose session ended go with no final push to it; the phone keeps what it was told, so signing in again repeats nothing.
		const signedIn = Effect.gen(function* () {
			const asked = yield* devices.signedIn(yield* devices.list)
			const now = yield* devices.list
			// One that signed in again meanwhile keeps its activities.
			const gone = HashSet.fromIterable(
				Array.map(startersOf(Array.intersectionWith(isSameSession)(asked.gone, now)), Struct.get('bundle'))
			)
			yield* Effect.forEach(
				yield* listActivities(),
				Effect.fnUntraced(function* (activity) {
					if (!HashSet.has(gone, activity.bundle)) return
					yield* activities.delete(activity.channel)
					if (Option.isNone(activity.endedAt)) yield* drop(activity)
				}),
				{concurrency: 1, discard: true}
			)
			return startersOf(Array.differenceWith(isSameSession)(now, asked.gone))
		}).pipe(
			Effect.mapError(cause =>
				PushError.make({cause: Option.some(cause), message: 'The signed-in phones could not be read.'})
			),
			Effect.withSpan('Activities.signedIn')
		)
		// Whether an activity is still its phone's, once those that signed out are let go.
		function stands(activity: Activity) {
			return Effect.map(
				asPushReadError(Effect.andThen(signedIn, listActivities())),
				Array.some(found => found.channel === activity.channel)
			)
		}

		// Ends an activity on its phone. One Apple did not take stays running here, for the next round to end.
		const finish = Effect.fn('Activities.finish')(function* (activity: Activity, now: DateTime.Utc) {
			if (!(yield* stands(activity))) return
			const answer = yield* apns.broadcast(
				activity.bundle,
				activity.channel,
				{
					'content-state': yield* contentState(activity.channel, activity.props),
					'dismissal-date': DateTime.toEpochSeconds(DateTime.subtractDuration(now, Duration.seconds(1))),
					event: 'end',
					timestamp: DateTime.toEpochSeconds(now)
				},
				10,
				now
			)
			// iOS takes an activity off by itself within twelve hours, so by then there is nothing left to end.
			if (
				ApnsAnswer.isAnyOf(['Refused', 'Retry'])(answer) &&
				DateTime.isLessThan(now, DateTime.addDuration(activity.startedAt, Duration.hours(12)))
			) {
				return yield* refusal('Apple did not accept the Live Activity end.', answer)
			}
			yield* asPushSaveError(activities.updateVoid(Activity.make(Struct.assign(activity, {endedAt: Option.some(now)}))))
			yield* drop(activity)
		})

		// Records what the phone was told, in the transaction that saves what Apple accepted.
		const recordTold = Effect.fnUntraced(function* (riding: Riding) {
			if (Option.isSome(riding)) yield* devices.save(riding.value.told)
		})

		// Asks again who is signed in, since a sign-out can come while Apple makes the channel.
		const start = Effect.fnUntraced(function* (target: Starter, channel: ChannelId, showing: Showing, riding: Riding) {
			const starters = yield* signedIn
			if (!Array.some(starters, starter => Equal.equals(starter.device.token, target.device.token))) {
				return yield* PushError.make({message: 'The phone signed out before its Live Activity.'})
			}
			const answer = yield* apns.startActivity({bundle: target.bundle, token: target.device.token}, channel, {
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
					'content-state': yield* contentState(channel, showing.props),
					event: 'start',
					...freshness(showing.props),
					'relevance-score': 100,
					timestamp: DateTime.toEpochSeconds(showing.now)
				}
			})
			if (!ApnsAnswer.isAnyOf(['Accepted'])(answer)) {
				return yield* refusal('Apple did not accept the Live Activity start.', answer)
			}
		})

		// When an app's start may be asked again, after Apple did not take the last one on this token.
		const waits = MutableHashMap.empty<string, {token: Registered['token']; until: DateTime.Utc}>()
		function forgetWait(bundle: string) {
			return Effect.sync(() => {
				MutableHashMap.remove(waits, bundle)
			})
		}
		const launch = Effect.fnUntraced(function* (target: Starter, showing: Showing, riding: Riding) {
			const bundle = target.bundle
			const token = target.device.token
			if (
				pipe(
					waits,
					MutableHashMap.get(bundle),
					Option.exists(wait => Equal.equals(wait.token, token) && DateTime.isLessThan(showing.now, wait.until))
				)
			) {
				return
			}
			// Written first, so a start that gets no answer waits too.
			MutableHashMap.set(waits, bundle, {token, until: DateTime.addDuration(showing.now, Duration.minutes(15))})
			const channel = ChannelId.make(yield* apns.createChannel(bundle))
			yield* Effect.tapError(start(target, channel, showing, riding), () => drop({bundle, channel}))
			yield* forgetWait(bundle)
			yield* Effect.andThen(
				startActivity({
					bundle,
					channel,
					endedAt: Option.none(),
					flightId: Array.headNonEmpty(showing.journey).id,
					leg: showing.leg,
					props: showing.props,
					startedAt: showing.now
				}),
				recordTold(riding)
			).pipe(sql.withTransaction, asPushSaveError)
		})

		// Keep Apple's last accepted projection. An update and the alerts it carried share one commit.
		const refresh = Effect.fnUntraced(function* (activity: Activity, showing: Showing, riding: Riding) {
			// The delivery time is no change.
			if (
				Option.isNone(riding) &&
				pipe(activity.props, Struct.omit(['updatedAt']), Equal.equals(Struct.omit(showing.props, ['updatedAt'])))
			) {
				return
			}
			if (!(yield* stands(activity))) return
			const props = ActivityProps.make(Struct.assign(showing.props, {updatedAt: Option.some(showing.now)}))
			const answer = yield* apns.broadcast(
				activity.bundle,
				activity.channel,
				{
					'content-state': yield* contentState(activity.channel, props),
					event: 'update',
					...freshness(showing.props),
					...Option.match(riding, {
						onNone: () => ({}),
						onSome: item => ({alert: {...alertText(item.notice), sound: 'default'}})
					}),
					timestamp: DateTime.toEpochSeconds(showing.now)
				},
				Equal.equals(urgencyOf(activity.props), urgencyOf(showing.props)) && Option.isNone(riding) ? 5 : 10,
				showing.now
			)
			// Without its channel the activity is forgotten, and the next round starts its leg afresh.
			if (ApnsAnswer.isAnyOf(['ChannelGone', 'DeadToken'])(answer)) {
				return yield* asPushSaveError(activities.delete(activity.channel))
			}
			if (!ApnsAnswer.isAnyOf(['Accepted'])(answer)) {
				return yield* refusal('Apple did not accept the Live Activity update.', answer)
			}
			yield* Effect.andThen(
				activities.updateVoid(Activity.make(Struct.assign(activity, {props}))),
				recordTold(riding)
			).pipe(sql.withTransaction, asPushSaveError)
		})

		return {
			// A fresh registration can try a start again without waiting out an earlier one.
			clearStartHold: Effect.fn('Activities.clearStartHold')(function* (device: Registered) {
				if (Option.isSome(device.starts)) yield* forgetWait(device.starts.value)
			}),
			finish,
			// Nothing reads an activity two days after it ended, nor one whose day left.
			forgetEnded,
			list: asPushReadError(listActivities()),
			running(this: void, app: {bundle: PushBundle}) {
				return runningOn(sql, app)
			},
			// Shows the day on each app: refreshes the activity that covers the window, or starts one on the app's start token. An activity that cannot cover the window ends first; until Apple takes that end, nothing starts.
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
					props: projection(journey, current, now)
				}
				const id = Array.headNonEmpty(journey).id
				yield* pipe(
					state.activities,
					Array.filter(
						activity =>
							activity.flightId === id &&
							activity.leg === window.leg &&
							Option.isNone(activity.endedAt) &&
							!holds(activity, window)
					),
					Effect.forEach(activity => finish(activity, now), {concurrency: 1, discard: true})
				)
				const due = Array.flatMap(journey, flight =>
					Array.cartesianWith([flight.id], context.alerts[flight.id] ?? [], noticeOf)
				)
				// One app's failure never holds up another's.
				yield* pipe(
					showPlan(state.starters, state.activities, journey, window),
					Effect.validate(
						plan => {
							const riding = ridingOf(plan.target.device, due, now)
							return Option.match(plan.covering, {
								onNone: () => launch(plan.target, showing, riding),
								onSome: activity => refresh(activity, showing, riding)
							})
						},
						{discard: true}
					),
					Effect.mapError(Array.headNonEmpty)
				)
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

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
