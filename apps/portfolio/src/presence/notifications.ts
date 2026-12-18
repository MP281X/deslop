import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Option,
	Order,
	Record,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {countOf, inZone, spanOf} from '@deslop/components/format'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'

import {Presence} from './server.ts'
import {VISIT} from './visits.ts'
import type {HourTally, Visit} from './visits.ts'

// Every visitor alert opens the app's one screen, whose header says who is looking now.
const OPENS = '/'

// Counts, longest first, as a summary or digest lists them.
const longest = Order.flip(Order.mapInput(Order.Number, (entry: readonly [string, number]) => entry[1]))

// A stay as a visit reads it: under a minute, then whole minutes.
function stayOf(span: Duration.Duration) {
	return Duration.isLessThan(span, Duration.minutes(1)) ? 'under a minute' : spanOf(span)
}

// Where the visitor came from, by site name only.
function fromOf(visit: Visit) {
	return pipe(
		visit.report,
		Option.flatMap(Struct.get('referrer')),
		Option.match({onNone: Function.constant(''), onSome: referrer => ` from ${referrer}`})
	)
}

// Only what each visit said of itself: the site's name, a phone or a computer, what it read and whether it printed. More than three in an hour fold into one passive digest, which stays once the hour is over.
export function portfolioNotices(
	told: {readonly hours: readonly HourTally[]; readonly visits: readonly Visit[]},
	now: DateTime.Utc
) {
	return [
		...pipe(
			told.visits,
			Array.filter(visit => !Option.exists(visit.slot, Struct.get('folded'))),
			Array.map(visit =>
				Option.match(visit.endedAt, {
					// A visit while it lasts: passive, and a tap opens the app on who is looking now.
					onNone: () => {
						const stayed = DateTime.distance(visit.joinedAt, now)
						const device = Option.match(visit.report, {
							onNone: Function.constant(''),
							onSome: report => `On a ${report.device} · `
						})
						return Notice.make({
							audience: 'admin',
							body: `${device}${stayOf(stayed)} so far`,
							id: NoticeId.make(`visit:${visit.id}`),
							level: 'passive',
							path: Option.some(OPENS),
							revision: `${Math.floor(Duration.toMinutes(stayed))}`,
							thread: 'visits',
							title: `Someone${fromOf(visit)} is reading your CV`
						})
					},
					// Once the visitor left, a summary replaces the live notice: active only when they printed.
					onSome: endedAt => {
						const reading = Option.flatMap(visit.report, report =>
							pipe(
								Record.toEntries(report.sections),
								Array.filter(entry => entry[1] >= 30),
								Array.sort(longest),
								Array.take(2),
								Array.map(entry => `${entry[0] === 'cv' ? 'the CV' : entry[0]} ${spanOf(Duration.seconds(entry[1]))}`),
								Array.join(', '),
								Option.liftPredicate(String.isNonEmpty)
							)
						)
						const printed = Option.exists(visit.report, Struct.get('printed'))
						return Notice.make({
							audience: 'admin',
							body: Array.join(
								[
									...Option.toArray(Option.map(reading, read => `Read ${read}`)),
									...(printed ? ['printed the CV'] : [])
								],
								' · '
							),
							id: NoticeId.make(`visit:${visit.id}`),
							level: printed ? 'active' : 'passive',
							path: Option.some(OPENS),
							replaces: true,
							thread: 'visits',
							title: `Visitor${fromOf(visit)} left after ${stayOf(DateTime.distance(visit.joinedAt, endedAt))}`
						})
					}
				})
			)
		),
		...pipe(
			told.hours,
			Array.filter(hour => hour.count > VISIT.digestAfter),
			Array.map(hour =>
				Notice.make({
					audience: 'admin',
					body: pipe(
						Record.toEntries(hour.sites),
						Array.sort(longest),
						Array.map(entry => `${entry[0]} ${entry[1]}`),
						Array.join(', ')
					),
					id: NoticeId.make(`digest:${DateTime.toEpochMillis(hour.start)}`),
					lasting: true,
					level: 'passive',
					path: Option.some(OPENS),
					revision: `${hour.count}`,
					thread: 'visits',
					title: `${countOf(hour.count, 'visit', 'visits')} since ${inZone(hour.start, 'minute')}`
				})
			)
		)
	]
}

// Gateway's admin, the owner, grants notification permission on their own phone; nobody else hears of visits, and nothing about them is stored.
export const visitorNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const presence = yield* Presence
		return layerNotifications({
			app: 'portfolio',
			cooldown: '0 seconds',
			eligible: (_, admin) => admin,
			ephemeral: true,
			events: Stream.merge(presence.changes, Stream.tick('15 seconds')),
			read: () => Effect.zipWith(presence.seen, DateTime.now, (told, now) => portfolioNotices(told, now))
		})
	})
)
